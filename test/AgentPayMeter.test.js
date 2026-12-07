const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const ONE_TUSD8 = 1_000_000n; // 6 decimals
const usd = (n) => BigInt(Math.round(n * 1_000_000));

describe("AgentPayMeter (Unit Tests)", function () {
  let token;
  let meter;
  let owner;
  let agent;
  let agent2;
  let provider;
  let stranger;

  beforeEach(async function () {
    [owner, agent, agent2, provider, stranger] = await ethers.getSigners();

    const MockTUSD8 = await ethers.getContractFactory("MockTUSD8");
    token = await MockTUSD8.deploy();
    await token.waitForDeployment();

    const AgentPayMeter = await ethers.getContractFactory("AgentPayMeter");
    meter = await AgentPayMeter.deploy(await token.getAddress());
    await meter.waitForDeployment();

    // Mint 1,000 tUSD8 to owner and approve meter
    await token.mint(owner.address, 1000n * ONE_TUSD8);
    await token.connect(owner).approve(await meter.getAddress(), ethers.MaxUint256);
  });

  describe("Deployment", function () {
    it("reverts if token address is zero", async function () {
      const AgentPayMeter = await ethers.getContractFactory("AgentPayMeter");
      await expect(AgentPayMeter.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        AgentPayMeter,
        "ZeroAddress"
      );
    });

    it("stores immutable token reference", async function () {
      expect(await meter.token()).to.equal(await token.getAddress());
    });
  });

  describe("Vault Creation & Funding", function () {
    it("creates a vault with initial deposit and indexes owner & agent", async function () {
      const maxPerCall = usd(0.5);
      const dailyCap = usd(5.0);
      const depositAmt = usd(20.0);

      await expect(meter.connect(owner).createVault(agent.address, maxPerCall, dailyCap, depositAmt))
        .to.emit(meter, "VaultCreated")
        .withArgs(1n, owner.address, agent.address, maxPerCall, dailyCap, depositAmt);

      const v = await meter.getVault(1n);
      expect(v.owner).to.equal(owner.address);
      expect(v.agent).to.equal(agent.address);
      expect(v.balance).to.equal(depositAmt);
      expect(v.maxPerCall).to.equal(maxPerCall);
      expect(v.dailyCap).to.equal(dailyCap);
      expect(v.active).to.equal(true);
      expect(v.callCount).to.equal(0n);

      expect(await token.balanceOf(await meter.getAddress())).to.equal(depositAmt);
      expect(await meter.getOwnerVaultIds(owner.address)).to.deep.equal([1n]);
      expect(await meter.getAgentVaultIds(agent.address)).to.deep.equal([1n]);
    });

    it("rejects invalid agent or invalid caps", async function () {
      await expect(
        meter.connect(owner).createVault(ethers.ZeroAddress, usd(1), usd(5), 0)
      ).to.be.revertedWithCustomError(meter, "ZeroAddress");

      await expect(
        meter.connect(owner).createVault(agent.address, 0, usd(5), 0)
      ).to.be.revertedWithCustomError(meter, "InvalidCaps");

      await expect(
        meter.connect(owner).createVault(agent.address, usd(10), usd(5), 0)
      ).to.be.revertedWithCustomError(meter, "InvalidCaps");
    });

    it("allows owner to deposit additional tUSD8 and rejects non-owner", async function () {
      await meter.connect(owner).createVault(agent.address, usd(1), usd(5), 0);

      await expect(meter.connect(owner).deposit(1n, usd(10)))
        .to.emit(meter, "VaultDeposited")
        .withArgs(1n, owner.address, usd(10), usd(10));

      await expect(
        meter.connect(stranger).deposit(1n, usd(1))
      ).to.be.revertedWithCustomError(meter, "NotVaultOwner");

      await expect(meter.connect(owner).deposit(1n, 0)).to.be.revertedWithCustomError(
        meter,
        "ZeroAmount"
      );
    });
  });

  describe("Metered Micro-Payments & Receipts", function () {
    const serviceId = ethers.keccak256(ethers.toUtf8Bytes("llm.inference.qday.v1"));

    beforeEach(async function () {
      await meter.connect(owner).createVault(agent.address, usd(1.0), usd(2.5), usd(10.0));
    });

    it("settles micro-payment to provider and issues queryable cryptographic receipt", async function () {
      const reqHash = ethers.keccak256(ethers.toUtf8Bytes("req-001"));
      const amount = usd(0.25);

      const providerBefore = await token.balanceOf(provider.address);

      const tx = await meter
        .connect(agent)
        .payForService(1n, provider.address, amount, serviceId, reqHash);
      const rcpt = await tx.wait();
      const block = await ethers.provider.getBlock(rcpt.blockNumber);

      await expect(tx)
        .to.emit(meter, "ReceiptIssued")
        .withArgs(
          1n,
          1n,
          provider.address,
          owner.address,
          agent.address,
          amount,
          serviceId,
          reqHash,
          BigInt(block.timestamp)
        );

      expect(await token.balanceOf(provider.address)).to.equal(providerBefore + amount);

      const vault = await meter.getVault(1n);
      expect(vault.balance).to.equal(usd(9.75));
      expect(vault.spentToday).to.equal(amount);
      expect(vault.totalSpent).to.equal(amount);
      expect(vault.callCount).to.equal(1n);

      const stored = await meter.getReceipt(1n);
      expect(stored.receiptId).to.equal(1n);
      expect(stored.provider).to.equal(provider.address);
      expect(stored.amount).to.equal(amount);
      expect(stored.serviceId).to.equal(serviceId);
      expect(stored.requestHash).to.equal(reqHash);

      const byHash = await meter.getReceiptByRequestHash(reqHash);
      expect(byHash.receiptId).to.equal(1n);
      expect(await meter.usedRequestHash(reqHash)).to.equal(true);
      expect(await meter.getVaultReceiptIds(1n)).to.deep.equal([1n]);
    });

    it("blocks replay of the same requestHash", async function () {
      const reqHash = ethers.keccak256(ethers.toUtf8Bytes("req-dup"));
      await meter.connect(agent).payForService(1n, provider.address, usd(0.1), serviceId, reqHash);

      await expect(
        meter.connect(agent).payForService(1n, provider.address, usd(0.1), serviceId, reqHash)
      )
        .to.be.revertedWithCustomError(meter, "RequestAlreadyPaid")
        .withArgs(reqHash);
    });

    it("enforces maxPerCall and dailyCap, and resets dailyCap after 24 hours", async function () {
      // Exceeds maxPerCall ($1.00)
      await expect(
        meter
          .connect(agent)
          .payForService(
            1n,
            provider.address,
            usd(1.01),
            serviceId,
            ethers.keccak256(ethers.toUtf8Bytes("req-big"))
          )
      ).to.be.revertedWithCustomError(meter, "ExceedsMaxPerCall");

      // Spend $1.00 + $1.00 = $2.00 (dailyCap is $2.50)
      await meter
        .connect(agent)
        .payForService(1n, provider.address, usd(1.0), serviceId, ethers.keccak256(ethers.toUtf8Bytes("req-1")));
      await meter
        .connect(agent)
        .payForService(1n, provider.address, usd(1.0), serviceId, ethers.keccak256(ethers.toUtf8Bytes("req-2")));

      expect(await meter.getRemainingDailyBudget(1n)).to.equal(usd(0.5));

      // Next $0.60 exceeds remaining $0.50 daily cap
      await expect(
        meter
          .connect(agent)
          .payForService(1n, provider.address, usd(0.6), serviceId, ethers.keccak256(ethers.toUtf8Bytes("req-3")))
      ).to.be.revertedWithCustomError(meter, "ExceedsDailyCap");

      // Advance 24 hours -> daily window resets!
      await time.increase(24 * 60 * 60 + 1);
      expect(await meter.getRemainingDailyBudget(1n)).to.equal(usd(2.5));

      // Now $0.60 succeeds cleanly
      await meter
        .connect(agent)
        .payForService(1n, provider.address, usd(0.6), serviceId, ethers.keccak256(ethers.toUtf8Bytes("req-4")));
      const vault = await meter.getVault(1n);
      expect(vault.spentToday).to.equal(usd(0.6));
      expect(vault.totalSpent).to.equal(usd(2.6));
      expect(vault.callCount).to.equal(3n);
    });

    it("enforces vault balance limit even when dailyCap is higher", async function () {
      await meter.connect(owner).createVault(agent.address, usd(5.0), usd(10.0), usd(1.0));

      await expect(
        meter
          .connect(agent)
          .payForService(2n, provider.address, usd(2.0), serviceId, ethers.keccak256(ethers.toUtf8Bytes("req-oob")))
      ).to.be.revertedWithCustomError(meter, "InsufficientVaultBalance");
    });

    it("rejects unauthorized callers, empty requestHash, and zero provider/amount", async function () {
      const reqHash = ethers.keccak256(ethers.toUtf8Bytes("req-auth"));

      await expect(
        meter.connect(stranger).payForService(1n, provider.address, usd(0.1), serviceId, reqHash)
      ).to.be.revertedWithCustomError(meter, "NotAuthorizedAgent");

      await expect(
        meter.connect(agent).payForService(1n, ethers.ZeroAddress, usd(0.1), serviceId, reqHash)
      ).to.be.revertedWithCustomError(meter, "ZeroAddress");

      await expect(
        meter.connect(agent).payForService(1n, provider.address, 0, serviceId, reqHash)
      ).to.be.revertedWithCustomError(meter, "ZeroAmount");

      await expect(
        meter.connect(agent).payForService(1n, provider.address, usd(0.1), serviceId, ethers.ZeroHash)
      ).to.be.revertedWithCustomError(meter, "EmptyRequestHash");
    });
  });

  describe("Revocation, Policy Update & Refunds", function () {
    const serviceId = ethers.keccak256(ethers.toUtf8Bytes("tool.search.v1"));

    beforeEach(async function () {
      await meter.connect(owner).createVault(agent.address, usd(1.0), usd(5.0), usd(10.0));
    });

    it("revokes agent immediately and allows owner to refundUnused()", async function () {
      await meter
        .connect(agent)
        .payForService(1n, provider.address, usd(1.0), serviceId, ethers.keccak256(ethers.toUtf8Bytes("r-1")));

      await expect(meter.connect(owner).revokeAgent(1n))
        .to.emit(meter, "AgentRevoked")
        .withArgs(1n, owner.address, agent.address);

      expect(await meter.getRemainingDailyBudget(1n)).to.equal(0n);

      await expect(
        meter
          .connect(agent)
          .payForService(1n, provider.address, usd(0.5), serviceId, ethers.keccak256(ethers.toUtf8Bytes("r-2")))
      ).to.be.revertedWithCustomError(meter, "VaultNotActive");

      const ownerBefore = await token.balanceOf(owner.address);
      await expect(meter.connect(owner).refundUnused(1n))
        .to.emit(meter, "UnusedRefunded")
        .withArgs(1n, owner.address, usd(9.0), 0n);

      expect(await token.balanceOf(owner.address)).to.equal(ownerBefore + usd(9.0));
      expect((await meter.getVault(1n)).balance).to.equal(0n);

      // Second refund reverts with ZeroAmount
      await expect(meter.connect(owner).refundUnused(1n)).to.be.revertedWithCustomError(
        meter,
        "ZeroAmount"
      );
    });

    it("supports partial withdrawal and policy rotation to a new agent", async function () {
      await meter.connect(owner).withdrawPartial(1n, usd(4.0));
      expect((await meter.getVault(1n)).balance).to.equal(usd(6.0));

      await meter.connect(owner).revokeAgent(1n);

      await expect(meter.connect(owner).updatePolicy(1n, agent2.address, usd(2.0), usd(6.0)))
        .to.emit(meter, "PolicyUpdated")
        .withArgs(1n, agent2.address, usd(2.0), usd(6.0));

      // Old agent blocked, new agent authorized
      await expect(
        meter
          .connect(agent)
          .payForService(1n, provider.address, usd(0.5), serviceId, ethers.keccak256(ethers.toUtf8Bytes("r-old")))
      ).to.be.revertedWithCustomError(meter, "NotAuthorizedAgent");

      await meter
        .connect(agent2)
        .payForService(1n, provider.address, usd(1.5), serviceId, ethers.keccak256(ethers.toUtf8Bytes("r-new")));
      expect((await meter.getVault(1n)).balance).to.equal(usd(4.5));
    });
  });

  describe("Reentrancy Protection", function () {
    it("blocks reentrancy attempts during payForService token transfer", async function () {
      const ReentrantTokenMock = await ethers.getContractFactory("ReentrantTokenMock");
      const rToken = await ReentrantTokenMock.deploy();
      await rToken.waitForDeployment();

      const AgentPayMeter = await ethers.getContractFactory("AgentPayMeter");
      const rMeter = await AgentPayMeter.deploy(await rToken.getAddress());
      await rMeter.waitForDeployment();

      await rToken.mint(owner.address, usd(100));
      await rToken.connect(owner).approve(await rMeter.getAddress(), ethers.MaxUint256);
      await rMeter.connect(owner).createVault(agent.address, usd(5), usd(20), usd(50));

      await rToken.armAttack(await rMeter.getAddress(), 1n, provider.address, usd(1));

      await rMeter
        .connect(agent)
        .payForService(
          1n,
          provider.address,
          usd(1),
          ethers.keccak256(ethers.toUtf8Bytes("reenter.test")),
          ethers.keccak256(ethers.toUtf8Bytes("reenter.init"))
        );

      expect(await rToken.reentryAttempted()).to.equal(true);
      expect(await rToken.reentrySucceeded()).to.equal(false);
      // Only the initial $1 payment settled
      expect((await rMeter.getVault(1n)).callCount).to.equal(1n);
    });
  });
});
