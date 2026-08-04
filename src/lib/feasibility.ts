/**
 * Feasibility Scan, .
 *
 * `variance_filter_pca_probe`, actually implemented:
 * 1. variance-filter the expression matrix, retain top-k genes
 * 2. reduce to components (PCA) and score the Hallmark modules
 * 3. use the pre-extracted handcrafted image features, no training
 * 4. cross-validated ridge per candidate, with a bootstrap CI on the effect
 * 5. permutation null by shuffling sample labels; BH-corrected q-values
 * 6. sample size for 80% power, so an underpowered dataset yields a number
 *
 * The scan deliberately runs plain k-fold, which is what a newcomer would reach for. That
 * is how the site-confounded module climbs to the top of the ranking, and why every
 * candidate also carries its site association, and why the scan emits a warning when the
 * top candidate is more explained by site than by biology. Surfacing the trap and then
 * refusing to comment on it would be worse than not surfacing it at all.
 */
import { Rng } from './rng';
import {
  benjaminiHochberg,
  bootstrapCi,
  correlationCi,
  crossValidateRidge,
  detectableAtN,
  etaSquared,
  kFoldIndices,
  pcaScores,
  permutationP,
  variance,
} from './stats';
import { HALLMARK_MODULES } from './synth';
import {
  getExpressionMatrix,
  getGenes,
  getImageFeatureMatrix,
  getModuleScores,
  getSamples,
  getSites,
} from './workspace-data';
import type {
  FeasibilityScan,
  ImageabilityCandidate,
  ModalityId,
  Warning,
} from '@/types/domain';

export const SCAN_TOP_K_GENES = 2000;
export const SCAN_PERMUTATIONS = 200;
export const SCAN_FOLDS = 5;
const RIDGE_LAMBDA = 0.1;

export interface ScanProgress {
  phase: 'variance_filter' | 'reduce' | 'probe' | 'permute' | 'done';
  label: string;
  fraction: number;
}

/** η² above this and the candidate is more a fact about hospitals than about tumors. */
export const SITE_CONFOUND_THRESHOLD = 0.25;

export interface ScanExtras {
  /** per-candidate site association, used by the warnings and by the results narrative */
  siteAssociation: Record<string, number>;
  varianceExplainedByPc: number[];
}

export interface FeasibilityScanResult {
  scan: FeasibilityScan;
  extras: ScanExtras;
}

