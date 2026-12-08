import React, { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Code,
  Divider,
  HStack,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Text,
  VStack,
  useToast,
} from '@chakra-ui/react';
import { useWalletStore } from '@/store/walletStore';
import { useNetworkStore } from '@/store/networkStore';
import {
  approvePendingProposal,
  approvePendingRequest,
  buildNamespacesInputFromWallet,
  ensureWalletConnectRelayOpen,
  getPendingProposal,
  getPendingRequest,
  isWalletConnectConfigured,
  keepWalletConnectHotAfterApprove,
  rejectPendingProposal,
  rejectPendingRequest,
  setWalletConnectProviders,
  subscribeWalletConnectUi,
  type WcProposalPayload,
  type WcRequestPayload,
} from '@/lib/walletconnect';

/**
 * Mount once in App: wires WalletKit providers, starts the client when unlocked,
 * and shows session proposal / request approval modals.
 */
const WalletConnectHost: React.FC = () => {
  const toast = useToast();
  const { keyring, selectedAccount, phase } = useWalletStore();
  const getEnabledNetworks = useNetworkStore((s) => s.getEnabledNetworks);
  const unlocked = phase.status === 'unlocked' || phase.status === 'demo';

  const [proposal, setProposal] = useState<WcProposalPayload | null>(null);
  const [request, setRequest] = useState<WcRequestPayload | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isWalletConnectConfigured() || !unlocked || !keyring) return;

    setWalletConnectProviders({
      getSignerContext: () => {
        const state = useWalletStore.getState();
        if (!state.keyring || state.phase.status === 'locked' || state.phase.status === 'none') {
          return null;
        }
        return {
          keyring: state.keyring,
          accountIndex: state.selectedAccount?.accountIndex ?? 0,
        };
      },
      getNamespacesInput: () => {
        const state = useWalletStore.getState();
        if (!state.keyring) return null;
        const enabled = useNetworkStore.getState().getEnabledNetworks();
        return buildNamespacesInputFromWallet({
          keyring: state.keyring,
          accountIndex: state.selectedAccount?.accountIndex ?? 0,
          enabledNetworkIds: enabled.map((n) => n.id),
        });
      },
    });

    // Do not init WalletKit here at unlock — pairWithUri/ensureWalletKitStarted in
    // WalletConnectSection starts Core at first pair (matches the live harness that
    // holds vs dex.getbze.com). Early init-without-topics flirts with bad relay state.

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void ensureWalletConnectRelayOpen();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    const unsub = subscribeWalletConnectUi((event) => {
      switch (event.type) {
        case 'session_proposal':
          setProposal(event.proposal);
          break;
        case 'session_request':
          setRequest(event.request);
          break;
        case 'error':
          toast({ title: 'WalletConnect', description: event.message, status: 'error' });
          break;
        case 'sessions_changed':
          break;
        default: {
          const _exhaustive: never = event;
          void _exhaustive;
        }
      }
    });

    // Recover pending events if UI remounted mid-flow
    setProposal(getPendingProposal());
    setRequest(getPendingRequest());

    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [unlocked, keyring, selectedAccount, getEnabledNetworks, toast]);

  const onApproveProposal = async () => {
    setBusy(true);
    try {
      await approvePendingProposal();
      setProposal(null);
      // DEX probes cosmos_getAccounts on settle and again ~2s later (health check).
      // Keep this tab's relay/event loop warm even if focus moves to the dApp.
      void keepWalletConnectHotAfterApprove();
      toast({
        title: 'Session approved',
        description: 'Keep Vidulum open a few seconds while the dApp finishes connecting.',
        status: 'success',
        duration: 4500,
      });
    } catch (err) {
      toast({
        title: 'Could not approve session',
        description: err instanceof Error ? err.message : 'Error',
        status: 'error',
        duration: 5000,
      });
    } finally {
      setBusy(false);
    }
  };

  const onRejectProposal = async () => {
    setBusy(true);
    try {
      await rejectPendingProposal();
      setProposal(null);
    } finally {
      setBusy(false);
    }
  };

  const onApproveRequest = async () => {
    setBusy(true);
    try {
      await approvePendingRequest();
      setRequest(null);
      toast({ title: 'Request signed', status: 'success', duration: 2500 });
    } catch (err) {
      toast({
        title: 'Signing failed',
        description: err instanceof Error ? err.message : 'Error',
        status: 'error',
        duration: 5000,
      });
      setRequest(null);
    } finally {
      setBusy(false);
    }
  };

  const onRejectRequest = async () => {
    setBusy(true);
    try {
      await rejectPendingRequest();
      setRequest(null);
    } finally {
      setBusy(false);
    }
  };

  const requiredChains = proposal
    ? Object.values(proposal.params.requiredNamespaces || {})
        .flatMap((ns) => ns.chains || [])
        .join(', ')
    : '';
  const optionalChains = proposal
    ? Object.values(proposal.params.optionalNamespaces || {})
        .flatMap((ns) => ns.chains || [])
        .join(', ')
    : '';

  return (
    <>
      <Modal isOpen={Boolean(proposal)} onClose={() => void onRejectProposal()} isCentered size="sm">
        <ModalOverlay bg="blackAlpha.800" />
        <ModalContent bg="#111" color="white" borderColor="#333" borderWidth="1px">
          <ModalHeader fontSize="md">WalletConnect session</ModalHeader>
          <ModalBody>
            <VStack align="stretch" spacing={3}>
              <Text fontSize="sm">{proposal?.params.proposer.metadata.name || 'Unknown dApp'}</Text>
              <Text fontSize="xs" color="gray.500">
                {proposal?.params.proposer.metadata.url}
              </Text>
              <Divider borderColor="#222" />
              {requiredChains && (
                <Box>
                  <Text fontSize="xs" color="gray.400">
                    Required chains
                  </Text>
                  <Text fontSize="xs">{requiredChains}</Text>
                </Box>
              )}
              {optionalChains && (
                <Box>
                  <Text fontSize="xs" color="gray.400">
                    Optional chains
                  </Text>
                  <Text fontSize="xs">{optionalChains}</Text>
                </Box>
              )}
              <Text fontSize="xs" color="gray.500">
                Approving shares the accounts for your enabled Cosmos, EVM, and Solana networks.
              </Text>
            </VStack>
          </ModalBody>
          <ModalFooter>
            <HStack spacing={2} w="full">
              <Button flex={1} variant="ghost" onClick={() => void onRejectProposal()} isDisabled={busy}>
                Reject
              </Button>
              <Button
                flex={1}
                colorScheme="cyan"
                onClick={() => void onApproveProposal()}
                isLoading={busy}
              >
                Approve
              </Button>
            </HStack>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <Modal isOpen={Boolean(request)} onClose={() => void onRejectRequest()} isCentered size="sm">
        <ModalOverlay bg="blackAlpha.800" />
        <ModalContent bg="#111" color="white" borderColor="#333" borderWidth="1px">
          <ModalHeader fontSize="md">Sign request</ModalHeader>
          <ModalBody>
            <VStack align="stretch" spacing={3}>
              <Text fontSize="sm">{request?.peerName || 'dApp'}</Text>
              <Text fontSize="xs" color="gray.500">
                {request?.params.chainId}
              </Text>
              <Text fontSize="sm" color="cyan.300">
                {request?.params.request.method}
              </Text>
              <Code
                fontSize="xs"
                whiteSpace="pre-wrap"
                bg="#0a0a0a"
                p={2}
                borderRadius="md"
                maxH="160px"
                overflowY="auto"
              >
                {JSON.stringify(request?.params.request.params, null, 2)}
              </Code>
            </VStack>
          </ModalBody>
          <ModalFooter>
            <HStack spacing={2} w="full">
              <Button flex={1} variant="ghost" onClick={() => void onRejectRequest()} isDisabled={busy}>
                Reject
              </Button>
              <Button
                flex={1}
                colorScheme="cyan"
                onClick={() => void onApproveRequest()}
                isLoading={busy}
              >
                Sign
              </Button>
            </HStack>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
};

export default WalletConnectHost;
