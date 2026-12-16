import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import {
  Box,
  Button,
  ChakraProvider,
  extendTheme,
  Flex,
  HStack,
  IconButton,
  Link,
  Icon,
  VStack,
} from '@chakra-ui/react';
import { AddIcon, CloseIcon } from '@chakra-ui/icons';
import { StatusBar, Style } from '@capacitor/status-bar';
import App from '@/popup/App';
import { initDeveloperModeLogging } from '@/lib/debug/developerMode';
import { isNativePlatform } from '@/platform/native';

/** Signed Android APK release (not AAB). */
const ANDROID_APK_RELEASE_URL =
  'https://github.com/Corey-Code/vidulum-app/releases/tag/android-v1.0-apk';

/**
 * No Chrome Web Store / Firefox Add-ons listing URL lives in this repo yet.
 * Point at the documented from-source install until a store URL is published.
 */
const EXTENSION_INSTALL_URL =
  'https://github.com/Corey-Code/vidulum-app#browser-extension';

const PLATFORM_FAB_MENU_ID = 'vidulum-platform-fab-menu';

// GitHub icon (simple SVG path)
const GitHubIcon: React.FC<{ boxSize?: string | number }> = ({ boxSize = 5 }) => (
  <Icon viewBox="0 0 24 24" boxSize={boxSize} fill="currentColor">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
  </Icon>
);

// X (formerly Twitter) logo
const XIcon: React.FC<{ boxSize?: string | number }> = ({ boxSize = 5 }) => (
  <Icon viewBox="0 0 24 24" boxSize={boxSize} fill="currentColor">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </Icon>
);

const theme = extendTheme({
  config: {
    initialColorMode: 'dark',
    useSystemColorMode: false,
  },
  colors: {
    brand: {
      50: '#ffe5e5',
      100: '#ffb8b8',
      200: '#ff8a8a',
      300: '#ff5c5c',
      400: '#ff2e2e',
      500: '#e60000',
      600: '#b30000',
      700: '#800000',
      800: '#4d0000',
      900: '#1a0000',
    },
  },
});

void initDeveloperModeLogging();

const isNative = isNativePlatform();

async function configureNativeChrome(): Promise<void> {
  if (!isNative) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#00000000' });
    await StatusBar.hide();
  } catch {
    // Plugin unavailable in some preview contexts.
  }
}

/**
 * Web-only platform picker: fixed FAB expands to web / extension / Android.
 * Not rendered on Capacitor native (Android/iOS shell).
 */
const PlatformFab: React.FC<{ onOpenWebWallet: () => void }> = ({ onOpenWebWallet }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((prev) => !prev), []);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) {
        close();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open, close]);

  const handleOpenWebWallet = () => {
    close();
    onOpenWebWallet();
  };

  return (
    <Box
      ref={rootRef}
      position="fixed"
      zIndex={1400}
      bottom="calc(1rem + env(safe-area-inset-bottom, 0px))"
      right="calc(1rem + env(safe-area-inset-right, 0px))"
      display="flex"
      flexDirection="column"
      alignItems="flex-end"
      gap={2}
    >
      {open ? (
        <VStack
          id={PLATFORM_FAB_MENU_ID}
          role="menu"
          aria-label="Get Vidulum"
          align="stretch"
          spacing={2}
          minW="220px"
          p={2}
          borderRadius="xl"
          bg="#141414"
          border="1px solid"
          borderColor="whiteAlpha.200"
          boxShadow="0 12px 32px rgba(0, 0, 0, 0.45)"
        >
          <Button
            role="menuitem"
            size="md"
            justifyContent="flex-start"
            bg="cyan.500"
            color="white"
            _hover={{ bg: 'cyan.600' }}
            borderRadius="lg"
            onClick={handleOpenWebWallet}
          >
            Open web wallet
          </Button>
          <Button
            as={Link}
            role="menuitem"
            href={EXTENSION_INSTALL_URL}
            isExternal
            size="md"
            justifyContent="flex-start"
            variant="ghost"
            color="white"
            _hover={{ bg: 'whiteAlpha.100', textDecoration: 'none' }}
            borderRadius="lg"
            onClick={close}
          >
            Get browser extension
          </Button>
          <Button
            as={Link}
            role="menuitem"
            href={ANDROID_APK_RELEASE_URL}
            isExternal
            size="md"
            justifyContent="flex-start"
            variant="ghost"
            color="white"
            _hover={{ bg: 'whiteAlpha.100', textDecoration: 'none' }}
            borderRadius="lg"
            onClick={close}
          >
            Get Android
          </Button>
        </VStack>
      ) : null}

      <IconButton
        aria-label={open ? 'Close get Vidulum menu' : 'Get Vidulum'}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={PLATFORM_FAB_MENU_ID}
        icon={open ? <CloseIcon boxSize={3} /> : <AddIcon boxSize={3.5} />}
        onClick={toggle}
        w={14}
        h={14}
        borderRadius="full"
        bg="cyan.500"
        color="white"
        _hover={{ bg: 'cyan.600' }}
        _active={{ bg: 'cyan.700' }}
        boxShadow="0 8px 24px rgba(0, 0, 0, 0.4)"
      />
    </Box>
  );
};

