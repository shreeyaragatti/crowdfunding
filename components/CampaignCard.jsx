import NextLink from "next/link";
import {
  Box,
  Image,
  Flex,
  Heading,
  Text,
  Progress,
  Icon,
  Tooltip,
  chakra,
  useColorModeValue,
  Badge,
  Stack,
} from "@chakra-ui/react";
import { FaHandshake } from "react-icons/fa";
import web3 from "../smart-contract/web3";
import { getWEIPriceInUSD } from "../lib/getETHPrice";

const formatEthAmount = (wei) => {
  const value = Number(web3.utils.fromWei(wei || "0", "ether"));
  if (!Number.isFinite(value)) return "0";
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
};

const formatProgressPercent = (percent) => {
  if (!Number.isFinite(percent) || percent <= 0) return "0%";
  if (percent >= 100) return "100%";
  if (percent < 0.01) return "<0.01%";
  if (percent < 1) return `${percent.toFixed(2)}%`;
  if (percent < 10) return `${percent.toFixed(1)}%`;
  return `${percent.toFixed(0)}%`;
};

export default function CampaignCard({
  id,
  name,
  description,
  creatorId,
  imageURL,
  balance,
  target,
  ethPrice,
  proofCount = 0,
  donorCount = 0,
  status = "published",
}) {
  const bgColor = useColorModeValue("white", "gray.800");
  const progressColor = "teal";
  const hoverShadow = useColorModeValue(
    "0px 12px 24px rgba(0, 0, 0, 0.15)",
    "0px 12px 24px rgba(0, 0, 0, 0.5)"
  );
  const borderColor = useColorModeValue("gray.200", "gray.600");
  const tooltipBg = useColorModeValue("white", "gray.700");

  const balanceEth = web3.utils.fromWei(balance || "0", "ether");
  const targetEth = web3.utils.fromWei(target || "0", "ether");
  const balanceEthNumber = Number(balanceEth);
  const targetEthNumber = Number(targetEth);
  const progressPercent =
    targetEthNumber > 0 && Number.isFinite(balanceEthNumber)
      ? Math.min(100, (balanceEthNumber / targetEthNumber) * 100)
      : 0;
  const balanceUSD = getWEIPriceInUSD(ethPrice, balance || "0");
  const targetUSD = getWEIPriceInUSD(ethPrice, target || "0");

  return (
    <NextLink href={`/campaign/${id}`}>
      <Box
        bg={bgColor}
        maxW={{ md: "sm" }}
        borderWidth="1px"
        borderColor={borderColor}
        rounded="lg"
        shadow="md"
        position="relative"
        overflow="hidden"
        transition="all 0.3s ease"
        _hover={{
          shadow: hoverShadow,
          transform: "translateY(-8px)",
        }}
        cursor="pointer"
      >
        {/* Image Container */}
        <Box height="200px" position="relative" overflow="hidden">
          <Image
            src={imageURL || "/no-requests.svg"}
            alt={`Picture of ${name}`}
            fallbackSrc="/no-requests.svg"
            objectFit="cover"
            w="full"
            h="full"
            transition="transform 0.3s ease"
            _groupHover={{ transform: "scale(1.05)" }}
          />
          {/* Badge */}
          <Badge
            position="absolute"
            top={3}
            right={3}
            bg="teal.400"
            color="white"
            px={3}
            py={1}
            rounded="md"
            fontSize="xs"
            fontWeight="bold"
          >
            {status === "published" ? "📱 Live" : "Approved"}
          </Badge>

          {/* Proof indicator */}
          {proofCount > 0 && (
            <Badge
              position="absolute"
              top={3}
              left={3}
              bg="green.500"
              color="white"
              px={2}
              py={1}
              rounded="md"
              fontSize="xs"
              fontWeight="bold"
            >
              ✓ {proofCount} Proof{proofCount !== 1 ? "s" : ""}
            </Badge>
          )}
        </Box>

        <Box p={5}>
          {/* Header */}
          <Flex justify="space-between" align="start" gap={3} mb={3}>
            <Box>
              <Heading as="h3" size="md" isTruncated>
                {name}
              </Heading>
              <Text color="gray.500" fontSize="sm" isTruncated mt={1}>
                by {creatorId?.slice(0, 8)}...
              </Text>
            </Box>
            <Tooltip label="Contribute to this campaign" bg={tooltipBg} placement="top">
              <chakra.a display="flex">
                <Icon as={FaHandshake} h={6} w={6} color={progressColor + ".400"} flexShrink={0} />
              </chakra.a>
            </Tooltip>
          </Flex>

          {/* Description */}
          <Text fontSize="sm" color="gray.600" noOfLines={2} mb={4}>
            {description}
          </Text>

          {/* Stats */}
          <Stack spacing={2} mb={4}>
            <Flex justify="space-between" align="center">
              <Text fontSize="sm" fontWeight="bold">
                Raised
              </Text>
              <Text fontSize="sm" color="gray.600">
                Target
              </Text>
            </Flex>
            <Flex justify="space-between" align="center">
              <Box>
                <Text fontSize="lg" fontWeight="bold">
                  {formatEthAmount(balance)} ETH
                </Text>
                <Text fontSize="xs" color="gray.500">
                  ${balanceUSD}
                </Text>
              </Box>
              <Box textAlign="right">
                <Text fontSize="lg" fontWeight="bold">
                  {formatEthAmount(target)} ETH
                </Text>
                <Text fontSize="xs" color="gray.500" fontWeight="normal">
                  ${targetUSD}
                </Text>
              </Box>
            </Flex>
          </Stack>

          {/* Progress Bar */}
          <Box mb={3}>
            <Flex justify="space-between" mb={1}>
              <Text fontSize="xs" fontWeight="bold">
                Progress
              </Text>
              <Text fontSize="xs" fontWeight="bold" color={progressColor + ".500"}>
                {formatProgressPercent(progressPercent)}
              </Text>
            </Flex>
            <Progress value={progressPercent} colorScheme={progressColor} size="sm" rounded="full" />
          </Box>

          {/* Donors info */}
          {donorCount > 0 && (
            <Text fontSize="xs" color="gray.600" textAlign="center">
              {donorCount} donor{donorCount !== 1 ? "s" : ""}
            </Text>
          )}
        </Box>
      </Box>
    </NextLink>
  );
}
