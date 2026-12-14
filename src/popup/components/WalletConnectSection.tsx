import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  HStack,
  Text,
  Textarea,
  useToast,
  VStack,
  Spinner,
  Input,
} from '@chakra-ui/react';
import {
  describeInvalidWalletConnectUri,
  disconnectSession,
  isValidWalletConnectUri,
  isWalletConnectConfigured,
  listActiveSessions,
  MISSING_PROJECT_ID_MESSAGE,
  normalizeWalletConnectUri,
  pairWithUri,
  subscribeWalletConnectUi,
  scanWalletConnectQrFromScreen,
  scanWalletConnectQrFromFile,
  scanWalletConnectQrFromClipboardImage,
  startCameraStream,
  stopMediaStream,
  scanWalletConnectQrFromVideo,
  describeCameraError,
  scanWalletConnectQrFromNativeCamera,
  scanWalletConnectQrFromNativeGallery,
  type WcSessionSummary,
  type WcQrScanResult,
} from '@/lib/walletconnect';
import { isNativePlatform } from '@/platform/native';

type Props = {
  walletUnlocked: boolean;
};

const WalletConnectSection: React.FC<Props> = ({ walletUnlocked }) => {
  const toast = useToast();
  const configured = isWalletConnectConfigured();
  const native = isNativePlatform();
  const [uri, setUri] = useState('');
  const [pairing, setPairing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [sessions, setSessions] = useState<WcSessionSummary[]>([]);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const refreshSessions = useCallback(() => {
    setSessions(listActiveSessions());
  }, []);

  const stopCamera = useCallback(() => {
    stopMediaStream(cameraStreamRef.current);
    cameraStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopMediaStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!configured || !walletUnlocked) return;
    // Subscribe only — WalletKit Core starts on first pairWithUri (not at Settings
    // open). Early Core init without topics broke cosmos_getAccounts vs BeeZee DEX.
    setStarting(false);
    setStartError(null);
    refreshSessions();
    const unsub = subscribeWalletConnectUi((event) => {
      if (event.type === 'sessions_changed') {
        setSessions(event.sessions);
      }
    });
    return () => {
      unsub();
    };
  }, [configured, walletUnlocked, refreshSessions]);

  const pairNormalizedUri = async (rawUri: string) => {
    const normalized = normalizeWalletConnectUri(rawUri);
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
      stopCamera();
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

  const handlePair = async () => {
    await pairNormalizedUri(uri);
  };

  const applyScanResult = async (result: WcQrScanResult) => {
    if (!result.ok) {
      toast({
        title: 'QR scan',
        description: result.message,
        status: 'warning',
        duration: 4500,
      });
      return;
    }
    setUri(result.uri);
    await pairNormalizedUri(result.uri);
  };

  const handleScanFromScreen = async () => {
    setScanning(true);
    try {
      const result = await scanWalletConnectQrFromScreen();
      await applyScanResult(result);
    } finally {
      setScanning(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setScanning(true);
    try {
      const result = await scanWalletConnectQrFromFile(file);
      await applyScanResult(result);
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePaste = async (event: React.ClipboardEvent) => {
    if (pairing || scanning || Boolean(startError)) return;
    const result = await scanWalletConnectQrFromClipboardImage(event.clipboardData);
    if (!result) return;
    event.preventDefault();
    setScanning(true);
    try {
      await applyScanResult(result);
    } finally {
      setScanning(false);
    }
  };

  const handleNativeCamera = async () => {
    setScanning(true);
    try {
      const result = await scanWalletConnectQrFromNativeCamera();
      await applyScanResult(result);
    } finally {
      setScanning(false);
    }
  };

  const handleNativeGallery = async () => {
    setScanning(true);
    try {
      const result = await scanWalletConnectQrFromNativeGallery();
      await applyScanResult(result);
    } finally {
      setScanning(false);
    }
  };

  const handleStartCamera = async () => {
    setScanning(true);
    try {
      const stream = await startCameraStream();
      cameraStreamRef.current = stream;
      setCameraActive(true);
      // Attach after state update / paint
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {
            // Autoplay can fail if muted flag is ignored; user can still scan.
          });
        }
      });
    } catch (err) {
      toast({
        title: 'Camera',
        description: describeCameraError(err),
        status: 'warning',
        duration: 4500,
      });
      stopCamera();
    } finally {
      setScanning(false);
    }
  };

  const handleScanCameraFrame = async () => {
    const video = videoRef.current;
    if (!video) return;
    setScanning(true);
    try {
      const result = scanWalletConnectQrFromVideo(video);
      await applyScanResult(result);
    } catch (err) {
      toast({
        title: 'QR scan',
        description: err instanceof Error ? err.message : 'Could not scan camera frame',
        status: 'warning',
        duration: 4500,
      });
    } finally {
      setScanning(false);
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
      <Text fontSize="xs" color="gray.500">
        {MISSING_PROJECT_ID_MESSAGE}
      </Text>
    );
  }

  if (!walletUnlocked) {
    return (
      <Text fontSize="xs" color="gray.500">
        Unlock your wallet to pair with dApps via WalletConnect.
      </Text>
    );
  }

  const busy = pairing || scanning || Boolean(startError);

  return (
    <VStack align="stretch" spacing={3} onPaste={(e) => void handlePaste(e)}>
      <Text fontSize="xs" color="gray.500">
        Paste a{' '}
        <Text as="span" color="cyan.400">
          wc:
        </Text>{' '}
        URI, or scan a WalletConnect QR from a dApp when copy is unavailable. Keep this wallet
        open while connected so signing requests can be approved.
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
        isDisabled={!uri.trim() || busy}
      >
        Pair
      </Button>

      <Box>
        <Text fontSize="xs" color="gray.400" mb={2}>
          Pair from QR
        </Text>
        <VStack align="stretch" spacing={2}>
          {native ? (
            <>
              <Button
                size="sm"
                variant="outline"
                borderColor="#3a3a3a"
                onClick={() => void handleNativeCamera()}
                isLoading={scanning}
                isDisabled={busy}
              >
                Take photo of QR
              </Button>
              <Button
                size="sm"
                variant="outline"
                borderColor="#3a3a3a"
                onClick={() => void handleNativeGallery()}
                isDisabled={busy}
              >
                Choose from gallery
              </Button>
              <Text fontSize="xs" color="gray.600">
                Opens the system camera, then reads the QR from the photo. You can also paste a
                wc: link above.
              </Text>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                borderColor="#3a3a3a"
                onClick={() => void handleScanFromScreen()}
                isLoading={scanning}
                isDisabled={busy}
              >
                Scan QR from screen
              </Button>
              <Button
                size="sm"
                variant="outline"
                borderColor="#3a3a3a"
                onClick={() => fileInputRef.current?.click()}
                isDisabled={busy}
              >
                Choose QR image file
              </Button>
              <Input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                display="none"
                onChange={(e) => void handleFileSelected(e.target.files?.[0])}
              />
              <Text fontSize="xs" color="gray.600">
                You can also paste a screenshot here.
              </Text>
              {!cameraActive ? (
                <Button
                  size="sm"
                  variant="outline"
                  borderColor="#3a3a3a"
                  onClick={() => void handleStartCamera()}
                  isDisabled={busy}
                >
                  Scan with camera
                </Button>
              ) : (
                <VStack align="stretch" spacing={2}>
                  <Box
                    borderRadius="md"
                    overflow="hidden"
                    borderWidth="1px"
                    borderColor="#1a1a1a"
                    bg="#000"
                  >
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      autoPlay
                      style={{
                        width: '100%',
                        display: 'block',
                        maxHeight: 220,
                        objectFit: 'cover',
                      }}
                    />
                  </Box>
                  <HStack>
                    <Button
                      size="sm"
                      colorScheme="cyan"
                      flex={1}
                      onClick={() => void handleScanCameraFrame()}
                      isLoading={scanning}
                      isDisabled={pairing}
                    >
                      Capture QR
                    </Button>
                    <Button size="sm" variant="ghost" onClick={stopCamera} isDisabled={pairing}>
                      Stop
                    </Button>
                  </HStack>
                </VStack>
              )}
            </>
          )}
        </VStack>
      </Box>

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
