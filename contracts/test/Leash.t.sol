// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {LeashHook} from "../src/LeashHook.sol";
import {LeashVault} from "../src/LeashVault.sol";

contract LeashTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    LeashHook hook;
    LeashVault vault;
    PoolKey hookedKey;
    address owner;
    uint256 ownerPk;
    address agent = makeAddr("agent");

    function setUp() public {
        (owner, ownerPk) = makeAddrAndKey("owner");
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();

        // hook permissions live in the address bits
        address hookAddr =
            address(uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG) | (uint160(0x4444) << 144));
        deployCodeTo("LeashHook.sol:LeashHook", abi.encode(manager), hookAddr);
        hook = LeashHook(hookAddr);

        (hookedKey,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(hookAddr), 3000, SQRT_PRICE_1_1);
        // default fixture liquidity is tiny; add deep liquidity so realistic swaps fill
        modifyLiquidityRouter.modifyLiquidity(
            hookedKey, ModifyLiquidityParams({tickLower: -6000, tickUpper: 6000, liquidityDelta: 1000e18, salt: 0}), ""
        );
        initPoolAndAddLiquidity(currency0, currency1, IHooks(address(0)), 3000, SQRT_PRICE_1_1); // sets `key`

        vault = new LeashVault(manager, hook, owner, agent);
        MockERC20(Currency.unwrap(currency0)).transfer(address(vault), 100 ether);

        vm.startPrank(owner);
        vault.setMandate(
            LeashHook.Mandate({
                owner: owner,
                maxInPerDay: 5 ether,
                cosignAbove: 1 ether,
                expiry: uint64(block.timestamp + 7 days),
                maxImpactBps: 100, // 1%
                active: true
            })
        );
        vault.setPoolAllowed(hookedKey, true);
        vm.stopPrank();
    }

    function _swap(uint256 amountIn, uint256 minOut, bytes memory cosign) internal returns (uint256) {
        vm.prank(agent);
        return vault.swap(hookedKey, true, amountIn, minOut, keccak256("decision"), cosign);
    }

    function _cosign(uint256 amountIn, uint256 nonce) internal view returns (bytes memory) {
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = hook.cosignDigest(address(vault), hookedKey.toId(), amountIn, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        return abi.encode(deadline, abi.encodePacked(r, s, v));
    }

    function test_swapWithinMandate() public {
        uint256 out = _swap(0.5 ether, 0.4 ether, "");
        assertGt(out, 0.4 ether);
        assertEq(hook.spentOnDay(address(vault), block.timestamp / 1 days), 0.5 ether);
    }

    function test_dailyCapBlocks_thenResetsNextDay() public {
        for (uint256 i; i < 5; i++) _swap(1 ether, 0, "");
        vm.expectRevert(); // DailyCapExceeded, wrapped by the manager
        _swap(0.1 ether, 0, "");
        vm.warp(block.timestamp + 1 days);
        _swap(0.1 ether, 0, "");
    }

    function test_expiredMandateBlocks() public {
        vm.warp(block.timestamp + 8 days);
        vm.expectRevert();
        _swap(0.1 ether, 0, "");
    }

    function test_disallowedPoolBlocks() public {
        vm.prank(owner);
        vault.setPoolAllowed(hookedKey, false);
        vm.expectRevert();
        _swap(0.1 ether, 0, "");
    }

    function test_unhookedPoolRejected() public {
        vm.prank(agent);
        vm.expectRevert(LeashVault.WrongHook.selector);
        vault.swap(key, true, 0.1 ether, 0, bytes32(0), "");
    }

    function test_slippageGuard() public {
        vm.expectRevert();
        _swap(0.5 ether, 0.5 ether, ""); // 1:1 pool + fee can't give the full 0.5
    }

    function test_agentCannotWithdraw_ownerCanKill() public {
        vm.prank(agent);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.withdraw(currency0, 1 ether);

        vm.prank(owner);
        vault.setAgent(address(0));
        vm.expectRevert(LeashVault.NotAgent.selector);
        _swap(0.1 ether, 0, "");
    }

    function test_othersSwapFreely() public {
        swap(hookedKey, true, -5 ether, ""); // no mandate -> hook passes through
    }

    // --- price impact: the agent passes minOut = 0 (prompt-injected), the pool still refuses a bad fill ---

    function test_priceImpactBlocksEvenWithZeroMinOut() public {
        // raise caps so only the impact rule can fire
        vm.prank(owner);
        vault.setMandate(
            LeashHook.Mandate(owner, 100 ether, 100 ether, uint64(block.timestamp + 1 days), 100, true)
        );
        vm.expectRevert(); // PriceImpactTooHigh: 20 tokens into this pool moves price far over 1%
        _swap(20 ether, 0, "");
        _swap(0.5 ether, 0, ""); // small one is fine
    }

    // --- co-sign: small trades run alone, large ones need the owner ---

    function test_largeTradeNeedsCosign() public {
        vm.expectRevert(); // CosignRequired
        _swap(2 ether, 0, "");
    }

    function test_largeTradeWithOwnerCosign() public {
        _swap(2 ether, 0, _cosign(2 ether, 0));
        assertEq(hook.cosignNonce(address(vault)), 1);
    }

    function test_cosignCannotBeReplayedOrResized() public {
        bytes memory sig = _cosign(2 ether, 0);
        _swap(2 ether, 0, sig);
        vm.expectRevert(); // nonce moved on
        _swap(2 ether, 0, sig);
        bytes memory sigFor2 = _cosign(2 ether, 1); // build first: expectRevert binds to the next external call
        vm.expectRevert(); // signed for 2, not 3
        _swap(3 ether, 0, sigFor2);
    }

    function test_agentCannotForgeCosign() public {
        (, uint256 agentPk) = makeAddrAndKey("agent-key");
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = hook.cosignDigest(address(vault), hookedKey.toId(), 2 ether, 0, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentPk, digest);
        vm.expectRevert(); // BadCosign
        _swap(2 ether, 0, abi.encode(deadline, abi.encodePacked(r, s, v)));
    }
}
