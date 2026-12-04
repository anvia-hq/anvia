/**
 * Nano (XNO) account addresses and amounts, with no dependencies.
 *
 * An address is `nano_` (or the legacy `xrb_`) followed by 52 characters encoding the 32-byte
 * public key (4 zero padding bits + 256 bits) and 8 characters encoding a 5-byte Blake2b
 * checksum of the key, stored byte-reversed. Amounts are integers in raw; 1 XNO = 10^30 raw.
 */

const ALPHABET = "13456789abcdefghijkmnopqrstuwxyz";
const ADDRESS_PATTERN = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;

export const RAW_PER_XNO = 10n ** 30n;

/** The largest amount a Nano account can hold: 2^128 - 1 raw. */
export const MAX_RAW = (1n << 128n) - 1n;

/** Returns the 32-byte public key of a checksum-valid address, or throws. */
export function nanoAddressToPublicKey(address: string): Uint8Array {
  const trimmed = address.trim();

  if (!ADDRESS_PATTERN.test(trimmed)) {
    throw new Error(`Invalid Nano address "${address}": expected nano_ followed by 60 characters.`);
  }

  const encoded = trimmed.slice(trimmed.indexOf("_") + 1);
  const keyBits = decodeBase32(encoded.slice(0, 52));
  const checksumBits = decodeBase32(encoded.slice(52));
  const publicKey = bigintToBytes(keyBits, 32);
  const expected = blake2b(publicKey, 5).reverse();

  if (!bytesEqual(bigintToBytes(checksumBits, 5), expected)) {
    throw new Error(`Invalid Nano address "${address}": checksum does not match.`);
  }

  return publicKey;
}

/** True when `address` is a well-formed Nano address whose checksum matches its key. */
export function isValidNanoAddress(address: string): boolean {
  try {
    nanoAddressToPublicKey(address);
    return true;
  } catch {
    return false;
  }
}

/** Encodes a 32-byte public key as a `nano_` address. */
export function publicKeyToNanoAddress(publicKey: Uint8Array): string {
  if (publicKey.length !== 32) {
    throw new TypeError("A Nano public key is 32 bytes.");
  }

  const checksum = blake2b(publicKey, 5).reverse();

  return `nano_${encodeBase32(bytesToBigint(publicKey), 52)}${encodeBase32(bytesToBigint(checksum), 8)}`;
}

/** Converts a raw amount (decimal integer string) to an exact XNO decimal string. */
export function rawToXno(raw: string): string {
  const value = parseRaw(raw);
  const whole = value / RAW_PER_XNO;
  const fraction = (value % RAW_PER_XNO).toString().padStart(30, "0").replace(/0+$/, "");

  return fraction.length === 0 ? whole.toString() : `${whole}.${fraction}`;
}

/** Converts an XNO decimal string (at most 30 fraction digits) to an exact raw integer string. */
export function xnoToRaw(xno: string): string {
  const trimmed = xno.trim();
  const match = /^(\d+)(?:\.(\d{1,30}))?$/.exec(trimmed);

  if (match === null) {
    throw new Error(
      `Invalid XNO amount "${xno}": expected a non-negative decimal with at most 30 fraction digits.`,
    );
  }

  const value = BigInt(match[1]!) * RAW_PER_XNO + BigInt((match[2] ?? "").padEnd(30, "0"));

  if (value > MAX_RAW) {
    throw new Error(`XNO amount "${xno}" is larger than any Nano balance.`);
  }

  return value.toString();
}

