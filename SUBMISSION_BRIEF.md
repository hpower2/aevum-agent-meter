# DoraHacks Submission Brief — Aevum Builder Challenge #1 (QDay Network)

- **Project Name:** Aevum AgentPayMeter
- **Track:** Native AI Assistants / Agentic Microtransactions
- **Repository:** https://github.com/hpower2/aevum-agent-meter
- **Target Network:** QDay Aevum Testnet (Chain ID `44005`, RPC `https://rpc-test.qday.info`, Explorer `https://explorer-test.qday.info`)
- **Settlement Asset:** `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals)

---

## One-Liner
An on-chain `tUSD8` pay-per-call escrow, spending-cap guardrail, and cryptographic receipt meter that lets AI agents autonomously pay API and tool providers on QDay Aevum without risking uncapped wallet drain.

## Problem
AI assistants and autonomous agents increasingly call paid external APIs (LLM inference, RAG search, OCR, data oracles). Giving an agent direct access to a user's wallet is unsafe (prompt injection or loops can drain funds), while traditional credit-card billing breaks autonomous microtransactions.

## Solution
**Aevum AgentPayMeter** introduces programmable, per-agent `tUSD8` budget vaults directly on QDay Aevum:
1. **Bounded Agent Vaults:** Users deposit `tUSD8` into an escrow vault binding an authorized `agent` address with hard on-chain `maxPerCall` and rolling 24-hour `dailyCap` limits.
2. **Atomic Metered Settlement:** The agent calls `payForService(vaultId, provider, amount, serviceId, requestHash)` to pay any provider in `tUSD8` in a single transaction.
3. **Cryptographic On-Chain Receipts:** Every payment emits `ReceiptIssued` and stores an immutable, queryable `Receipt` indexed by both `receiptId` and `requestHash` (with built-in replay protection via `usedRequestHash`).
4. **Owner Sovereignty:** Owners can rotate policies (`updatePolicy`), immediately kill-switch an agent (`revokeAgent`), and withdraw unspent `tUSD8` anytime (`refundUnused` / `withdrawPartial`).

## Technical Verification
- **15 / 15 Automated Tests Passing (100%):**
  - **13 Unit Tests** (`npm run test:unit`): vault lifecycle, cap enforcement, 24h rolling window reset, replay protection, access control, revocation/refunds, and adversarial reentrancy protection (`ReentrancyGuard` + `SafeERC20`).
  - **2 Live QDay Aevum Testnet Fork Tests** (`npm run test:fork`): forks live `https://rpc-test.qday.info` (Chain ID `44005`), verifies live `tUSD8` metadata (`symbol == "tUSD8"`, `decimals == 6`), and executes full `approve -> createVault -> payForService -> getReceipt -> refundUnused` against the real deployed `tUSD8` bytecode.
- **Live RPC Verification (`npm run verify:rpc`):** Verifies live QDay Aevum Chain ID `44005`, block progression, and `tUSD8` supply directly via JSON-RPC.
- **Standalone Web Dashboard (`web/index.html`):** Zero-build ethers.js v6 UI connected live to QDay Aevum Testnet with MetaMask Chain `44005` switching, explorer links, and a built-in Local Demo Mode for instant testing.

## Deployment Status
- Ready for one-command deployment to QDay Aevum Testnet (`44005`) once a deployer key is funded with faucet `tQDAY`:
  ```bash
  DEPLOYER_PRIVATE_KEY=0x... npm run deploy:qday
  ```
