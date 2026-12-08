import jsQR from 'jsqr';
import {
  WC_QR_MESSAGES,
  decodeQrTextFromImageData,
  pairWalletConnectFromImageData,
  walletConnectUriFromDecodedText,
  walletConnectUriFromImageData,
} from '@/lib/walletconnect/qr';

jest.mock('jsqr', () => jest.fn());

const mockedJsQR = jsQR as unknown as jest.Mock;

const SAMPLE_WC_URI =
  'wc:1234567890abcdef1234567890abcdef@2?relay-protocol=irn&symKey=0123456789abcdef0123456789abcdef';

function fakeImageData(width = 2, height = 2): ImageData {
  return {
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
    colorSpace: 'srgb',
  } as ImageData;
}

describe('walletconnect qr decode', () => {
  beforeEach(() => {
    mockedJsQR.mockReset();
  });

  it('accepts a decoded WalletConnect v2 URI', () => {
    const result = walletConnectUriFromDecodedText(`  ${SAMPLE_WC_URI}  `);
    expect(result).toEqual({ ok: true, uri: SAMPLE_WC_URI });
  });

  it('reports no QR when the payload is empty', () => {
    expect(walletConnectUriFromDecodedText(null)).toEqual({
      ok: false,
      reason: 'no_qr',
      message: WC_QR_MESSAGES.no_qr,
    });
    expect(walletConnectUriFromDecodedText('   ')).toMatchObject({
      ok: false,
      reason: 'no_qr',
    });
  });

  it('rejects non-WalletConnect QR payloads', () => {
    expect(walletConnectUriFromDecodedText('https://dex.getbze.com')).toEqual({
      ok: false,
      reason: 'not_wc',
      message: WC_QR_MESSAGES.not_wc,
    });
  });

  it('rejects malformed wc URIs', () => {
    const result = walletConnectUriFromDecodedText('wc:legacy@1?bridge=https://bridge.walletconnect.org');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('invalid_wc');
      expect(result.message).toMatch(/v2/i);
    }
  });

  it('decodes image pixels via jsQR', () => {
    mockedJsQR.mockReturnValue({ data: SAMPLE_WC_URI });
    const image = fakeImageData();
    expect(decodeQrTextFromImageData(image)).toBe(SAMPLE_WC_URI);
    expect(mockedJsQR).toHaveBeenCalledWith(image.data, image.width, image.height, {
      inversionAttempts: 'attemptBoth',
    });
  });

  it('maps missing QR pixels to no_qr', () => {
    mockedJsQR.mockReturnValue(null);
    expect(walletConnectUriFromImageData(fakeImageData())).toEqual({
      ok: false,
      reason: 'no_qr',
      message: WC_QR_MESSAGES.no_qr,
    });
  });
});

describe('walletconnect decode-to-pair path', () => {
  beforeEach(() => {
    mockedJsQR.mockReset();
  });

  it('pairs when the image contains a valid wc URI', async () => {
    mockedJsQR.mockReturnValue({ data: SAMPLE_WC_URI });
    const pair = jest.fn().mockResolvedValue(undefined);

    const result = await pairWalletConnectFromImageData(fakeImageData(), pair);

    expect(result).toEqual({ ok: true, uri: SAMPLE_WC_URI });
    expect(pair).toHaveBeenCalledTimes(1);
    expect(pair).toHaveBeenCalledWith(SAMPLE_WC_URI);
  });

  it('does not pair when no QR is found', async () => {
    mockedJsQR.mockReturnValue(null);
    const pair = jest.fn();

    const result = await pairWalletConnectFromImageData(fakeImageData(), pair);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('no_qr');
    expect(pair).not.toHaveBeenCalled();
  });

  it('does not pair when the QR is not a WalletConnect URI', async () => {
    mockedJsQR.mockReturnValue({ data: 'https://example.com/connect' });
    const pair = jest.fn();

    const result = await pairWalletConnectFromImageData(fakeImageData(), pair);

    expect(result).toEqual({
      ok: false,
      reason: 'not_wc',
      message: WC_QR_MESSAGES.not_wc,
    });
    expect(pair).not.toHaveBeenCalled();
  });

  it('propagates pairing errors after a successful decode', async () => {
    mockedJsQR.mockReturnValue({ data: SAMPLE_WC_URI });
    const pair = jest.fn().mockRejectedValue(new Error('relay unavailable'));

    await expect(pairWalletConnectFromImageData(fakeImageData(), pair)).rejects.toThrow(
      'relay unavailable'
    );
    expect(pair).toHaveBeenCalledWith(SAMPLE_WC_URI);
  });
});
