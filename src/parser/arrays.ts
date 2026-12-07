/** Parses a space-separated `0`/`1` string into bytes without allocating a token array. */
export function parseBitArray(text: string): Uint8Array {
  const out = new Uint8Array((text.length + 1) >> 1);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 48) out[n++] = 0;
    else if (c === 49) out[n++] = 1;
    else if (c !== 32 && c !== 10 && c !== 13 && c !== 9) {
      // Not a plain bit string: fall back to a token parse.
      return Uint8Array.from(parseNumberArray(text), (v) => (v > 0 ? 1 : 0));
    }
  }
  return out.slice(0, n);
}

/**
 * Parses a space-separated numeric array. Tokens with structure, such as the
 * `0|0:0|0` outflow cells, keep their leading number.
 */
export function parseNumberArray(text: string): Float32Array {
  const tokens = text.trim().split(/\s+/);
  if (tokens.length === 1 && tokens[0] === '') return new Float32Array(0);
  const out = new Float32Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const v = Number(t);
    out[i] = Number.isNaN(v) ? parseFloat(t) || 0 : v;
  }
  return out;
}

/** Reads `{ Array: "..." }` wrappers used throughout world.json. */
export function arrayText(value: unknown): string | null {
  if (value && typeof value === 'object' && 'Array' in value) {
    const a = (value as { Array: unknown }).Array;
    return typeof a === 'string' ? a : null;
  }
  return null;
}
