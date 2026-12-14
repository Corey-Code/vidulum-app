import React, { useState, useEffect } from 'react';
import {
  Box,
  VStack,
  HStack,
  Text,
  Button,
  IconButton,
  Input,
  Divider,
  Switch,
  useToast,
  Collapse,
} from '@chakra-ui/react';
import { ArrowBackIcon, ChevronDownIcon, ChevronUpIcon } from '@chakra-ui/icons';
import browser from 'webextension-polyfill';
import { useWalletStore } from '@/store/walletStore';
import { EncryptedStorage } from '@/lib/storage/encrypted-storage';
import { DEMO_MNEMONIC, isDemoSession } from '@/lib/demo/session';
import { FEATURES } from '@/lib/config/features';
import { setDeveloperModeLogging } from '@/lib/debug/developerMode';
import WalletConnectSection from '@/popup/components/WalletConnectSection';
import AboutLegalSection from '@/popup/components/AboutLegalSection';
import { isNativePlatform } from '@/platform/native';

// Settings storage key (must match inject.ts)
const SETTINGS_KEY = 'vidulum_settings';

interface FeatureSettings {
  AUTO_OPEN_POPUP?: boolean;
  TX_TRANSLATION?: boolean;
  DEVELOPER_MODE?: boolean;
}

interface SettingsProps {
  onBack: () => void;
}

