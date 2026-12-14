import React, { useEffect, useState } from 'react';
import { Box, Flex, HStack, Text, VStack, Icon } from '@chakra-ui/react';
import { ExternalLinkIcon } from '@chakra-ui/icons';
import { Browser } from '@capacitor/browser';
import { App as CapApp } from '@capacitor/app';
import { isNativePlatform } from '@/platform/native';

const GitHubIcon: React.FC<{ boxSize?: string | number }> = ({ boxSize = 4 }) => (
  <Icon viewBox="0 0 24 24" boxSize={boxSize} fill="currentColor">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
  </Icon>
);

const XIcon: React.FC<{ boxSize?: string | number }> = ({ boxSize = 4 }) => (
  <Icon viewBox="0 0 24 24" boxSize={boxSize} fill="currentColor">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </Icon>
);

type LinkRow = {
  id: string;
  label: string;
  description: string;
  href: string;
  icon: React.ReactNode;
};

const LINKS: LinkRow[] = [
  {
    id: 'github',
    label: 'GitHub',
    description: 'Source code & issues',
    href: 'https://github.com/corey-code/vidulum-app',
    icon: <GitHubIcon boxSize={4} />,
  },
  {
    id: 'x',
    label: 'X (Twitter)',
    description: '@VidulumApp',
    href: 'https://x.com/VidulumApp',
    icon: <XIcon boxSize={4} />,
  },
  {
    id: 'terms',
    label: 'Terms of Use',
    description: 'Legal terms',
    href: 'https://github.com/Corey-Code/vidulum-app/blob/develop/TERMS_OF_USE.md',
    icon: (
      <Text as="span" fontSize="xs" fontWeight="bold" color="cyan.400">
        T
      </Text>
    ),
  },
  {
    id: 'privacy',
    label: 'Privacy Policy',
    description: 'How we handle data',
    href: 'https://github.com/Corey-Code/vidulum-app/blob/develop/PRIVACY_POLICY.md',
    icon: (
      <Text as="span" fontSize="xs" fontWeight="bold" color="cyan.400">
        P
      </Text>
    ),
  },
];

async function openExternal(url: string): Promise<void> {
  if (isNativePlatform()) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * About & Legal / Community rows for Settings (native APK).
 * Matches the NetworkManager row language: dark cards, cyan accents, clear affordances.
 */
const AboutLegalSection: React.FC = () => {
  const [versionLabel, setVersionLabel] = useState('1.0');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!isNativePlatform()) return;
      try {
        const info = await CapApp.getInfo();
        if (!cancelled) {
          setVersionLabel(`${info.version} (${info.build})`);
        }
      } catch {
        // Keep package default.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Box>
      <Text fontSize="sm" color="gray.400" mb={1}>
        About & Legal
      </Text>
      <Text fontSize="xs" color="gray.600" mb={3}>
        Community links and legal documents
      </Text>

      <VStack spacing={2} align="stretch">
        {LINKS.map((row) => (
          <Box
            key={row.id}
            bg="#1a1a1a"
            borderRadius="lg"
            borderWidth="1px"
            borderColor="#2a2a2a"
            overflow="hidden"
            transition="all 0.2s"
            _hover={{ borderColor: 'cyan.700', bg: '#222' }}
            cursor="pointer"
            onClick={() => void openExternal(row.href)}
            role="link"
            aria-label={`${row.label} (opens in browser)`}
          >
            <HStack p={3} justify="space-between" spacing={3}>
              <HStack spacing={3} flex={1} minW={0}>
                <Flex
                  w={8}
                  h={8}
                  align="center"
                  justify="center"
                  borderRadius="md"
                  bg="#141414"
                  borderWidth="1px"
                  borderColor="#2a2a2a"
                  flexShrink={0}
                  color="white"
                >
                  {row.icon}
                </Flex>
                <VStack align="start" spacing={0} minW={0}>
                  <Text fontWeight="medium" fontSize="sm" color="white" noOfLines={1}>
                    {row.label}
                  </Text>
                  <Text fontSize="xs" color="gray.500" noOfLines={1}>
                    {row.description}
                  </Text>
                </VStack>
              </HStack>
              <ExternalLinkIcon color="gray.500" boxSize={3.5} flexShrink={0} />
            </HStack>
          </Box>
        ))}

        <Box
          bg="#1a1a1a"
          borderRadius="lg"
          borderWidth="1px"
          borderColor="#2a2a2a"
          p={3}
        >
          <HStack justify="space-between">
            <VStack align="start" spacing={0}>
              <Text fontWeight="medium" fontSize="sm" color="white">
                App version
              </Text>
              <Text fontSize="xs" color="gray.500">
                Vidulum Android
              </Text>
            </VStack>
            <Text fontSize="sm" color="cyan.400" fontFamily="mono">
              {versionLabel}
            </Text>
          </HStack>
        </Box>
      </VStack>
    </Box>
  );
};

export default AboutLegalSection;
