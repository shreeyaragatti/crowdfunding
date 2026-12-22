import Web3 from "web3";
import chainConfig from "../lib/blockchainConfig";

let web3;

if (typeof window !== "undefined" && typeof window.ethereum !== "undefined") {
  // Web3 v1's RequestManager subscribes to legacy provider events (including
  // `close`) whenever the provider exposes `.on`. Wrap MetaMask's EIP-1193
  // provider with only `request` so no deprecated listeners are registered.
  // Wallet events are handled in lib/walletContext with accountsChanged,
  // chainChanged, and disconnect.
  const injectedProvider = {
    request: (args) => window.ethereum.request(args),
  };
  web3 = new Web3(injectedProvider);
} else {
  const providerUrl = chainConfig.rpcUrl || "http://127.0.0.1:8545";
  const provider = new Web3.providers.HttpProvider(providerUrl);
  web3 = new Web3(provider);
}

export default web3;
