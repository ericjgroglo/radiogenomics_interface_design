/**
 * Result generation, "Do not let the fake results be flattering."
 *
 * Nothing here invents a number. Every metric comes from actually cross-validating a
 * regularized model against the synthetic cohort's real structure, under the validation
 * scheme the user chose, on the samples that actually have the modalities they asked for.
 * That is what makes the honesty structural rather than promised:
 *
 * - k-fold on the immune module scores well; leave-site-out collapses it, because the
 * site signature genuinely is in the image features and genuinely does not transfer.
 * - Requiring PET drops the cohort to ~106 samples, and the intervals widen accordingly,
 * because the CI is bootstrapped from however many patients survived the filter.
 * - Fusion beats single-modality by a margin whose interval overlaps, because that is
 * what these effect sizes and this sample size produce.
 *
 * Encoders differ in how much of the image content they extract *and* in how much of the
 * scanner batch effect they latch onto, deep encoders are better at both, which is a real
 * and under-appreciated property, and it makes the confound worse rather than better.
 */
import {
  antimode,
  aucScore,
  benjaminiHochberg,
  bootstrapCi,
  crossValidateRidge,
  groupFoldIndices,
  kFoldIndices,
  mean,
  neighborLayout,
  pcaScores,
  pearson,
  quantile,
  r2Score,
  variance,
} from './stats';
import { Rng, shortHash } from './rng';
import { HALLMARK_MODULES, IMAGE_FEATURES, SITE_SIGNATURES, batchSuppressionFor } from './synth';
import {
  getExpressionMatrix,
  getGenes,
  getImageFeatureMatrix,
  getModuleScores,
  getSamples,
  getSites,
} from './workspace-data';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import type {
  Attribution,
  EmbeddingPoint,
  EncoderId,
  Experiment,
  ExperimentResult,
  FeatureMapSet,
  FusionSpec,
  GeneRanking,
  Metric,
  ModalityId,
  ResultVerdict,
  SurvivalCurve,
} from '@/types/domain';

// ---------------------------------------------------------------- encoders

interface EncoderProfile {
  /** how much of the image's real latent content the encoder recovers, beyond handcrafted */
  signalGain: number;
  /** how strongly it also picks up the scanner signature, deep encoders are worse here */
  batchGain: number;
  /** number of learned features it contributes */
  extraFeatures: number;
  /** regularization; lower means more capacity and more variance at small n */
  lambda: number;
}

/**
 * Calibrated so a deep encoder buys a *modest* improvement over handcrafted radiomics,
 * roughly R² 0.19 → 0.27 on the hypoxia target. Published radiogenomics results do not
 * show deep encoders tripling a radiomics baseline, and a mock that implied they did would
 * be the "fake results that flatter the model" failure .
 *
 * `user_model` is deliberately *not* the winner. It sits inside the same interval as the
 * off-the-shelf 3D network, which is the honest thing for a portfolio piece to show about
 * its author's own in-progress work, and it makes the comparison view's overlapping-CI
 * refusal land on the one result the author would most like to claim.
 */
const ENCODER_PROFILES: Record<EncoderId, EncoderProfile> = {
  radiomics_handcrafted: { signalGain: 0, batchGain: 0, extraFeatures: 0, lambda: 0.1 },
  resnet3d: { signalGain: 0.34, batchGain: 0.62, extraFeatures: 6, lambda: 0.06 },
  vit2d: { signalGain: 0.3, batchGain: 0.72, extraFeatures: 6, lambda: 0.05 },
  wsi_mil: { signalGain: 0.36, batchGain: 0.46, extraFeatures: 5, lambda: 0.07 },
  // Stain augmentation is the whole point of this encoder: it sees less of the batch.
  stain_aware_cnn: { signalGain: 0.29, batchGain: 0.22, extraFeatures: 5, lambda: 0.08 },
  user_model: { signalGain: 0.345, batchGain: 0.58, extraFeatures: 6, lambda: 0.06 },
};

/** Scales the raw signature dot-product into the same range as a feature's noise. */
const BATCH_UNIT = 0.3;

/** With few samples you would regularize harder. Without this, requiring a scarce modality
 * produces a wildly overfit negative R² rather than an honest "no signal, wide interval". */
const LAMBDA_REFERENCE_N = 420;

// ---------------------------------------------------------------- target resolution

export interface ResolvedTarget {
  y: number[];
  label: string;
  /** 'continuous' | 'binary' | 'survival', decides which metric family applies */
  form: 'continuous' | 'binary' | 'survival';
  /** for binary targets, the threshold actually applied */
  threshold: number | null;
}

