/**
 * tm2 MsgSend protobuf encode/decode tests
 */

import {
  decodeMsgSend,
  decodeTxMessagesForSign,
  encodeMsgSend,
  MSG_SEND_TYPE_URL,
  msgSendToSignJson,
} from '@/lib/tm2';

describe('tm2 MsgSend protobuf', () => {
  const sample = {
    from_address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
    to_address: 'g19rl4cm2hmr8afy4kldpxz3fka4jguq0a0u3773',
    amount: '1000ugnot',
  };

  it('round-trips encode/decode', () => {
    const bytes = encodeMsgSend(sample);
    expect(bytes.length).toBeGreaterThan(0);
    expect(decodeMsgSend(bytes)).toEqual(sample);
  });

  it('builds sign JSON with @type', () => {
    expect(msgSendToSignJson(sample)).toEqual({
      '@type': MSG_SEND_TYPE_URL,
      ...sample,
    });
  });

  it('decodes tx messages for sorted-JSON signing', () => {
    const value = encodeMsgSend(sample);
    const decoded = decodeTxMessagesForSign([{ type_url: MSG_SEND_TYPE_URL, value }]);
    expect(decoded).toEqual([
      {
        '@type': MSG_SEND_TYPE_URL,
        from_address: sample.from_address,
        to_address: sample.to_address,
        amount: sample.amount,
      },
    ]);
  });

  it('rejects unsupported message types', () => {
    expect(() =>
      decodeTxMessagesForSign([{ type_url: '/vm.m_call', value: new Uint8Array([1]) }])
    ).toThrow(/unsupported tm2 message type/);
  });
});
