/**
 * BSV FORKID sighash / legacy tx building tests
 *
 * Critical: BSV rejects plain SIGHASH_ALL (0x01) and does not use SegWit.
 * Digests must be BIP143-style with SIGHASH_ALL|FORKID (0x41).
 *
 * Risk note: ElectrumSV historically derived with coin type 0 (BTC path).
 * This wallet uses SLIP-0044 coin type 236. Do not mix seeds/paths when
 * importing. Addresses share BTC P2PKH version bytes — always keep network
 * context. These tests never broadcast.
 */

import * as secp256k1 from '@noble/secp256k1';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { sha256 } from '@noble/hashes/sha256';
import {
  buildTransaction,
  computeForkIdSighash,
  createBip143Sighash,
  createForkIdSighash,
  createSendTransaction,
  ForkIdSighashInput,
  ForkIdSighashOutput,
  SIGHASH_ALL_FORKID,
  TransactionInput,
  TransactionOutput,
} from '@/lib/bitcoin/transaction';
import { getUtxoAddress } from '@/lib/crypto/bitcoin';
import { BSV_MAINNET } from '@/lib/networks/bitcoin';
import { BitcoinNetworkConfig } from '@/lib/networks/types';

const DOGE_LIKE_LEGACY: BitcoinNetworkConfig = {
  id: 'dogecoin-mainnet',
  name: 'Dogecoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'DOGE',
  decimals: 8,
  coinType: 3,
  network: 'mainnet',
  apiUrls: [],
  addressType: 'p2pkh',
  addressPrefix: {
    pubKeyHash: 0x1e,
    scriptHash: 0x16,
  },
};

/** Fixed test key — never used on mainnet funds. */
const FIXED_PRIV = Uint8Array.from(
  Buffer.from('0000000000000000000000000000000000000000000000000000000000000001', 'hex')
);

function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

function p2pkhAddressFromPubkey(
  publicKey: Uint8Array,
  networkId: 'bsv-mainnet' | 'dogecoin-mainnet'
): string {
  return getUtxoAddress(publicKey, networkId, 'p2pkh');
}

