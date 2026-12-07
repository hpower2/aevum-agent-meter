const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const TUSD8_QDAY_TESTNET = "0x456569838f1d43009A91ebA4263147Afd7233483";
const EXPLORER_BASE = "https://explorer-test.qday.info";

function ts() {
  return new Date().toISOString().slice(11, 19);
}

function log(msg) {
  console.log(`[${ts()}] ${msg}`);
}

async function main() {
  const tokenAddress = process.env.TUSD8_ADDRESS || TUSD8_QDAY_TESTNET;
  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error(
      "No deployer account configured. Set DEPLOYER_PRIVATE_KEY in .env (with tQDAY from the QDay faucet)."
    );
  }

  const net = await ethers.provider.getNetwork();
  const balance = await ethers.provider.getBalance(deployer.address);

  log(`Network: ${network.name} (chainId=${net.chainId})`);
  log(`Deployer: ${deployer.address}`);
  log(`Deployer native balance: ${ethers.formatEther(balance)} tQDAY`);
  log(`Target tUSD8 token: ${tokenAddress}`);

  if (balance === 0n && net.chainId === 44005n) {
    throw new Error(
      "Deployer balance is 0 tQDAY. Claim testnet tQDAY from the QDay faucet first, then re-run `npm run deploy:qday`."
    );
  }

  log("Deploying AgentPayMeter...");
  const AgentPayMeter = await ethers.getContractFactory("AgentPayMeter");
  const meter = await AgentPayMeter.deploy(tokenAddress);
  const deployTx = meter.deploymentTransaction();
  log(`Deployment tx submitted: ${deployTx.hash}`);

  await meter.waitForDeployment();
  const address = await meter.getAddress();
  log(`AgentPayMeter deployed at: ${address}`);
  log(`Explorer contract: ${EXPLORER_BASE}/address/${address}`);
  log(`Explorer tx:       ${EXPLORER_BASE}/tx/${deployTx.hash}`);

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const artifact = {
    network: network.name,
    chainId: Number(net.chainId),
    contract: "AgentPayMeter",
    address,
    token: tokenAddress,
    deployer: deployer.address,
    txHash: deployTx.hash,
    explorerContractUrl: `${EXPLORER_BASE}/address/${address}`,
    explorerTxUrl: `${EXPLORER_BASE}/tx/${deployTx.hash}`,
    deployedAt: new Date().toISOString(),
  };
  const outPath = path.join(outDir, `qday-${net.chainId}.json`);
  fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2) + "\n", "utf8");
  log(`Saved deployment manifest to ${outPath}`);
}

main().catch((err) => {
  console.error(`[${ts()}] ERROR:`, err.message || err);
  process.exit(1);
});
