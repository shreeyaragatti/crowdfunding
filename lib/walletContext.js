import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ethers } from "ethers";
import {
  clearStoredWalletConnector,
  getStoredWalletConnector,
  setStoredWalletConnector,
} from "./wallet";

const WalletContext = createContext(null);

const initialState = {
  status: "disconnected",
  account: null,
  chainId: null,
  error: null,
};

const MISSING_WALLET_MESSAGE =
  "No injected wallet found. Install MetaMask, then open this app in that browser.";

function getInjectedEthereum() {
  if (typeof window === "undefined") return null;
  return window.ethereum || null;
}

function toChainId(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    const parsed = value.startsWith("0x")
      ? Number.parseInt(value, 16)
      : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function WalletProvider({ children }) {
  const [state, setState] = useState(initialState);

  const connect = useCallback(async () => {
    const ethereum = getInjectedEthereum();
    if (!ethereum) {
      setState({
        status: "error",
        account: null,
        chainId: null,
        error: MISSING_WALLET_MESSAGE,
      });
      throw new Error(MISSING_WALLET_MESSAGE);
    }

    setState((previous) => ({
      ...previous,
      status: "connecting",
      error: null,
    }));

    try {
      const provider = new ethers.BrowserProvider(ethereum);

      await provider.send("eth_requestAccounts", []);

      const signer = await provider.getSigner();
      const walletAddress = await signer.getAddress();
      const network = await provider.getNetwork();
      const chainId = Number(network.chainId);

      setStoredWalletConnector("injected");
      setState({
        status: "connected",
        account: walletAddress,
        chainId,
        error: null,
      });

      return walletAddress;
    } catch (error) {
      setState({
        status: "error",
        account: null,
        chainId: null,
        error: error?.message || "Could not connect wallet.",
      });
      throw error;
    }
  }, []);

  const refresh = useCallback(async () => {
    const ethereum = getInjectedEthereum();
    if (!ethereum || !getStoredWalletConnector()) return null;

    try {
      const provider = new ethers.BrowserProvider(ethereum);
      const accounts = await provider.send("eth_accounts", []);

      if (!Array.isArray(accounts) || !accounts.length) {
        setState({
          status: "disconnected",
          account: null,
          chainId: null,
          error: null,
        });
        return null;
      }

      const signer = await provider.getSigner();
      const walletAddress = await signer.getAddress();
      const network = await provider.getNetwork();

      setState({
        status: "connected",
        account: walletAddress,
        chainId: Number(network.chainId),
        error: null,
      });
      return walletAddress;
    } catch (error) {
      setState({
        status: "disconnected",
        account: null,
        chainId: null,
        error: null,
      });
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    clearStoredWalletConnector();
    setState(initialState);
  }, []);

  useEffect(() => {
    if (getStoredWalletConnector()) {
      refresh();
    }
  }, [refresh]);

  useEffect(() => {
    const ethereum = getInjectedEthereum();
    if (!ethereum || typeof ethereum.on !== "function") return undefined;

    const handleAccountsChanged = (accounts) => {
      const nextAccounts = Array.isArray(accounts) ? accounts : [];

      if (!nextAccounts.length) {
        setState({
          status: "disconnected",
          account: null,
          chainId: null,
          error: null,
        });
        return;
      }

      setState((previous) => {
        if (previous.status !== "connected" && !getStoredWalletConnector()) {
          return previous;
        }

        return {
          status: "connected",
          account: nextAccounts[0],
          chainId: previous.chainId,
          error: null,
        };
      });
    };

    const handleChainChanged = (nextChainId) => {
      const chainId = toChainId(nextChainId);
      if (chainId === null) return;
      setState((previous) => ({ ...previous, chainId }));
    };

    const handleDisconnect = () => {
      setState({
        status: "disconnected",
        account: null,
        chainId: null,
        error: null,
      });
    };

    ethereum.on("accountsChanged", handleAccountsChanged);
    ethereum.on("chainChanged", handleChainChanged);
    ethereum.on("disconnect", handleDisconnect);

    return () => {
      if (typeof ethereum.removeListener === "function") {
        ethereum.removeListener("accountsChanged", handleAccountsChanged);
        ethereum.removeListener("chainChanged", handleChainChanged);
        ethereum.removeListener("disconnect", handleDisconnect);
      }
    };
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      connect,
      refresh,
      reset,
    }),
    [state, connect, refresh, reset]
  );

  return (
    <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
  );
}

export function useWallet() {
  const context = useContext(WalletContext);

  if (!context) {
    throw new Error("useWallet must be used within a WalletProvider.");
  }

  return context;
}
