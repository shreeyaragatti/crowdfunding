import Head from "next/head";
import { useCallback, useEffect, useRef, useState } from "react";
import NextLink from "next/link";
import styles from "../styles/Home.module.css";
import { getETHPrice } from "../lib/getETHPrice";
import {
  Heading,
  useBreakpointValue,
  useColorModeValue,
  Text,
  Button,
  Flex,
  Container,
  SimpleGrid,
  Box,
  Divider,
  Icon,
  Link,
  HStack,
  Stack,
  Alert,
  AlertIcon,
  AlertDescription,
} from "@chakra-ui/react";

import { ExternalLinkIcon } from "@chakra-ui/icons";
import { FcShare, FcDonate, FcMoneyTransfer } from "react-icons/fc";
import { isBlockchainConfigured } from "../lib/blockchainConfig";
import { loadHomeCampaigns } from "../lib/campaignSummaries";
import ProjectSetupStatus from "../components/ProjectSetupStatus";
import AIRecommendationPanel from "../components/AIRecommendationPanel";
import CampaignCard from "../components/CampaignCard";

export async function getServerSideProps() {
  try {
    if (!isBlockchainConfigured) {
      throw new Error("Blockchain environment is not configured.");
    }

    const initialCampaigns = await loadHomeCampaigns();

    return {
      props: { initialCampaigns, loadError: "" },
    };
  } catch (error) {
    console.error("Home campaign load failed:", error);
    return {
      props: {
        initialCampaigns: [],
        loadError:
          "Blockchain settings are not complete yet. Add RPC and factory contract values to .env or .env.local after deployment.",
      },
    };
  }
}

const Feature = ({ title, text, icon }) => {
  const bgColor = useColorModeValue("gray.100", "gray.700");
  const textColor = useColorModeValue("gray.500", "gray.200");

  return (
    <Stack>
      <Flex
        w={16}
        h={16}
        align={"center"}
        justify={"center"}
        color={"white"}
        rounded={"full"}
        bg={bgColor}
        mb={1}
      >
        {icon}
      </Flex>
      <Text fontWeight={600}>{title}</Text>
      <Text color={textColor}>{text}</Text>
    </Stack>
  );
};

// Use the new CampaignCard component
// Inline wrapper to maintain backwards compatibility with calling code
function CampaignCardWrapper({
  name,
  description,
  creatorId,
  imageURL,
  id,
  balance,
  target,
  ethPrice,
  proofCount = 0,
  donorCount = 0,
  status = "published",
}) {
  return (
    <CampaignCard
      id={id}
      name={name}
      description={description}
      creatorId={creatorId}
      imageURL={imageURL}
      balance={balance}
      target={target}
      ethPrice={ethPrice}
      proofCount={proofCount}
      donorCount={donorCount}
      status={status}
    />
  );
}

