import supabaseAdmin from "../../lib/supabaseAdmin";
import { serializeDonation } from "../../lib/campaignSerializers";
import { getCampaignDonations } from "../../lib/campaignDonations";

export default async function handler(req, res) {
  if (req.method === "GET") {
    return handleGet(req, res);
  }

  if (req.method === "POST") {
    return handlePost(req, res);
  }

  res.setHeader("Allow", "GET, POST");
  res.status(405).json({ error: "Method not allowed" });
}

async function handleGet(req, res) {
  try {
    const campaignAddress = String(req.query.campaignAddress || "").trim();
    if (!campaignAddress) {
      res.status(400).json({ error: "campaignAddress is required." });
      return;
    }

    const donations = await getCampaignDonations(campaignAddress);
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.status(200).json({ donations });
  } catch (error) {
    console.error("Donation fetch error:", error);
    res.status(500).json({ error: error.message || "Could not fetch donations." });
  }
}

async function handlePost(req, res) {
  try {
    if (!supabaseAdmin) {
      res.status(500).json({
        error: "Supabase is not configured. Set SUPABASE_SERVICE_ROLE_KEY in .env.",
      });
      return;
    }

    const {
      campaignAddress,
      donorAddress,
      donorName,
      amountWei,
      message,
      transactionHash,
      source,
    } = req.body || {};

    if (!campaignAddress || !donorAddress || !amountWei) {
      res.status(400).json({
        error: "campaignAddress, donorAddress, and amountWei are required.",
      });
      return;
    }

    const normalizedTransactionHash = transactionHash
      ? String(transactionHash).trim().toLowerCase()
      : null;

    if (normalizedTransactionHash) {
      const { data: existing, error: existingError } = await supabaseAdmin
        .from("campaign_donations")
        .select("*")
        .ilike("transaction_hash", normalizedTransactionHash)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (existingError && existingError.code !== "PGRST116") throw existingError;
      if (existing) {
        res.status(200).json({ donation: serializeDonation(existing) });
        return;
      }
    }

    const { data, error } = await supabaseAdmin
      .from("campaign_donations")
      .insert({
        campaign_address: String(campaignAddress).trim(),
        donor_address: String(donorAddress).trim(),
        donor_name: donorName || null,
        amount_wei: String(amountWei),
        message: message || null,
        transaction_hash: normalizedTransactionHash,
        source: source || "blockchain",
      })
      .select()
      .single();

    if (error) throw error;

    res.status(200).json({ donation: serializeDonation(data) });
  } catch (error) {
    console.error("Donation save error:", error);
    res.status(500).json({ error: error.message || "Donation could not be saved." });
  }
}