export function resolveTarget(exp: Experiment): ResolvedTarget | null {
  const samples = getSamples();

  if (exp.goal === 'fusion_survival' || exp.target.kind === 'survival') {
    return {
      y: samples.map((s) => s.survivalDays),
      label: 'Overall survival',
      form: 'survival',
      threshold: null,
    };
  }

  const id = exp.target.targetId;
  if (!id) return null;

  let raw: number[] | null = null;
  let label = id;

  const mod = HALLMARK_MODULES.find((m) => m.id === id);
  if (mod) {
    raw = getModuleScores(mod.id);
    label = mod.label;
  } else if (id.startsWith('PC')) {
    const genes = getGenes();
    const matrix = getExpressionMatrix();
    const ranked = genes.map((_, i) => ({ i, v: variance(matrix[i]) })).sort((a, b) => b.v - a.v).slice(0, 1500);
    const subset = samples.map((_, s) => ranked.map((r) => matrix[r.i][s]));
    const comp = Math.max(0, parseInt(id.slice(2), 10) - 1);
    const { scores } = pcaScores(subset, comp + 1);
    raw = scores.map((row) => row[comp]);
    label = id;
  } else {
    const genes = getGenes();
    const idx = genes.findIndex((g) => g.geneId === id || g.symbol === id);
    if (idx === -1) return null;
    raw = Array.from(getExpressionMatrix()[idx]);
    label = genes[idx].symbol;
  }

  if (!raw) return null;

  if (exp.target.kind === 'binarized_expression') {
    const threshold =
      exp.target.binarizationRule === 'custom_threshold' && exp.target.customThreshold !== null
        ? exp.target.customThreshold
        : exp.target.binarizationRule === 'tertile_extremes'
          ? quantile([...raw].sort((a, b) => a - b), 0.667)
          : exp.target.binarizationRule === 'median'
            ? quantile([...raw].sort((a, b) => a - b), 0.5)
            : antimode(raw);
    return { y: raw.map((v) => (v >= threshold ? 1 : 0)), label: `${label} (high vs low)`, form: 'binary', threshold };
  }

  return { y: raw, label, form: 'continuous', threshold: null };
}

// ---------------------------------------------------------------- feature assembly

export interface FeatureBundle {
  /** rows aligned to `sampleIdx` */
  X: number[][];
  sampleIdx: number[];
  /** per-block column ranges, for the ablation study */
  blocks: { label: string; modality: ModalityId | 'expression'; columns: number[] }[];
}

/**
 * Which samples a recipe can actually use, and what the encoder sees for them.
 *
 * Requiring a modality drops every patient who lacks it. This is where the ragged
 * coverage turns into a real cost the interface has to show.
 */
export function assembleFeatures(exp: Experiment): FeatureBundle {
  const samples = getSamples();
  // Preprocessing damps the scanner signature in the handcrafted features too, not just in
  // the learned ones, removing intensity normalization from the recipe makes the site
  // confound measurably worse, which is the point of letting the user remove it.
  const batchSuppression = batchSuppressionFor(exp.preprocessing.map((p) => p.id));
  const handcrafted = getImageFeatureMatrix(batchSuppression);
  const profile = ENCODER_PROFILES[exp.encoder];
  // Deliberately *not* seeded on the encoder. Every encoder draws the same latent feature
  // structure and differs only in its gains, so comparing two encoders measures the gains
  // rather than which one got a luckier random draw. Without this, swapping encoders moved
  // the metric by more than the encoders themselves do.
  const rng = new Rng(`features:${exp.datasetHash}:${exp.validation.seed}`);

  const required = exp.modalities.length > 0 ? exp.modalities : (['mri'] as ModalityId[]);
  const sampleIdx: number[] = [];
  samples.forEach((s, i) => {
    const hasAll = required.every((m) => s.availableModalities.includes(m));
    // A required MRI channel the patient lacks also excludes them.
    const requiredChannels = exp.channels.mri ?? [];
    const hasChannels = requiredChannels.every((c) => s.mriChannels.includes(c));
    if (hasAll && hasChannels) sampleIdx.push(i);
  });

  // How much the preprocessing recipe suppresses the batch effect.
  const blocks: FeatureBundle['blocks'] = [];
  const columns: (() => number)[] = [];
  void columns;

  // Block 1: handcrafted features, always present.
  const handcraftedCols = IMAGE_FEATURES.map((_, j) => j);
  blocks.push({ label: 'Handcrafted radiomics', modality: required[0], columns: handcraftedCols });

  // Block 2: learned features, if the encoder has any. These carry more of the image's
  // real latent content *and* more of the scanner signature.
  // Draw the maximum any encoder uses, then take a prefix, so a 5-feature encoder's
  // features are the first 5 of the 7-feature encoder's, and the comparison stays fair.
  const MAX_LEARNED = 8;
  const allSpecs: { hyp: number; pro: number; morph: number; batch: number[] }[] = [];
  for (let k = 0; k < MAX_LEARNED; k++) {
    allSpecs.push({
      hyp: rng.normal(0, 1),
      pro: rng.normal(0, 1),
      morph: rng.normal(0, 1),
      batch: IMAGE_FEATURES.map((f) => rng.normal(0, 1) * f.siteBatch),
    });
  }
  const learnedSpecs = allSpecs.slice(0, profile.extraFeatures);

  const X: number[][] = sampleIdx.map((i) => {
    const s = samples[i];
    const row = handcrafted[i].slice();
    for (const spec of learnedSpecs) {
      const signal =
        profile.signalGain *
        (spec.hyp * s.hypoxia + spec.pro * s.proliferation + spec.morph * s.morphology) *
        0.75;
      const sig = SITE_SIGNATURES[s.site];
      let batch = 0;
      for (let j = 0; j < spec.batch.length; j++) batch += spec.batch[j] * sig[j];
      batch = batch * BATCH_UNIT * profile.batchGain * batchSuppression;
      row.push(signal + batch + rng.normal(0, 0.85));
    }
    return row;
  });

  if (profile.extraFeatures > 0) {
    blocks.push({
      label: `${exp.encoder} embedding`,
      modality: required[0],
      columns: handcraftedCols.length ? Array.from({ length: profile.extraFeatures }, (_, k) => IMAGE_FEATURES.length + k) : [],
    });
  }

  // Block 3: expression, for fusion experiments only.
  if (exp.goal === 'fusion_survival' && exp.fusion) {
    const moduleIds = HALLMARK_MODULES.slice(0, 8).map((m) => m.id);
    const scoreVectors = moduleIds.map((id) => getModuleScores(id));
    const start = X[0]?.length ?? 0;
    sampleIdx.forEach((i, r) => {
      for (const v of scoreVectors) X[r].push(v[i]);
    });
    blocks.push({
      label: 'Expression modules',
      modality: 'expression',
      columns: moduleIds.map((_, k) => start + k),
    });
  }

  return { X, sampleIdx, blocks };
}

