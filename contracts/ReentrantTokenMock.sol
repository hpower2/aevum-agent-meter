// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface IAgentPayMeterTarget {
    function payForService(
        uint256 vaultId,
        address provider,
        uint256 amount,
        bytes32 serviceId,
        bytes32 requestHash
    ) external returns (uint256);
}

/**
 * @title ReentrantTokenMock
 * @notice Test-only ERC-20 that attempts to re-enter AgentPayMeter.payForService during transfer.
 */
contract ReentrantTokenMock is ERC20 {
    address public attackTarget;
    uint256 public attackVaultId;
    address public attackProvider;
    uint256 public attackAmount;
    bool public armed;
    bool public reentryAttempted;
    bool public reentrySucceeded;

    constructor() ERC20("ReentrantUSD", "rUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function armAttack(
        address target,
        uint256 vaultId,
        address provider,
        uint256 amount
    ) external {
        attackTarget = target;
        attackVaultId = vaultId;
        attackProvider = provider;
        attackAmount = amount;
        armed = true;
        reentryAttempted = false;
        reentrySucceeded = false;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        bool ok = super.transfer(to, value);
        if (armed && to == attackProvider) {
            armed = false;
            reentryAttempted = true;
            try
                IAgentPayMeterTarget(attackTarget).payForService(
                    attackVaultId,
                    attackProvider,
                    attackAmount,
                    keccak256("reenter.service"),
                    keccak256("reenter.request")
                )
            {
                reentrySucceeded = true;
            } catch {
                reentrySucceeded = false;
            }
        }
        return ok;
    }
}
