import { ethers } from "ethers";
import CampaignFactoryArtifact from "../smart-contract/build/CampaignFactory.json";
import CampaignArtifact from "../smart-contract/build/Campaign.json";

const FACTORY_ABI = JSON.parse(CampaignFactoryArtifact.interface);
const CAMPAIGN_ABI = JSON.parse(CampaignArtifact.interface);
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

export function sanitizeTransactionError(error) {
  const reason =
    error?.reason ||
    error?.error?.reason ||
    error?.error?.message ||
    error?.message ||
    "Transaction failed.";
  return String(reason)
    .replace(/https?:\/\/\S+/g, "[rpc]")
    .replace(/^execution reverted:?\s*/i, "")
    .slice(0, 300);
}

export function getPlatformProvider() {
  const rpcUrl = process.env.SEPOLIA_RPC_URL || process.env.NEXT_PUBLIC_RPC_URL || "";
  if (!rpcUrl) {
    throw new Error("Sepolia RPC URL is not configured on the server.");
  }
  return new ethers.providers.JsonRpcProvider(rpcUrl);
}

export function getPlatformRelayerAddress() {
  try {
    const rawKey = process.env.DEPLOYER_PRIVATE_KEY || "";
    if (!rawKey) return null;
    const normalizedKey = rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`;
    return new ethers.Wallet(normalizedKey).address;
  } catch (error) {
    return null;
  }
}

export function getPlatformRelayerWallet() {
  const rawKey = process.env.DEPLOYER_PRIVATE_KEY || "";
  if (!rawKey) {
    throw new Error("Platform publisher wallet is not configured on the server.");
  }
  const normalizedKey = rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`;
  return new ethers.Wallet(normalizedKey, getPlatformProvider());
}

export function getFactoryAddress() {
  const factoryAddress = process.env.NEXT_PUBLIC_FACTORY_ADDRESS || "";
  if (!ADDRESS_PATTERN.test(factoryAddress)) {
    throw new Error("Campaign factory address is not configured on the server.");
  }
  return factoryAddress;
}

export function createCampaignContract(address, signerOrProvider) {
  if (!ADDRESS_PATTERN.test(String(address || ""))) {
    throw new Error("Invalid campaign contract address.");
  }
  return new ethers.Contract(address, CAMPAIGN_ABI, signerOrProvider);
}

export async function publishCampaignOnChain(campaign) {
  const wallet = getPlatformRelayerWallet();
  const provider = wallet.provider;
  const factory = new ethers.Contract(getFactoryAddress(), FACTORY_ABI, wallet);
  const args = [
    String(campaign.minimum_contribution_wei),
    campaign.name || "",
    campaign.description || "",
    campaign.image_url || "",
    String(campaign.target_wei),
  ];

  // ethers v5 defaults EIP-1559 priority fees to 1.5 gwei, which is far above
  // Sepolia's current base fee and can exceed the relayer's small balance.
  // Send a legacy transaction priced relative to the current network gas price.
  const gasPrice = (await provider.getGasPrice()).mul(5);
  let gasLimit = ethers.BigNumber.from(15000000);
  try {
    const estimated = await factory.estimateGas.createCampaign(...args, {
      from: wallet.address,
      gasPrice,
    });
    gasLimit = estimated.mul(120).div(100);
  } catch (estimateError) {
    console.warn(
      "Campaign gas estimate failed, using fallback gas limit:",
      sanitizeTransactionError(estimateError)
    );
  }

  const transaction = await factory.createCampaign(...args, {
    gasPrice,
    gasLimit,
  });
  const receipt = await transaction.wait(1);

  let contractAddress = null;
  for (const log of receipt.logs || []) {
    try {
      const parsed = factory.interface.parseLog(log);
      if (parsed.name === "CampaignCreated") {
        contractAddress = parsed.args.campaign;
        break;
      }
    } catch (parseError) {
      // Ignore logs emitted by other contracts in the transaction.
    }
  }

  if (!contractAddress) {
    throw new Error(
      "Campaign was created, but its contract address could not be read from the transaction."
    );
  }

  return {
    contractAddress,
    transactionHash: receipt.transactionHash,
  };
}
