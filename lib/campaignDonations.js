import supabaseAdmin from "./supabaseAdmin";
import chainConfig from "./blockchainConfig";
import { serializeDonation } from "./campaignSerializers";

const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RPC_TIMEOUT_MS = 10000;
const EXPLORER_TIMEOUT_MS = 6000;
const ONCHAIN_CACHE_TTL_MS = 5000;
const SEPOLIA_BLOCKSCOUT_API = "https://eth-sepolia.blockscout.com/api/v2";

const onChainCache = new Map();
const onChainRequests = new Map();

export function isEthereumAddress(value) {
  return ADDRESS_PATTERN.test(String(value || "").trim());
}

function hexToDecimalString(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^0x[0-9a-f]+$/i.test(trimmed)) {
      return BigInt(trimmed).toString();
    }
    if (/^[0-9]+$/.test(trimmed)) {
      return trimmed;
    }
  }
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return BigInt(Math.round(value * 1e18)).toString();
  }
  return "0";
}

async function rpcRequest(method, params) {
  if (!chainConfig.rpcUrl) {
    throw new Error("NEXT_PUBLIC_RPC_URL is not configured.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const response = await fetch(chainConfig.rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`RPC request failed (${response.status}).`);
    }

    const payload = await response.json();
    if (payload.error) {
      throw new Error(payload.error.message || "RPC request failed.");
    }
    return payload.result;
  } finally {
    clearTimeout(timeout);
  }
}

function buildDonation({ campaignAddress, hash, from, amountWei, createdAt }) {
  const normalizedHash = String(hash || "").trim();
  if (!normalizedHash) return null;

  return {
    id: `onchain-${normalizedHash.toLowerCase()}`,
    campaignAddress,
    donorAddress: from || "",
    donorName: null,
    amountWei: String(amountWei || "0"),
    message: null,
    transactionHash: normalizedHash,
    source: "blockchain",
    createdAt: createdAt || null,
  };
}

async function fetchAlchemyTransfers(campaignAddress) {
  const donations = [];
  let pageKey = null;
  let pageCount = 0;

  do {
    const params = {
      fromBlock: "0x0",
      toBlock: "latest",
      toAddress: campaignAddress,
      category: ["external"],
      excludeZeroValue: true,
      withMetadata: true,
      order: "desc",
      maxCount: "0x3e8",
    };
    if (pageKey) params.pageKey = pageKey;

    const result = await rpcRequest("alchemy_getAssetTransfers", [params]);
    const transfers = result?.transfers || [];
    for (const transfer of transfers) {
      if (!transfer || !transfer.hash) continue;
      const to = transfer.to || transfer.rawContract?.address || "";
      if (String(to).toLowerCase() !== campaignAddress.toLowerCase()) continue;

      const amountWei = hexToDecimalString(
        transfer.rawContract?.value ?? transfer.value
      );
      if (BigInt(amountWei) <= BigInt(0)) continue;

      const donation = buildDonation({
        campaignAddress,
        hash: transfer.hash,
        from: transfer.from || "",
        amountWei,
        createdAt: transfer.metadata?.blockTimestamp || null,
      });
      if (donation) donations.push(donation);
    }

    pageKey = result?.pageKey || null;
    pageCount += 1;
  } while (pageKey && pageCount < 25);

  return donations;
}

