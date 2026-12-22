import supabaseAdmin from "./supabaseAdmin";
import {
  getPlatformRelayerAddress,
  publishCampaignOnChain,
  sanitizeTransactionError,
} from "./platformRelayer";

const inFlightPublishes = new Map();

export async function publishApprovedCampaign(campaign, { actorId = null, actorRole = "system" } = {}) {
  if (!campaign) {
    throw new Error("Campaign not found.");
  }
  if (campaign.status === "published" && campaign.contract_address) {
    return campaign;
  }
  if (campaign.status !== "approved") {
    throw new Error("Only approved campaigns can be published on Sepolia.");
  }

  if (inFlightPublishes.has(campaign.id)) {
    return inFlightPublishes.get(campaign.id);
  }

  const publishPromise = (async () => {
    let receipt;
    try {
      receipt = await publishCampaignOnChain(campaign);
    } catch (error) {
      console.error("Platform campaign publication failed:", sanitizeTransactionError(error));
      throw new Error(`Campaign could not be published on Sepolia: ${sanitizeTransactionError(error)}`);
    }

    const now = new Date().toISOString();
    const relayerAddress = getPlatformRelayerAddress();
    const { data: updated, error: updateError } = await supabaseAdmin
      .from("campaign_metadata")
      .update({
        contract_address: receipt.contractAddress,
        transaction_hash: receipt.transactionHash,
        creator_address: campaign.creator_address || relayerAddress || null,
        status: "published",
        published_at: now,
        updated_at: now,
      })
      .eq("id", campaign.id)
      .select()
      .single();

    if (updateError || !updated) {
      throw new Error(
        updateError?.message ||
          "Campaign was deployed, but its publication could not be saved."
      );
    }

    await supabaseAdmin.from("campaign_review_events").insert({
      campaign_id: campaign.id,
      actor_id: actorId,
      actor_role: ["creator", "admin", "system"].includes(actorRole) ? actorRole : "system",
      action: "published",
      notes: `Published on Sepolia: ${receipt.transactionHash}`,
    });

    return updated;
  })();

  inFlightPublishes.set(campaign.id, publishPromise);
  try {
    return await publishPromise;
  } finally {
    inFlightPublishes.delete(campaign.id);
  }
}
