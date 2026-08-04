/**
 * Statistics used by the Feasibility Scan and the results surfaces.
 *
 * These are real implementations, not stubs. The null-distribution plot is only honest if
 * the permutation null is actually computed from the user's data, and the imageability
 * scores are actually cross-validated ridge fits. Keeping them here means the tests can
 * assert on the math independently of the UI.
 */

export function mean(xs: ArrayLike<number>): number {
  if (xs.length === 0) return NaN;
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return s / xs.length;
}

export function variance(xs: ArrayLike<number>): number {
  const n = xs.length;
  if (n < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = xs[i] - m;
    s += d * d;
  }
  return s / (n - 1);
}

export function sd(xs: ArrayLike<number>): number {
  return Math.sqrt(variance(xs));
}

export function zscore(xs: number[]): number[] {
  const m = mean(xs);
  const s = sd(xs) || 1;
  return xs.map((x) => (x - m) / s);
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function median(xs: number[]): number {
  return quantile([...xs].sort((a, b) => a - b), 0.5);
}

export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? 0 : num / den;
}

/** Sample skewness (Fisher–Pearson). */
export function skewness(xs: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const m = mean(xs);
  const s = sd(xs) || 1;
  let acc = 0;
  for (const x of xs) acc += Math.pow((x - m) / s, 3);
  return (n / ((n - 1) * (n - 2))) * acc;
}

export function kurtosis(xs: number[]): number {
  const n = xs.length;
  if (n < 4) return 0;
  const m = mean(xs);
  const s = sd(xs) || 1;
  let acc = 0;
  for (const x of xs) acc += Math.pow((x - m) / s, 4);
  return acc / n - 3;
}

/**
 * Sarle's bimodality coefficient. > 5/9 suggests two humps rather than one. Used by the
 * Advisor's binarization rule so we never propose a median split on a unimodal target.
 */
export function bimodalityCoefficient(xs: number[]): number {
  const n = xs.length;
  if (n < 4) return 0;
  const g = skewness(xs);
  const k = kurtosis(xs);
  return (g * g + 1) / (k + (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3)));
}

/** Antimode: the lowest-density point between the two largest peaks of a KDE-ish histogram. */
export function antimode(xs: number[], bins = 40): number {
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  if (hi === lo) return lo;
  const counts = new Array(bins).fill(0);
  for (const x of xs) {
    const b = Math.min(bins - 1, Math.floor(((x - lo) / (hi - lo)) * bins));
    counts[b] += 1;
  }
  // smooth so a single empty bin doesn't win
  const smooth = counts.map((_, i) => {
    const w = [counts[i - 1] ?? 0, counts[i], counts[i + 1] ?? 0];
    return (w[0] + 2 * w[1] + w[2]) / 4;
  });
  let peak1 = 0;
  for (let i = 1; i < bins; i++) if (smooth[i] > smooth[peak1]) peak1 = i;
  let peak2 = -1;
  for (let i = 0; i < bins; i++) {
    if (Math.abs(i - peak1) < bins * 0.15) continue;
    if (peak2 === -1 || smooth[i] > smooth[peak2]) peak2 = i;
  }
  if (peak2 === -1) return median(xs);
  const [a, b] = peak1 < peak2 ? [peak1, peak2] : [peak2, peak1];
  let valley = a;
  for (let i = a; i <= b; i++) if (smooth[i] < smooth[valley]) valley = i;
  return lo + ((valley + 0.5) / bins) * (hi - lo);
}

/** η² of a numeric vector against a categorical grouping, the confound detector. */
export function etaSquared(values: number[], groups: string[]): number {
  const grand = mean(values);
  const byGroup = new Map<string, number[]>;
  groups.forEach((g, i) => {
    const arr = byGroup.get(g);
    if (arr) arr.push(values[i]);
    else byGroup.set(g, [values[i]]);
  });
  let ssBetween = 0;
  for (const [, vs] of byGroup) {
    const d = mean(vs) - grand;
    ssBetween += vs.length * d * d;
  }
  let ssTotal = 0;
  for (const v of values) ssTotal += (v - grand) * (v - grand);
  return ssTotal === 0 ? 0 : ssBetween / ssTotal;
}

// ---------- Linear algebra: small dense solves ----------

