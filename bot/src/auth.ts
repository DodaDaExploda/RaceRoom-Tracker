/** SHA-256 of a token/string as lowercase hex, using Web Crypto only. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Parse a hex string (Discord public keys and signatures are hex encoded). */
export function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.trim().replace(/\s+/g, '');
  if (normalized.length === 0 || normalized.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(normalized.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Discord signs interactions with a 32-byte Ed25519 public key, encoded as 64
 * hex characters. Detect missing/placeholder/truncated bindings before they
 * reach hexToBytes, where they would only surface as a generic 401.
 */
export function isDiscordPublicKey(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length === 64 && /^[0-9a-fA-F]+$/.test(trimmed);
}

/** 32 random bytes encoded as unpadded base64url: a one-time plugin token. */
export function generateLinkToken(): string {
  return bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function bytesToBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Discord interaction signature = Ed25519(timestamp + raw request body). */
export async function verifyDiscordSignature(
  publicKeyHex: string,
  signatureHex: string,
  timestamp: string,
  body: string,
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      hexToBytes(publicKeyHex),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    const signature = hexToBytes(signatureHex);
    const signedPayload = new TextEncoder().encode(timestamp + body);
    return await crypto.subtle.verify('Ed25519', key, signature, signedPayload);
  } catch (error) {
    console.error('Discord signature verification failed', error);
    return false;
  }
}