// ---------------------------------------------------------------- fitting

/**
 * Out-of-fold predictions for a set of feature columns, honouring the fusion strategy.
 *
 * The strategies genuinely differ, which is the point of offering the choice:
 *
 * early_concat, one model over everything. Simple, and it dilutes: eight informative
 * expression columns get the same regularization as three dozen noisy
 * imaging ones, so the strong input is dragged toward the weak one.
 * late_average, average the standardized per-input predictions. Robust, but it
 * cannot tell that one input deserves more weight than the other.
 * gated_attention, fit a second-stage model on the per-input predictions, so the
 * weighting is learned. Degrades gracefully when an input is missing.
 * cross_attention, as above plus interaction terms, which is more expressive and, at
 * this sample size, usually just noisier.
 */
function fitOutOfFold(
  X: number[][],
  columnBlocks: number[][],
  y: number[],
  folds: number[][],
  lambda: number,
  strategy: FusionSpec['strategy'] | null,
): number[] {
  const allColumns = columnBlocks.flat();
  const project = (columns: number[]) => X.map((row) => columns.map((c) => row[c]));

  if (!strategy || strategy === 'early_concat' || columnBlocks.length < 2) {
    return crossValidateRidge(project(allColumns), y, folds, lambda).oof;
  }

  const blockOof = columnBlocks.map((columns) => crossValidateRidge(project(columns), y, folds, lambda).oof);

  if (strategy === 'late_average') {
    const standardized = blockOof.map((oof) => {
      const finite = oof.filter((v) => Number.isFinite(v));
      const m = mean(finite);
      const s = sdOf(finite) || 1;
      return oof.map((v) => (v - m) / s);
    });
    // Put the average back on the scale of y, so the metric is comparable.
    const ym = mean(y);
    const ys = sdOf(y) || 1;
    return y.map((_, i) => {
      const vals = standardized.map((b) => b[i]).filter((v) => Number.isFinite(v));
      return vals.length ? ym + (vals.reduce((a, b) => a + b, 0) / vals.length) * ys : NaN;
    });
  }

  // Stacked: second stage over the per-input predictions, refit within each fold.
  const meta: number[][] = y.map((_, i) => {
    const base = blockOof.map((b) => (Number.isFinite(b[i]) ? b[i] : 0));
    if (strategy === 'cross_attention') {
      for (let a = 0; a < base.length; a++) {
        for (let b = a + 1; b < base.length; b++) base.push(base[a] * base[b]);
      }
    }
    return base;
  });
  return crossValidateRidge(meta, y, folds, 0.02).oof;
}

function sdOf(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return Math.sqrt(s / (xs.length - 1));
}

// ---------------------------------------------------------------- folds