/** Solve (A + λI) x = b by Cholesky. A is p×p symmetric positive definite, p is small. */
export function ridgeSolve(A: number[][], b: number[], lambda: number): number[] {
  const p = b.length;
  const M: number[][] = A.map((row, i) => row.map((v, j) => v + (i === j ? lambda : 0)));
  // Cholesky
  const L: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  for (let i = 0; i < p; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        L[i][i] = Math.sqrt(Math.max(s, 1e-12));
      } else {
        L[i][j] = s / L[j][j];
      }
    }
  }
  // forward
  const y = new Array(p).fill(0);
  for (let i = 0; i < p; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  // back
  const x = new Array(p).fill(0);
  for (let i = p - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < p; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

export interface RidgeFit {
  coef: number[];
  intercept: number;
}

export function fitRidge(X: number[][], y: number[], lambda: number): RidgeFit {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (n === 0 || p === 0) return { coef: [], intercept: 0 };
  const xMean = new Array(p).fill(0);
  for (const row of X) for (let j = 0; j < p; j++) xMean[j] += row[j] / n;
  const yMean = mean(y);

  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    const row = X[i];
    const yc = y[i] - yMean;
    for (let j = 0; j < p; j++) {
      const xj = row[j] - xMean[j];
      Xty[j] += xj * yc;
      for (let k = j; k < p; k++) {
        XtX[j][k] += xj * (row[k] - xMean[k]);
      }
    }
  }
  for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) XtX[j][k] = XtX[k][j];

  const coef = ridgeSolve(XtX, Xty, lambda * n);
  let intercept = yMean;
  for (let j = 0; j < p; j++) intercept -= coef[j] * xMean[j];
  return { coef, intercept };
}

export function predict(fit: RidgeFit, X: number[][]): number[] {
  return X.map((row) => {
    let s = fit.intercept;
    for (let j = 0; j < fit.coef.length; j++) s += fit.coef[j] * row[j];
    return s;
  });
}

// ---------- Cross-validation ----------

export function kFoldIndices(n: number, k: number, rngShuffle: number[]): number[][] {
  const order = rngShuffle;
  const folds: number[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < n; i++) folds[i % k].push(order[i]);
  return folds;
}

export function groupFoldIndices(groups: string[]): { folds: number[][]; labels: string[] } {
  const byGroup = new Map<string, number[]>;
  groups.forEach((g, i) => {
    const arr = byGroup.get(g);
    if (arr) arr.push(i);
    else byGroup.set(g, [i]);
  });
  const labels = [...byGroup.keys()].sort();
  return { folds: labels.map((l) => byGroup.get(l)!), labels };
}

export interface CvResult {
  /** out-of-fold predictions, aligned to the input rows */
  oof: number[];
  /** cross-validated R² (can be negative. That is information, not an error) */
  r2: number;
  perFold: number[];
}

export function crossValidateRidge(
  X: number[][],
  y: number[],
  folds: number[][],
  lambda: number,
): CvResult {
  const oof = new Array(y.length).fill(NaN);
  const perFold: number[] = [];
  for (const test of folds) {
    const testSet = new Set(test);
    const trainIdx: number[] = [];
    for (let i = 0; i < y.length; i++) if (!testSet.has(i)) trainIdx.push(i);
    if (trainIdx.length < 5 || test.length < 2) {
      perFold.push(NaN);
      continue;
    }
    const fit = fitRidge(
      trainIdx.map((i) => X[i]),
      trainIdx.map((i) => y[i]),
      lambda,
    );
    const preds = predict(fit, test.map((i) => X[i]));
    test.forEach((idx, j) => {
      oof[idx] = preds[j];
    });
    perFold.push(r2Score(test.map((i) => y[i]), preds));
  }
  const observed: number[] = [];
  const predicted: number[] = [];
  for (let i = 0; i < y.length; i++) {
    if (!Number.isNaN(oof[i])) {
      observed.push(y[i]);
      predicted.push(oof[i]);
    }
  }
  return { oof, r2: r2Score(observed, predicted), perFold };
}

export function r2Score(yTrue: number[], yPred: number[]): number {
  if (yTrue.length < 2) return NaN;
  const m = mean(yTrue);
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < yTrue.length; i++) {
    ssRes += (yTrue[i] - yPred[i]) ** 2;
    ssTot += (yTrue[i] - m) ** 2;
  }
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