export function runFeasibilityScan(
  datasetId: string,
  onProgress?: (p: ScanProgress) => void,
  seed = 4242,
): FeasibilityScanResult {
  const report = (phase: ScanProgress['phase'], label: string, fraction: number) =>
    onProgress?.({ phase, label, fraction });

  const samples = getSamples();
  const sites = getSites();
  const n = samples.length;
  const rng = new Rng(seed);

  // ---- 1. variance filter -------------------------------------------------
  report('variance_filter', 'Generating expression matrix', 0.02);
  const matrix = getExpressionMatrix((f) =>
    report('variance_filter', 'Generating expression matrix', 0.02 + f * 0.18),
  );
  const genes = getGenes();

  report('variance_filter', `Ranking ${genes.length.toLocaleString()} genes by variance`, 0.22);
  const ranked = genes
    .map((g, i) => ({ i, g, v: variance(matrix[i]) }))
    .sort((a, b) => b.v - a.v);
  const retained = ranked.slice(0, SCAN_TOP_K_GENES);

  // ---- 2. reduce ----------------------------------------------------------
  report('reduce', `Reducing ${SCAN_TOP_K_GENES.toLocaleString()} genes to components`, 0.3);
  const filtered: number[][] = samples.map((_, s) => retained.map((r) => matrix[r.i][s]));
  const { scores: pcScores, varianceExplained } = pcaScores(filtered, 6);

  // ---- 3. image features (no training) ------------------------------------
  const X = getImageFeatureMatrix();

  // ---- candidate set: modules, principal components, and the top single genes ----
  interface Candidate {
    targetId: string;
    targetLabel: string;
    kind: 'gene' | 'module';
    y: number[];
  }
  const candidates: Candidate[] = [];

  for (const mod of HALLMARK_MODULES) {
    candidates.push({ targetId: mod.id, targetLabel: mod.label, kind: 'module', y: getModuleScores(mod.id) });
  }
  for (let c = 0; c < 4; c++) {
    candidates.push({
      targetId: `PC${c + 1}`,
      targetLabel: `PC${c + 1} (${(varianceExplained[c] * 100).toFixed(0)}% of expression variance)`,
      kind: 'module',
      y: pcScores.map((row) => row[c]),
    });
  }
  // The eight highest-variance individual genes, so the ranking can demonstrate for itself
  // that single genes are noisier than modules rather than only asserting it.
  for (const r of retained.slice(0, 8)) {
    candidates.push({
      targetId: r.g.geneId,
      targetLabel: r.g.symbol,
      kind: 'gene',
      y: Array.from(matrix[r.i]),
    });
  }

  // ---- 4. cross-validated probe ------------------------------------------
  const folds = kFoldIndices(n, SCAN_FOLDS, rng.shuffle([...Array(n).keys()]));
  const fits = candidates.map((c, idx) => {
    report('probe', `Probing ${c.targetLabel}`, 0.34 + (idx / candidates.length) * 0.26);
    return crossValidateRidge(X, c.y, folds, RIDGE_LAMBDA);
  });
  const observed = fits.map((f) => f.r2);

  // ---- 5. permutation null ------------------------------------------------
  // One shared null: the labels are shuffled, so the resulting distribution describes what
  // this feature set and this sample size produce from nothing, whatever the target.
  const nullDistribution: number[] = [];
  const nullTarget = candidates[0].y;
  for (let p = 0; p < SCAN_PERMUTATIONS; p++) {
    if (p % 20 === 0) report('permute', `Permutation ${p} of ${SCAN_PERMUTATIONS}`, 0.6 + (p / SCAN_PERMUTATIONS) * 0.35);
    nullDistribution.push(crossValidateRidge(X, rng.shuffle(nullTarget), folds, RIDGE_LAMBDA).r2);
  }

  const pValues = observed.map((o) => permutationP(o, nullDistribution));
  const qValues = benjaminiHochberg(pValues);

  // ---- assemble -----------------------------------------------------------
  report('done', 'Assembling results', 0.97);
  const siteAssociation: Record<string, number> = {};

  const out: ImageabilityCandidate[] = candidates.map((c, idx) => {
    const r2 = observed[idx];
    // Report the effect on a correlation-like scale: signed sqrt of R², which is what an
    // "effect size" means to a reader and keeps the null plot on one axis.
    const effect = r2 > 0 ? Math.sqrt(r2) : -Math.sqrt(-r2);
    const cvOof = fits[idx];

    // Bootstrap the correlation between held-out predictions and truth for the interval.
    const idxs = [...Array(n).keys()].filter((i) => !Number.isNaN(cvOof.oof[i]));
    const ciBounds =
      idxs.length > 20
        ? bootstrapCi(
            idxs,
            (resample) => {
              const yy = resample.map((i) => c.y[i]);
              const pp = resample.map((i) => cvOof.oof[i]);
              return correlationOf(yy, pp);
            },
            200,
             () => rng.uniform(),
          )
        : correlationCi(effect, n);

    const assoc = etaSquared(c.y, sites);
    siteAssociation[c.targetId] = assoc;

    return {
      targetId: c.targetId,
      targetLabel: c.targetLabel,
      kind: c.kind,
      imageabilityScore: effect,
      ci95: ciBounds,
      permutationP: pValues[idx],
      fdrQ: qValues[idx],
      expressionVariance: variance(c.y),
      detectableAtN: detectableAtN(effect),
      contributingModalities: contributingModalities(),
    };
  });

  out.sort((a, b) => b.imageabilityScore - a.imageabilityScore);

  const warnings = buildWarnings(out, siteAssociation, nullDistribution, n);

  report('done', 'Complete', 1);

  return {
    scan: {
      id: `fs-${datasetId}-${seed}`,
      datasetId,
      runAt: new Date().toISOString(),
      method: 'variance_filter_pca_probe',
      nSamples: n,
      nGenesRetained: retained.length,
      candidates: out,
      nullDistribution,
      warnings,
    },
    extras: { siteAssociation, varianceExplainedByPc: varianceExplained },
  };
}

