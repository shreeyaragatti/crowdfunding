import { ethers } from "ethers";
import chainConfig from "./blockchainConfig";

const LAST_WALLET_CONNECTOR_KEY = "betterfund:lastWalletConnector";

export const shortAddress = (address, leading = 6, trailing = 4) => {
  if (!address) return "";
  return `${address.slice(0, leading)}...${address.slice(-trailing)}`;
};

export const getStoredWalletConnector = () => {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(LAST_WALLET_CONNECTOR_KEY);
};

export const setStoredWalletConnector = (connector = "injected") => {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(LAST_WALLET_CONNECTOR_KEY, connector);
  }
};

export const clearStoredWalletConnector = () => {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(LAST_WALLET_CONNECTOR_KEY);
  }
};

export const disconnectWallet = (wallet) => {
  clearStoredWalletConnector();
  if (wallet && typeof wallet.reset === "function") {
    wallet.reset();
  }
};

const getActiveChainId = async (provider) => {
  try {
    const network = await provider.getNetwork();
    return Number(network.chainId);
  } catch (error) {
    if (typeof window !== "undefined" && window.ethereum?.chainId) {
      const parsed = Number.parseInt(window.ethereum.chainId, 16);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }
};

export const connectInjectedWallet = async (wallet) => {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error(
      "No injected wallet found. Install MetaMask, then open this app in that browser."
    );
  }
  if (!wallet || typeof wallet.connect !== "function") {
    throw new Error("Wallet provider is not ready.");
  }

  const provider = new ethers.BrowserProvider(window.ethereum);

  await provider.send("eth_requestAccounts", []);

  try {
    await switchToConfiguredNetwork();
  } catch (error) {
    const activeChainId = await getActiveChainId(provider);
    if (activeChainId !== chainConfig.chainId) {
      throw error;
    }
  }

  return wallet.connect();
};

export const switchToConfiguredNetwork = async () => {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error("MetaMask or another injected wallet is required.");
  }

  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainConfig.chainIdHex }],
    });
  } catch (error) {
    if (error?.code !== 4902) {
      throw error;
    }

    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chainConfig.chainIdHex,
          chainName: chainConfig.chainName,
          nativeCurrency: {
            name: chainConfig.nativeCurrencyName,
            symbol: chainConfig.nativeCurrencySymbol,
            decimals: chainConfig.nativeCurrencyDecimals,
          },
          rpcUrls: chainConfig.rpcUrl ? [chainConfig.rpcUrl] : [],
          blockExplorerUrls: chainConfig.explorerUrl
            ? [chainConfig.explorerUrl]
            : [],
        },
      ],
    });
  }
};
