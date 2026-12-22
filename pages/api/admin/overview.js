import supabaseAdmin from "../../../lib/supabaseAdmin";
import { requireAdmin } from "../../../lib/authServer";
import { serializeDonation } from "../../../lib/campaignSerializers";
import {
  getOnChainCampaignDonations,
  isEthereumAddress,
  mergeDonations,
  summarizeDonations,
} from "../../../lib/campaignDonations";

function serializeCampaign(row, creator, documentCount, donation) {
  return {
    id: row.id,
    creatorId: row.creator_id,
    creatorName: creator?.full_name || "",
    creatorEmail: creator?.email || "",
    creatorAddress: row.creator_address,
    name: row.name,
    description: row.description,
    imageUrl: row.image_url,
    targetWei: row.target_wei,
    minimumContributionWei: row.minimum_contribution_wei,
    transactionHash: row.transaction_hash,
    contractAddress: row.contract_address,
    status: row.status,
    category: row.category,
    beneficiaryType: row.beneficiary_type,
    beneficiaryCount: row.beneficiary_count,
    location: row.location,
    urgencyLevel: row.urgency_level,
    reviewNotes: row.review_notes,
    rejectionReason: row.rejection_reason,
    reviewedAt: row.reviewed_at,
    submittedAt: row.submitted_at,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    documentCount: documentCount || 0,
    donationTotalWei: donation ? donation.totalWei.toString() : "0",
    donorCount: donation ? donation.donorCount : 0,
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  const context = await requireAdmin(req);
  if (context.error) {
    res.status(context.status).json({ error: context.error });
    return;
  }

  const [
    { data: creators, error: creatorError },
    { data: campaigns, error: campaignError },
    { data: donations, error: donationError },
    { data: documents, error: documentError },
  ] = await Promise.all([
    supabaseAdmin.from("profiles").select("*").eq("role", "creator").order("created_at", { ascending: false }),
    supabaseAdmin.from("campaign_metadata").select("*").order("created_at", { ascending: false }),
    supabaseAdmin.from("campaign_donations").select("*").order("created_at", { ascending: false }),
    supabaseAdmin.from("campaign_supporting_documents").select("campaign_id"),
  ]);

  if (creatorError || campaignError || donationError || documentError) {
    res.status(500).json({ error: (creatorError || campaignError || donationError || documentError).message });
    return;
  }

  const creatorMap = new Map((creators || []).map((creator) => [creator.id, creator]));
  const documentCounts = {};
  for (const document of documents || []) {
    documentCounts[document.campaign_id] = (documentCounts[document.campaign_id] || 0) + 1;
  }

  const rawDonations = donations || [];
  const donationsByCampaignKey = new Map();
  for (const donation of rawDonations) {
    const key = String(donation.campaign_address || "").toLowerCase();
    if (!key) continue;
    if (!donationsByCampaignKey.has(key)) {
      donationsByCampaignKey.set(key, []);
    }
    donationsByCampaignKey.get(key).push(donation);
  }

  const onChainDonationLists = await Promise.all(
    (campaigns || []).map((campaign) =>
      isEthereumAddress(campaign.contract_address)
        ? getOnChainCampaignDonations(campaign.contract_address)
        : Promise.resolve([])
    )
  );

  const mergedDonationsByCampaignId = new Map();
  const serializedDonations = [];
  const claimedDonationKeys = new Set();

  (campaigns || []).forEach((campaign, index) => {
    const contractKey = String(campaign.contract_address || "").toLowerCase();
    const idKey = String(campaign.id || "").toLowerCase();
    const supabaseRows = [];
    if (contractKey) {
      claimedDonationKeys.add(contractKey);
      supabaseRows.push(...(donationsByCampaignKey.get(contractKey) || []));
    }
    if (idKey && idKey !== contractKey) {
      claimedDonationKeys.add(idKey);
      supabaseRows.push(...(donationsByCampaignKey.get(idKey) || []));
    }

    const merged = mergeDonations(
      supabaseRows.map(serializeDonation),
      onChainDonationLists[index] || []
    );
    mergedDonationsByCampaignId.set(campaign.id, merged);

    for (const donation of merged) {
      serializedDonations.push({
        id: donation.id,
        campaignId: campaign.id,
        campaignName: campaign.name || donation.campaignAddress,
        donorAddress: donation.donorAddress,
        donorName: donation.donorName,
        amountWei: donation.amountWei,
        message: donation.message,
        transactionHash: donation.transactionHash,
        source: donation.source,
        createdAt: donation.createdAt,
      });
    }
  });

  for (const row of rawDonations) {
    const key = String(row.campaign_address || "").toLowerCase();
    if (key && claimedDonationKeys.has(key)) continue;
    const donation = serializeDonation(row);
    if (!donation) continue;
    serializedDonations.push({
      id: donation.id,
      campaignId: null,
      campaignName: donation.campaignAddress,
      donorAddress: donation.donorAddress,
      donorName: donation.donorName,
      amountWei: donation.amountWei,
      message: donation.message,
      transactionHash: donation.transactionHash,
      source: donation.source,
      createdAt: donation.createdAt,
    });
  }

  serializedDonations.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() -
      new Date(a.createdAt || 0).getTime()
  );

  const serializedCampaigns = (campaigns || []).map((campaign) => {
    const summary = summarizeDonations(mergedDonationsByCampaignId.get(campaign.id) || []);
    return serializeCampaign(campaign, creatorMap.get(campaign.creator_id), documentCounts[campaign.id], {
      totalWei: summary.totalWei,
      donorCount: summary.donorCount,
    });
  });

  let totalRaisedWei = BigInt(0);
  for (const donation of serializedDonations) {
    try {
      totalRaisedWei += BigInt(donation.amountWei || "0");
    } catch (error) {
      // Ignore malformed legacy amounts.
    }
  }

  const stats = {
    creators: (creators || []).length,
    campaigns: serializedCampaigns.length,
    drafts: serializedCampaigns.filter((c) => c.status === "draft").length,
    pendingReview: serializedCampaigns.filter((c) => c.status === "pending_review").length,
    needsInfo: serializedCampaigns.filter((c) => c.status === "needs_info").length,
    approved: serializedCampaigns.filter((c) => c.status === "approved").length,
    published: serializedCampaigns.filter((c) => c.status === "published").length,
    rejected: serializedCampaigns.filter((c) => c.status === "rejected").length,
    totalDonations: serializedDonations.length,
    totalRaisedWei: totalRaisedWei.toString(),
  };

  res.status(200).json({
    stats,
    campaigns: serializedCampaigns,
    creators: (creators || []).map((creator) => ({
      id: creator.id,
      email: creator.email,
      fullName: creator.full_name,
      role: creator.role,
      walletAddress: creator.wallet_address,
      createdAt: creator.created_at,
      campaignCount: serializedCampaigns.filter((campaign) => campaign.creatorId === creator.id).length,
    })),
    donations: serializedDonations,
  });
}
