/**
 * Deterministic RNG. requires the synthetic dataset to be reproducible under a fixed
 * seed, and the same generator runs in Node (the CSV/PNG scripts) and in the browser
 * (the in-memory 18k-gene matrix), so it cannot depend on Math.random() anywhere.
 */

/** mulberry32, small, fast, good enough for synthetic data, identical across platforms. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic 32-bit hash of a string, for seeding per-entity streams. */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Short hex digest used for dataset/recipe hashes in the provenance strip. */
export function shortHash(s: string, length = 12): string {
  let h1 = hashString(s);
  let h2 = hashString(`${s}::salt`);
  let out = '';
  while (out.length < length) {
    h1 = (Math.imul(h1 ^ h2, 2654435761) >>> 0) + 1 >>> 0;
    h2 = (Math.imul(h2 ^ (h1 >>> 3), 40503) >>> 0) + 7 >>> 0;
    out += (h1 >>> 8).toString(16).padStart(6, '0');
  }
  return out.slice(0, length);
}

export class Rng {
  private next: () => number;

  constructor(seed: number | string) {
    this.next = makeRng(typeof seed === 'string' ? hashString(seed) : seed);
  }

  /** uniform [0,1) */
  uniform(): number {
    return this.next();
  }

  /** uniform [lo, hi) */
  range(lo: number, hi: number): number {
    return lo + this.next() * (hi - lo);
  }

  /** standard normal via Box–Muller */
  normal(mean = 0, sd = 1): number {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** exponential with given rate */
  exponential(rate: number): number {
    return -Math.log(1 - this.next()) / rate;
  }

  /** Weibull(shape k, scale λ), used for the synthetic survival times */
  weibull(shape: number, scale: number): number {
    return scale * Math.pow(-Math.log(1 - this.next()), 1 / shape);
  }

  bernoulli(p: number): boolean {
    return this.next() < p;
  }

  int(loInclusive: number, hiExclusive: number): number {
    return Math.floor(this.range(loInclusive, hiExclusive));
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length)];
  }

  /** Fisher–Yates, returns a new array */
  shuffle<T>(items: readonly T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** n draws without replacement */
  sample<T>(items: readonly T[], n: number): T[] {
    return this.shuffle(items).slice(0, Math.min(n, items.length));
  }
}
