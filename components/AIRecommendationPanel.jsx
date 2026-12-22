import { useCallback, useEffect, useState } from "react";
import NextLink from "next/link";
import {
  Box,
  Button,
  Heading,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Text,
  useColorModeValue,
  Spinner,
  Badge,
  Alert,
  AlertIcon,
  AlertDescription,
} from "@chakra-ui/react";
import CampaignCard from "./CampaignCard";
import {
  dedupeCampaigns,
  extractNamedCampaigns,
  rankCampaigns,
} from "../lib/campaignRecommendations";

const quickQueries = [
  "Children & education",
  "Medical support",
  "Emergency relief",
  "Elderly care",
  "Local community projects",
];

function buildLocalSummary(query, count) {
  if (!count) return "";
  return `I found ${count} ${
    count === 1 ? "campaign that matches" : "campaigns that match"
  } "${query}" based on saved campaign details. Review the cards below and open a campaign to check its proofs and funding progress.`;
}

export default function AIRecommendationPanel({
  initialInterest = "",
  simpleQuickLinksOnly = false,
}) {
  const [campaigns, setCampaigns] = useState([]);
  const [interest, setInterest] = useState(initialInterest);
  const [summary, setSummary] = useState("");
  const [recommended, setRecommended] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const panelBg = useColorModeValue("white", "gray.800");
  const muted = useColorModeValue("gray.600", "gray.300");
  const summaryBg = useColorModeValue("gray.50", "gray.900");
  const emptyBg = useColorModeValue("gray.50", "gray.900");
  const emptyBorder = useColorModeValue("gray.200", "gray.700");

  useEffect(() => {
    let cancelled = false;

    async function loadCampaigns() {
      try {
        const response = await fetch("/api/campaign-metadata");
        const data = await response.json();
        if (!cancelled) {
          setCampaigns(data.campaigns || []);
        }
      } catch (err) {
        console.error(err);
      }
    }

    loadCampaigns();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!initialInterest) return;
    setInterest(initialInterest);
  }, [initialInterest]);

  const searchCampaigns = useCallback(
    async (rawQuery) => {
      const query = String(rawQuery || "").trim();
      if (!query) return;

      setError("");
      setNotice("");
      setIsLoading(true);
      setSummary("");
      setRecommended([]);

      const localMatches = rankCampaigns(campaigns, query, 6);

      try {
        const prompt = `Recommend up to five BetterFund campaigns for a donor interested in "${query}". Use the campaign metadata available and suggest the campaigns that best match the donor's interests. List each campaign name and a short reason why it fits.`;
        const response = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: prompt, interest: query }),
        });
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(data.error || "Recommendation request failed.");
        }

        const apiMatches = Array.isArray(data.recommendations)
          ? data.recommendations
          : [];
        const namedMatches = extractNamedCampaigns(
          data.reply || "",
          campaigns
        );
        const matches = dedupeCampaigns([
          ...namedMatches,
          ...apiMatches,
          ...localMatches,
        ]).slice(0, 6);

        if (data.warning) {
          setNotice(data.warning);
        }

        const localSummary = buildLocalSummary(query, matches.length);
        setSummary(
          data.warning && localSummary
            ? localSummary
            : data.reply ||
                localSummary ||
                "I could not generate recommendations right now."
        );
        setRecommended(matches);
      } catch (err) {
        // Recommendations still work from local campaign data when the AI
        // provider is down or not configured.
        if (localMatches.length > 0) {
          setNotice(
            "Live AI is unavailable right now, so these matches are based on saved campaign details."
          );
          setSummary(buildLocalSummary(query, localMatches.length));
          setRecommended(localMatches);
        } else {
          setError(
            err.message ||
              "Something went wrong while generating recommendations."
          );
        }
      } finally {
        setIsLoading(false);
      }
    },
    [campaigns]
  );

  useEffect(() => {
    if (!initialInterest || !campaigns.length) return;
    searchCampaigns(initialInterest);
  }, [initialInterest, campaigns.length, searchCampaigns]);

  if (simpleQuickLinksOnly) {
    return (
      <Box
        bg={panelBg}
        borderWidth="1px"
        rounded="xl"
        p={{ base: 5, md: 8 }}
        shadow="sm"
      >
        <Stack spacing={6}>
          <Box>
            <Heading size="lg" mb={2}>
              Explore campaigns by cause
            </Heading>
            <Text color={muted} fontSize="md">
              Choose a category to browse recommended campaigns on the
              dedicated recommendations page.
            </Text>
          </Box>

          <HStack wrap="wrap" spacing={2}>
            {quickQueries.map((query) => (
              <NextLink
                key={query}
                href={`/recommendations?interest=${encodeURIComponent(query)}`}
                passHref
              >
                <Button as="a" size="md" colorScheme="teal" variant="outline">
                  {query}
                </Button>
              </NextLink>
            ))}
          </HStack>
        </Stack>
      </Box>
    );
  }

  return (
    <Box
      bg={panelBg}
      borderWidth="1px"
      rounded="xl"
      p={{ base: 5, md: 8 }}
      shadow="sm"
    >
      <Stack spacing={6}>
        <Box>
          <Heading size="lg" mb={2}>
            BetterFund Recommendation Assistant
          </Heading>
          <Text color={muted} fontSize="md">
            Tell the assistant what causes or communities you care about, and
            it will suggest the most relevant campaigns on BetterFund.
          </Text>
        </Box>

        <Stack spacing={4}>
          <Input
            value={interest}
            onChange={(event) => setInterest(event.target.value)}
            placeholder="e.g. children education, medical aid, disaster relief in India"
            size="lg"
          />
          <Button
            colorScheme="teal"
            size="lg"
            onClick={() => searchCampaigns(interest)}
            isLoading={isLoading}
            isDisabled={!interest.trim()}
          >
            Find recommended campaigns
          </Button>
          <HStack wrap="wrap" spacing={2}>
            {quickQueries.map((query) => (
              <NextLink
                key={query}
                href={`/recommendations?interest=${encodeURIComponent(query)}`}
                passHref
              >
                <Button as="a" size="sm" variant="outline">
                  {query}
                </Button>
              </NextLink>
            ))}
          </HStack>
        </Stack>

        {error ? (
          <Alert status="error" rounded="lg">
            <AlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {notice ? (
          <Alert status="warning" rounded="lg">
            <AlertIcon />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        {isLoading ? (
          <Box py={8} textAlign="center">
            <Spinner size="lg" />
          </Box>
        ) : null}

        {summary ? (
          <Box bg={summaryBg} rounded="lg" p={4}>
            <Text fontWeight="semibold" mb={2}>
              Recommendation summary
            </Text>
            <Text whiteSpace="pre-wrap" color={muted} fontSize="sm">
              {summary}
            </Text>
          </Box>
        ) : null}

        <Box>
          <HStack spacing={2} mb={3} alignItems="center">
            <Heading size="md">Recommended campaigns</Heading>
            <Badge colorScheme={notice ? "orange" : "teal"}>
              {notice ? "Smart match" : "AI-powered"}
            </Badge>
          </HStack>
          {recommended.length > 0 ? (
            <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
              {recommended.map((campaign) => (
                <CampaignCard
                  key={campaign.id || campaign.contractAddress}
                  id={campaign.contractAddress || campaign.id}
                  name={campaign.name}
                  description={campaign.description}
                  creatorId={campaign.creatorAddress || campaign.creator_address}
                  imageURL={campaign.imageUrl || campaign.image_url}
                  balance={campaign.balance || "0"}
                  target={campaign.targetWei || campaign.target_wei || "0"}
                  ethPrice={0}
                  proofCount={campaign.proofCount || 0}
                  donorCount={campaign.donorCount || 0}
                  status={campaign.status}
                />
              ))}
            </SimpleGrid>
          ) : campaigns.length === 0 && !isLoading ? (
            <Box
              p={4}
              rounded="lg"
              borderWidth="1px"
              borderColor={emptyBorder}
              bg={emptyBg}
            >
              <Text color={muted}>
                No campaigns are available right now. Please check back later or
                create a campaign first.
              </Text>
            </Box>
          ) : (
            <Box
              p={4}
              rounded="lg"
              borderWidth="1px"
              borderColor={emptyBorder}
              bg={emptyBg}
            >
              <Text color={muted}>
                {summary
                  ? "No campaigns matched the recommendation text directly. Please try a different interest or browse all campaigns."
                  : "Enter your interest above to see recommended campaigns."}
              </Text>
            </Box>
          )}
        </Box>

        <Box>
          <Text color={muted} fontSize="sm">
            Note: Recommendations are based on campaign metadata and AI guidance
            to help you find campaigns aligned with your cause. Local matching is
            used automatically when live AI is unavailable.
          </Text>
          <NextLink href="/" passHref>
            <Button variant="link" colorScheme="teal" mt={2}>
              Browse all campaigns instead
            </Button>
          </NextLink>
        </Box>
      </Stack>
    </Box>
  );
}