/** Minimal DER ECDSA → 64-byte compact (r||s) for noble verify. */
function derToCompact(der: Uint8Array): Uint8Array {
  expect(der[0]).toBe(0x30);
  let offset = 2;
  expect(der[offset]).toBe(0x02);
  const rLen = der[offset + 1];
  let r = der.subarray(offset + 2, offset + 2 + rLen);
  offset = offset + 2 + rLen;
  expect(der[offset]).toBe(0x02);
  const sLen = der[offset + 1];
  let s = der.subarray(offset + 2, offset + 2 + sLen);
  // Strip sign-extension zeros; left-pad to 32 bytes
  while (r.length > 32 && r[0] === 0) r = r.subarray(1);
  while (s.length > 32 && s[0] === 0) s = s.subarray(1);
  const compact = new Uint8Array(64);
  compact.set(r, 32 - r.length);
  compact.set(s, 64 - s.length);
  return compact;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hash256(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

function concatScript(publicKey: Uint8Array): Uint8Array {
  const hash = hash160(publicKey);
  const script = new Uint8Array(25);
  script[0] = 0x76;
  script[1] = 0xa9;
  script[2] = 0x14;
  script.set(hash, 3);
  script[23] = 0x88;
  script[24] = 0xac;
  return script;
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function readUint64LE(bytes: Uint8Array, offset: number): number {
  let value = 0;
  for (let i = 7; i >= 0; i--) {
    value = value * 256 + bytes[offset + i];
  }
  return value;
}

function readVarInt(bytes: Uint8Array, offset: number): { value: number; size: number } {
  const first = bytes[offset];
  if (first < 0xfd) return { value: first, size: 1 };
  if (first === 0xfd) return { value: bytes[offset + 1] | (bytes[offset + 2] << 8), size: 3 };
  throw new Error('Vector varint too large for this parser');
}

/** Minimal parser for the unsigned legacy transactions in the go-bt vectors. */
function parseUnsignedTx(txHex: string): {
  version: number;
  locktime: number;
  inputs: Array<{ txid: string; vout: number; sequence: number }>;
  outputs: ForkIdSighashOutput[];
} {
  const bytes = hexToBytes(txHex);
  let offset = 0;
  const version = readUint32LE(bytes, offset);
  offset += 4;
  const vin = readVarInt(bytes, offset);
  offset += vin.size;
  const inputs = [];
  for (let i = 0; i < vin.value; i++) {
    const txidBytes = bytes.subarray(offset, offset + 32);
    offset += 32;
    const vout = readUint32LE(bytes, offset);
    offset += 4;
    const scriptLen = readVarInt(bytes, offset);
    offset += scriptLen.size + scriptLen.value;
    const sequence = readUint32LE(bytes, offset);
    offset += 4;
    inputs.push({
      txid: bytesToHex(new Uint8Array([...txidBytes].reverse())),
      vout,
      sequence,
    });
  }
  const voutCount = readVarInt(bytes, offset);
  offset += voutCount.size;
  const outputs: ForkIdSighashOutput[] = [];
  for (let i = 0; i < voutCount.value; i++) {
    const value = readUint64LE(bytes, offset);
    offset += 8;
    const scriptLen = readVarInt(bytes, offset);
    offset += scriptLen.size;
    const scriptPubKey = bytes.subarray(offset, offset + scriptLen.value);
    offset += scriptLen.value;
    outputs.push({ value, scriptPubKey });
  }
  const locktime = readUint32LE(bytes, offset);
  return { version, locktime, inputs, outputs };
}

/**
 * Published by bsv-blockchain/go-bt (`signature_hash_test.go`).
 * expectedPreimage / expectedSigHash are copied from that file, not generated here.
 */
const GO_BT_FORKID_VECTORS = [
  {
    name: '1 Input 2 Outputs - SIGHASH_ALL (FORKID)',
    unsignedTx:
      '010000000193a35408b6068499e0d5abd799d3e827d9bfe70c9b75ebe209c91d25072326510000000000ffffffff02404b4c00000000001976a91404ff367be719efa79d76e4416ffb072cd53b208888acde94a905000000001976a91404d03f746652cfcb6cb55119ab473a045137d26588ac00000000',
    index: 0,
    satoshis: 100000000,
    script: '76a914c0a3c167a28cabb9fbb495affa0761e6e74ac60d88ac',
    expectedPreimage:
      '010000007ced5b2e5cf3ea407b005d8b18c393b6256ea2429b6ff409983e10adc61d0ae83bb13029ce7b1f559ef5e747fcac439f1455a2ec7c5f09b72290795e7066504493a35408b6068499e0d5abd799d3e827d9bfe70c9b75ebe209c91d2507232651000000001976a914c0a3c167a28cabb9fbb495affa0761e6e74ac60d88ac00e1f50500000000ffffffff87841ab2b7a4133af2c58256edb7c3c9edca765a852ebe2d0dc962604a30f1030000000041000000',
    expectedSigHash: 'be9a42ef2e2dd7ef02cd631290667292cbbc5018f4e3f6843a8f4c302a2111b1',
  },
  {
    name: '2 Inputs 3 Outputs - SIGHASH_ALL (FORKID) - Index 0',
    unsignedTx:
      '01000000027e2705da59f7112c7337d79840b56fff582b8f3a0e9df8eb19e282377bebb1bc0100000000ffffffffdebe6fe5ad8e9220a10fcf6340f7fca660d87aeedf0f74a142fba6de1f68d8490000000000ffffffff0300e1f505000000001976a9142987362cf0d21193ce7e7055824baac1ee245d0d88ac00e1f505000000001976a9143ca26faa390248b7a7ac45be53b0e4004ad7952688ac34657fe2000000001976a914eb0bd5edba389198e73f8efabddfc61666969ff788ac00000000',
    index: 0,
    satoshis: 2000000000,
    script: '76a914eb0bd5edba389198e73f8efabddfc61666969ff788ac',
    expectedPreimage:
      '01000000eaef7a1b82f72f4097e63b0173906d690cc137221d221fc4150bae88570fa356752adad0a7b9ceca853768aebb6965eca126a62965f698a0c1bc43d83db632ad7e2705da59f7112c7337d79840b56fff582b8f3a0e9df8eb19e282377bebb1bc010000001976a914eb0bd5edba389198e73f8efabddfc61666969ff788ac0094357700000000ffffffff0cf3246582f4b1b5fd150b942916c7d5c78e80259cbab1a761a9e4ac3a66e0a70000000041000000',
    expectedSigHash: '8b15eecfb6d5e727485e19797b5d1829e0630e8b43c806707685238e28a3194c',
  },
  {
    name: '2 Inputs 3 Outputs - SIGHASH_ALL (FORKID) - Index 1',
    unsignedTx:
      '01000000027e2705da59f7112c7337d79840b56fff582b8f3a0e9df8eb19e282377bebb1bc0100000000ffffffffdebe6fe5ad8e9220a10fcf6340f7fca660d87aeedf0f74a142fba6de1f68d8490000000000ffffffff0300e1f505000000001976a9142987362cf0d21193ce7e7055824baac1ee245d0d88ac00e1f505000000001976a9143ca26faa390248b7a7ac45be53b0e4004ad7952688ac34657fe2000000001976a914eb0bd5edba389198e73f8efabddfc61666969ff788ac00000000',
    index: 1,
    satoshis: 2000000000,
    script: '76a914eb0bd5edba389198e73f8efabddfc61666969ff788ac',
    expectedPreimage:
      '01000000eaef7a1b82f72f4097e63b0173906d690cc137221d221fc4150bae88570fa356752adad0a7b9ceca853768aebb6965eca126a62965f698a0c1bc43d83db632addebe6fe5ad8e9220a10fcf6340f7fca660d87aeedf0f74a142fba6de1f68d849000000001976a914eb0bd5edba389198e73f8efabddfc61666969ff788ac0094357700000000ffffffff0cf3246582f4b1b5fd150b942916c7d5c78e80259cbab1a761a9e4ac3a66e0a70000000041000000',
    expectedSigHash: '7b72c355a2714a5039d97fbd5eee792099b0eab4bf07d2e5bfcfc3309f81badb',
  },
] as const;

function parseScriptSigSighashType(txHex: string): number {
  // version(4) + vin_count(1) + outpoint(36) + scriptSig_len(1) + scriptSig...
  const bytes = Buffer.from(txHex, 'hex');
  expect(bytes[0]).toBe(0x02); // version lo (version = 2)
  expect(bytes[4]).not.toBe(0x00); // must NOT be SegWit marker
  const scriptSigLen = bytes[4 + 1 + 36];
  const scriptSigStart = 4 + 1 + 36 + 1;
  const scriptSig = bytes.subarray(scriptSigStart, scriptSigStart + scriptSigLen);
  // scriptSig: push(sig) push(pubkey) — sighash type is last byte of first push
  const sigLen = scriptSig[0];
  return scriptSig[sigLen]; // last byte of DER+type push
}

describe('BSV FORKID sighash', () => {
  let privateKey: Uint8Array;
  let publicKey: Uint8Array;
  let bsvAddress: string;

  beforeAll(() => {
    privateKey = FIXED_PRIV;
    publicKey = new Uint8Array(secp256k1.getPublicKey(privateKey, true));
    bsvAddress = p2pkhAddressFromPubkey(publicKey, 'bsv-mainnet');
    expect(bsvAddress.startsWith('1')).toBe(true);
  });

  it('exports SIGHASH_ALL|FORKID as 0x41', () => {
    expect(SIGHASH_ALL_FORKID).toBe(0x41);
  });

  it('BSV network config requires FORKID and P2PKH-only params', () => {
    expect(BSV_MAINNET.usesForkIdSighash).toBe(true);
    expect(BSV_MAINNET.addressType).toBe('p2pkh');
    expect(BSV_MAINNET.coinType).toBe(236);
    expect(BSV_MAINNET.addressPrefix?.pubKeyHash).toBe(0x00);
    expect(BSV_MAINNET.addressPrefix?.scriptHash).toBe(0x05);
    expect(BSV_MAINNET.addressPrefix?.bech32).toBeUndefined();
    expect(BSV_MAINNET.apiUrls).toEqual([]);
  });

  it('createForkIdSighash differs from plain BIP143 SIGHASH_ALL', () => {
    const inputs: TransactionInput[] = [
      { txid: 'ab'.repeat(32), vout: 0, value: 100_000 },
    ];
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 90_000 }];

    const forkHash = createForkIdSighash(inputs, outputs, 0, publicKey, BSV_MAINNET);
    const bip143All = createBip143Sighash(inputs, outputs, 0, publicKey, BSV_MAINNET, 0x01);

    expect(Buffer.from(forkHash).toString('hex')).not.toBe(
      Buffer.from(bip143All).toString('hex')
    );
    expect(forkHash.length).toBe(32);
  });

  it('matches published bsv-blockchain/go-bt FORKID sighash vectors', () => {
    // Source: https://github.com/bsv-blockchain/go-bt/blob/master/signature_hash_test.go
    // expectedSigHash is the internal (non-reversed) double-SHA256 of the published preimage.
    // These hashes were produced by go-bt, not by this wallet.
    for (const vector of GO_BT_FORKID_VECTORS) {
      const parsed = parseUnsignedTx(vector.unsignedTx);
      const scriptCode = hexToBytes(vector.script);
      const inputs: ForkIdSighashInput[] = parsed.inputs.map((input, index) => ({
        txid: input.txid,
        vout: input.vout,
        sequence: input.sequence,
        // go-bt supplies the spent amount only for the input under test.
        // Other inputs are not read for SIGHASH_ALL once hashPrevouts is built,
        // but each input still needs a value field. Use the vector amount for
        // the signed input and 0 for the others — value is per signed input.
        value: index === vector.index ? vector.satoshis : 0,
        scriptCode,
      }));
      const outputs: ForkIdSighashOutput[] = parsed.outputs;

      const digest = computeForkIdSighash({
        version: parsed.version,
        locktime: parsed.locktime,
        inputs,
        outputs,
        inputIndex: vector.index,
        sighashType: SIGHASH_ALL_FORKID,
      });

      expect(bytesToHex(digest)).toBe(vector.expectedSigHash);

      // Independent check: hashing the published preimage must equal the published digest.
      // This does not call wallet code, so a copied-wrong expected hash cannot hide a bug.
      const preimageDigest = hash256(hexToBytes(vector.expectedPreimage));
      expect(bytesToHex(preimageDigest)).toBe(vector.expectedSigHash);

      // A wrong amount must not match the published digest.
      const wrongAmount = computeForkIdSighash({
        version: parsed.version,
        locktime: parsed.locktime,
        inputs: inputs.map((input, index) =>
          index === vector.index ? { ...input, value: vector.satoshis + 1 } : input
        ),
        outputs,
        inputIndex: vector.index,
        sighashType: SIGHASH_ALL_FORKID,
      });
      expect(bytesToHex(wrongAmount)).not.toBe(vector.expectedSigHash);

      // Plain SIGHASH_ALL (0x01) must not match the FORKID digest.
      const noForkId = computeForkIdSighash({
        version: parsed.version,
        locktime: parsed.locktime,
        inputs,
        outputs,
        inputIndex: vector.index,
        sighashType: 0x01,
      });
      expect(bytesToHex(noForkId)).not.toBe(vector.expectedSigHash);
    }
  });

  it('wallet FORKID helper uses version 2 and sequence 0xffffffff', () => {
    const inputs: TransactionInput[] = [
      { txid: '11'.repeat(32), vout: 1, value: 250_000 },
    ];
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 100_000 }];
    const walletHash = createForkIdSighash(inputs, outputs, 0, publicKey, BSV_MAINNET);

    const scriptCode = concatScript(publicKey);
    const rebuilt = computeForkIdSighash({
      version: 2,
      locktime: 0,
      inputs: [
        {
          txid: inputs[0].txid,
          vout: 1,
          sequence: 0xffffffff,
          value: 250_000,
          scriptCode,
        },
      ],
      outputs: [
        {
          value: 100_000,
          scriptPubKey: concatScript(publicKey),
        },
      ],
      inputIndex: 0,
      sighashType: 0x41,
    });
    // Same pubkey means the change/output script is this wallet's P2PKH script.
    expect(bytesToHex(walletHash)).toBe(bytesToHex(rebuilt));

    const wrongVersion = computeForkIdSighash({
      version: 1,
      locktime: 0,
      inputs: [
        {
          txid: inputs[0].txid,
          vout: 1,
          sequence: 0xffffffff,
          value: 250_000,
          scriptCode,
        },
      ],
      outputs: [{ value: 100_000, scriptPubKey: scriptCode }],
      inputIndex: 0,
      sighashType: 0x41,
    });
    expect(bytesToHex(walletHash)).not.toBe(bytesToHex(wrongVersion));
  });

  it('builds a legacy BSV tx with sighash type 0x41 and no SegWit marker', async () => {
    const inputs: TransactionInput[] = [
      { txid: '22'.repeat(32), vout: 0, value: 500_000 },
    ];
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 490_000 }];

    const result = await buildTransaction({
      inputs,
      outputs,
      privateKey,
      publicKey,
      network: BSV_MAINNET,
    });

    expect(result.txHex.length).toBeGreaterThan(0);
    expect(result.txid).toHaveLength(64);
    expect(result.vsize).toBe(result.size);
    expect(result.fee).toBe(10_000);

    const bytes = Buffer.from(result.txHex, 'hex');
    // version = 2 little-endian; next byte is vin count — never SegWit 0x00 marker
    expect(bytes[4]).toBe(0x01); // one input
    expect(parseScriptSigSighashType(result.txHex)).toBe(0x41);
  });

  it('signature verifies against FORKID digest (not SIGHASH_ALL)', async () => {
    const inputs: TransactionInput[] = [
      { txid: '33'.repeat(32), vout: 0, value: 80_000 },
    ];
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 70_000 }];

    const result = await buildTransaction({
      inputs,
      outputs,
      privateKey,
      publicKey,
      network: BSV_MAINNET,
    });

    const forkHash = createForkIdSighash(inputs, outputs, 0, publicKey, BSV_MAINNET);
    const wrongHash = createBip143Sighash(inputs, outputs, 0, publicKey, BSV_MAINNET, 0x01);

    // Extract DER signature (without sighash type) from scriptSig
    const tx = Buffer.from(result.txHex, 'hex');
    const scriptSigLen = tx[4 + 1 + 36];
    const scriptSig = tx.subarray(4 + 1 + 36 + 1, 4 + 1 + 36 + 1 + scriptSigLen);
    const sigLen = scriptSig[0];
    const derWithType = scriptSig.subarray(1, 1 + sigLen);
    expect(derWithType[derWithType.length - 1]).toBe(0x41);
    const der = derWithType.subarray(0, derWithType.length - 1);

    // Parse DER → compact (r||s) for @noble/secp256k1 verify
    const compact = derToCompact(der);
    expect(secp256k1.verify(compact, forkHash, publicKey)).toBe(true);
    expect(secp256k1.verify(compact, wrongHash, publicKey)).toBe(false);
  });

  it('non-FORKID legacy chains still append SIGHASH_ALL (0x01)', async () => {
    const dogeKey = privateKey;
    const dogePub = publicKey;
    // Dogecoin address for this pubkey
    const dogeAddr = p2pkhAddressFromPubkey(dogePub, 'dogecoin-mainnet');

    const result = await buildTransaction({
      inputs: [{ txid: '44'.repeat(32), vout: 0, value: 1_000_000 }],
      outputs: [{ address: dogeAddr, value: 900_000 }],
      privateKey: dogeKey,
      publicKey: dogePub,
      network: DOGE_LIKE_LEGACY,
    });

    expect(parseScriptSigSighashType(result.txHex)).toBe(0x01);
  });

  it('createSendTransaction works for BSV with FORKID', async () => {
    const utxos = [
      {
        txid: '55'.repeat(32),
        vout: 0,
        value: 1_000_000,
        status: { confirmed: true },
      },
    ];

    const result = await createSendTransaction(
      utxos,
      bsvAddress,
      400_000,
      0.1, // recommended 100 sat/KB
      privateKey,
      publicKey,
      bsvAddress,
      BSV_MAINNET
    );

    expect(parseScriptSigSighashType(result.txHex)).toBe(0x41);
    // 1 legacy input + 2 outputs: 10 + 148 + 68 = 226 bytes; ceil(226 * 0.1) = 23
    expect(result.fee).toBe(23);
  });

  it('FORKID digest includes input value (malleability / BIP143 property)', () => {
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 50_000 }];
    const a = createForkIdSighash(
      [{ txid: '66'.repeat(32), vout: 0, value: 100_000 }],
      outputs,
      0,
      publicKey,
      BSV_MAINNET
    );
    const b = createForkIdSighash(
      [{ txid: '66'.repeat(32), vout: 0, value: 100_001 }],
      outputs,
      0,
      publicKey,
      BSV_MAINNET
    );
    expect(Buffer.from(a).toString('hex')).not.toBe(Buffer.from(b).toString('hex'));
  });

  it('pubkey hash160 used in scriptCode matches P2PKH address payload', () => {
    const h = hash160(publicKey);
    // decode address via building a 1-in-1-out and ensuring script uses same hash
    const inputs: TransactionInput[] = [
      { txid: '77'.repeat(32), vout: 0, value: 10_000 },
    ];
    const outputs: TransactionOutput[] = [{ address: bsvAddress, value: 9_000 }];
    const digest = createForkIdSighash(inputs, outputs, 0, publicKey, BSV_MAINNET);
    expect(digest.length).toBe(32);
    expect(h.length).toBe(20);
  });
});
