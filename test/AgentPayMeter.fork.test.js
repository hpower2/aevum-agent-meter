const { expect } = require("chai");
const { ethers, network } = require("hardhat");

const TUSD8_ADDRESS = "0x456569838f1d43009A91ebA4263147Afd7233483";
const ERC20_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function transfer(address, uint256) returns (bool)",
];

const usd = (n) => BigInt(Math.round(n * 1_000_000));

/**
 * Finds the ERC20 balances mapping storage slot for an arbitrary token on a fork
 * by probing candidate slots [0..30] with hardhat_setStorageAt.
 */
async function findBalanceSlot(tokenAddress, holderAddress) {
  const token = new ethers.Contract(tokenAddress, ERC20_ABI, ethers.provider);
  const probeAmount = 123_456_789n;
  const encodedVal = ethers.zeroPadValue(ethers.toBeHex(probeAmount), 32);

  for (let slot = 0; slot <= 30; slot++) {
    const key = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [holderAddress, slot])
    );
    const original = await ethers.provider.getStorage(tokenAddress, key);
    await network.provider.send("hardhat_setStorageAt", [tokenAddress, key, encodedVal]);
    const bal = await token.balanceOf(holderAddress);
    await network.provider.send("hardhat_setStorageAt", [tokenAddress, key, original]);
    if (bal === probeAmount) {
      return slot;
    }
  }
  return -1;
}

describe("AgentPayMeter (Live QDay Aevum Testnet Fork)", function () {
  before(function () {
    if (process.env.FORK_QDAY !== "1") {
      this.skip();
    }
  });

  it("connects to live QDay Aevum Testnet fork (chainId 44005) and verifies tUSD8", async function () {
    const net = await ethers.provider.getNetwork();
    expect(net.chainId).to.equal(44005n);

    const tusd8 = new ethers.Contract(TUSD8_ADDRESS, ERC20_ABI, ethers.provider);
    expect(await tusd8.symbol()).to.equal("tUSD8");
    expect(await tusd8.decimals()).to.equal(6n);
    expect(await tusd8.totalSupply()).to.be.greaterThan(0n);
  });

  it("executes full createVault -> payForService -> getReceipt -> refundUnused using live tUSD8 bytecode", async function () {
    const [owner, agent, provider] = await ethers.getSigners();
    const tusd8 = new ethers.Contract(TUSD8_ADDRESS, ERC20_ABI, owner);

    const balanceSlot = await findBalanceSlot(TUSD8_ADDRESS, owner.address);
    expect(balanceSlot).to.be.greaterThanOrEqual(0);

    // Seed owner with 100 tUSD8 on the local fork
    const storageKey = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [owner.address, balanceSlot])
    );
    await network.provider.send("hardhat_setStorageAt", [
      TUSD8_ADDRESS,
      storageKey,
      ethers.zeroPadValue(ethers.toBeHex(usd(100)), 32),
    ]);
    expect(await tusd8.balanceOf(owner.address)).to.equal(usd(100));

    // Deploy AgentPayMeter targeting the real QDay tUSD8 contract
    const AgentPayMeter = await ethers.getContractFactory("AgentPayMeter");
    const meter = await AgentPayMeter.deploy(TUSD8_ADDRESS);
    await meter.waitForDeployment();

    // Approve and create vault with 25 tUSD8
    await tusd8.connect(owner).approve(await meter.getAddress(), usd(25));
    await meter.connect(owner).createVault(agent.address, usd(2.0), usd(10.0), usd(25));

    expect(await tusd8.balanceOf(await meter.getAddress())).to.equal(usd(25));

    // Agent pays 1.25 tUSD8 to an AI API provider
    const providerBefore = await tusd8.balanceOf(provider.address);
    const serviceId = ethers.keccak256(ethers.toUtf8Bytes("aevum.agent.rag-query.v1"));
    const requestHash = ethers.keccak256(ethers.toUtf8Bytes("qday-fork-req-001"));

    await meter.connect(agent).payForService(1n, provider.address, usd(1.25), serviceId, requestHash);

    expect(await tusd8.balanceOf(provider.address)).to.equal(providerBefore + usd(1.25));

    const receipt = await meter.getReceipt(1n);
    expect(receipt.provider).to.equal(provider.address);
    expect(receipt.amount).to.equal(usd(1.25));
    expect(receipt.requestHash).to.equal(requestHash);

    // Owner revokes agent and reclaims remaining 23.75 tUSD8
    await meter.connect(owner).revokeAgent(1n);
    await meter.connect(owner).refundUnused(1n);

    expect(await tusd8.balanceOf(owner.address)).to.equal(usd(98.75));
    expect(await tusd8.balanceOf(await meter.getAddress())).to.equal(0n);
  });
});