export default function Home({ initialCampaigns, loadError }) {
  const [campaignList, setCampaignList] = useState(initialCampaigns || []);
  const [campaignError, setCampaignError] = useState(loadError || "");
  const [ethPrice, updateEthPrice] = useState(null);
  const hasLoadedRef = useRef(!loadError);

  // Move all hooks to top level to ensure consistent order
  const headingTextAlign = useBreakpointValue({ base: "left" });
  const headingColor = useColorModeValue("gray.800", "white");
  const emptyStateBg = useColorModeValue("gray.600", "gray.300");

  async function getEthMarketPrice() {
    try {
      const ETHPrice = await getETHPrice();
      updateEthPrice(ETHPrice);
    } catch (error) {
      console.error("ETH price load failed:", error);
    }
  }

  const refreshCampaigns = useCallback(async () => {
    try {
      const response = await fetch("/api/campaigns", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Campaign details could not be loaded right now.");
      }
      setCampaignList(Array.isArray(data.campaigns) ? data.campaigns : []);
      setCampaignError("");
      hasLoadedRef.current = true;
    } catch (error) {
      console.error("Campaign refresh failed:", error);
      if (!hasLoadedRef.current) {
        setCampaignError("Campaign details could not be loaded right now.");
      }
    }
  }, []);

  useEffect(() => {
    setCampaignList(initialCampaigns || []);
    if (!loadError) hasLoadedRef.current = true;
  }, [initialCampaigns, loadError]);

  useEffect(() => {
    getEthMarketPrice();
    refreshCampaigns();

    const interval = setInterval(refreshCampaigns, 15000);
    const onFocus = () => refreshCampaigns();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshCampaigns();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refreshCampaigns]);

  return (
    <div>
      <Head>
        <title>BetterFund</title>
        <meta
          name="description"
          content="Transparent crowdfunding for real-world impact"
        />
        <link rel="icon" href="/logo.svg" />
      </Head>
      <main className={styles.main}>
        <Container py={{ base: "16", md: "24" }} maxW={"7xl"} mt={{ base: "60px", md: "80px" }}>
          <ProjectSetupStatus />
          <Stack spacing={{ base: 10, md: 14 }}>
            <Box maxW={{ base: "100%", md: "2xl" }}>
              <Heading
                textAlign={headingTextAlign}
                fontFamily={"heading"}
                color={headingColor}
                as="h1"
                fontSize={{ base: "4xl", md: "5xl" }}
                lineHeight={1.05}
              >
                AI-Enhanced Blockchain Fundraising Platform
              </Heading>
              <Text fontSize={{ base: "lg", md: "xl" }} color={useColorModeValue("gray.600", "gray.300")} mt={5}>
                Discover and support campaigns with proof-backed transparency, trusted donor guidance, and a simple way to launch your own fundraiser.
              </Text>

              
            </Box>
          </Stack>
        </Container>
        <Container py={{ base: "4", md: "6" }} maxW={"7xl"}>
          <AIRecommendationPanel simpleQuickLinksOnly />
        </Container>
        <Container py={{ base: "4", md: "12" }} maxW={"7xl"}>
          <HStack spacing={2}>
            <Heading as="h2" size="lg">
              Open Campaigns
            </Heading>
          </HStack>

          <Divider marginTop="4" />

          {campaignError ? (
            <Alert status="warning" mt={6} rounded="md">
              <AlertIcon />
              <AlertDescription>{campaignError}</AlertDescription>
            </Alert>
          ) : null}

          {campaignList.length > 0 ? (
            <SimpleGrid columns={{ base: 1, md: 3 }} spacing={10} py={8}>
              {campaignList.map((campaign) => {
                return (
                  <div key={`campaign-${campaign.address}`}>
                    <CampaignCardWrapper
                      name={campaign.name}
                      description={campaign.description}
                      creatorId={campaign.manager}
                      imageURL={campaign.imageUrl}
                      id={campaign.address}
                      target={campaign.target}
                      balance={campaign.balance}
                      ethPrice={ethPrice}
                      proofCount={campaign.proofCount || 0}
                      donorCount={Number(campaign.approversCount) || 0}
                      status={campaign.status}
                    />
                  </div>
                );
              })}
            </SimpleGrid>
          ) : (
            <Box
              py={12}
              textAlign="center"
              color={emptyStateBg}
            >
              <Heading as="h3" size="md" mb={2}>
                No campaigns found
              </Heading>
              <Text>
                Create the first campaign or connect to the network where your
                contracts are deployed.
              </Text>
            </Box>
          )}
        </Container>
        <Container py={{ base: "4", md: "12" }} maxW={"7xl"} id="howitworks">
          <HStack spacing={2}>
            <Heading as="h2" size="lg">
              How BetterFund Works
            </Heading>
          </HStack>
          <Divider marginTop="4" />
          <SimpleGrid columns={{ base: 1, md: 3 }} spacing={10} py={8}>
            <Feature
              icon={<Icon as={FcDonate} w={10} h={10} />}
              title={"Create a Campaign for Fundraising"}
              text={
                "Add the cause, target, image, and minimum contribution in a few minutes."
              }
            />
            <Feature
              icon={<Icon as={FcShare} w={10} h={10} />}
              title={"Share your Campaign"}
              text={
                "Share the campaign with supporters and keep the page updated with proof and progress."
              }
            />
            <Feature
              icon={<Icon as={FcMoneyTransfer} w={10} h={10} />}
              title={"Request and Withdraw Funds"}
              text={
                "Donors can review donation progress, proof updates, and withdrawal requests before supporting."
              }
            />
          </SimpleGrid>
          <Heading as="h2" size="lg" mt="8">
            For any queries raise an issue on{" "}
            <Link
              color="teal.500"
              href="https://github.com/shreeyaragatti/crowdfunding/issues"
              isExternal
            >
              the Github Repo <ExternalLinkIcon mx="2px" />
            </Link>{" "}
          </Heading>
          <Divider marginTop="4" />
        </Container>
      </main>
    </div>
  );
}
