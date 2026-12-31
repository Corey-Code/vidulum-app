/**
 * Extension manifest network access
 *
 * The popup and service worker fetch chain RPC/LCD/API hosts and open
 * Cosmos Tendermint websockets. CSP connect-src and host_permissions must
 * allow those bundled endpoints, keep WalletConnect, and still reject an
 * unrelated host.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  isCosmosNetwork,
  networkRegistry,
  type NetworkConfig,
} from '@/lib/networks';

interface ExtensionManifest {
  host_permissions: string[];
  optional_host_permissions: string[];
  content_security_policy: {
    extension_pages: string;
  };
}

const manifest = JSON.parse(
  readFileSync(resolve(__dirname, '../../public/manifest.json'), 'utf8')
) as ExtensionManifest;

const connectSrc = (() => {
  const match = manifest.content_security_policy.extension_pages.match(/connect-src ([^;]+)/);
  if (!match) {
    throw new Error('extension_pages CSP is missing connect-src');
  }
  return match[1].trim().split(/\s+/);
})();

function sourceAllowsUrl(source: string, rawUrl: string): boolean {
  if (source === "'self'" || source === 'https:' || source === 'wss:' || source === '*') {
    return false;
  }

  const sourceMatch = source.match(/^(https|wss):\/\/(\*\.)?([^/*]+)$/);
  if (!sourceMatch) {
    return false;
  }

  const [, scheme, wildcard, host] = sourceMatch;
  const url = new URL(rawUrl);
  if (url.protocol !== `${scheme}:`) {
    return false;
  }

  if (wildcard) {
    return url.hostname === host || url.hostname.endsWith(`.${host}`);
  }
  return url.hostname === host;
}

function connectSrcAllows(rawUrl: string): boolean {
  return connectSrc.some((source) => sourceAllowsUrl(source, rawUrl));
}

function hostPermissionAllows(rawUrl: string): boolean {
  const url = new URL(rawUrl);
  return manifest.host_permissions.some((pattern) => {
    const match = pattern.match(/^(https|wss):\/\/(\*\.)?([^/]+)\/\*$/);
    if (!match) {
      return false;
    }
    const [, scheme, wildcard, host] = match;
    if (url.protocol !== `${scheme}:`) {
      return false;
    }
    if (wildcard) {
      return url.hostname === host || url.hostname.endsWith(`.${host}`);
    }
    return url.hostname === host;
  });
}

function collectFetchUrls(network: NetworkConfig): string[] {
  switch (network.type) {
    case 'cosmos':
      return [...network.rpc, ...network.rest];
    case 'bitcoin':
      return [...(network.rpcUrls ?? []), ...network.apiUrls];
    case 'evm':
      return [...network.rpcUrls];
    case 'svm':
      return [...network.rpcUrls];
    case 'tm2':
      return [...network.rpcUrls];
    case 'ed25519':
      return [...network.apiUrls];
    default: {
      const exhaustive: never = network;
      return exhaustive;
    }
  }
}

function cosmosWebSocketUrl(rpcUrl: string): string {
  return (
    rpcUrl.replace('https://', 'wss://').replace('http://', 'ws://').replace(/\/$/, '') +
    '/websocket'
  );
}

describe('extension manifest connect-src and host permissions', () => {
  const networks = networkRegistry.getAll();

  it('keeps WalletConnect and vidulum.app on the connect-src allowlist', () => {
    expect(connectSrc).toEqual(
      expect.arrayContaining([
        "'self'",
        'https://*.walletconnect.org',
        'wss://*.walletconnect.org',
        'https://*.walletconnect.com',
        'wss://*.walletconnect.com',
        'https://relay.walletconnect.com',
        'wss://relay.walletconnect.com',
        'https://relay.walletconnect.org',
        'wss://relay.walletconnect.org',
        'https://*.vidulum.app',
        'https://vidulum.app',
      ])
    );
  });

  it('does not allow every HTTPS or WSS host', () => {
    expect(connectSrc).not.toContain('https:');
    expect(connectSrc).not.toContain('wss:');
    expect(connectSrc).not.toContain('*');
    expect(connectSrc).not.toContain('https://*');
    expect(manifest.host_permissions).not.toContain('<all_urls>');
    expect(manifest.host_permissions).not.toContain('https://*/*');
    expect(manifest.optional_host_permissions).toEqual(['<all_urls>']);
  });

  it('allows Ethereum and BeeZee RPC, LCD, and websocket failover hosts', () => {
    const ethereum = networkRegistry.getEvm('eth-mainnet');
    const beezee = networkRegistry.getCosmos('beezee-1');
    expect(ethereum).toBeDefined();
    expect(beezee).toBeDefined();

    for (const rpcUrl of ethereum!.rpcUrls) {
      expect(connectSrcAllows(rpcUrl)).toBe(true);
      expect(hostPermissionAllows(rpcUrl)).toBe(true);
    }

    for (const rpcUrl of beezee!.rpc) {
      expect(connectSrcAllows(rpcUrl)).toBe(true);
      expect(hostPermissionAllows(rpcUrl)).toBe(true);
      expect(connectSrcAllows(cosmosWebSocketUrl(rpcUrl))).toBe(true);
      expect(hostPermissionAllows(cosmosWebSocketUrl(rpcUrl))).toBe(true);
    }

    for (const restUrl of beezee!.rest) {
      expect(connectSrcAllows(restUrl)).toBe(true);
      expect(hostPermissionAllows(restUrl)).toBe(true);
    }
  });

  it('covers every bundled network fetch, explorer, and Cosmos websocket host', () => {
    expect(networks.length).toBeGreaterThan(0);

    for (const network of networks) {
      for (const fetchUrl of collectFetchUrls(network)) {
        expect({ id: network.id, fetchUrl, allowed: connectSrcAllows(fetchUrl) }).toEqual({
          id: network.id,
          fetchUrl,
          allowed: true,
        });
        expect({
          id: network.id,
          fetchUrl,
          permitted: hostPermissionAllows(fetchUrl),
        }).toEqual({
          id: network.id,
          fetchUrl,
          permitted: true,
        });
      }

      if (network.explorerUrl) {
        expect({
          id: network.id,
          explorerUrl: network.explorerUrl,
          allowed: connectSrcAllows(network.explorerUrl),
        }).toEqual({
          id: network.id,
          explorerUrl: network.explorerUrl,
          allowed: true,
        });
      }

      if (isCosmosNetwork(network)) {
        for (const rpcUrl of network.rpc) {
          const wsUrl = cosmosWebSocketUrl(rpcUrl);
          expect({ id: network.id, wsUrl, allowed: connectSrcAllows(wsUrl) }).toEqual({
            id: network.id,
            wsUrl,
            allowed: true,
          });
          expect({
            id: network.id,
            wsUrl,
            permitted: hostPermissionAllows(wsUrl),
          }).toEqual({
            id: network.id,
            wsUrl,
            permitted: true,
          });
        }
      }
    }
  });

  it('still blocks an unrelated host', () => {
    expect(connectSrcAllows('https://example.com/rpc')).toBe(false);
    expect(hostPermissionAllows('https://example.com/rpc')).toBe(false);
    expect(connectSrcAllows('wss://example.com/websocket')).toBe(false);
  });
});
