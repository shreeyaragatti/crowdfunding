import "../styles/globals.css";
import { ChakraProvider, extendTheme } from "@chakra-ui/react";
import NavBar from "../components/Navbar";
import Footer from "../components/Footer";
import FloatingChatWidget from "../components/FloatingChatWidget";
import { WalletProvider } from "../lib/walletContext";
import { AuthProvider } from "../lib/authContext";
import "@fontsource/space-grotesk";

const theme = extendTheme({
  fonts: {
    heading: "Space Grotesk",
    body: "Space Grotesk",
  },
});

function MyApp({ Component, pageProps }) {
  return (
    <>
      {" "}
      <ChakraProvider theme={theme}>
        <WalletProvider>
          <AuthProvider>
            <NavBar />
            <Component {...pageProps} />
            <Footer />
            <FloatingChatWidget />
          </AuthProvider>
        </WalletProvider>
      </ChakraProvider>
    </>
  );
}

export default MyApp;
