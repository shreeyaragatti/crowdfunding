import Web3 from "web3";
import CampaignFactoryArtifact from "../smart-contract/build/CampaignFactory.json";
import CampaignArtifact from "../smart-contract/build/Campaign.json";
import chainConfig from "./blockchainConfig";
import supabaseAdmin from "./supabaseAdmin";
import { PUBLIC_CAMPAIGN_STATUSES } from "./publishedCampaigns";

const FACTORY_ABI = JSON.parse(CampaignFactoryArtifact.interface);
const CAMPAIGN_ABI = JSON.parse(CampaignArtifact.interface);

export function createReadOnlyWeb3() {
  if (!chainConfig.rpcUrl) {
    throw new Error("NEXT_PUBLIC_RPC_URL is not configured.");
  }
  return new Web3(new Web3.providers.HttpProvider(chainConfig.rpcUrl));
}

export async function getCampaignSummary(address, web3Instance) {
  const web3 = web3Instance || createReadOnlyWeb3();
  const campaign = new web3.eth.Contract(CAMPAIGN_ABI, address);
  const summary = await campaign.methods.getSummary().call();

  return {
    address,
    minimumContribution: String(summary[0]),
    balance: String(summary[1]),
    requestsCount: String(summary[2]),
    approversCount: String(summary[3]),
    manager: summary[4],
    name: summary[5] || "",
    description: summary[6] || "",
    imageUrl: summary[7] || "",
    target: String(summary[8]),
  };
}

export async function loadCampaignSummaries() {
  if (!chainConfig.factoryAddress) {
    throw new Error("NEXT_PUBLIC_FACTORY_ADDRESS is not configured.");
  }

  const web3 = createReadOnlyWeb3();
  const factory = new web3.eth.Contract(FACTORY_ABI, chainConfig.factoryAddress);
  const addresses = await factory.methods.getDeployedCampaigns().call();

  return Promise.all(
    addresses.map((address) => getCampaignSummary(address, web3))
  );
}

const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

export async function loadHomeCampaigns() {
  if (!chainConfig.factoryAddress) {
    throw new Error("NEXT_PUBLIC_FACTORY_ADDRESS is not configured.");
  }

  const web3 = createReadOnlyWeb3();
  const factory = new web3.eth.Contract(FACTORY_ABI, chainConfig.factoryAddress);
  const factoryAddresses = await factory.methods.getDeployedCampaigns().call();

  const addresses = new Map();
  factoryAddresses.forEach((address) => {
    if (ADDRESS_PATTERN.test(address)) {
      addresses.set(address.toLowerCase(), address);
    }
  });

  let approvedMetadata = [];
  let campaignStatuses = new Map();
  let proofCounts = new Map();
  if (supabaseAdmin) {
    const [metadataResult, proofsResult] = await Promise.all([
      supabaseAdmin
        .from("campaign_metadata")
        .select("*")
        .in("status", PUBLIC_CAMPAIGN_STATUSES)
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("campaign_proofs").select("campaign_address"),
    ]);

    if (!metadataResult.error && metadataResult.data) {
      metadataResult.data.forEach((row) => {
        const address = String(row.contract_address || "").trim();
        const isValidAddress = ADDRESS_PATTERN.test(address);

        if (row.status === "approved") {
          approvedMetadata.push(row);
        }

        if (row.status === "published" && isValidAddress) {
          addresses.set(address.toLowerCase(), address);
        }

        if (isValidAddress) {
          campaignStatuses.set(address.toLowerCase(), row.status);
        }
      });
    }

    if (!proofsResult.error && proofsResult.data) {
      proofCounts = proofsResult.data.reduce((counts, row) => {
        const key = String(row.campaign_address || "").toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
        return counts;
      }, new Map());
    }
  }

  const chainCampaigns = (
    await Promise.all(
      Array.from(addresses.values()).map(async (address) => {
        try {
          const summary = await getCampaignSummary(address, web3);
          return {
            ...summary,
            status: campaignStatuses.get(address.toLowerCase()) || "published",
            proofCount: proofCounts.get(address.toLowerCase()) || 0,
          };
        } catch (error) {
          console.error(
            `Skipping campaign ${address} while loading home campaigns:`,
            error.message
          );
          return null;
        }
      })
    )
  ).filter(Boolean);

  const representedAddresses = new Set(
    chainCampaigns.map((campaign) =>
      String(campaign.address || "").toLowerCase()
    )
  );

  // Admin-approved campaigns should be visible on the home page even before
  // their creator completes the on-chain publication step.
  const metadataCampaigns = approvedMetadata
    .filter((row) => {
      const address = String(row.contract_address || "").trim();
      const key = (
        ADDRESS_PATTERN.test(address) ? address : row.id || ""
      ).toLowerCase();
      return key && !representedAddresses.has(key);
    })
    .map((row) => {
      const address = String(row.contract_address || "").trim();
      const id = ADDRESS_PATTERN.test(address) ? address : row.id;
      return {
        address: id,
        minimumContribution: String(row.minimum_contribution_wei || "0"),
        balance: "0",
        requestsCount: "0",
        approversCount: "0",
        manager: row.creator_address || row.creator_id || "",
        name: row.name || "Untitled campaign",
        description: row.description || "",
        imageUrl: row.image_url || "",
        target: String(row.target_wei || "0"),
        proofCount: proofCounts.get(String(id || "").toLowerCase()) || 0,
        status: "approved",
      };
    });

  return [...metadataCampaigns, ...chainCampaigns];
}