function correlationOf(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i] / n;
    mb += b[i] / n;
  }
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

/** Which modalities contributed features. Handcrafted features come from whatever
 * volumetric series a sample has, so this reports coverage rather than importance. */
function contributingModalities(): ModalityId[] {
  const samples = getSamples();
  const counts = new Map<ModalityId, number>;
  for (const s of samples) {
    for (const m of s.availableModalities) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, c]) => c / samples.length > 0.25)
    .sort((a, b) => b[1] - a[1])
    .map(([m]) => m);
}

function buildWarnings(
  candidates: ImageabilityCandidate[],
  siteAssociation: Record<string, number>,
  nullDistribution: number[],
  n: number,
): Warning[] {
  const warnings: Warning[] = [];
  const sortedNull = [...nullDistribution].sort((a, b) => a - b);
  const null95 = sortedNull[Math.floor(0.95 * sortedNull.length)];
  const null95Effect = null95 > 0 ? Math.sqrt(null95) : 0;

  const cleared = candidates.filter((c) => c.fdrQ < 0.1 && c.imageabilityScore > null95Effect);

  // if nothing clears the null, say so unambiguously. Do not soften it.
  if (cleared.length === 0) {
    warnings.push({
      id: 'no-candidate-above-null',
      severity: 'blocking',
      title: 'No candidate cleared the permutation null',
      detail:
        `Nothing in this dataset scored above what shuffled labels produce by chance. That is a real ` +
        `result, not a configuration problem: with ${n} samples and these image features, the expression ` +
        `variation here does not appear to be imageable. Adding training epochs or a larger encoder will ` +
        `not change it.`,
    });
    return warnings;
  }

  // The confound. This is the single most valuable thing the scan can tell a newcomer.
  const topConfounded = cleared
    .filter((c) => (siteAssociation[c.targetId] ?? 0) > SITE_CONFOUND_THRESHOLD)
    .sort((a, b) => b.imageabilityScore - a.imageabilityScore);

  if (topConfounded.length > 0) {
    const worst = topConfounded[0];
    const eta = siteAssociation[worst.targetId];
    const rank = candidates.findIndex((c) => c.targetId === worst.targetId) + 1;
    warnings.push({
      id: 'site-confounded-candidate',
      severity: 'caution',
      title: `${worst.targetLabel} ranks #${rank}, but ${(eta * 100).toFixed(0)}% of its variation is explained by acquisition site`,
      detail:
        `This scan used plain k-fold, which puts patients from every site in both the training and the ` +
        `test half. Scanners differ between sites, so a model can identify the site from the image and ` +
        `then recite that site's average, scoring well without having learned anything about the tumor. ` +
        `Validate this candidate with leave-site-out before believing it.`,
      remedy: {
        label: 'Build an experiment with leave-site-out',
        patch: { validation: { kind: 'leave_site_out', seed: 42 } },
      },
    });
  }

  // Underpowered candidates that are nonetheless interesting.
  const underpowered = cleared.filter((c) => c.detectableAtN !== null && c.detectableAtN > n);
  if (underpowered.length > 0) {
    const worst = underpowered.sort((a, b) => (b.detectableAtN ?? 0) - (a.detectableAtN ?? 0))[0];
    warnings.push({
      id: 'underpowered-candidates',
      severity: 'info',
      title: `${underpowered.length} candidate${underpowered.length === 1 ? '' : 's'} would need more samples to confirm`,
      detail:
        `${worst.targetLabel} would need about ${worst.detectableAtN} samples for an 80% chance of ` +
        `detecting an effect this size, and you have ${n}. The effect may well be real; this dataset ` +
        `cannot settle it either way.`,
    });
  }

  const singleGenes = cleared.filter((c) => c.kind === 'gene');
  if (singleGenes.length === 0 && cleared.length > 0) {
    warnings.push({
      id: 'modules-beat-genes',
      severity: 'info',
      title: 'Every candidate that cleared the null is a module, not a single gene',
      detail:
        `Individual genes are noisy across patients; averaging a co-regulated set cancels much of that ` +
        `noise. This is the usual pattern, and it is a reason to start in module space rather than ` +
        `testing one gene at a time.`,
    });
  }

  return warnings;
}
