import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  HStack,
  Text,
  Textarea,
  useToast,
  VStack,
  Spinner,
} from '@chakra-ui/react';
import {
  describeInvalidWalletConnectUri,
  disconnectSession,
  ensureWalletKitStarted,
  isValidWalletConnectUri,
  isWalletConnectConfigured,
  listActiveSessions,
  MISSING_PROJECT_ID_MESSAGE,
  normalizeWalletConnectUri,
  pairWithUri,
  subscribeWalletConnectUi,
  type WcSessionSummary,
} from '@/lib/walletconnect';

type Props = {
  walletUnlocked: boolean;
};

const WalletConnectSection: React.FC<Props> = ({ walletUnlocked }) => {
  const toast = useToast();
  const configured = isWalletConnectConfigured();
  const [uri, setUri] = useState('');
  const [pairing, setPairing] = useState(false);
  const [sessions, setSessions] = useState<WcSessionSummary[]>([]);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const refreshSessions = useCallback(() => {
    setSessions(listActiveSessions());
  }, []);

  useEffect(() => {
    if (!configured || !walletUnlocked) return;
    let cancelled = false;
    setStarting(true);
    void ensureWalletKitStarted().then((result) => {
      if (cancelled) return;
      setStarting(false);
      if (!result.ok) {
        setStartError(result.error);
        return;
      }
      setStartError(null);
      refreshSessions();
    });
    const unsub = subscribeWalletConnectUi((event) => {
      if (event.type === 'sessions_changed') {
        setSessions(event.sessions);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [configured, walletUnlocked, refreshSessions]);

  const handlePair = async () => {
    const normalized = normalizeWalletConnectUri(uri);
    if (!isValidWalletConnectUri(normalized)) {
      toast({
        title: 'Invalid URI',
        description: describeInvalidWalletConnectUri(normalized),
        status: 'warning',
        duration: 4000,
      });
      return;
    }
    setPairing(true);
    try {
      await pairWithUri(normalized);
      setUri('');
      toast({
        title: 'Pairing started',
        description: 'Approve the session proposal when it appears.',
        status: 'success',
        duration: 3000,
      });
    } catch (err) {
      toast({
        title: 'Pairing failed',
        description: err instanceof Error ? err.message : 'Could not pair',
        status: 'error',
        duration: 5000,
      });
    } finally {
      setPairing(false);
    }
  };

  const handleDisconnect = async (topic: string) => {
    try {
      await disconnectSession(topic);
      toast({ title: 'Disconnected', status: 'info', duration: 2000 });
    } catch (err) {
      toast({
        title: 'Disconnect failed',
        description: err instanceof Error ? err.message : 'Error',
        status: 'error',
        duration: 4000,
      });
    }
  };

  if (!configured) {
    return (
      <Box bg="#111" borderRadius="md" p={3} borderWidth="1px" borderColor="#222">
        <Text fontSize="sm" color="orange.300" fontWeight="medium">
          WalletConnect unavailable
        </Text>
        <Text fontSize="xs" color="gray.500" mt={1}>
          {MISSING_PROJECT_ID_MESSAGE}
        </Text>
      </Box>
    );
  }

  if (!walletUnlocked) {
    return (
      <Text fontSize="xs" color="gray.500">
        Unlock your wallet to pair with dApps via WalletConnect.
      </Text>
    );
  }

  return (
    <VStack align="stretch" spacing={3}>
      <Text fontSize="xs" color="gray.500">
        Paste a <Text as="span" color="cyan.400">wc:</Text> URI from a dApp’s WalletConnect
        modal. Keep this wallet open (side panel or web) while connected so signing requests can
        be approved.
      </Text>

      {starting && (
        <HStack>
          <Spinner size="sm" color="cyan.400" />
          <Text fontSize="xs" color="gray.500">
            Starting WalletConnect…
          </Text>
        </HStack>
      )}

      {startError && (
        <Text fontSize="xs" color="red.400">
          {startError}
        </Text>
      )}

      <Textarea
        value={uri}
        onChange={(e) => setUri(e.target.value)}
        placeholder="wc:…@2?relay-protocol=irn&symKey=…"
        rows={3}
        fontSize="xs"
        bg="#0a0a0a"
        borderColor="#333"
        _placeholder={{ color: 'gray.600' }}
        isDisabled={pairing || Boolean(startError)}
      />
      <Button
        size="sm"
        colorScheme="cyan"
        onClick={() => void handlePair()}
        isLoading={pairing}
        isDisabled={!uri.trim() || Boolean(startError)}
      >
        Pair
      </Button>

      <Box>
        <Text fontSize="sm" color="white" mb={2}>
          Active sessions
        </Text>
        {sessions.length === 0 ? (
          <Text fontSize="xs" color="gray.600">
            No active WalletConnect sessions.
          </Text>
        ) : (
          <VStack align="stretch" spacing={2}>
            {sessions.map((session) => (
              <Box
                key={session.topic}
                bg="#0a0a0a"
                borderRadius="md"
                p={2}
                borderWidth="1px"
                borderColor="#1a1a1a"
              >
                <HStack justify="space-between" align="start">
                  <VStack align="start" spacing={0} flex={1}>
                    <Text fontSize="sm" color="white" noOfLines={1}>
                      {session.peerName}
                    </Text>
                    <Text fontSize="xs" color="gray.500" noOfLines={1}>
                      {session.peerUrl || session.topic.slice(0, 16)}
                    </Text>
                    <Text fontSize="xs" color="gray.600">
                      {session.namespaces.join(', ')}
                      {session.expiry
                        ? ` · expires ${new Date(session.expiry * 1000).toLocaleString()}`
                        : ''}
                    </Text>
                  </VStack>
                  <Button
                    size="xs"
                    variant="outline"
                    colorScheme="red"
                    onClick={() => void handleDisconnect(session.topic)}
                  >
                    Disconnect
                  </Button>
                </HStack>
              </Box>
            ))}
          </VStack>
        )}
      </Box>

    </VStack>
  );
};

export default WalletConnectSection;