/** Parses a raw amount: a decimal integer string between 0 and 2^128 - 1. */
export function parseRaw(raw: string): bigint {
  const trimmed = raw.trim();

  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid raw amount "${raw}": expected a decimal integer string.`);
  }

  const value = BigInt(trimmed);

  if (value > MAX_RAW) {
    throw new Error(`Raw amount "${raw}" is larger than any Nano balance.`);
  }

  return value;
}

function decodeBase32(text: string): bigint {
  let value = 0n;

  for (const char of text) {
    value = (value << 5n) | BigInt(ALPHABET.indexOf(char));
  }

  return value;
}

function encodeBase32(value: bigint, length: number): string {
  let out = "";
  let rest = value;

  for (let i = 0; i < length; i += 1) {
    out = ALPHABET[Number(rest & 31n)]! + out;
    rest >>= 5n;
  }

  return out;
}

function bigintToBytes(value: bigint, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let rest = value;

  for (let i = length - 1; i >= 0; i -= 1) {
    bytes[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }

  return bytes;
}

function bytesToBigint(bytes: Uint8Array): bigint {
  let value = 0n;

  for (const byte of bytes) value = (value << 8n) | BigInt(byte);

  return value;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Blake2b (RFC 7693) works on 64-bit words. Node's `blake2b512` only offers a 64-byte digest,
 * and Blake2b's digest length is a parameter of the hash, not a truncation.
 */
const MASK_64 = (1n << 64n) - 1n;

const IV = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
];

const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
] as const;

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & MASK_64;
}

function compress(h: bigint[], block: Uint8Array, counter: bigint, last: boolean): void {
  const m: bigint[] = [];

  for (let i = 0; i < 16; i += 1) {
    let word = 0n;
    for (let j = 7; j >= 0; j -= 1) word = (word << 8n) | BigInt(block[i * 8 + j]!);
    m.push(word);
  }

  const v = [...h, ...IV];
  v[12] = v[12]! ^ (counter & MASK_64);
  v[13] = v[13]! ^ (counter >> 64n);

  if (last) v[14] = v[14]! ^ MASK_64;

  const g = (a: number, b: number, c: number, d: number, x: bigint, y: bigint): void => {
    v[a] = (v[a]! + v[b]! + x) & MASK_64;
    v[d] = rotr64(v[d]! ^ v[a]!, 32n);
    v[c] = (v[c]! + v[d]!) & MASK_64;
    v[b] = rotr64(v[b]! ^ v[c]!, 24n);
    v[a] = (v[a]! + v[b]! + y) & MASK_64;
    v[d] = rotr64(v[d]! ^ v[a]!, 16n);
    v[c] = (v[c]! + v[d]!) & MASK_64;
    v[b] = rotr64(v[b]! ^ v[c]!, 63n);
  };

  for (let round = 0; round < 12; round += 1) {
    const s = SIGMA[round % 10]!;
    g(0, 4, 8, 12, m[s[0]]!, m[s[1]]!);
    g(1, 5, 9, 13, m[s[2]]!, m[s[3]]!);
    g(2, 6, 10, 14, m[s[4]]!, m[s[5]]!);
    g(3, 7, 11, 15, m[s[6]]!, m[s[7]]!);
    g(0, 5, 10, 15, m[s[8]]!, m[s[9]]!);
    g(1, 6, 11, 12, m[s[10]]!, m[s[11]]!);
    g(2, 7, 8, 13, m[s[12]]!, m[s[13]]!);
    g(3, 4, 9, 14, m[s[14]]!, m[s[15]]!);
  }

  for (let i = 0; i < 8; i += 1) h[i] = h[i]! ^ v[i]! ^ v[i + 8]!;
}

/** Unkeyed Blake2b of `data` with a digest of `outLength` bytes (1 to 64). */
export function blake2b(data: Uint8Array, outLength: number): Uint8Array {
  if (!Number.isInteger(outLength) || outLength < 1 || outLength > 64) {
    throw new RangeError("blake2b outLength must be an integer from 1 to 64.");
  }

  const h = [...IV];
  h[0] = h[0]! ^ 0x01010000n ^ BigInt(outLength);

  let offset = 0;
  while (data.length - offset > 128) {
    compress(h, data.subarray(offset, offset + 128), BigInt(offset + 128), false);
    offset += 128;
  }

  const lastBlock = new Uint8Array(128);
  lastBlock.set(data.subarray(offset));
  compress(h, lastBlock, BigInt(data.length), true);

  const out = new Uint8Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    out[i] = Number((h[i >> 3]! >> BigInt(8 * (i & 7))) & 0xffn);
  }

  return out;
}
