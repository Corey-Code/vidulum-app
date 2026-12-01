/**
 * Minimal `/bank.MsgSend` protobuf helpers for Gno.land / tm2.
 *
 * Kept in-repo so we can use `@gnolang/tm2-js-client` without also pulling
 * `@gnolang/gno-js-client` (and its CLI deps) into the wallet bundle.
 */

export const MSG_SEND_TYPE_URL = '/bank.MsgSend';

export interface MsgSendFields {
  from_address: string;
  to_address: string;
  /** Coin string, e.g. `1000ugnot`. */
  amount: string;
}

function encodeVarint(value: number): Uint8Array {
  const bytes: number[] = [];
  let n = value >>> 0;
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  return Uint8Array.from(bytes);
}

function encodeStringField(fieldNumber: number, value: string): Uint8Array {
  if (!value) return new Uint8Array(0);
  const data = new TextEncoder().encode(value);
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(data.length);
  const out = new Uint8Array(tag.length + len.length + data.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(data, tag.length + len.length);
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Encode MsgSend to protobuf bytes (fields 1–3 as strings). */
export function encodeMsgSend(message: MsgSendFields): Uint8Array {
  return concatBytes([
    encodeStringField(1, message.from_address),
    encodeStringField(2, message.to_address),
    encodeStringField(3, message.amount),
  ]);
}

/**
 * Shape used when expanding messages for tm2 sorted-JSON sign bytes.
 * Must include `@type` matching the Any type URL.
 */
export function msgSendToSignJson(message: MsgSendFields): Record<string, string> {
  return {
    '@type': MSG_SEND_TYPE_URL,
    from_address: message.from_address,
    to_address: message.to_address,
    amount: message.amount,
  };
}

/** Decode MsgSend from protobuf (string fields only). */
export function decodeMsgSend(bytes: Uint8Array): MsgSendFields {
  const message: MsgSendFields = { from_address: '', to_address: '', amount: '' };
  let pos = 0;
  const view = bytes;

  const readVarint = (): number => {
    let result = 0;
    let shift = 0;
    while (pos < view.length) {
      const byte = view[pos++];
      result |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    return result >>> 0;
  };

  while (pos < view.length) {
    const tag = readVarint();
    const fieldNumber = tag >>> 3;
    const wireType = tag & 7;
    if (wireType !== 2) {
      // Skip unexpected wire types defensively
      if (wireType === 0) {
        readVarint();
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        break;
      }
      continue;
    }
    const len = readVarint();
    const slice = view.subarray(pos, pos + len);
    pos += len;
    const str = new TextDecoder().decode(slice);
    if (fieldNumber === 1) message.from_address = str;
    else if (fieldNumber === 2) message.to_address = str;
    else if (fieldNumber === 3) message.amount = str;
  }

  return message;
}

export function decodeTxMessagesForSign(
  messages: Array<{ type_url: string; value: Uint8Array }>
): Array<Record<string, string>> {
  return messages.map((m) => {
    if (m.type_url !== MSG_SEND_TYPE_URL) {
      throw new Error(`unsupported tm2 message type ${m.type_url}`);
    }
    return msgSendToSignJson(decodeMsgSend(m.value));
  });
}
