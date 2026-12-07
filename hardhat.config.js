require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const QDAY_RPC_URL = process.env.QDAY_RPC_URL || "https://rpc-test.qday.info";
const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY || "";
const FORK_QDAY = process.env.FORK_QDAY === "1";

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {
      chainId: FORK_QDAY ? 44005 : 31337,
      chains: {
        44005: {
          hardforkHistory: {
            shanghai: 0,
          },
        },
      },
      forking: FORK_QDAY
        ? {
            url: QDAY_RPC_URL,
            enabled: true,
          }
        : undefined,
    },
    qdayTestnet: {
      url: QDAY_RPC_URL,
      chainId: 44005,
      accounts: DEPLOYER_PRIVATE_KEY ? [DEPLOYER_PRIVATE_KEY] : [],
    },
  },
};
