import supabaseAdmin from "../../lib/supabaseAdmin";
import {
  serializeCampaign,
  serializeDonation,
  serializeProof,
} from "../../lib/campaignSerializers";
import { rankCampaigns } from "../../lib/campaignRecommendations";
import { loadHomeCampaigns } from "../../lib/campaignSummaries";
import {
  getOnChainCampaignDonations,
  isEthereumAddress,
  mergeDonations,
} from "../../lib/campaignDonations";

const fallbackReply =
  "I can help you compare campaigns, understand proof updates, and decide where to donate. No published campaigns are available yet, or live AI is not configured.";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const { message, campaignAddress, interest } = req.body || {};

  if (!message || String(message).trim().length < 2) {
    res.status(400).json({ error: "Ask a question first." });
    return;
  }

  const trimmedMessage = String(message).trim();
  const recommendationInterest =
    typeof interest === "string" && interest.trim()
      ? interest.trim()
      : trimmedMessage;

  let context;
  try {
    context = await getAssistantContext(campaignAddress);
  } catch (contextError) {
    console.error("Assistant context error:", contextError);
    context = { campaigns: [], proofs: [], donations: [] };
  }

  const fallbackResponse = () =>
    buildFallbackResponse(trimmedMessage, context, recommendationInterest);

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    res.status(200).json(fallbackResponse());
    return;
  }

  const model = normalizeModelId(
    process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini"
  );
  const apiHost = normalizeOpenRouterHost(
    process.env.OPENROUTER_API_HOST || "https://openrouter.ai/api"
  );

  try {
    const url = buildOpenRouterUrl(apiHost);
    const response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: buildPrompt(trimmedMessage, context),
            },
          ],
          temperature: 0.4,
          max_tokens: 500,
        }),
      },
      25000
    );

    const rawBody = await response.text();
    let payload;

    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch (parseError) {
      const snippet = rawBody.replace(/\s+/g, " ").trim().slice(0, 300);
      console.error("OpenRouter non-JSON body snippet:", snippet);
      throw new Error(
        `OpenRouter returned non-JSON response [status ${response.status}]` +
          (snippet ? `: ${snippet}...` : "")
      );
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        console.error(
          "OpenRouter rejected OPENROUTER_API_KEY. Replace it with a valid key from https://openrouter.ai/keys."
        );
      }
      throw new Error(
        payload.error?.message ||
          payload.detail ||
          `OpenRouter request failed with status ${response.status}`
      );
    }

    const reply =
      payload.choices?.[0]?.message?.content?.trim() || fallbackReply;

    res.status(200).json({
      reply,
      configured: true,
      recommendations: getPublicRecommendations(
        context.campaigns,
        recommendationInterest
      ),
    });
  } catch (error) {
    console.error("Assistant AI error:", error);
    // Keep the donor experience working by returning locally matched
    // campaigns instead of a 500 when the AI provider is unavailable.
    res.status(200).json(fallbackResponse());
  }
}

function getPublicRecommendations(campaigns, interest) {
  return rankCampaigns(campaigns, interest, 6).map((campaign) => {
    // reviewNotes and rejectionReason are admin-only fields.
    const { reviewNotes, rejectionReason, ...publicCampaign } = campaign;
    return publicCampaign;
  });
}

