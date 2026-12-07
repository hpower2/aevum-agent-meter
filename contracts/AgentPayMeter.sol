// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title AgentPayMeter
 * @notice On-chain tUSD8 AI Agent Pay-Per-Call Escrow, Spending-Cap & Receipt Meter
 *         built natively for QDay Aevum Testnet (Chain ID 44005).
 * @dev Users deposit tUSD8 into per-agent budget vaults with strict maxPerCall and
 *      rolling 24h dailyCap guardrails. Authorized AI agents settle metered micro-payments
 *      directly to API/tool providers with replay-protected, verifiable on-chain receipts.
 */
contract AgentPayMeter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant DAILY_WINDOW = 1 days;

    IERC20 public immutable token;

    uint256 public nextVaultId = 1;
    uint256 public nextReceiptId = 1;

    struct Vault {
        uint256 vaultId;
        address owner;
        address agent;
        uint256 balance;
        uint256 maxPerCall;
        uint256 dailyCap;
        uint256 spentToday;
        uint256 windowStart;
        uint256 totalSpent;
        uint256 callCount;
        bool active;
    }

    struct Receipt {
        uint256 receiptId;
        uint256 vaultId;
        address owner;
        address agent;
        address provider;
        uint256 amount;
        bytes32 serviceId;
        bytes32 requestHash;
        uint256 timestamp;
    }

    mapping(uint256 => Vault) private _vaults;
    mapping(uint256 => Receipt) private _receipts;
    mapping(bytes32 => bool) public usedRequestHash;
    mapping(bytes32 => uint256) public receiptIdByRequestHash;

    mapping(address => uint256[]) private _ownerVaultIds;
    mapping(address => uint256[]) private _agentVaultIds;
    mapping(uint256 => uint256[]) private _vaultReceiptIds;

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

    event VaultCreated(
        uint256 indexed vaultId,
        address indexed owner,
        address indexed agent,
        uint256 maxPerCall,
        uint256 dailyCap,
        uint256 initialDeposit
    );

    event VaultDeposited(
        uint256 indexed vaultId,
        address indexed owner,
        uint256 amount,
        uint256 newBalance
    );

    event PolicyUpdated(
        uint256 indexed vaultId,
        address indexed newAgent,
        uint256 maxPerCall,
        uint256 dailyCap
    );

    event AgentRevoked(
        uint256 indexed vaultId,
        address indexed owner,
        address indexed previousAgent
    );

    event UnusedRefunded(
        uint256 indexed vaultId,
        address indexed owner,
        uint256 amount,
        uint256 remainingBalance
    );

    event ReceiptIssued(
        uint256 indexed receiptId,
        uint256 indexed vaultId,
        address indexed provider,
        address owner,
        address agent,
        uint256 amount,
        bytes32 serviceId,
        bytes32 requestHash,
        uint256 timestamp
    );

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------

    error ZeroAddress();
    error ZeroAmount();
    error InvalidCaps();
    error VaultNotFound(uint256 vaultId);
    error NotVaultOwner(uint256 vaultId, address caller);
    error NotAuthorizedAgent(uint256 vaultId, address caller);
    error VaultNotActive(uint256 vaultId);
    error EmptyRequestHash();
    error RequestAlreadyPaid(bytes32 requestHash);
    error ExceedsMaxPerCall(uint256 amount, uint256 maxPerCall);
    error ExceedsDailyCap(uint256 requestedTotal, uint256 dailyCap);
    error InsufficientVaultBalance(uint256 amount, uint256 balance);
    error ReceiptNotFound(uint256 receiptId);

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    constructor(address tokenAddress) {
        if (tokenAddress == address(0)) revert ZeroAddress();
        token = IERC20(tokenAddress);
    }

    // -------------------------------------------------------------------------
    // Vault Lifecycle (Owner)
    // -------------------------------------------------------------------------

    /**
     * @notice Create a new per-agent budget vault and optionally fund it with tUSD8.
     */
    function createVault(
        address agent,
        uint256 maxPerCall,
        uint256 dailyCap,
        uint256 initialDeposit
    ) external nonReentrant returns (uint256 vaultId) {
        if (agent == address(0)) revert ZeroAddress();
        if (maxPerCall == 0 || dailyCap == 0 || maxPerCall > dailyCap) revert InvalidCaps();

        vaultId = nextVaultId++;

        _vaults[vaultId] = Vault({
            vaultId: vaultId,
            owner: msg.sender,
            agent: agent,
            balance: initialDeposit,
            maxPerCall: maxPerCall,
            dailyCap: dailyCap,
            spentToday: 0,
            windowStart: block.timestamp,
            totalSpent: 0,
            callCount: 0,
            active: true
        });

        _ownerVaultIds[msg.sender].push(vaultId);
        _agentVaultIds[agent].push(vaultId);

        if (initialDeposit > 0) {
            token.safeTransferFrom(msg.sender, address(this), initialDeposit);
        }

        emit VaultCreated(vaultId, msg.sender, agent, maxPerCall, dailyCap, initialDeposit);
    }

    /**
     * @notice Deposit additional tUSD8 into an existing vault owned by caller.
     */
    function deposit(uint256 vaultId, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Vault storage vault = _requireOwner(vaultId);

        vault.balance += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);

        emit VaultDeposited(vaultId, msg.sender, amount, vault.balance);
    }

    /**
     * @notice Update authorized agent and spending caps (re-activates vault if previously revoked).
     */
    function updatePolicy(
        uint256 vaultId,
        address newAgent,
        uint256 maxPerCall,
        uint256 dailyCap
    ) external {
        if (newAgent == address(0)) revert ZeroAddress();
        if (maxPerCall == 0 || dailyCap == 0 || maxPerCall > dailyCap) revert InvalidCaps();

        Vault storage vault = _requireOwner(vaultId);
        if (newAgent != vault.agent) {
            _agentVaultIds[newAgent].push(vaultId);
        }

        vault.agent = newAgent;
        vault.maxPerCall = maxPerCall;
        vault.dailyCap = dailyCap;
        vault.active = true;

        emit PolicyUpdated(vaultId, newAgent, maxPerCall, dailyCap);
    }

    /**
     * @notice Immediately revoke agent spending authority on a vault.
     */
    function revokeAgent(uint256 vaultId) external {
        Vault storage vault = _requireOwner(vaultId);
        address previousAgent = vault.agent;
        vault.active = false;
        vault.agent = address(0);

        emit AgentRevoked(vaultId, msg.sender, previousAgent);
    }

    /**
     * @notice Withdraw all unspent tUSD8 from a vault back to the vault owner.
     */
    function refundUnused(uint256 vaultId) external nonReentrant returns (uint256 refunded) {
        Vault storage vault = _requireOwner(vaultId);
        refunded = vault.balance;
        if (refunded == 0) revert ZeroAmount();

        vault.balance = 0;
        token.safeTransfer(msg.sender, refunded);

        emit UnusedRefunded(vaultId, msg.sender, refunded, 0);
    }

    /**
     * @notice Withdraw a specific amount of unspent tUSD8 from a vault back to the owner.
     */
    function withdrawPartial(uint256 vaultId, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Vault storage vault = _requireOwner(vaultId);
        if (amount > vault.balance) revert InsufficientVaultBalance(amount, vault.balance);

        vault.balance -= amount;
        token.safeTransfer(msg.sender, amount);

        emit UnusedRefunded(vaultId, msg.sender, amount, vault.balance);
    }

    // -------------------------------------------------------------------------
    // Metered Micro-Payment Settlement (Authorized Agent)
    // -------------------------------------------------------------------------

    /**
     * @notice Settle a metered micro-payment from the vault to an API/tool provider
     *         and issue a cryptographic, replay-protected on-chain receipt.
     * @param vaultId     Budget vault ID.
     * @param provider    Recipient API/tool provider address.
     * @param amount      Payment amount in tUSD8 base units (6 decimals).
     * @param serviceId   Service/tool identifier hash (e.g. keccak256("llm.summarize.v1")).
     * @param requestHash Unique request commitment hash for replay protection & audit trail.
     */
    function payForService(
        uint256 vaultId,
        address provider,
        uint256 amount,
        bytes32 serviceId,
        bytes32 requestHash
    ) external nonReentrant returns (uint256 receiptId) {
        Vault storage vault = _vaults[vaultId];
        if (vault.owner == address(0)) revert VaultNotFound(vaultId);
        if (!vault.active) revert VaultNotActive(vaultId);
        if (msg.sender != vault.agent) revert NotAuthorizedAgent(vaultId, msg.sender);
        if (provider == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (requestHash == bytes32(0)) revert EmptyRequestHash();
        if (usedRequestHash[requestHash]) revert RequestAlreadyPaid(requestHash);
        if (amount > vault.maxPerCall) revert ExceedsMaxPerCall(amount, vault.maxPerCall);

        // Reset rolling 24-hour spending window when elapsed
        if (block.timestamp >= vault.windowStart + DAILY_WINDOW) {
            vault.spentToday = 0;
            vault.windowStart = block.timestamp;
        }

        uint256 projectedDaily = vault.spentToday + amount;
        if (projectedDaily > vault.dailyCap) revert ExceedsDailyCap(projectedDaily, vault.dailyCap);
        if (amount > vault.balance) revert InsufficientVaultBalance(amount, vault.balance);

        // Effects
        usedRequestHash[requestHash] = true;
        vault.balance -= amount;
        vault.spentToday = projectedDaily;
        vault.totalSpent += amount;
        vault.callCount += 1;

        receiptId = nextReceiptId++;
        _receipts[receiptId] = Receipt({
            receiptId: receiptId,
            vaultId: vaultId,
            owner: vault.owner,
            agent: msg.sender,
            provider: provider,
            amount: amount,
            serviceId: serviceId,
            requestHash: requestHash,
            timestamp: block.timestamp
        });
        receiptIdByRequestHash[requestHash] = receiptId;
        _vaultReceiptIds[vaultId].push(receiptId);

        emit ReceiptIssued(
            receiptId,
            vaultId,
            provider,
            vault.owner,
            msg.sender,
            amount,
            serviceId,
            requestHash,
            block.timestamp
        );

        // Interaction
        token.safeTransfer(provider, amount);
    }

    // -------------------------------------------------------------------------
    // View Helpers
    // -------------------------------------------------------------------------

    function getVault(uint256 vaultId) external view returns (Vault memory) {
        Vault memory vault = _vaults[vaultId];
        if (vault.owner == address(0)) revert VaultNotFound(vaultId);
        return vault;
    }

    function getRemainingDailyBudget(uint256 vaultId) external view returns (uint256) {
        Vault memory vault = _vaults[vaultId];
        if (vault.owner == address(0)) revert VaultNotFound(vaultId);
        if (!vault.active) return 0;

        uint256 spent = block.timestamp >= vault.windowStart + DAILY_WINDOW ? 0 : vault.spentToday;
        uint256 dailyRemaining = vault.dailyCap > spent ? vault.dailyCap - spent : 0;
        return dailyRemaining < vault.balance ? dailyRemaining : vault.balance;
    }

    function getReceipt(uint256 receiptId) external view returns (Receipt memory) {
        Receipt memory receipt = _receipts[receiptId];
        if (receipt.receiptId == 0) revert ReceiptNotFound(receiptId);
        return receipt;
    }

    function getReceiptByRequestHash(bytes32 requestHash) external view returns (Receipt memory) {
        uint256 receiptId = receiptIdByRequestHash[requestHash];
        if (receiptId == 0) revert ReceiptNotFound(0);
        return _receipts[receiptId];
    }

    function getVaultReceiptIds(uint256 vaultId) external view returns (uint256[] memory) {
        return _vaultReceiptIds[vaultId];
    }

    function getOwnerVaultIds(address owner) external view returns (uint256[] memory) {
        return _ownerVaultIds[owner];
    }

    function getAgentVaultIds(address agent) external view returns (uint256[] memory) {
        return _agentVaultIds[agent];
    }

    // -------------------------------------------------------------------------
    // Internal
    // -------------------------------------------------------------------------

    function _requireOwner(uint256 vaultId) internal view returns (Vault storage vault) {
        vault = _vaults[vaultId];
        if (vault.owner == address(0)) revert VaultNotFound(vaultId);
        if (vault.owner != msg.sender) revert NotVaultOwner(vaultId, msg.sender);
    }
}