const Settings: React.FC<SettingsProps> = ({ onBack }) => {
  const { accounts, autoLockMinutes, setAutoLockMinutes, lock, phase } = useWalletStore();
  const walletUnlocked = phase.status === 'unlocked' || phase.status === 'demo';
  const toast = useToast();

  const skipDemoSave = () => {
    if (!isDemoSession()) return false;
    toast({
      title: 'Demo only',
      description: 'That change was not saved.',
      status: 'info',
      duration: 2000,
    });
    return true;
  };

  const [loadingSettings, setLoadingSettings] = useState(true);

  // Feature flags state
  const [featureSettings, setFeatureSettings] = useState<FeatureSettings>({
    AUTO_OPEN_POPUP: FEATURES.AUTO_OPEN_POPUP,
    TX_TRANSLATION: FEATURES.TX_TRANSLATION,
    DEVELOPER_MODE: FEATURES.DEVELOPER_MODE,
  });
  const [featuresExpanded, setFeaturesExpanded] = useState(false);
  const [walletConnectExpanded, setWalletConnectExpanded] = useState(true);

  // Load settings on mount
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const result = await browser.storage.local.get(SETTINGS_KEY);
        const settings = result[SETTINGS_KEY] || {};

        // Drop removed third-party injection keys from persisted settings.
        let settingsChanged = false;
        if (
          'providers' in settings ||
          'enableKeplrInjection' in settings ||
          'enableMetamaskInjection' in settings ||
          'enablePhantomInjection' in settings ||
          'enableCoinbaseInjection' in settings
        ) {
          delete settings.providers;
          delete settings.enableKeplrInjection;
          delete settings.enableMetamaskInjection;
          delete settings.enablePhantomInjection;
          delete settings.enableCoinbaseInjection;
          settingsChanged = true;
        }
        if (settings.features?.VIDULUM_INJECTION !== undefined) {
          delete settings.features.VIDULUM_INJECTION;
          settingsChanged = true;
        }
        if (settings.features?.KEPLR_INJECTION !== undefined) {
          delete settings.features.KEPLR_INJECTION;
          settingsChanged = true;
        }
        if (settings.features?.WALLET_CONNECT !== undefined) {
          delete settings.features.WALLET_CONNECT;
          settingsChanged = true;
        }
        if (settingsChanged) {
          await browser.storage.local.set({ [SETTINGS_KEY]: settings });
        }

        // Load feature settings
        setFeatureSettings({
          AUTO_OPEN_POPUP: settings.features?.AUTO_OPEN_POPUP ?? FEATURES.AUTO_OPEN_POPUP,
          TX_TRANSLATION: settings.features?.TX_TRANSLATION ?? FEATURES.TX_TRANSLATION,
          DEVELOPER_MODE: settings.features?.DEVELOPER_MODE ?? FEATURES.DEVELOPER_MODE,
        });
      } catch (error) {
        // Storage access failed, use default
        console.error('Failed to load settings from storage', error);
      } finally {
        setLoadingSettings(false);
      }
    };
    loadSettings();
  }, []);

  // Handle feature toggle
  const handleFeatureToggle = async (featureKey: keyof FeatureSettings, enabled: boolean) => {
    setFeatureSettings((prev) => ({ ...prev, [featureKey]: enabled }));
    if (featureKey === 'DEVELOPER_MODE') {
      setDeveloperModeLogging(enabled);
    }
    if (skipDemoSave()) return;
    try {
      const result = await browser.storage.local.get(SETTINGS_KEY);
      const settings = result[SETTINGS_KEY] || {};
      settings.features = { ...(settings.features || {}), [featureKey]: enabled };
      await browser.storage.local.set({ [SETTINGS_KEY]: settings });
      toast({
        title: enabled ? 'Feature enabled' : 'Feature disabled',
        description: 'Changes may require page refresh',
        status: 'success',
        duration: 2000,
      });
    } catch (error) {
      console.error('Failed to save feature setting:', error);
      toast({
        title: 'Failed to save setting',
        status: 'error',
        duration: 2000,
      });
      setFeatureSettings((prev) => ({ ...prev, [featureKey]: !enabled })); // Revert
      if (featureKey === 'DEVELOPER_MODE') {
        setDeveloperModeLogging(!enabled);
      }
    }
  };

  // Reveal keys state
  const [revealStep, setRevealStep] = useState<'hidden' | 'password' | 'revealed'>('hidden');
  const [revealPassword, setRevealPassword] = useState('');
  const [revealLoading, setRevealLoading] = useState(false);
  const [revealedMnemonic, setRevealedMnemonic] = useState('');
  const [revealedImportedMnemonics, setRevealedImportedMnemonics] = useState<
    { address: string; name: string; mnemonic: string }[]
  >([]);

  const resetRevealState = () => {
    setRevealStep('hidden');
    setRevealPassword('');
    setRevealedMnemonic('');
    setRevealedImportedMnemonics([]);
  };

  const handleRevealKeys = async () => {
    if (!revealPassword) {
      toast({ title: 'Password required', status: 'error', duration: 2000 });
      return;
    }

    setRevealLoading(true);
    try {
      if (isDemoSession()) {
        setRevealedMnemonic(DEMO_MNEMONIC);
        setRevealedImportedMnemonics([]);
        setRevealStep('revealed');
        return;
      }

      // Load main wallet mnemonic
      const wallet = await EncryptedStorage.loadWallet(revealPassword);
      if (!wallet) {
        throw new Error('Invalid password');
      }
      setRevealedMnemonic(wallet.mnemonic);

      // Load imported account mnemonics
      const importedAccounts = accounts.filter((acc) => acc.id.startsWith('imported-'));
      const importedMnemonics: { address: string; name: string; mnemonic: string }[] = [];

      for (const acc of importedAccounts) {
        const mnemonic = await EncryptedStorage.getImportedAccountMnemonic(
          acc.address,
          revealPassword
        );
        if (mnemonic) {
          importedMnemonics.push({
            address: acc.address,
            name: acc.name,
            mnemonic,
          });
        }
      }
      setRevealedImportedMnemonics(importedMnemonics);

      setRevealStep('revealed');
    } catch (error) {
      console.error('Failed to reveal keys:', error);
      toast({
        title: 'Failed to reveal',
        description: 'Invalid password',
        status: 'error',
        duration: 3000,
      });
    } finally {
      setRevealLoading(false);
    }
  };

  const handleLock = () => {
    lock();
    resetRevealState();
  };

  const handleOpenSidePanel = async () => {
    try {
      const sidePanel = (chrome as typeof chrome & { sidePanel?: any }).sidePanel;
      if (!sidePanel?.open) {
        throw new Error('Chrome side panel is not available in this browser.');
      }

      // Keep this call directly in the click handler so Chrome treats it as user gesture.
      await sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
      window.close();
    } catch (error) {
      toast({
        title: 'Could not open side panel',
        description:
          error instanceof Error
            ? error.message
            : 'This browser may not support the Chrome side panel API.',
        status: 'warning',
        duration: 3500,
      });
    }
  };

  return (
    <Box h="full" bg="#0a0a0a" display="flex" flexDirection="column" color="white">
      {/* Header */}
      <HStack px={4} py={3} borderBottom="1px" borderColor="#2a2a2a">
        <IconButton
          aria-label="Back"
          icon={<ArrowBackIcon />}
          variant="ghost"
          size="sm"
          color="gray.400"
          _hover={{ color: 'white' }}
          onClick={onBack}
        />
        <Text fontSize="lg" fontWeight="semibold" flex={1}>
          Settings
        </Text>
      </HStack>

      {/* Content */}
      <Box flex={1} overflowY="auto" px={4} py={4}>
        <VStack spacing={5} align="stretch">
          {/* Auto-lock Timer */}
          <Box>
            <Text fontSize="sm" color="gray.400" mb={3}>
              Auto-lock Timer
            </Text>
            <HStack spacing={2} flexWrap="wrap">
              {[0, 5, 15, 30, 60].map((minutes) => (
                <Button
                  key={minutes}
                  size="sm"
                  variant={autoLockMinutes === minutes ? 'solid' : 'outline'}
                  colorScheme={autoLockMinutes === minutes ? 'cyan' : 'gray'}
                  borderColor="#3a3a3a"
                  onClick={() => setAutoLockMinutes(minutes)}
                >
                  {minutes === 0 ? 'Never' : `${minutes}m`}
                </Button>
              ))}
            </HStack>
            <Text fontSize="xs" color="gray.500" mt={2}>
              {autoLockMinutes === 0
                ? 'Wallet will only lock when browser closes'
                : `Wallet will lock after ${autoLockMinutes} minutes of inactivity`}
            </Text>
          </Box>

          {!__IS_WEB_BUILD__ && (
            <>
              <Divider borderColor="#2a2a2a" />

              <Box>
                <Text fontSize="sm" color="gray.400" mb={2}>
                  Display Mode
                </Text>
                <Text fontSize="xs" color="gray.500" mb={3}>
                  Keep normal toolbar popup behavior, or pin the wallet to Chrome side panel.
                </Text>
                <Button
                  w="full"
                  variant="outline"
                  borderColor="#3a3a3a"
                  borderRadius="xl"
                  onClick={handleOpenSidePanel}
                >
                  Open in Side Panel
                </Button>
              </Box>
            </>
          )}

          <Divider borderColor="#2a2a2a" />

          {/* WalletConnect (URI pairing + sessions) */}
          <Box>
            <HStack
              justify="space-between"
              align="center"
              cursor="pointer"
              onClick={() => setWalletConnectExpanded(!walletConnectExpanded)}
              _hover={{ bg: 'rgba(255, 255, 255, 0.02)' }}
              p={2}
              borderRadius="md"
              transition="all 0.2s"
            >
              <VStack align="start" spacing={0}>
                <Text fontSize="sm" color="gray.400">
                  WalletConnect
                </Text>
                <Text fontSize="xs" color="gray.600">
                  Pair dApps with a wc: URI
                </Text>
              </VStack>
              <IconButton
                aria-label="Toggle WalletConnect"
                icon={walletConnectExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
                variant="ghost"
                size="sm"
                color="gray.500"
              />
            </HStack>
            <Collapse in={walletConnectExpanded} animateOpacity>
              <Box mt={3} pl={2}>
                <WalletConnectSection walletUnlocked={walletUnlocked} />
              </Box>
            </Collapse>
          </Box>

          <Divider borderColor="#2a2a2a" />

          {/* Features Section (Collapsible) */}
          <Box>
            <HStack
              justify="space-between"
              align="center"
              cursor="pointer"
              onClick={() => setFeaturesExpanded(!featuresExpanded)}
              _hover={{ bg: 'rgba(255, 255, 255, 0.02)' }}
              p={2}
              borderRadius="md"
              transition="all 0.2s"
            >
              <VStack align="start" spacing={0}>
                <Text fontSize="sm" color="gray.400">
                  Advanced Features
                </Text>
                <Text fontSize="xs" color="gray.600">
                  Toggle experimental features
                </Text>
              </VStack>
              <IconButton
                aria-label="Toggle features"
                icon={featuresExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
                variant="ghost"
                size="sm"
                color="gray.500"
              />
            </HStack>

            <Collapse in={featuresExpanded} animateOpacity>
              <VStack spacing={3} align="stretch" mt={3} pl={2}>
                {/* Auto Open Popup */}
                <HStack justify="space-between" align="center">
                  <VStack align="start" spacing={0} flex={1}>
                    <Text fontSize="sm" color="white">
                      Auto-open Popup
                    </Text>
                    <Text fontSize="xs" color="gray.500">
                      Open automatically on approval requests
                    </Text>
                  </VStack>
                  <Switch
                    colorScheme="cyan"
                    isChecked={featureSettings.AUTO_OPEN_POPUP}
                    onChange={(e) => handleFeatureToggle('AUTO_OPEN_POPUP', e.target.checked)}
                    isDisabled={loadingSettings}
                  />
                </HStack>

                <Divider borderColor="#1a1a1a" />

                {/* Transaction Translation */}
                <HStack justify="space-between" align="center">
                  <VStack align="start" spacing={0} flex={1}>
                    <Text fontSize="sm" color="white">
                      Transaction Summary
                    </Text>
                    <Text fontSize="xs" color="gray.500">
                      Show human-readable transaction details
                    </Text>
                  </VStack>
                  <Switch
                    colorScheme="cyan"
                    isChecked={featureSettings.TX_TRANSLATION}
                    onChange={(e) => handleFeatureToggle('TX_TRANSLATION', e.target.checked)}
                    isDisabled={loadingSettings}
                  />
                </HStack>

                <Divider borderColor="#1a1a1a" />

                {/* Developer Mode */}
                <HStack justify="space-between" align="center">
                  <VStack align="start" spacing={0} flex={1}>
                    <Text fontSize="sm" color="white">
                      Developer Mode
                    </Text>
                    <Text fontSize="xs" color="gray.500">
                      Enable console logging for debugging
                    </Text>
                  </VStack>
                  <Switch
                    colorScheme="cyan"
                    isChecked={featureSettings.DEVELOPER_MODE}
                    onChange={(e) => handleFeatureToggle('DEVELOPER_MODE', e.target.checked)}
                    isDisabled={loadingSettings}
                  />
                </HStack>
              </VStack>
            </Collapse>
          </Box>

          <Divider borderColor="#2a2a2a" />

          {/* Reveal Recovery Phrase */}
          <Box>
            <Text fontSize="sm" color="gray.400" mb={3}>
              Recovery Phrase & Keys
            </Text>

            {revealStep === 'hidden' && (
              <Button
                w="full"
                variant="outline"
                borderColor="#F59E0B"
                color="#F59E0B"
                _hover={{ bg: 'rgba(245, 158, 11, 0.1)' }}
                borderRadius="xl"
                onClick={() => setRevealStep('password')}
              >
                Reveal Recovery Phrase
              </Button>
            )}

            {revealStep === 'password' && (
              <VStack spacing={3} align="stretch">
                <Box
                  p={3}
                  bg="rgba(245, 158, 11, 0.1)"
                  borderRadius="lg"
                  border="1px"
                  borderColor="#F59E0B"
                >
                  <Text fontSize="xs" color="#F59E0B">
                    ⚠️ Never share your recovery phrase. Anyone with it can access your funds.
                  </Text>
                </Box>
                <Input
                  type="password"
                  placeholder="Enter your password"
                  value={revealPassword}
                  onChange={(e) => setRevealPassword(e.target.value)}
                  bg="#141414"
                  border="none"
                  borderRadius="xl"
                  _placeholder={{ color: 'gray.600' }}
                  _focus={{ ring: 2, ringColor: 'orange.400' }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRevealKeys();
                  }}
                />
                <HStack spacing={2}>
                  <Button
                    flex={1}
                    colorScheme="orange"
                    borderRadius="xl"
                    isLoading={revealLoading}
                    onClick={handleRevealKeys}
                  >
                    Confirm
                  </Button>
                  <Button flex={1} variant="ghost" onClick={resetRevealState}>
                    Cancel
                  </Button>
                </HStack>
              </VStack>
            )}

            {revealStep === 'revealed' && (
              <VStack spacing={4} align="stretch">
                {/* Main Wallet Mnemonic */}
                <Box>
                  <Text fontSize="xs" color="gray.500" mb={2}>
                    Main Wallet ({accounts.filter((a) => !a.id.startsWith('imported-')).length}{' '}
                    {accounts.filter((a) => !a.id.startsWith('imported-')).length === 1
                      ? 'account'
                      : 'accounts'}
                    )
                  </Text>
                  {isDemoSession() && (
                    <Text fontSize="xs" color="yellow.300" mb={2}>
                      Demo only. This is not a recovery phrase.
                    </Text>
                  )}
                  <Box p={3} bg="#141414" borderRadius="lg" border="1px" borderColor="#2a2a2a">
                    <Text
                      fontSize="xs"
                      fontFamily="mono"
                      color="orange.300"
                      wordBreak="break-word"
                      userSelect="all"
                    >
                      {revealedMnemonic}
                    </Text>
                  </Box>
                  <HStack mt={2} spacing={1} flexWrap="wrap">
                    <Text fontSize="xs" color="gray.400">
                      Accounts:
                    </Text>
                    {accounts
                      .filter((a) => !a.id.startsWith('imported-'))
                      .map((acc, idx, arr) => (
                        <Text key={acc.id} fontSize="xs" color="gray.500">
                          {acc.name}
                          {idx < arr.length - 1 && ','}
                        </Text>
                      ))}
                  </HStack>
                </Box>

                {/* Imported Account Mnemonics */}
                {revealedImportedMnemonics.length > 0 && (
                  <>
                    <Divider borderColor="#2a2a2a" />
                    <Text fontSize="xs" color="gray.500">
                      Imported Accounts
                    </Text>
                    {revealedImportedMnemonics.map((imported) => (
                      <Box key={imported.address}>
                        <Text fontSize="xs" color="gray.400" mb={1}>
                          {imported.name}
                        </Text>
                        <Box
                          p={3}
                          bg="#141414"
                          borderRadius="lg"
                          border="1px"
                          borderColor="#2a2a2a"
                        >
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="orange.300"
                            wordBreak="break-word"
                            userSelect="all"
                          >
                            {imported.mnemonic}
                          </Text>
                        </Box>
                      </Box>
                    ))}
                  </>
                )}

                <Button
                  w="full"
                  variant="outline"
                  borderColor="#3a3a3a"
                  borderRadius="xl"
                  onClick={resetRevealState}
                >
                  Hide
                </Button>
              </VStack>
            )}
          </Box>

          {isNativePlatform() && (
            <>
              <Divider borderColor="#2a2a2a" />
              <AboutLegalSection />
            </>
          )}

          <Divider borderColor="#2a2a2a" />

          {/* Lock Now Button */}
          <Button
            w="full"
            variant="outline"
            borderColor="#EF4444"
            color="#EF4444"
            _hover={{ bg: 'rgba(239, 68, 68, 0.1)' }}
            borderRadius="xl"
            onClick={handleLock}
          >
            Lock Wallet Now
          </Button>

          {/* Version Info */}
          <Box pt={4} textAlign="center">
            <Text fontSize="xs" color="gray.600">
              State v{EncryptedStorage.WALLET_VERSION}
            </Text>
          </Box>
        </VStack>
      </Box>
    </Box>
  );
};

export default Settings;