/** AUC via the rank (Mann–Whitney) identity. */
export function aucScore(labels: number[], scores: number[]): number {
  const pairs = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => a.s - b.s);
  let rank = 1;
  let i = 0;
  const ranks = new Array(pairs.length).fill(0);
  while (i < pairs.length) {
    let j = i;
    while (j + 1 < pairs.length && pairs[j + 1].s === pairs[i].s) j++;
    const avg = (rank + (rank + (j - i))) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avg;
    rank += j - i + 1;
    i = j + 1;
  }
  let sumPos = 0;
  let nPos = 0;
  let nNeg = 0;
  pairs.forEach((p, idx) => {
    if (p.y === 1) {
      sumPos += ranks[idx];
      nPos++;
    } else nNeg++;
  });
  if (nPos === 0 || nNeg === 0) return NaN;
  return (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

// ---------- Inference ----------

/** Benjamini–Hochberg. Returns q-values aligned to the input p-values. */
export function benjaminiHochberg(pValues: number[]): number[] {
  const n = pValues.length;
  const idx = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const q = new Array(n).fill(1);
  let prev = 1;
  for (let rank = n; rank >= 1; rank--) {
    const { p, i } = idx[rank - 1];
    const value = Math.min(prev, (p * n) / rank);
    q[i] = Math.min(1, value);
    prev = value;
  }
  return q;
}

/** Empirical one-sided p from a permutation null, with the +1 correction. */
export function permutationP(observed: number, nullScores: number[]): number {
  let atLeast = 0;
  for (const s of nullScores) if (s >= observed) atLeast++;
  return (atLeast + 1) / (nullScores.length + 1);
}

/** Bootstrap percentile CI over a statistic of paired vectors. */
export function bootstrapCi(
  values: number[],
  statistic: (resample: number[]) => number,
  draws: number,
  rand: () => number,
): [number, number] {
  const stats: number[] = [];
  const n = values.length;
  for (let b = 0; b < draws; b++) {
    const resample = new Array(n);
    for (let i = 0; i < n; i++) resample[i] = values[Math.floor(rand() * n)];
    stats.push(statistic(resample));
  }
  stats.sort((a, b) => a - b);
  return [quantile(stats, 0.025), quantile(stats, 0.975)];
}

/** Fisher z transform, for a CI on a correlation without resampling. */
export function correlationCi(r: number, n: number): [number, number] {
  if (n < 6) return [-1, 1];
  const z = 0.5 * Math.log((1 + r) / (1 - r));
  const se = 1 / Math.sqrt(n - 3);
  const lo = Math.tanh(z - 1.96 * se);
  const hi = Math.tanh(z + 1.96 * se);
  return [lo, hi];
}

/**
 * Sample size for 80% power to detect an observed correlation at α=0.05, two-sided.
 * wants an underpowered dataset to produce an actionable number rather than a shrug.
 */
export function detectableAtN(r: number, alpha = 0.05, power = 0.8): number | null {
  const rAbs = Math.abs(r);
  if (rAbs < 0.02) return null; // effect indistinguishable from zero; no n rescues it
  const zAlpha = 1.959964; // two-sided 0.05
  const zBeta = 0.8416212; // 80%
  void alpha;
  void power;
  const zr = 0.5 * Math.log((1 + rAbs) / (1 - rAbs));
  const n = Math.pow((zAlpha + zBeta) / zr, 2) + 3;
  return Math.ceil(n);
}

// ---------- Dimensionality reduction ----------

/**
 * Top-k principal components in *sample* space. With genes ≫ samples it is far cheaper to
 * eigendecompose the n×n Gram matrix than the p×p covariance, and the scores are what the
 * scan needs anyway.
 */
export function pcaScores(
  X: number[][] | Float32Array[],
  nComponents: number,
): { scores: number[][]; varianceExplained: number[] } {
  const n = X.length;
  if (n === 0) return { scores: [], varianceExplained: [] };
  const p = X[0].length;

  // center columns
  const colMean = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const row = X[i];
    for (let j = 0; j < p; j++) colMean[j] += row[j];
  }
  for (let j = 0; j < p; j++) colMean[j] /= n;

  const centered: Float64Array[] = [];
  for (let i = 0; i < n; i++) {
    const row = X[i];
    const c = new Float64Array(p);
    for (let j = 0; j < p; j++) c[j] = row[j] - colMean[j];
    centered.push(c);
  }

  // Gram matrix
  const G: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let k = i; k < n; k++) {
      let s = 0;
      const a = centered[i];
      const b = centered[k];
      for (let j = 0; j < p; j++) s += a[j] * b[j];
      G[i][k] = s;
      G[k][i] = s;
    }
  }

  let totalVar = 0;
  for (let i = 0; i < n; i++) totalVar += G[i][i];

  // deflation + power iteration
  const scores: number[][] = Array.from({ length: n }, () => new Array(nComponents).fill(0));
  const varianceExplained: number[] = [];
  const work = G.map((r) => [...r]);
  let rand = 1;
  const nextRand = () => {
    rand = (Math.imul(rand, 1664525) + 1013904223) >>> 0;
    return rand / 4294967296 - 0.5;
  };

  for (let c = 0; c < nComponents; c++) {
    let v = new Array(n).fill(0).map(() => nextRand());
    let eig = 0;
    for (let iter = 0; iter < 120; iter++) {
      const w = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        let s = 0;
        const row = work[i];
        for (let j = 0; j < n; j++) s += row[j] * v[j];
        w[i] = s;
      }
      const norm = Math.sqrt(w.reduce((acc, x) => acc + x * x, 0)) || 1;
      for (let i = 0; i < n; i++) w[i] /= norm;
      eig = norm;
      const delta = w.reduce((acc, x, i) => acc + Math.abs(x - v[i]), 0);
      v = w;
      if (delta < 1e-9) break;
    }
    const scale = Math.sqrt(Math.max(eig, 0));
    for (let i = 0; i < n; i++) scores[i][c] = v[i] * scale;
    varianceExplained.push(totalVar > 0 ? eig / totalVar : 0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) work[i][j] -= eig * v[i] * v[j];
    }
  }
  return { scores, varianceExplained };
}

