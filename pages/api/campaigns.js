import { loadHomeCampaigns } from "../../lib/campaignSummaries";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  try {
    const campaigns = await loadHomeCampaigns();
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.status(200).json({ campaigns });
  } catch (error) {
    console.error("Campaign summary load error:", error);
    res.status(500).json({
      error: error.message || "Campaign details could not be loaded right now.",
    });
  }
}
