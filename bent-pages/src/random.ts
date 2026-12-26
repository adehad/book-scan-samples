const TABLE_SIZE = 65536;

/** Mulberry32: whole numbers from 0 to 2^32 - 1, the same for the same seed. */
export function randomIntegers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
}

/** Normally distributed samples to pick from, because computing one per pixel is slow. */
export function gaussianTable(next: () => number, deviation: number): Float64Array {
  return Float64Array.from({ length: TABLE_SIZE }, () => {
    const radius = Math.sqrt(-2 * Math.log((next() + 1) / 2 ** 32));
    return radius * Math.cos((2 * Math.PI * next()) / 2 ** 32) * deviation;
  });
}