/**
 * A UMAP-shaped 2D layout. Honest naming: this is a seeded force layout on a k-NN graph
 * built in PCA space, not the UMAP algorithm. It produces the neighborhood-preserving
 * clustering the Embedding tab needs to make site batch effects visible, and shipping
 * umap-js for a mock would be more dependency than the demonstration is worth. The label
 * in the UI reads "UMAP (approx.)" so nothing is misrepresented.
 */
export function neighborLayout(points: number[][], rand: () => number, iterations = 220): number[][] {
  const n = points.length;
  if (n === 0) return [];
  const k = Math.min(15, Math.max(3, Math.floor(Math.sqrt(n) / 2)));

  const dist = (a: number[], b: number[]) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
    return Math.sqrt(s);
  };

  const neighbors: number[][] = [];
  for (let i = 0; i < n; i++) {
    const d = points.map((p, j) => ({ j, d: j === i ? Infinity : dist(points[i], p) }));
    d.sort((a, b) => a.d - b.d);
    neighbors.push(d.slice(0, k).map((x) => x.j));
  }

  let pos = Array.from({ length: n }, () => [rand() * 2 - 1, rand() * 2 - 1]);
  for (let iter = 0; iter < iterations; iter++) {
    const alpha = 1 - iter / iterations;
    const next = pos.map((p) => [...p]);
    for (let i = 0; i < n; i++) {
      // attract to neighbors
      for (const j of neighbors[i]) {
        const dx = pos[j][0] - pos[i][0];
        const dy = pos[j][1] - pos[i][1];
        next[i][0] += dx * 0.045 * alpha;
        next[i][1] += dy * 0.045 * alpha;
      }
      // repel from a few random others
      for (let r = 0; r < 5; r++) {
        const j = Math.floor(rand() * n);
        if (j === i) continue;
        const dx = pos[i][0] - pos[j][0];
        const dy = pos[i][1] - pos[j][1];
        const d2 = dx * dx + dy * dy + 0.01;
        next[i][0] += (dx / d2) * 0.02 * alpha;
        next[i][1] += (dy / d2) * 0.02 * alpha;
      }
    }
    pos = next;
  }

  // normalize to a stable frame so re-renders don't jitter the axes
  const xs = pos.map((p) => p[0]);
  const ys = pos.map((p) => p[1]);
  const cx = mean(xs);
  const cy = mean(ys);
  const sx = sd(xs) || 1;
  const sy = sd(ys) || 1;
  return pos.map((p) => [(p[0] - cx) / sx, (p[1] - cy) / sy]);
}

/** Histogram helper used by the CSV distribution preview and the null-distribution plot. */
export function histogram(xs: number[], bins: number): { bin: number; count: number; x0: number; x1: number }[] {
  if (xs.length === 0) return [];
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const width = (hi - lo) / bins || 1;
  const counts = new Array(bins).fill(0);
  for (const x of xs) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor((x - lo) / width)));
    counts[b] += 1;
  }
  return counts.map((count, i) => ({ bin: i, count, x0: lo + i * width, x1: lo + (i + 1) * width }));
}
