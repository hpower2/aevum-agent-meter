# Aevum AgentPayMeter

**On-chain `tUSD8` AI Agent Pay-Per-Call Escrow, Spending-Cap & Cryptographic Receipt Meter** built natively for **QDay Aevum Testnet (Chain ID `44005`)** for the **DoraHacks — Aevum Builder Challenge #1** (*Native AI Assistants / Agentic Microtransactions* track).

---

## Why AgentPayMeter?

Autonomous AI agents need to pay API, RAG, inference, and data-tool providers per call — without holding an uncapped wallet private key. **AgentPayMeter** gives every AI agent a bounded, revocable `tUSD8` budget vault on QDay Aevum:

- **Per-Agent Budget Vaults (`createVault`, `deposit`)**: Users escrow `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals) with strict `maxPerCall` and rolling 24-hour `dailyCap` guardrails.
- **Metered Micro-Payments (`payForService`)**: Authorized agents settle exact per-call fees directly to any provider address, tagged with `serviceId` and a unique `requestHash`.
- **Verifiable On-Chain Receipts (`ReceiptIssued` + `getReceipt` / `getReceiptByRequestHash`)**: Every settled call emits a cryptographic receipt and persists queryable on-chain proof for API providers to gate or audit responses.
- **Safety First**: Replay protection (`usedRequestHash`), instant `revokeAgent()`, anytime `refundUnused()` / `withdrawPartial()`, OpenZeppelin `SafeERC20` + `ReentrancyGuard`, and custom errors.

---

## Architecture

```
User (Vault Owner)
  │  approve(tUSD8) + createVault(agent, maxPerCall, dailyCap, deposit)
  │  revokeAgent(vaultId) / refundUnused(vaultId)
  ▼
AgentPayMeter.sol (QDay Aevum Testnet — Chain ID 44005)
  │  • Enforces: active, msg.sender == agent, maxPerCall, rolling 24h dailyCap
  │  • Enforces: replay protection (usedRequestHash[requestHash])
  │  • Emits:    ReceiptIssued(...) & stores queryable Receipt
  ▼  SafeERC20.safeTransfer(provider, amount)
API / AI Tool Provider (receives tUSD8 + verifies receipt on-chain)
```

---

## Verified QDay Aevum Testnet Configuration

| Parameter | Value |
| --- | --- |
| Network | QDay Aevum Testnet |
| Chain ID | `44005` (`0xabe5`) |
| RPC URL | `https://rpc-test.qday.info` |
| Explorer | `https://explorer-test.qday.info` |
| `tUSD8` Stablecoin | `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals) |

---

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Verify Live QDay Aevum Testnet RPC & `tUSD8`
```bash
npm run verify:rpc
```

### 3. Run Unit Tests + Live QDay Testnet Fork Tests
```bash
# 13 local unit tests (vaults, caps, 24h reset, replay protection, revoke, refund, reentrancy)
npm run test:unit

# 2 live QDay Aevum Testnet (Chain ID 44005) fork tests against real tUSD8 bytecode
npm run test:fork
```

### 4. Deploy to QDay Aevum Testnet (`44005`)
Claim testnet `tQDAY` from the QDay faucet, configure `.env` from `.env.example`, and run:
```bash
cp .env.example .env
# Add DEPLOYER_PRIVATE_KEY=0x... in .env
npm run deploy:qday
```
This deploys `AgentPayMeter(0x456569838f1d43009A91ebA4263147Afd7233483)` to QDay Aevum Testnet, saves `deployments/qday-44005.json`, and prints verified QDay Explorer links.

### 5. Launch the Standalone Web Dashboard
```bash
npm run web
# Open http://localhost:8080
```
- Connects live to `https://rpc-test.qday.info` out of the box (live block height & `tUSD8` supply).
- Supports one-click MetaMask network add/switch for QDay Aevum Testnet (`44005`) and a built-in **Local Demo Mode** for instant walkthroughs.

---

## Project Layout

```
contracts/
  AgentPayMeter.sol       # Core tUSD8 escrow, spending-cap & receipt meter
  MockTUSD8.sol           # 6-decimal ERC-20 mock for local unit tests
  ReentrantTokenMock.sol  # Adversarial ERC-20 mock verifying ReentrancyGuard
test/
  AgentPayMeter.test.js       # 13 comprehensive unit tests
  AgentPayMeter.fork.test.js  # 2 live QDay Testnet (44005) fork tests with real tUSD8
scripts/
  deploy.js               # QDay Aevum Testnet deployment script
  verify_qday_rpc.py      # Live QDay RPC + tUSD8 metadata verifier
web/
  index.html              # Zero-build single-page dashboard (ethers.js v6)
SUBMISSION_BRIEF.md       # DoraHacks Aevum Builder Challenge #1 brief
```

---

## License

MIT
