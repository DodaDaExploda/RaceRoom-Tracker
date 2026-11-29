import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytesToBase64url, hexToBytes, verifyDiscordSignature } from '../../bot/src/auth';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hexToBytes', () => {
  it('decodes hex into bytes', () => {
    expect(Array.from(hexToBytes('00ff10'))).toEqual([0, 255, 16]);
  });

  it('rejects malformed hex', () => {
    expect(() => hexToBytes('abc')).toThrow('Invalid hex string');
    expect(() => hexToBytes('zz')).toThrow('Invalid hex string');
  });
});

describe('bytesToBase64url', () => {
  it('produces unpadded base64url', () => {
    expect(bytesToBase64url(new Uint8Array([251, 255, 191]))).toBe('-_-_');
  });
});

describe('verifyDiscordSignature', () => {
  it('imports the public key with Cloudflare-compatible raw format', async () => {
    const importKey = vi.fn().mockResolvedValue({});
    const verify = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('crypto', { subtle: { importKey, verify } });

    const result = await verifyDiscordSignature(
      '00'.repeat(32),
      '00'.repeat(64),
      '1234567890',
      '{"type":1}',
    );

    expect(result).toBe(true);
    expect(importKey).toHaveBeenCalledWith(
      'raw',
      new Uint8Array(32),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
  });
});