/**
 * Web wrapper: compact social/legal header + wallet card + platform FAB.
 * Capacitor native is edge-to-edge; legal links live under Settings → About & Legal.
 */
const WebAppFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [nativeReady, setNativeReady] = useState(!isNative);
  const walletRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isNative) return;
    void configureNativeChrome().finally(() => setNativeReady(true));
  }, []);

  const openWebWallet = useCallback(() => {
    walletRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  if (isNative) {
    return (
      <Flex
        minH="100dvh"
        w="100%"
        direction="column"
        bg="#0a0a0a"
        pt="env(safe-area-inset-top, 0px)"
        pb="env(safe-area-inset-bottom, 0px)"
        pl="env(safe-area-inset-left, 0px)"
        pr="env(safe-area-inset-right, 0px)"
        opacity={nativeReady ? 1 : 0.99}
      >
        <Flex direction="column" w="100%" flex="1" minH={0} overflow="auto" bg="#0a0a0a">
          {children}
        </Flex>
      </Flex>
    );
  }

  return (
    <Flex
      minH="100vh"
      w="100%"
      direction="column"
      align="center"
      justify="flex-start"
      bg="linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f0f23 100%)"
      pt={{ base: 3, md: 8 }}
      px={{ base: 0, md: 6 }}
      pb={{ base: 0, md: 6 }}
    >
      <HStack
        spacing={{ base: 3, md: 4 }}
        mb={{ base: 3, md: 4 }}
        px={{ base: 3, md: 0 }}
        flexWrap="wrap"
        justify="center"
        fontSize={{ base: 'sm', md: 'md' }}
        flexShrink={0}
      >
        <Link
          href="https://github.com/corey-code/vidulum-app"
          isExternal
          color="white"
          opacity={0.7}
          _hover={{ opacity: 1 }}
          aria-label="GitHub"
        >
          <GitHubIcon boxSize={6} />
        </Link>
        <Link
          href="https://x.com/VidulumApp"
          isExternal
          color="white"
          opacity={0.7}
          _hover={{ opacity: 1 }}
          aria-label="X"
        >
          <XIcon boxSize={6} />
        </Link>
        <Link
          href="https://vidulum.app/terms"
          isExternal
          color="white"
          opacity={0.7}
          _hover={{ opacity: 1, textDecoration: 'underline' }}
          fontWeight="medium"
        >
          Terms of Use
        </Link>
        <Link
          href="https://vidulum.app/privacy"
          isExternal
          color="white"
          opacity={0.7}
          _hover={{ opacity: 1, textDecoration: 'underline' }}
          fontWeight="medium"
        >
          Privacy Policy
        </Link>
      </HStack>

      <Flex
        ref={walletRef}
        id="wallet"
        direction="column"
        w="100%"
        maxW="400px"
        flex="1"
        minH={{ base: 0, md: '700px' }}
        maxH={{ base: 'none', md: '85vh' }}
        overflow="auto"
        borderRadius={{ base: 0, md: 'xl' }}
        boxShadow={{ base: 'none', md: '0 25px 50px -12px rgba(0, 0, 0, 0.6)' }}
        border={{ base: 'none', md: '1px solid rgba(255, 255, 255, 0.1)' }}
        bg="#0a0a0a"
      >
        {children}
      </Flex>

      <PlatformFab onOpenWebWallet={openWebWallet} />
    </Flex>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ChakraProvider
      theme={theme}
      toastOptions={{
        defaultOptions: {
          position: 'top',
        },
      }}
    >
      <WebAppFrame>
        <App />
      </WebAppFrame>
    </ChakraProvider>
  </React.StrictMode>
);
