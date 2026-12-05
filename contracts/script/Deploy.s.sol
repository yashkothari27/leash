// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {LeashHook} from "../src/LeashHook.sol";
import {LeashVault} from "../src/LeashVault.sol";

/// Env: PRIVATE_KEY (owner/deployer), AGENT_ADDRESS. POOL_MANAGER overrides the built-in Uniswap v4 addresses.
/// On anvil (chain 31337) a fresh PoolManager is deployed. Base mainnet needs ALLOW_MAINNET=true:
/// the script mints demo tokens and real gas is spent.
contract Deploy is Script {
    using PoolIdLibrary for PoolKey;

    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    uint160 constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    /// Uniswap v4 PoolManager, from developers.uniswap.org/docs/protocols/v4/deployments
    function knownPoolManager(uint256 id) internal pure returns (address) {
        if (id == 11155111) return 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543; // Ethereum Sepolia
        if (id == 84532) return 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408; // Base Sepolia
        if (id == 8453) return 0x498581fF718922c3f8e6A244956aF099B2652b2b; // Base
        return address(0);
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(pk);
        address agent = vm.envAddress("AGENT_ADDRESS");

        vm.startBroadcast(pk);
        if (block.chainid == 8453) require(vm.envOr("ALLOW_MAINNET", false), "Base mainnet: set ALLOW_MAINNET=true");
        IPoolManager manager = block.chainid == 31337
            ? IPoolManager(address(new PoolManager(owner)))
            : IPoolManager(vm.envOr("POOL_MANAGER", knownPoolManager(block.chainid)));
        require(address(manager).code.length > 0, "no PoolManager at address");

        // two demo tokens, both 18 decimals, pool starts 1:1 (the daily cap sums raw input units)
        MockERC20 a = new MockERC20("Leash Demo USD", "lUSD", 18);
        MockERC20 b = new MockERC20("Leash Demo ETH", "lETH", 18);
        (MockERC20 t0, MockERC20 t1) = address(a) < address(b) ? (a, b) : (b, a);

        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG);
        (address mined, bytes32 salt) =
            HookMiner.find(CREATE2_DEPLOYER, flags, type(LeashHook).creationCode, abi.encode(address(manager)));
        LeashHook hook = new LeashHook{salt: salt}(manager);
        require(address(hook) == mined, "hook address mismatch");

        PoolKey memory key = PoolKey(
            Currency.wrap(address(t0)), Currency.wrap(address(t1)), 3000, 60, IHooks(address(hook))
        );
        manager.initialize(key, SQRT_PRICE_1_1);

        PoolModifyLiquidityTest lp = new PoolModifyLiquidityTest(manager);
        t0.mint(owner, 1_000_000e18);
        t1.mint(owner, 1_000_000e18);
        t0.approve(address(lp), type(uint256).max);
        t1.approve(address(lp), type(uint256).max);
        // deep full-range liquidity so normal trades stay well under the impact limit
        lp.modifyLiquidity(key, ModifyLiquidityParams(-887220, 887220, 100_000e18, 0), "");

        // four agents with different limits: (daily cap, co-sign above, max price impact bps)
        address[] memory vaults = new address[](4);
        uint128[4] memory caps = [uint128(50e18), 20e18, 100e18, 10e18];
        uint128[4] memory cosigns = [uint128(5e18), 2e18, 10e18, 1e18];
        uint16[4] memory impacts = [uint16(100), 50, 200, 30];
        for (uint256 i; i < 4; i++) {
            LeashVault v = new LeashVault(manager, hook, owner, agent);
            t0.mint(address(v), 100e18);
            t1.mint(address(v), 100e18);
            v.setMandate(
                LeashHook.Mandate({
                    owner: owner,
                    maxInPerDay: caps[i],
                    cosignAbove: cosigns[i],
                    expiry: uint64(block.timestamp + 30 days),
                    maxImpactBps: impacts[i],
                    active: true
                })
            );
            v.setPoolAllowed(key, true);
            vaults[i] = address(v);
        }
        LeashVault vault = LeashVault(vaults[0]);
        vm.stopBroadcast();

        string memory j = "d";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeUint(j, "fromBlock", block.number);
        vm.serializeAddress(j, "manager", address(manager));
        vm.serializeAddress(j, "hook", address(hook));
        vm.serializeAddress(j, "vault", address(vault));
        vm.serializeAddress(j, "vaults", vaults);
        vm.serializeAddress(j, "currency0", address(t0));
        vm.serializeAddress(j, "currency1", address(t1));
        vm.serializeUint(j, "fee", 3000);
        vm.serializeUint(j, "tickSpacing", 60);
        string memory out = vm.serializeBytes32(j, "poolId", PoolId.unwrap(key.toId()));
        vm.writeJson(out, "../agent/deployments.json");
        console.log("hook ", address(hook));
        for (uint256 i; i < 4; i++) console.log("vault", vaults[i]);
    }
}
