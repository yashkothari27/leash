// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @notice Uniswap v4 hook that enforces an owner-signed mandate on every swap made by a Leash vault.
/// Swappers without a mandate pass through untouched, so the pool stays usable by everyone.
///
/// Rules enforced in the pool, not in the agent:
///  1. daily input cap, expiry, pool allowlist
///  2. max price impact set by the owner: the agent cannot pick its own slippage
///  3. owner co-signature above a size threshold: small trades run alone, big ones need the human
contract LeashHook is IHooks {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    struct Mandate {
        address owner; // co-signer for large trades
        uint128 maxInPerDay; // cap on input amount per 24h window (raw token units)
        uint128 cosignAbove; // trades with amountIn above this need an owner signature
        uint64 expiry; // unix seconds; swaps after this revert
        uint16 maxImpactBps; // max pool price move one swap may cause
        bool active;
    }

    IPoolManager public immutable manager;

    mapping(address vault => Mandate) public mandates;
    mapping(address vault => mapping(PoolId => bool)) public allowedPool;
    mapping(address vault => mapping(uint256 day => uint256)) public spentOnDay;
    mapping(address vault => uint256) public cosignNonce;

    event MandateSet(address indexed vault, Mandate m);
    event PoolAllowed(address indexed vault, PoolId indexed pool, bool allowed);
    event SwapChecked(address indexed vault, PoolId indexed pool, uint256 amountIn, uint256 spentToday, bool cosigned);

    error NotManager();
    error MandateExpired();
    error PoolNotAllowed();
    error DailyCapExceeded(uint256 spent, uint256 cap);
    error ExactOutputNotSupported();
    error CosignRequired();
    error BadCosign();
    error PriceImpactTooHigh(uint256 impactBps, uint256 maxBps);
    error HookNotImplemented();

    constructor(IPoolManager _manager) {
        manager = _manager;
        Hooks.validateHookPermissions(this, getHookPermissions());
    }

    function getHookPermissions() public pure returns (Hooks.Permissions memory p) {
        p.beforeSwap = true;
        p.afterSwap = true;
    }

    // --- mandate admin: keyed by msg.sender, so a vault can only set its own mandate ---

    function setMandate(Mandate calldata m) external {
        mandates[msg.sender] = m;
        emit MandateSet(msg.sender, m);
    }

    function setPoolAllowed(PoolKey calldata key, bool allowed) external {
        PoolId id = key.toId();
        allowedPool[msg.sender][id] = allowed;
        emit PoolAllowed(msg.sender, id, allowed);
    }

    /// @notice What the owner signs to approve one large trade. Bound to hook, chain, vault, pool, size and nonce.
    function cosignDigest(address vault, PoolId id, uint256 amountIn, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return MessageHashUtils.toEthSignedMessageHash(
            keccak256(abi.encode(address(this), block.chainid, vault, id, amountIn, nonce, deadline))
        );
    }

    // --- the guard ---

    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata params, bytes calldata hookData)
        external
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(manager)) revert NotManager();
        Mandate memory m = mandates[sender];
        if (m.active) {
            if (block.timestamp > m.expiry) revert MandateExpired();
            PoolId id = key.toId();
            if (!allowedPool[sender][id]) revert PoolNotAllowed();
            // ponytail: exact-input only; exact-output needs the input known after the swap
            if (params.amountSpecified >= 0) revert ExactOutputNotSupported();
            uint256 amountIn = uint256(-params.amountSpecified);

            bool cosigned = amountIn > m.cosignAbove;
            if (cosigned) _checkCosign(sender, id, amountIn, m.owner, hookData);

            uint256 day = block.timestamp / 1 days;
            uint256 spent = spentOnDay[sender][day] + amountIn;
            if (spent > m.maxInPerDay) revert DailyCapExceeded(spent, m.maxInPerDay);
            spentOnDay[sender][day] = spent;

            (uint160 sqrtBefore,,,) = manager.getSlot0(id);
            assembly ("memory-safe") { tstore(0, sqrtBefore) } // read back in afterSwap, same tx
            emit SwapChecked(sender, id, amountIn, spent, cosigned);
        }
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    function _checkCosign(address vault, PoolId id, uint256 amountIn, address owner, bytes calldata hookData)
        internal
    {
        if (hookData.length == 0) revert CosignRequired();
        (uint256 deadline, bytes memory sig) = abi.decode(hookData, (uint256, bytes));
        if (block.timestamp > deadline) revert BadCosign();
        uint256 nonce = cosignNonce[vault]++;
        if (ECDSA.recover(cosignDigest(vault, id, amountIn, nonce, deadline), sig) != owner) revert BadCosign();
    }

    function afterSwap(address sender, PoolKey calldata key, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        view
        returns (bytes4, int128)
    {
        if (msg.sender != address(manager)) revert NotManager();
        Mandate memory m = mandates[sender];
        if (m.active) {
            uint256 sqrtBefore;
            assembly ("memory-safe") { sqrtBefore := tload(0) }
            (uint160 sqrtAfter,,,) = manager.getSlot0(key.toId());
            // price = sqrtPrice^2, so ratio of prices = (after/before)^2, scaled 1e18
            uint256 r = FullMath.mulDiv(sqrtAfter, 1e18, sqrtBefore);
            uint256 ratio = FullMath.mulDiv(r, r, 1e18);
            uint256 impactBps = (ratio > 1e18 ? ratio - 1e18 : 1e18 - ratio) / 1e14;
            // ponytail: impact vs. the pre-swap spot price; a price already pushed earlier in the block
            // isn't caught. Upgrade path: compare against a TWAP / Chainlink price.
            if (impactBps > m.maxImpactBps) revert PriceImpactTooHigh(impactBps, m.maxImpactBps);
        }
        return (IHooks.afterSwap.selector, 0);
    }

    // --- unused callbacks (permission bits are off, so the manager never calls them) ---

    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }
}