async function fetchBlockscoutTransfers(campaignAddress) {
  if (Number(chainConfig.chainId) !== 11155111) return [];

  const donations = [];
  let url = `${SEPOLIA_BLOCKSCOUT_API}/addresses/${campaignAddress}/transactions?filter=to`;
  let pageCount = 0;

  while (url && pageCount < 10) {
    pageCount += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), EXPLORER_TIMEOUT_MS);
    let response;
    let payload;
    try {
      response = await fetch(url, {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Blockscout request failed (${response.status}).`);
      }
      payload = await response.json();
    } finally {
      clearTimeout(timeout);
    }
    for (const item of payload.items || []) {
      if (!item || !item.hash) continue;
      if (item.status && item.status !== "ok") continue;
      if (item.result && item.result !== "success") continue;

      const to = item.to?.hash || item.to || "";
      if (String(to).toLowerCase() !== campaignAddress.toLowerCase()) continue;

      const amountWei = hexToDecimalString(item.value);
      if (BigInt(amountWei) <= BigInt(0)) continue;

      const donation = buildDonation({
        campaignAddress,
        hash: item.hash,
        from: item.from?.hash || item.from || "",
        amountWei,
        createdAt: item.timestamp || null,
      });
      if (donation) donations.push(donation);
    }

    const nextParams = payload.next_page_params;
    if (nextParams) {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(nextParams)) {
        if (value !== null && value !== undefined) {
          search.set(key, String(value));
        }
      }
      url = `${SEPOLIA_BLOCKSCOUT_API}/addresses/${campaignAddress}/transactions?filter=to&${search.toString()}`;
    } else {
      url = null;
    }
  }

  return donations;
}

async function fetchOnChainDonations(campaignAddress) {
  const [alchemyResult, explorerResult] = await Promise.allSettled([
    fetchAlchemyTransfers(campaignAddress),
    fetchBlockscoutTransfers(campaignAddress),
  ]);

  const sourceDonations = [];
  if (alchemyResult.status === "fulfilled") {
    sourceDonations.push(...alchemyResult.value);
  } else {
    console.error(
      `Alchemy contribution lookup failed for ${campaignAddress}:`,
      alchemyResult.reason?.message || alchemyResult.reason
    );
  }

  if (explorerResult.status === "fulfilled") {
    sourceDonations.push(...explorerResult.value);
  } else if (Number(chainConfig.chainId) === 11155111) {
    console.error(
      `Explorer contribution lookup failed for ${campaignAddress}:`,
      explorerResult.reason?.message || explorerResult.reason
    );
  }

  return mergeDonations([], sourceDonations);
}

export async function getOnChainCampaignDonations(campaignAddress) {
  const address = String(campaignAddress || "").trim();
  if (!ADDRESS_PATTERN.test(address)) return [];

  const cacheKey = address.toLowerCase();
  const cached = onChainCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.donations;
  }

  if (onChainRequests.has(cacheKey)) {
    return onChainRequests.get(cacheKey);
  }

  const request = fetchOnChainDonations(address)
    .then((donations) => {
      const sorted = donations.sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );
      onChainCache.set(cacheKey, {
        donations: sorted,
        expiresAt: Date.now() + ONCHAIN_CACHE_TTL_MS,
      });
      return sorted;
    })
    .finally(() => {
      onChainRequests.delete(cacheKey);
    });

  onChainRequests.set(cacheKey, request);
  return request;
}

function isRawDonationRecord(record) {
  return (
    record &&
    (Object.prototype.hasOwnProperty.call(record, "campaign_address") ||
      Object.prototype.hasOwnProperty.call(record, "amount_wei"))
  );
}

export function normalizeDonationRecord(record) {
  if (!record) return null;
  const base = isRawDonationRecord(record) ? serializeDonation(record) : record;
  const transactionHash =
    base.transactionHash || base.transaction_hash || null;

  return {
    id:
      base.id ||
      (transactionHash
        ? `onchain-${String(transactionHash).toLowerCase()}`
        : undefined),
    campaignAddress: base.campaignAddress || base.campaign_address || "",
    donorAddress: base.donorAddress || base.donor_address || "",
    donorName: base.donorName || base.donor_name || null,
    amountWei: String(base.amountWei ?? base.amount_wei ?? "0"),
    message: base.message || null,
    transactionHash,
    source: base.source || "blockchain",
    createdAt: base.createdAt || base.created_at || null,
  };
}

export function mergeDonations(supabaseDonations = [], onChainDonations = []) {
  const merged = [];
  const byTransactionHash = new Map();

  const addDonation = (record) => {
    const donation = normalizeDonationRecord(record);
    if (!donation) return;

    const hash = String(donation.transactionHash || "").toLowerCase();
    if (hash && byTransactionHash.has(hash)) {
      const existing = byTransactionHash.get(hash);
      if (!existing.donorName && donation.donorName) {
        existing.donorName = donation.donorName;
      }
      if (!existing.message && donation.message) {
        existing.message = donation.message;
      }
      if (!existing.donorAddress && donation.donorAddress) {
        existing.donorAddress = donation.donorAddress;
      }
      if (
        (!existing.amountWei || existing.amountWei === "0") &&
        donation.amountWei
      ) {
        existing.amountWei = donation.amountWei;
      }
      if (!existing.createdAt && donation.createdAt) {
        existing.createdAt = donation.createdAt;
      }
      return;
    }

    merged.push(donation);
    if (hash) byTransactionHash.set(hash, donation);
  };

  (supabaseDonations || []).forEach(addDonation);
  (onChainDonations || []).forEach(addDonation);

  return merged.sort((a, b) => {
    const timeA = new Date(a.createdAt || 0).getTime();
    const timeB = new Date(b.createdAt || 0).getTime();
    return timeB - timeA;
  });
}

export function summarizeDonations(donations = []) {
  let totalWei = BigInt(0);
  const donors = new Set();

  for (const donation of donations || []) {
    try {
      totalWei += BigInt(donation.amountWei || "0");
    } catch (error) {
      // Ignore malformed legacy amounts.
    }
    const donor = String(donation.donorAddress || "").toLowerCase();
    if (donor) donors.add(donor);
  }

  return {
    totalWei: totalWei.toString(),
    donorCount: donors.size,
    donationCount: (donations || []).length,
  };
}

async function fetchSupabaseDonations(campaignKey) {
  if (!supabaseAdmin || !campaignKey) return [];

  const key = String(campaignKey).trim();
  let query = supabaseAdmin.from("campaign_donations").select("*");
  if (ADDRESS_PATTERN.test(key)) {
    query = query.ilike("campaign_address", key);
  } else {
    query = query.eq("campaign_address", key);
  }

  const { data, error } = await query.order("created_at", {
    ascending: false,
  });
  if (error) throw error;

  return (data || []).map(serializeDonation);
}

async function resolveCampaignMetadata(identifier) {
  if (!supabaseAdmin || !identifier) return null;

  let query = supabaseAdmin.from("campaign_metadata").select("*");
  if (ADDRESS_PATTERN.test(identifier)) {
    query = query.ilike("contract_address", identifier);
  } else if (UUID_PATTERN.test(identifier)) {
    query = query.eq("id", identifier);
  } else {
    return null;
  }

  const { data, error } = await query.maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  return data || null;
}

export async function getCampaignDonations(
  campaignAddressOrId,
  { campaignMetadata = null, includeOnChain = true } = {}
) {
  const identifier = String(campaignAddressOrId || "").trim();
  if (!identifier) return [];

  let metadata = campaignMetadata;
  if (!metadata) {
    metadata = await resolveCampaignMetadata(identifier).catch((error) => {
      console.error("Campaign metadata lookup for donations failed:", error.message);
      return null;
    });
  }

  const metadataContract = String(metadata?.contract_address || "").trim();
  const contractAddress = ADDRESS_PATTERN.test(identifier)
    ? ADDRESS_PATTERN.test(metadataContract)
      ? metadataContract
      : identifier
    : ADDRESS_PATTERN.test(metadataContract)
    ? metadataContract
    : null;

  const supabaseKey =
    contractAddress ||
    (UUID_PATTERN.test(identifier) ? identifier : metadata?.id) ||
    identifier;

  const supabasePromise = fetchSupabaseDonations(supabaseKey).catch((error) => {
    console.error("Supabase donation fetch failed:", error.message);
    return [];
  });

  const onChainPromise =
    includeOnChain && contractAddress
      ? getOnChainCampaignDonations(contractAddress)
      : Promise.resolve([]);

  const [supabaseDonations, onChainDonations] = await Promise.all([
    supabasePromise,
    onChainPromise,
  ]);

  return mergeDonations(supabaseDonations, onChainDonations);
}
