const STOP_WORDS = new Set([
  "a",
  "about",
  "after",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "best",
  "better",
  "betterfund",
  "by",
  "campaign",
  "campaigns",
  "can",
  "cause",
  "causes",
  "could",
  "do",
  "donate",
  "donation",
  "donations",
  "donor",
  "donors",
  "find",
  "five",
  "for",
  "from",
  "give",
  "good",
  "help",
  "how",
  "i",
  "in",
  "interest",
  "interested",
  "into",
  "is",
  "it",
  "its",
  "list",
  "match",
  "matches",
  "matching",
  "me",
  "my",
  "need",
  "of",
  "on",
  "or",
  "our",
  "please",
  "recommend",
  "recommendation",
  "recommendations",
  "show",
  "short",
  "should",
  "suggest",
  "support",
  "that",
  "the",
  "their",
  "them",
  "these",
  "this",
  "to",
  "top",
  "up",
  "use",
  "want",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "would",
  "you",
  "your",
]);

// Words donors commonly use for the same cause. Expanding the query helps
// match campaigns even when the creator used different wording.
const SYNONYM_GROUPS = [
  ["child", "children", "kid", "kids", "student", "students", "school", "schooling", "education", "educational", "learning", "youth"],
  ["medical", "health", "healthcare", "hospital", "medicine", "medicines", "treatment", "illness", "disease", "patient", "patients"],
  ["elderly", "senior", "seniors", "aging", "aged", "older"],
  ["disaster", "emergency", "relief", "flood", "floods", "earthquake", "fire", "crisis", "calamity", "victims"],
  ["community", "local", "neighborhood", "neighbourhood", "society", "civic"],
  ["environment", "environmental", "green", "climate", "solar", "renewable", "sustainability", "sustainable", "eco", "energy"],
  ["women", "woman", "girl", "girls", "female", "gender"],
  ["animal", "animals", "stray", "wildlife", "pets"],
  ["food", "hunger", "hungry", "nutrition", "meal", "meals"],
  ["housing", "shelter", "homeless", "home", "homes"],
  ["poverty", "poor", "underprivileged", "livelihood", "livelihoods"],
  ["technology", "tech", "digital", "computer", "computers", "internet"],
];

const SYNONYMS = (() => {
  const map = new Map();
  SYNONYM_GROUPS.forEach((group) => {
    group.forEach((word) => {
      if (!map.has(word)) map.set(word, new Set());
      const bucket = map.get(word);
      group.forEach((related) => bucket.add(related));
    });
  });
  return map;
})();

const FIELD_WEIGHTS = [
  ["name", 4],
  ["category", 3],
  ["beneficiaryType", 3],
  ["location", 2],
  ["urgencyLevel", 2],
  ["description", 1],
];

function normalizeText(value) {
  return String(value || "").toLowerCase().trim();
}

function compactText(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return compactText(value)
    .split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function unique(values) {
  return Array.from(new Set(values));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = new Array(b.length + 1);
  for (let column = 0; column <= b.length; column += 1) {
    previous[column] = column;
  }

  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      const substitutionCost = a[row - 1] === b[column - 1] ? 0 : 1;
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + substitutionCost
      );
    }
    previous = current;
  }

  return previous[b.length];
}

function scoreTokenMatch(term, token) {
  if (!term || !token) return 0;
  if (term === token) return 1;

  const shortestLength = Math.min(term.length, token.length);
  if (
    shortestLength >= 4 &&
    (term.startsWith(token) || token.startsWith(term))
  ) {
    return 0.85;
  }

  // Tolerate small typos such as "eduvation" vs "education" or
  // "kerla" vs "kerala" in campaign metadata.
  if (shortestLength >= 5) {
    const distance = levenshtein(term, token);
    if (distance === 1) return 0.8;
    if (distance === 2 && Math.max(term.length, token.length) >= 8) {
      return 0.65;
    }
  }

  return 0;
}

function buildMatchReason(campaign) {
  const details = [];
  if (campaign.category) details.push(`focuses on ${campaign.category}`);
  if (campaign.beneficiaryType) {
    details.push(`supports ${campaign.beneficiaryType}`);
  }
  if (campaign.location) details.push(`is based in ${campaign.location}`);

  const urgency = normalizeText(campaign.urgencyLevel);
  if (urgency === "urgent" || urgency === "emergency") {
    details.push(`is marked ${urgency}`);
  }

  if (!details.length) return "It matches the interests you described.";
  return `It ${details.join(", ")}.`;
}

export function rankCampaigns(campaigns, interest, limit = 6) {
  if (!Array.isArray(campaigns) || campaigns.length === 0) return [];

  const queryTokens = unique(tokenize(interest));
  if (queryTokens.length === 0) return [];

  const expandedTerms = queryTokens.map((token) => {
    const related = SYNONYMS.get(token);
    return {
      token,
      terms: unique([token, ...(related ? Array.from(related) : [])]),
    };
  });

  const wantsUrgentHelp = queryTokens.some((token) =>
    ["urgent", "emergency", "disaster", "relief", "crisis"].includes(token)
  );

  return campaigns
    .map((campaign) => {
      if (!campaign) return null;

      const fields = FIELD_WEIGHTS.map(([field, weight]) => ({
        tokens: unique(tokenize(campaign[field])),
        weight,
      }));

      let score = 0;
      let matchedTerms = 0;

      expandedTerms.forEach(({ terms }) => {
        let bestForTerm = 0;

        fields.forEach((field) => {
          field.tokens.forEach((fieldToken) => {
            terms.forEach((term) => {
              const matchScore = scoreTokenMatch(term, fieldToken);
              if (matchScore > 0) {
                bestForTerm = Math.max(bestForTerm, matchScore * field.weight);
              }
            });
          });
        });

        if (bestForTerm > 0) {
          score += bestForTerm;
          matchedTerms += 1;
        }
      });

      if (matchedTerms === 0) return null;

      // Prefer campaigns that cover more of what the donor asked for.
      score += (matchedTerms / expandedTerms.length) * 3;

      const urgency = normalizeText(campaign.urgencyLevel);
      if (
        wantsUrgentHelp &&
        (urgency === "urgent" || urgency === "emergency")
      ) {
        score += 2;
      }

      return {
        ...campaign,
        matchScore: Math.round(score * 100) / 100,
        matchReason: buildMatchReason(campaign),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit);
}

export function extractNamedCampaigns(text, campaigns) {
  const haystack = compactText(text);
  if (!haystack || !Array.isArray(campaigns)) return [];

  return campaigns
    .map((campaign) => {
      const campaignName = compactText(campaign && campaign.name);
      if (campaignName.length < 4) return null;
      const position = haystack.indexOf(campaignName);
      if (position === -1) return null;
      return { campaign, position };
    })
    .filter(Boolean)
    .sort((a, b) => a.position - b.position)
    .map((entry) => entry.campaign);
}

export function dedupeCampaigns(campaigns) {
  const seen = new Set();
  return (campaigns || []).filter((campaign) => {
    if (!campaign) return false;
    const key =
      campaign.contractAddress ||
      campaign.id ||
      compactText(campaign.name) ||
      JSON.stringify(campaign);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
