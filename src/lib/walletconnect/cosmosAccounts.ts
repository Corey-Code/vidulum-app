/**
 * cosmos_getAccounts result shaping for WalletConnect / interchain-kit.
 *
 * WCCosmosWallet does:
 *   const { address, algo, pubkey } = (await provider.request(...))[0];
 *   pubkey: toByteArray(pubkey)  // base64-js — must be a base64 string
 *
 * Anything non-JSON-safe (Uint8Array, Buffer) or non-base64 pubkey makes the
 * dApp throw "get cosmos account error" and BeeZee's ChainWalletStore.refreshAccount
 * marks the wallet Disconnected (useWalletHealthCheck then finishes the tear-down).
 */

/** Strip non-JSON values so WC crypto encoders never choke on Buffer/Uint8Array. */
export function jsonSafeWcResult<T>(result: T): T {
  return JSON.parse(JSON.stringify(result)) as T;
}

export type CosmosWcAccount = {
  address: string;
  algo: 'secp256k1';
  pubkey: string;
};

/** True when `value` is standard base64 that decodes to a compressed secp pubkey (33 bytes). */
export function isCompressedSecp256k1PubkeyBase64(value: string): boolean {
  if (typeof value !== 'string' || value.length < 44) return false;
  try {
    const atobFn = typeof atob === 'function' ? atob : null;
    let bytes: Uint8Array;
    if (atobFn) {
      const bin = atobFn(value);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(value, 'base64'));
    } else {
      return false;
    }
    return bytes.length === 33 && (bytes[0] === 0x02 || bytes[0] === 0x03);
  } catch {
    return false;
  }
}

/**
 * Build the JSON-RPC result array for cosmos_getAccounts.
 * Always returns plain data (no Buffer/Uint8Array) with algo forced to secp256k1.
 */
export function formatCosmosGetAccountsResult(input: {
  address: string;
  pubkeyBytes: Uint8Array;
  algo?: string;
}): CosmosWcAccount[] {
  if (!input.address || typeof input.address !== 'string') {
    throw new Error('cosmos_getAccounts: missing address');
  }
  const raw = input.pubkeyBytes as Uint8Array | ArrayLike<number> | null | undefined;
  const pubkeyBytes =
    raw instanceof Uint8Array
      ? raw
      : raw && typeof (raw as ArrayLike<number>).length === 'number'
        ? Uint8Array.from(raw as ArrayLike<number>)
        : null;
  if (!pubkeyBytes || pubkeyBytes.length === 0) {
    throw new Error('cosmos_getAccounts: missing pubkey bytes');
  }

  // Prefer btoa in browsers — Vite's Buffer polyfill has produced WC payloads the
  // DEX cannot decrypt (crypto.decode / empty getAccounts error). Node tests still
  // have btoa via polyfill or Buffer; both must yield identical standard base64.
  const pubkey = btoa(String.fromCharCode(...pubkeyBytes));
  if (!isCompressedSecp256k1PubkeyBase64(pubkey)) {
    throw new Error(
      `cosmos_getAccounts: pubkey must be compressed secp256k1 base64 (got ${pubkeyBytes.length} bytes)`
    );
  }

  // Force secp256k1 — WCCosmosWallet ignores the field but other consumers check it.
  void input.algo;
  const account: CosmosWcAccount = {
    address: input.address,
    algo: 'secp256k1',
    pubkey,
  };

  // Guarantee JSON-RPC encoders never see exotic object types.
  return JSON.parse(JSON.stringify([account])) as CosmosWcAccount[];
}