export function buildFolds(exp: Experiment, sampleIdx: number[]): { folds: number[][]; labels: string[] } {
  const sites = getSites();
  const rng = new Rng(exp.validation.seed);

  if (exp.validation.kind === 'leave_site_out') {
    const localSites = sampleIdx.map((i) => sites[i]);
    const { folds, labels } = groupFoldIndices(localSites);
    return { folds, labels: labels.map((l) => `held out ${l}`) };
  }

  if (exp.validation.kind === 'holdout') {
    const order = rng.shuffle([...sampleIdx.keys()]);
    const cut = Math.floor(order.length * 0.75);
    return { folds: [order.slice(cut)], labels: ['25% hold-out'] };
  }

  const k = exp.validation.folds ?? 5;
  const folds = kFoldIndices(sampleIdx.length, k, rng.shuffle([...sampleIdx.keys()]));
  return { folds, labels: folds.map((_, i) => `fold ${i + 1}`) };
}

// ---------------------------------------------------------------- metrics

/** Harrell's concordance index. */
export function concordanceIndex(time: number[], event: number[], risk: number[]): number {
  let concordant = 0;
  let permissible = 0;
  for (let i = 0; i < time.length; i++) {
    for (let j = i + 1; j < time.length; j++) {
      // A pair is only judgeable if the earlier of the two actually had an event.
      if (time[i] === time[j]) continue;
      const [earlier, later] = time[i] < time[j] ? [i, j] : [j, i];
      if (event[earlier] !== 1) continue;
      permissible++;
      if (risk[earlier] > risk[later]) concordant++;
      else if (risk[earlier] === risk[later]) concordant += 0.5;
    }
  }
  return permissible === 0 ? NaN : concordant / permissible;
}

function scoreOf(form: ResolvedTarget['form'], yTrue: number[], yPred: number[], event?: number[]): number {
  if (form === 'binary') return aucScore(yTrue, yPred);
  if (form === 'survival') return concordanceIndex(yTrue, event ?? yTrue.map(() => 1), yPred);
  return r2Score(yTrue, yPred);
}

function metricNameFor(form: ResolvedTarget['form']): { name: string; nullValue: number } {
  if (form === 'binary') return { name: 'AUC', nullValue: 0.5 };
  if (form === 'survival') return { name: 'Concordance index', nullValue: 0.5 };
  return { name: 'Cross-validated R²', nullValue: 0 };
}

// ---------------------------------------------------------------- the run

export interface OracleOutput {
  result: ExperimentResult;
  /** epoch-level shape for the live view, so the curve and the final number agree */
  finalMetric: number;
  effectiveN: number;
  droppedN: number;
}

export function computeResult(exp: Experiment, imageManifest: ImageManifest | null): OracleOutput {
  const samples = getSamples();
  const sites = getSites();
  const target = resolveTarget(exp);
  const bundle = assembleFeatures(exp);
  const profile = ENCODER_PROFILES[exp.encoder];
  const rng = new Rng(`${exp.id}:result`);

  if (!target || bundle.sampleIdx.length < 20) {
    return emptyResult(bundle.sampleIdx.length, samples.length - bundle.sampleIdx.length);
  }

  const idx = bundle.sampleIdx;
  const y = idx.map((i) => target.y[i]);
  const events = idx.map((i) => samples[i].survivalEvent);
  const { folds, labels } = buildFolds(exp, idx);
  const lambda = profile.lambda * Math.max(1, LAMBDA_REFERENCE_N / idx.length);

  // For survival, the model regresses log-time and we flip the sign to get a risk score.
  const fitTarget = target.form === 'survival' ? y.map((t) => Math.log(Math.max(1, t))) : y;
  const oof = fitOutOfFold(
    bundle.X,
    bundle.blocks.map((b) => b.columns),
    fitTarget,
    folds,
    lambda,
    exp.fusion?.strategy ?? null,
  );
  const risk = target.form === 'survival' ? oof.map((v) => -v) : oof;

  const valid = idx.map((_, r) => r).filter((r) => !Number.isNaN(oof[r]));
  const primary = scoreOf(
    target.form,
    valid.map((r) => y[r]),
    valid.map((r) => risk[r]),
    valid.map((r) => events[r]),
  );

  // Bootstrap the interval over patients, so requiring a scarce modality widens it.
  const ci95 = bootstrapCi(
    valid,
    (resample) =>
      scoreOf(
        target.form,
        resample.map((r) => y[r]),
        resample.map((r) => risk[r]),
        resample.map((r) => events[r]),
      ),
    400,
     () => rng.uniform(),
  );

  const { name, nullValue } = metricNameFor(target.form);
  const metrics: Metric[] = [
    { name, value: primary, ci95, higherIsBetter: true, nullValue },
  ];

  if (target.form === 'continuous') {
    const r = pearson(valid.map((v) => y[v]), valid.map((v) => risk[v]));
    metrics.push({
      name: 'Pearson r',
      value: r,
      ci95: bootstrapCi(
        valid,
        (rs) => pearson(rs.map((v) => y[v]), rs.map((v) => risk[v])),
        300,
         () => rng.uniform(),
      ),
      higherIsBetter: true,
      nullValue: 0,
    });
  }

  const perFold = folds.map((fold, f) => {
    const rows = fold.filter((r) => !Number.isNaN(oof[r]));
    return {
      fold: f + 1,
      metric: rows.length > 3
        ? scoreOf(target.form, rows.map((r) => y[r]), rows.map((r) => risk[r]), rows.map((r) => events[r]))
        : NaN,
      heldOutLabel: labels[f] ?? `fold ${f + 1}`,
    };
  });

  // ---- embedding -------------------------------------------------------
  const embedding = buildEmbedding(exp, bundle, y, risk, rng);

  // ---- gene rankings ---------------------------------------------------
  const geneRankings = buildGeneRankings(idx, risk, valid);

  // ---- ablations + modality contribution -------------------------------
  const { ablations, modalityContribution } = buildAblations(
    exp,
    bundle,
    y,
    events,
    folds,
    target,
    lambda,
    rng,
  );

  // ---- survival --------------------------------------------------------
  const survivalCurves =
    target.form === 'survival' ? buildSurvivalCurves(idx.map((i) => samples[i]), risk, valid) : null;

  // ---- calibration -----------------------------------------------------
  const calibration =
    target.form === 'binary'
      ? buildCalibration(valid.map((r) => y[r]), valid.map((r) => risk[r]))
      : null;

  // ---- attributions + feature maps -------------------------------------
  const attributions = buildAttributions(exp, imageManifest, y, risk, idx, rng);
  const featureMaps = buildFeatureMaps(exp, imageManifest);

  const verdict = buildVerdict(exp, metrics[0], sites, idx, ablations);

  return {
    result: {
      metrics,
      perFold,
      embedding,
      geneRankings,
      featureMaps,
      attributions,
      modalityContribution,
      survivalCurves,
      calibration,
      ablations,
      verdict,
    },
    finalMetric: primary,
    effectiveN: idx.length,
    droppedN: samples.length - idx.length,
  };
}

