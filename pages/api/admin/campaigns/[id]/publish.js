import supabaseAdmin from "../../../../../lib/supabaseAdmin";
import { requireAdmin } from "../../../../../lib/authServer";
import { serializeCampaign } from "../../../../../lib/campaignSerializers";
import { publishApprovedCampaign } from "../../../../../lib/platformPublishing";
import { sanitizeTransactionError } from "../../../../../lib/platformRelayer";

export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  const id = req.query.id;
  const context = await requireAdmin(req);
  if (context.error) {
    res.status(context.status).json({ error: context.error });
    return;
  }

  const { data: campaign, error } = await supabaseAdmin
    .from("campaign_metadata")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error || !campaign) {
    res.status(404).json({ error: "Campaign not found." });
    return;
  }
  if (campaign.status === "published" && campaign.contract_address) {
    res.status(200).json({ campaign: serializeCampaign(campaign) });
    return;
  }
  if (campaign.status !== "approved") {
    res.status(400).json({
      error: "Only approved campaigns can be published on Sepolia.",
    });
    return;
  }

  try {
    const updated = await publishApprovedCampaign(campaign, {
      actorId: context.profile.id,
      actorRole: "admin",
    });
    res.status(200).json({ campaign: serializeCampaign(updated) });
  } catch (publishError) {
    res.status(502).json({
      error: sanitizeTransactionError(publishError),
    });
  }
}