function buildFallbackResponse(message, context, interest) {
  const recommendations = getPublicRecommendations(context.campaigns, interest);

  return {
    reply: buildFallbackReply(message, context, interest, recommendations),
    configured: false,
    warning:
      "Live AI is unavailable right now. These matches are based on saved campaign details.",
    recommendations,
  };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeModelId(model) {
  const value = String(model || "").trim();
  if (!value) return "openai/gpt-4o-mini";
  // OpenRouter expects provider-prefixed model IDs such as
  // "openai/gpt-4o-mini". Accept the short form as well.
  return value.includes("/") ? value : `openai/${value}`;
}

async function getOnChainDonationsForCampaigns(campaigns) {
  const lists = await Promise.all(
    (campaigns || []).map((campaign) =>
      isEthereumAddress(campaign.contractAddress)
        ? getOnChainCampaignDonations(campaign.contractAddress)
        : Promise.resolve([])
    )
  );
  return lists.flat();
}

async function getAssistantContext(campaignAddress) {
  if (!supabaseAdmin) {
    const campaigns = await loadChainCampaigns(campaignAddress);
    const onChainDonations = await getOnChainDonationsForCampaigns(campaigns);
    return {
      campaigns,
      proofs: [],
      donations: mergeDonations([], onChainDonations).slice(0, 12),
    };
  }

  const campaignQuery = supabaseAdmin
    .from("campaign_metadata")
    .select("*")
    .in("status", ["approved", "published"])
    .order("created_at", { ascending: false })
    .limit(50);

  const proofQuery = supabaseAdmin
    .from("campaign_proofs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(12);

  const donationQuery = supabaseAdmin
    .from("campaign_donations")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(12);

  if (campaignAddress) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(campaignAddress);
    campaignQuery.eq(isUuid ? "id" : "contract_address", campaignAddress);
    proofQuery.eq("campaign_address", campaignAddress);
    donationQuery.eq("campaign_address", campaignAddress);
  }

  const [campaignsResult, proofsResult, donationsResult] = await Promise.all([
    campaignQuery,
    proofQuery,
    donationQuery,
  ]);

  let campaigns = (campaignsResult.data || []).map(serializeCampaign);
  if (campaigns.length === 0) {
    // Keep recommendations usable when saved metadata is unavailable by
    // reading published campaigns directly from the configured chain.
    campaigns = await loadChainCampaigns(campaignAddress);
  }

  const supabaseDonations = (donationsResult.data || []).map(serializeDonation);
  const onChainDonations = await getOnChainDonationsForCampaigns(campaigns);

  return {
    campaigns,
    proofs: (proofsResult.data || []).map(serializeProof),
    donations: mergeDonations(supabaseDonations, onChainDonations).slice(0, 12),
  };
}

async function loadChainCampaigns(campaignAddress) {
  try {
    const chainCampaigns = await loadHomeCampaigns();
    const normalizedAddress = String(campaignAddress || "").toLowerCase();

    return chainCampaigns
      .filter(
        (campaign) =>
          !normalizedAddress ||
          String(campaign.address || "").toLowerCase() === normalizedAddress
      )
      .map((campaign) => ({
        contractAddress: campaign.address,
        creatorAddress: campaign.manager,
        name: campaign.name,
        description: campaign.description,
        imageUrl: campaign.imageUrl,
        targetWei: campaign.target,
        minimumContributionWei: campaign.minimumContribution,
        balance: campaign.balance,
        status: "published",
        proofCount: campaign.proofCount || 0,
      }));
  } catch (error) {
    console.error("Assistant chain fallback error:", error.message);
    return [];
  }
}

function normalizeOpenRouterHost(host = "https://openrouter.ai/api") {
  if (!host || typeof host !== "string") {
    return "https://openrouter.ai/api";
  }

  let cleaned = host.trim();
  cleaned = cleaned.replace(/\/+$/, "");
  return cleaned || "https://openrouter.ai/api";
}

function buildOpenRouterUrl(apiHost) {
  const normalized = normalizeOpenRouterHost(apiHost);
  if (normalized.match(/\/chat\/completions$/i)) {
    return normalized;
  }
  if (normalized.match(/\/api\/v1$/i)) {
    return `${normalized}/chat/completions`;
  }
  if (normalized.match(/\/api$/i)) {
    return `${normalized}/v1/chat/completions`;
  }
  if (normalized.match(/\/v1$/i)) {
    return `${normalized}/chat/completions`;
  }
  return `${normalized}/api/v1/chat/completions`;
}

function formatWeiToEth(wei) {
  if (!wei) return "";
  try {
    const eth = parseFloat(wei) / 1e18;
    if (Number.isNaN(eth)) return "";
    return `${eth.toFixed(3)} ETH`;
  } catch {
    return "";
  }
}

function buildPrompt(message, context) {
  const campaignDetails = (context.campaigns || [])
    .map((c) => {
      const meta = [];
      if (c.category) meta.push(`Category: ${c.category}`);
      if (c.beneficiaryType) meta.push(`Beneficiary: ${c.beneficiaryType}`);
      if (c.beneficiaryCount) meta.push(`Beneficiaries: ~${c.beneficiaryCount}`);
      if (c.location) meta.push(`Location: ${c.location}`);
      if (c.urgencyLevel) meta.push(`Urgency: ${c.urgencyLevel}`);
      if (c.targetWei) meta.push(`Target: ${formatWeiToEth(c.targetWei)}`);
      if (c.minimumContributionWei) meta.push(`Minimum Contribution: ${formatWeiToEth(c.minimumContributionWei)}`);
      if (c.status) meta.push(`Status: ${c.status}`);
      return `"${c.name}" - ${meta.filter(Boolean).join(" | ")} - "${(c.description || "").substring(0, 120)}..."`;
    })
    .join("\n");

  return [
    "You are BetterFund's intelligent donor assistant.",
    "Help donors discover, compare, and choose campaigns that match their interests, values, and urgency.",
    "Use the most recent project details and campaign metadata provided in the context.",
    "",
    "Instructions:",
    "1. Be concise, practical, and transparent.",
    "2. Use supplied campaign metadata, donation history, and proof updates.",
    "3. Do not invent donation amounts, proof links, or campaign progress.",
    "4. When analyzing campaigns, consider category, beneficiary type, location, urgency level, beneficiary count, and funding targets.",
    "5. Help donors find campaigns aligned with their impact goals, values, and safety needs.",
    "6. When possible, recommend relevant campaigns by name along with a short reason.",
    "",
    "Campaign Context:",
    campaignDetails || "No campaigns available.",
    "",
    "Donation History:",
    context.donations.length > 0
      ? context.donations
          .map((d) => `${d.donorName || "Anonymous"} donated ~${formatWeiToEth(d.amountWei)}`)
          .join("\n")
      : "No donations yet.",
    "",
    "Proof Updates:",
    context.proofs.length > 0
      ? context.proofs
          .map((p) => `"${p.title}" - ${(p.description || "").substring(0, 80)}...`)
          .join("\n")
      : "No proof updates yet.",
    "",
    `Donor question: ${message}`,
  ].join("\n");
}

function buildFallbackReply(message, context, interest, recommendations) {
  const campaigns = context.campaigns || [];
  const proofs = context.proofs || [];

  if (!campaigns.length) {
    return fallbackReply;
  }

  if (!recommendations.length) {
    const campaignNames = campaigns
      .slice(0, 5)
      .map((campaign) => campaign.name)
      .join(", ");

    const proofLine = proofs.length
      ? `I found ${proofs.length} proof/progress update${
          proofs.length === 1 ? "" : "s"
        } connected to the saved campaign data.`
      : "No proof updates are available yet, so ask the campaign creator for progress evidence before donating a large amount.";

    return [
      "Live AI is unavailable right now, but I can still use the saved campaign data.",
      `Available campaigns: ${campaignNames}.`,
      proofLine,
      `I could not find a specific cause match for "${interest}". Try education, medical support, disaster relief, or community projects.`,
    ].join(" ");
  }

  const intro =
    recommendations.length === 1
      ? "Live AI is unavailable right now. Based on saved campaign data, this campaign best matches your interest:"
      : "Live AI is unavailable right now. Based on saved campaign data, these campaigns best match your interest:";

  const lines = recommendations.map(
    (campaign) => `- ${campaign.name}: ${campaign.matchReason}`
  );

  const proofLine = proofs.length
    ? `I also found ${proofs.length} proof/progress update${
        proofs.length === 1 ? "" : "s"
      } connected to the current context.`
    : "No proof updates are available yet, so ask the campaign creator for progress evidence before donating a large amount.";

  return [
    intro,
    ...lines,
    proofLine,
    `For "${interest}", compare each campaign's description, target, recent proofs, and donor activity before deciding.`,
  ].join("\n");
}
