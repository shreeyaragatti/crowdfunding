import { ethers } from "ethers";
import supabaseAdmin from "../../lib/supabaseAdmin";
import { getAuthContext } from "../../lib/authServer";
import {
  createCampaignContract,
  getPlatformRelayerWallet,
  sanitizeTransactionError,
} from "../../lib/platformRelayer";

export const config = {
  maxDuration: 60,
};

const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const ALLOWED_ACTIONS = ["create", "approve", "reject", "finalize"];

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  const context = await getAuthContext(req);
  if (context.error) {
    res.status(context.status).json({ error: context.error });
    return;
  }

  const { campaignAddress, action, index, description, valueWei, recipient } =
    req.body || {};

  if (!ADDRESS_PATTERN.test(String(campaignAddress || ""))) {
    res.status(400).json({ error: "A valid campaign address is required." });
    return;
  }
  if (!ALLOWED_ACTIONS.includes(action)) {
    res.status(400).json({ error: "Unsupported withdrawal action." });
    return;
  }

  const { data: campaign, error: campaignError } = await supabaseAdmin
    .from("campaign_metadata")
    .select("*")
    .ilike("contract_address", String(campaignAddress))
    .eq("status", "published")
    .maybeSingle();
  if (campaignError) {
    res.status(500).json({ error: campaignError.message });
    return;
  }
  if (!campaign) {
    res.status(404).json({ error: "Published campaign not found." });
    return;
  }

  const isAdmin = context.profile.role === "admin";
  const isOwner = campaign.creator_id === context.profile.id;

  if (action === "create" && !isOwner) {
    res.status(403).json({ error: "Only the campaign creator can create withdrawal requests." });
    return;
  }
  if ((action === "approve" || action === "reject") && !isAdmin) {
    res.status(403).json({ error: "Only the platform admin can approve or reject withdrawal requests." });
    return;
  }
  if (action === "finalize" && !isOwner && !isAdmin) {
    res.status(403).json({ error: "Only the campaign creator can withdraw approved funds." });
    return;
  }

  try {
    const wallet = getPlatformRelayerWallet();
    const contract = createCampaignContract(campaign.contract_address, wallet);
    const [manager, platformAdmin] = await Promise.all([
      contract.manager(),
      contract.platformAdmin(),
    ]);

    if (String(manager).toLowerCase() !== wallet.address.toLowerCase()) {
      res.status(409).json({
        error: "This campaign uses a creator-controlled wallet. Connect that wallet to manage withdrawals.",
      });
      return;
    }
    if (
      (action === "approve" || action === "reject") &&
      String(platformAdmin).toLowerCase() !== wallet.address.toLowerCase()
    ) {
      res.status(409).json({
        error: "The platform admin wallet for this campaign is not the configured relayer.",
      });
      return;
    }

    let transaction;
    if (action === "create") {
      const cleanDescription = String(description || "").trim();
      if (!cleanDescription) {
        res.status(400).json({ error: "Describe how the funds will be used." });
        return;
      }
      const amountWei = String(valueWei || "").trim();
      if (!/^[1-9][0-9]*$/.test(amountWei)) {
        res.status(400).json({ error: "Enter a valid withdrawal amount greater than zero." });
        return;
      }
      if (!ADDRESS_PATTERN.test(String(recipient || ""))) {
        res.status(400).json({ error: "Enter a valid recipient Ethereum address." });
        return;
      }
      const balance = await wallet.provider.getBalance(campaign.contract_address);
      if (ethers.BigNumber.from(amountWei).gt(balance)) {
        res.status(400).json({ error: "The withdrawal amount cannot exceed the campaign balance." });
        return;
      }
      transaction = await contract.createRequest(
        cleanDescription,
        amountWei,
        String(recipient)
      );
    } else {
      const requestIndex = Number(index);
      if (!Number.isInteger(requestIndex) || requestIndex < 0) {
        res.status(400).json({ error: "A valid withdrawal request index is required." });
        return;
      }
      if (action === "approve") {
        transaction = await contract.approveRequestAsAdmin(requestIndex);
      } else if (action === "reject") {
        transaction = await contract.rejectRequestAsAdmin(requestIndex);
      } else {
        transaction = await contract.finalizeRequest(requestIndex);
      }
    }

    const receipt = await transaction.wait(1);
    res.status(200).json({ transactionHash: receipt.transactionHash });
  } catch (transactionError) {
    const message = sanitizeTransactionError(transactionError);
    console.error("Platform withdrawal action failed:", message);
    res.status(400).json({ error: message });
  }
}