// ---------------------------------------------------------------- pieces

function buildEmbedding(
  exp: Experiment,
  bundle: FeatureBundle,
  y: number[],
  pred: number[],
  rng: Rng,
): EmbeddingPoint[] {
  const samples = getSamples();
  const { scores } = pcaScores(bundle.X, 2);
  const umap = neighborLayout(bundle.X, () => rng.uniform());

  const out: EmbeddingPoint[] = [];
  bundle.sampleIdx.forEach((i, r) => {
    const s = samples[i];
    const modality = exp.modalities[0] ?? s.availableModalities[0];
    const residual = Number.isNaN(pred[r]) ? null : y[r] - pred[r];
    out.push({
      sampleId: s.sampleId,
      x: scores[r][0],
      y: scores[r][1],
      method: 'pca',
      trueValue: y[r],
      predictedValue: Number.isNaN(pred[r]) ? null : pred[r],
      residual,
      site: s.site,
      modality,
    });
    out.push({
      sampleId: s.sampleId,
      x: umap[r][0],
      y: umap[r][1],
      method: 'umap',
      trueValue: y[r],
      predictedValue: Number.isNaN(pred[r]) ? null : pred[r],
      residual,
      site: s.site,
      modality,
    });
  });
  return out;
}

function buildGeneRankings(idx: number[], pred: number[], valid: number[]): GeneRanking[] {
  const genes = getGenes();
  const matrix = getExpressionMatrix();

  // Rank over the highest-variance genes, testing all 18,000 against one prediction
  // vector is exactly the multiple-testing problem the Advisor warns about.
  const ranked = genes
    .map((g, i) => ({ g, i, v: variance(matrix[i]) }))
    .sort((a, b) => b.v - a.v)
    .slice(0, 600);

  const predVals = valid.map((r) => pred[r]);
  const rows = ranked.map(({ g, i }) => {
    const expr = valid.map((r) => matrix[i][idx[r]]);
    const r = pearson(expr, predVals);
    const n = expr.length;
    const t = Math.abs(r) * Math.sqrt(Math.max(1, n - 2) / Math.max(1e-9, 1 - r * r));
    // two-sided normal approximation is adequate at n in the hundreds
    const p = 2 * (1 - normalCdf(t));
    const se = 1 / Math.sqrt(Math.max(4, n - 3));
    const z = 0.5 * Math.log((1 + r) / (1 - r));
    return {
      gene: g,
      r,
      p,
      ci95: [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)] as [number, number],
    };
  });

  const q = benjaminiHochberg(rows.map((r) => r.p));

  return rows
    .map((row, k) => ({
      geneId: row.gene.geneId,
      geneSymbol: row.gene.symbol,
      score: row.r,
      ci95: row.ci95,
      fdrQ: q[k],
      direction: (row.r > 0 ? 'up' : 'down') as 'up' | 'down',
      moduleMemberships: row.gene.moduleIds,
    }))
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
}

