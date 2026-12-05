// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {CurrencySettler} from "v4-core/test/utils/CurrencySettler.sol";
import {IERC20} from "forge-std/interfaces/IERC20.sol";
import {LeashHook} from "./LeashHook.sol";

/// @notice Holds the owner's funds. The agent key can only swap, only through Leash-hooked pools,
/// and only with a min-out. It can never withdraw. The hook enforces the mandate on top.
contract LeashVault is IUnlockCallback {
    using CurrencySettler for Currency;

    IPoolManager public immutable manager;
    LeashHook public immutable hook;
    address public immutable owner;
    address public agent;

    event AgentSet(address agent);
    event Swapped(bytes32 indexed decisionId, bool zeroForOne, uint256 amountIn, uint256 amountOut);

    error NotOwner();
    error NotAgent();
    error NotManager();
    error WrongHook();
    error SlippageExceeded(uint256 out, uint256 minOut);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IPoolManager _manager, LeashHook _hook, address _owner, address _agent) {
        manager = _manager;
        hook = _hook;
        owner = _owner;
        agent = _agent;
    }

    // --- owner controls ---

    function setAgent(address _agent) external onlyOwner {
        agent = _agent; // set to address(0) as a kill switch
        emit AgentSet(_agent);
    }

    function setMandate(LeashHook.Mandate calldata m) external onlyOwner {
        hook.setMandate(m);
    }

    function setPoolAllowed(PoolKey calldata key, bool allowed) external onlyOwner {
        hook.setPoolAllowed(key, allowed);
    }

    function withdraw(Currency currency, uint256 amount) external onlyOwner {
        currency.transfer(owner, amount);
    }

    // --- agent action ---

    /// @param decisionId hash of the agent's reasoning record on Hedera HCS, linking the trade to its log
    /// @param cosign empty for small trades; abi.encode(deadline, ownerSig) above the mandate's cosign threshold
    function swap(
        PoolKey calldata key,
        bool zeroForOne,
        uint256 amountIn,
        uint256 minOut,
        bytes32 decisionId,
        bytes calldata cosign
    ) external returns (uint256 amountOut) {
        if (msg.sender != agent) revert NotAgent();
        if (address(key.hooks) != address(hook)) revert WrongHook(); // no bypassing the guard via an unhooked pool
        amountOut = abi.decode(manager.unlock(abi.encode(key, zeroForOne, amountIn, cosign)), (uint256));
        if (amountOut < minOut) revert SlippageExceeded(amountOut, minOut);
        emit Swapped(decisionId, zeroForOne, amountIn, amountOut);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert NotManager();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn, bytes memory cosign) =
            abi.decode(data, (PoolKey, bool, uint256, bytes));
        BalanceDelta delta = manager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            cosign
        );
        (Currency inC, Currency outC) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        (int128 inD, int128 outD) = zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        inC.settle(manager, address(this), uint256(uint128(-inD)), false);
        uint256 out = uint256(uint128(outD));
        outC.take(manager, address(this), out, false);
        return abi.encode(out);
    }
}
