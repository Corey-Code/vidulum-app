# Adding an Ed25519 (account + nonce) chain

Family id: **`ed25519`**. Label in the UI: **Ed25519**. First network: **Vyrion (VYRN)**.

This family is for account-based, Ed25519-signed chains (balance + per-address nonce). It is **not** UTXO, EVM, CosmWasm, or Solana SVM.

## Vyrion mainnet facts

| Item | Value |
| --- | --- |
| Network id (config) | `vyrion-mainnet` |
| Family | `ed25519` |
| Ticker / decimals | VYRN / 8 |
| Consensus network id (in txs) | `1448694321` (ASCII `VYR1`) |
| Address version | Base58Check **70** → `V…` |
| Public API | `https://vyrionnet.com/api/v1` |
| Explorer | `https://vyrionnet.com/#explorer/...` |

### HD path (provisional)

Vyrion’s official `vyriond` wallet uses a **non-BIP39 32-byte seed** and derives child keys as:

```text
SHA512(seed || "vyrion" || BE32(index))[:32]
```

That path is **not** published for third-party BIP39 wallets, and Vyrion is **not** in SLIP-44.

**Vidulum provisional choice** (document clearly; rename/migrate later if Vyrion publishes a standard):

```text
m/44'/1448694321'/<accountIndex>'/0'/0'   (SLIP-0010 Ed25519, all hardened)
```

Coin type `1448694321` is the Vyrion mainnet `chain_id` (`VYR1`). Addresses derived in Vidulum will **not** match `vyriond` dumpseed wallets until an official BIP39/SLIP-44 scheme exists.

### Transfer wire format (vyriond 0.20.1)

Verified against live mainnet txs and regtest:

1. `version` u8 (=1), `kind` u8 (=1 transfer), `network_id` u32 LE  
2. `from_pubkey`: `u8(32) || 32 bytes`  
3. `to_hash`: 20 bytes = `SHA256(to_pubkey)[:20]` (not RIPEMD160)  
4. `amount`, `fee`, `nonce`: u64 LE  
5. `memo`: `u8(len) || bytes` (max 64)  
6. `signature`: `u8(64) || Ed25519.Sign(dsha256(bytes before signature))`  

Txid = `reverse(dsha256(full signed bytes))` (Bitcoin-style display).

### REST endpoints used

| Method | Path | Use |
| --- | --- | --- |
| GET | `/address/{addr}` | Balance, spendable, `next_nonce` |
| GET | `/fees` | `transfer_fee` |
| POST | `/tx` | Broadcast `{"hex":"..."}` → `{"txid":"..."}` |
| GET | `/validate/{addr}` | Optional address check |

## Checklist for another Ed25519-family chain

1. Add config in `src/lib/networks/ed25519.ts` (`networkId`, `addrVersion`, `apiUrls`, `coinType`).  
2. Register via `ED25519_NETWORKS` (already wired into `registry.ts`).  
3. Add native asset in `src/lib/assets/chainRegistry.ts`.  
4. Add catalog entry in `supported-catalog.ts`.  
5. Extend crypto/client if address or tx encoding differs from Vyrion.  
6. Tests under `tests/lib/crypto/ed25519.test.ts` and `tests/lib/ed25519/`.

## Limitations

- Quantum-ready (SLH-DSA) addresses are not supported in this wallet yet.  
- Official vyriond seed wallets are not importable as BIP39 mnemonics.  
- Buy/Sell remains **VDL-only** (no VYRN Buy/Sell CTA).  
- No gap P2/P3 work (governance, DEX/LP create, etc.).