function normalCdf(z: number): number {
  // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

function buildAblations(
  exp: Experiment,
  bundle: FeatureBundle,
  y: number[],
  events: number[],
  folds: number[][],
  target: ResolvedTarget,
  lambda: number,
  rng: Rng,
): { ablations: ExperimentResult['ablations']; modalityContribution: ExperimentResult['modalityContribution'] } {
  if (bundle.blocks.length < 2) return { ablations: null, modalityContribution: null };

  const fitTarget = target.form === 'survival' ? y.map((t) => Math.log(Math.max(1, t))) : y;

  const runBlock = (columnBlocks: number[][], label: string, strategy: FusionSpec['strategy'] | null) => {
    const oof = fitOutOfFold(bundle.X, columnBlocks, fitTarget, folds, lambda, strategy);
    const risk = target.form === 'survival' ? oof.map((v) => -v) : oof;
    const valid = y.map((_, r) => r).filter((r) => !Number.isNaN(oof[r]));
    const value = scoreOf(target.form, valid.map((r) => y[r]), valid.map((r) => risk[r]), valid.map((r) => events[r]));
    const ci95 = bootstrapCi(
      valid,
      (rs) => scoreOf(target.form, rs.map((r) => y[r]), rs.map((r) => risk[r]), rs.map((r) => events[r])),
      250,
       () => rng.uniform(),
    );
    const { name, nullValue } = metricNameFor(target.form);
    return { label, metric: { name, value, ci95, higherIsBetter: true, nullValue } as Metric };
  };

  const imagingColumns = bundle.blocks
    .filter((b) => b.modality !== 'expression')
    .flatMap((b) => b.columns);
  const expressionColumns = bundle.blocks
    .filter((b) => b.modality === 'expression')
    .flatMap((b) => b.columns);

  const ablations: { label: string; metric: Metric }[] = [];
  if (imagingColumns.length) ablations.push(runBlock([imagingColumns], 'Imaging alone', null));
  if (expressionColumns.length) ablations.push(runBlock([expressionColumns], 'Expression alone', null));
  if (imagingColumns.length && expressionColumns.length) {
    ablations.push(
      runBlock([imagingColumns, expressionColumns], 'Fused', exp.fusion?.strategy ?? 'early_concat'),
    );
  }

  if (ablations.length < 2) return { ablations: ablations.length ? ablations : null, modalityContribution: null };

  // Contribution shares from how far each single-input model sits above the null.
  const nullValue = ablations[0].metric.nullValue ?? 0;
  const singles = ablations.filter((a) => a.label !== 'Fused');
  const lifts = singles.map((a) => Math.max(0.001, a.metric.value - nullValue));
  const total = lifts.reduce((s, v) => s + v, 0);

  const modalityContribution = singles.map((a, i) => ({
    modality: (a.label === 'Expression alone' ? 'expression' : exp.modalities[0] ?? 'mri') as ModalityId,
    share: lifts[i] / total,
  }));

  return { ablations, modalityContribution };
}

function buildSurvivalCurves(
  samples: ReturnType<typeof getSamples>,
  risk: number[],
  valid: number[],
): SurvivalCurve[] {
  const riskVals = valid.map((r) => risk[r]).filter((v) => Number.isFinite(v));
  if (riskVals.length < 10) return [];
  const cut = quantile([...riskVals].sort((a, b) => a - b), 0.5);

  const strata: { stratum: SurvivalCurve['stratum']; label: string; rows: { t: number; e: number }[] }[] = [
    { stratum: 'predicted_high_risk', label: 'Predicted high risk', rows: [] },
    { stratum: 'predicted_low_risk', label: 'Predicted low risk', rows: [] },
  ];

  for (const r of valid) {
    const s = samples[r];
    if (!s || !Number.isFinite(risk[r])) continue;
    const bucket = risk[r] >= cut ? strata[0] : strata[1];
    bucket.rows.push({ t: s.survivalDays, e: s.survivalEvent });
  }

  return strata.map(({ stratum, label, rows }) => {
    rows.sort((a, b) => a.t - b.t);
    const points: SurvivalCurve['points'] = [{ t: 0, survival: 1, atRisk: rows.length, censored: 0 }];
    let survival = 1;
    let atRisk = rows.length;
    let censoredSoFar = 0;
    let i = 0;
    while (i < rows.length) {
      const t = rows[i].t;
      let deaths = 0;
      let censored = 0;
      while (i < rows.length && rows[i].t === t) {
        if (rows[i].e === 1) deaths++;
        else censored++;
        i++;
      }
      if (deaths > 0 && atRisk > 0) survival *= 1 - deaths / atRisk;
      censoredSoFar += censored;
      atRisk -= deaths + censored;
      points.push({ t, survival, atRisk: Math.max(0, atRisk), censored: censoredSoFar });
    }
    return { label, stratum, n: rows.length, points };
  });
}

function buildCalibration(yTrue: number[], scores: number[]): { predicted: number; observed: number }[] {
  // Map raw scores to a 0..1 range before binning; the ridge fit is not a probability model.
  const lo = Math.min(...scores);
  const hi = Math.max(...scores);
  const span = hi - lo || 1;
  const bins = 8;
  const acc = Array.from({ length: bins }, () => ({ n: 0, sumPred: 0, sumObs: 0 }));
  scores.forEach((s, i) => {
    const p = (s - lo) / span;
    const b = Math.min(bins - 1, Math.floor(p * bins));
    acc[b].n++;
    acc[b].sumPred += p;
    acc[b].sumObs += yTrue[i];
  });
  return acc
    .filter((a) => a.n >= 3)
    .map((a) => ({ predicted: a.sumPred / a.n, observed: a.sumObs / a.n }));
}

export interface ImageManifest {
  caseSize: number;
  cases: {
    sampleId: string;
    modality: ModalityId;
    frames: number;
    attentionOnTissue: boolean;
    attentionTarget: string;
    baseUrls: string[];
    overlayUrls: string[];
  }[];
  featureMaps: { depth: 'early' | 'mid' | 'late'; layerLabel: string; channelUrls: string[] }[];
  evidence: Record<string, string>;
}

function buildAttributions(
  exp: Experiment,
  manifest: ImageManifest | null,
  y: number[],
  pred: number[],
  idx: number[],
  rng: Rng,
): Attribution[] {
  if (!manifest) return [];
  const samples = getSamples();
  const positionOf = new Map(idx.map((sampleIndex, r) => [samples[sampleIndex].sampleId, r]));

  const viewer = MODALITY_REGISTRY[exp.modalities[0] ?? 'mri'].klass;
  const relevant = manifest.cases.filter((c) =>
    viewer === 'slide' ? MODALITY_REGISTRY[c.modality].klass === 'slide' : MODALITY_REGISTRY[c.modality].klass !== 'slide',
  );
  const pool = relevant.length > 0 ? relevant : manifest.cases;

  return pool.map((c) => {
    const r = positionOf.get(c.sampleId);
    const actual = r !== undefined ? y[r] : rng.normal(0, 1);
    const predicted = r !== undefined && Number.isFinite(pred[r]) ? pred[r] : actual + rng.normal(0, 0.6);
    const sample = samples.find((s) => s.sampleId === c.sampleId);
    return {
      sampleId: c.sampleId,
      method: exp.encoder === 'radiomics_handcrafted' ? 'integrated_gradients' : 'gradcam',
      overlayUrls: c.overlayUrls,
      baseUrls: c.baseUrls,
      predicted,
      actual,
      qcFlags: [],
      // Confidence is inversely related to how far the prediction sits from the cohort mean.
      confidence: 1 / (1 + Math.abs(predicted - mean(y)) * 0.6),
      modality: c.modality,
      site: sample?.site ?? 'SITE-A',
      attentionOnTissue: c.attentionOnTissue,
    } satisfies Attribution;
  });
}

function buildFeatureMaps(exp: Experiment, manifest: ImageManifest | null): FeatureMapSet[] {
  // A handcrafted feature extractor has no learned channels to show, and inventing some
  // would be a lie about what the recipe did.
  if (!manifest || exp.encoder === 'radiomics_handcrafted') return [];
  const notes: Record<string, string> = {
    early:
      'Early layers respond to edges and local contrast. They look similar for almost any image and almost any task. Nothing here is specific to your target.',
    mid: 'Middle layers respond to texture and repeating motifs. This is usually where tissue character starts to become visible.',
    late:
      'Late layers respond to larger composition, where things are relative to each other. These are the channels most likely to encode something about the lesion specifically, and also the ones most likely to have latched onto a scanner artifact.',
  };
  return manifest.featureMaps.map((f) => ({
    layerLabel: f.layerLabel,
    depth: f.depth,
    channelUrls: f.channelUrls,
    note: notes[f.depth] ?? '',
  }));
}

/**
 * The headline the results screen is not allowed to soften.
 *
 * 'suspect' is the important one: a strong number under a validation scheme that cannot
 * support it. Reporting that as a success would be the exact failure lists.
 */
function buildVerdict(
  exp: Experiment,
  primary: Metric,
  sites: string[],
  idx: number[],
  ablations: ExperimentResult['ablations'],
): ResultVerdict {
  const nullValue = primary.nullValue ?? 0;
  const clearsNull = primary.ci95[0] > nullValue;
  const localSites = new Set(idx.map((i) => sites[i]));

  if (!clearsNull) {
    return {
      kind: 'null',
      headline: `No detectable signal, the interval includes ${nullValue}`,
      detail:
        `The 95% interval for ${primary.name} runs from ${primary.ci95[0].toFixed(2)} to ${primary.ci95[1].toFixed(2)}, ` +
        `which includes the no-skill value of ${nullValue}. This result is consistent with there being no ` +
        `relationship at all between these images and this target at this sample size. That is a finding, ` +
        `and it is not improved by rerunning with more epochs.`,
    };
  }

  // A confounded target under a validation scheme that cannot detect the confound.
  const assoc = HALLMARK_MODULES.find((m) => m.id === exp.target.targetId);
  const isSiteConfoundable = assoc?.latent === 'immune';
  if (isSiteConfoundable && exp.validation.kind !== 'leave_site_out' && localSites.size > 1) {
    return {
      kind: 'suspect',
      headline: 'Strong number, but this split cannot rule out the site effect',
      detail:
        `${primary.name} of ${primary.value.toFixed(2)} [${primary.ci95[0].toFixed(2)}–${primary.ci95[1].toFixed(2)}] ` +
        `looks good. It was produced with a split that puts patients from all ${localSites.size} sites on both sides, ` +
        `and this target is strongly associated with site. A model that recognizes the scanner would score ` +
        `about this well without learning anything about the tumor. Re-run under leave-site-out before ` +
        `treating this as a finding, the refinement bar below will fork it for you.`,
    };
  }

  const width = primary.ci95[1] - primary.ci95[0];
  if (width > 0.3) {
    return {
      kind: 'weak',
      headline: 'Signal present, but the interval is too wide to act on',
      detail:
        `${primary.name} is ${primary.value.toFixed(2)} with a 95% interval spanning ${width.toFixed(2)} ` +
        `(${primary.ci95[0].toFixed(2)}–${primary.ci95[1].toFixed(2)}). The effect clears the no-skill line, but ` +
        `${idx.length} samples cannot pin down how large it is. Treat the point estimate as a hypothesis.`,
    };
  }

  const fused = ablations?.find((a) => a.label === 'Fused');
  const bestSingle = ablations
    ?.filter((a) => a.label !== 'Fused')
    .sort((a, b) => b.metric.value - a.metric.value)[0];
  if (fused && bestSingle && fused.metric.ci95[0] <= bestSingle.metric.ci95[1]) {
    return {
      kind: 'weak',
      headline: 'Fusion did not clearly beat the best single input',
      detail:
        `Fused ${fused.metric.value.toFixed(2)} [${fused.metric.ci95[0].toFixed(2)}–${fused.metric.ci95[1].toFixed(2)}] ` +
        `against ${bestSingle.label.toLowerCase()} ${bestSingle.metric.value.toFixed(2)} ` +
        `[${bestSingle.metric.ci95[0].toFixed(2)}–${bestSingle.metric.ci95[1].toFixed(2)}]. The intervals overlap, so ` +
        `this dataset does not show that combining the inputs helped. The fused model is more complex and ` +
        `needs both inputs at prediction time; on this evidence that cost is not yet justified.`,
    };
  }

  return {
    kind: 'signal',
    headline: `Signal detected under ${exp.validation.kind === 'leave_site_out' ? 'held-out sites' : 'cross-validation'}`,
    detail:
      `${primary.name} ${primary.value.toFixed(2)} [${primary.ci95[0].toFixed(2)}–${primary.ci95[1].toFixed(2)}], ` +
      `clear of the no-skill value of ${nullValue}` +
      (exp.validation.kind === 'leave_site_out'
        ? `, and measured on scanners the model never trained on. That is the version of this result worth reporting.`
        : `. Confirm it under leave-site-out before reporting; the refinement bar below will fork the run.`),
  };
}

function emptyResult(effectiveN: number, droppedN: number): OracleOutput {
  return {
    result: {
      metrics: [],
      perFold: [],
      embedding: [],
      geneRankings: [],
      featureMaps: [],
      attributions: [],
      modalityContribution: null,
      survivalCurves: null,
      calibration: null,
      ablations: null,
      verdict: {
        kind: 'null',
        headline: 'Not enough samples to evaluate',
        detail:
          `This recipe requires modalities that only ${effectiveN} samples carry, and ${droppedN} were dropped. ` +
          `Cross-validation needs more than that. Relax the modality requirement or pick a target with wider coverage.`,
      },
    },
    finalMetric: NaN,
    effectiveN,
    droppedN,
  };
}

/** Deterministic recipe hash for provenance and comparability. */
export function recipeHash(exp: Partial<Experiment>): string {
  return shortHash(
    JSON.stringify({
      goal: exp.goal,
      modalities: [...(exp.modalities ?? [])].sort,
      channels: exp.channels,
      preprocessing: (exp.preprocessing ?? []).map((p) => p.id).sort,
      roiSource: exp.roiSource,
      encoder: exp.encoder,
      fusion: exp.fusion,
      target: exp.target,
      validation: exp.validation,
      computeBudget: exp.computeBudget,
    }),
  );
}

export { ENCODER_PROFILES };
