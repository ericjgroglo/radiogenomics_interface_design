/**
 * Synthetic cohort generator, .
 *
 * This module runs in *both* Node (scripts/generate-data.ts, which writes the CSVs and
 * image assets) and the browser (which regenerates the full 18,000-gene matrix on demand
 * rather than shipping a 100MB JSON). Everything is deterministic under SYNTH_SEED.
 *
 * The three planted structures, which the rest of the product exists to find:
 *
 * 1. HYPOXIA, genuinely correlated with image texture features at a modest effect
 * size. This is the true positive the Feasibility Scan should surface.
 * 2. IMMUNE, correlated with *site*, not with imaging. Image features also carry a
 * site batch effect, so plain k-fold can route site → image → immune and
 * return a flattering, wrong result. Leave-site-out destroys it. The trap is reachable on purpose.
 * 3. PROLIF, drives survival, and is weakly imageable through shape features.
 *
 * Everything else is noise, so the permutation null is honest.
 */
import { Rng, hashString, shortHash } from './rng';
import { mean, sd } from './stats';
import type { ModalityId } from '@/types/domain';

export const SYNTH_SEED = 20260803;
export const N_SAMPLES = 380;
export const N_GENES = 18000;

export const SITES = [
  { id: 'SITE-A', label: 'Site A · Academic center', n: 160 },
  { id: 'SITE-B', label: 'Site B · Regional hospital', n: 110 },
  { id: 'SITE-C', label: 'Site C · Cancer institute', n: 70 },
  { id: 'SITE-D', label: 'Site D · Community network', n: 40 },
] as const;

/** Per-site offsets driving the immune program. */
const SITE_IMMUNE_OFFSET: Record<string, number> = {
  'SITE-A': -0.78,
  'SITE-B': 0.12,
  'SITE-C': 0.63,
  'SITE-D': 1.02,
};

/**
 * How strongly the real signals show up in the image features, as a multiplier on the
 * per-feature loadings below. These two numbers set the whole product's honesty budget.
 *
 * For features f_j = a_j·latent + N(0,1), the best achievable R² is S/(1+S) with
 * S = Σa_j². The loading tables below sum to ~1.66 (hypoxia) and ~0.32 (proliferation),
 * so these scales land hypoxia at R² ≈ 0.21 and proliferation at R² ≈ 0.10, modest,
 * real, comfortably above the permutation null, and nowhere near the R² ≈ 0.50 that the
 * site-confounded immune program will produce under naive k-fold.
 */
const HYPOXIA_IMAGE_SCALE = 0.64;
const PROLIFERATION_IMAGE_SCALE = 0.9;

/**
 * Lesion morphology, a fourth latent that is visible on imaging and *absent* from the
 * expression matrix, and that carries independent prognostic weight.
 *
 * Without it, fusion is a fraud: imaging and expression would both be proxies for the same
 * proliferation program, an optimal combiner would put ~zero weight on the weaker one, and
 * "fusion helps" could only be produced by fudging a number. With it, imaging contributes
 * something expression genuinely cannot, fusion genuinely wins, by a small margin whose
 * interval still overlaps the best single input, which is exactly the honest outcome 
 * asks the mock to produce. It is also true to the biology: gross tumor volume and shape
 * are prognostic independent of transcriptional state.
 */
const MORPHOLOGY_IMAGE_SCALE = 0.42;
const MORPHOLOGY_SURVIVAL_EFFECT = 0.62;

/** Which features carry the morphology latent. Shape, overwhelmingly. That is what the
 * latent means, with a little leakage into the edge features, as in real segmentations. */
const MORPHOLOGY_LOADINGS: Record<string, number> = {
  shape_volume: 0.78,
  shape_surface_area: 0.72,
  shape_sphericity: -0.58,
  shape_elongation: 0.52,
  shape_flatness: 0.44,
  gradient_mean: 0.18,
  log_sigma3_mean: 0.12,
};

/**
 * The batch effect, as a *vector* per site rather than a scalar.
 *
 * This detail is the whole trap. A scalar scanner offset gives a linear model one axis to
 * work with, and since the site → immune mapping is not monotone in that axis, ridge
 * cannot exploit it and the confound never materializes. Real scanner differences are
 * multivariate. Each site has its own intensity profile across many features, which
 * makes site *identifiable* from the images, and therefore makes anything correlated with
 * site look predictable. Held-out-site validation breaks it because the new site's
 * signature points somewhere the model was never calibrated.
 */
const SITE_SIGNATURE_STRENGTH = 2.15;
const WITHIN_SITE_DRIFT = 0.3;

// ---------- Image feature vocabulary ----------

export interface ImageFeatureDef {
  name: string;
  family: 'intensity' | 'shape' | 'texture' | 'edge' | 'wavelet';
  /** loading on the hypoxia latent, the real, modest imaging signal */
  hypoxia: number;
  /** loading on the proliferation latent, weaker, mostly through shape */
  proliferation: number;
  /** loading on the site scanner offset, the batch effect that makes the trap work */
  siteBatch: number;
  /**
   * What fraction of this feature's site offset intensity normalization actually removes.
   *
   * This is the detail that makes the whole thing work, and it is true to the physics.
   * Z-scoring and bias-field correction fix *intensity* offsets almost completely, that
   * is what they are for. They do essentially nothing about differences in reconstruction
   * kernel, slice thickness or noise floor, which is where the wavelet band energies live.
   * So a normalized dataset still carries a recoverable scanner fingerprint, which is why
   * batch effects survive careful preprocessing in real studies and why leave-site-out
   * remains necessary after you have done everything right.
   */
  normalizable: number;
}

/**
 * The loading table, and the reason it is shaped the way it is.
 *
 * Biology and batch are deliberately routed through *different* feature families:
 *
 * - Absolute intensity statistics and wavelet band energies carry the scanner. On MRI
 * these genuinely are not quantitative, the same tissue on two scanners produces
 * different numbers, so this is not a contrivance.
 * - Texture and edge statistics carry the hypoxia program, and are comparatively
 * scanner-stable once intensity is normalized.
 * - Shape carries morphology and proliferation, and is the most scanner-stable of all.
 *
 * Keeping them separable is what lets a model predict hypoxia in a way that survives a
 * held-out scanner, while a model predicting the site-confounded immune program collapses.
 * If every feature carried both, leave-site-out would destroy everything indiscriminately
 * and the interface would have no lesson to teach, only a blanket pessimism.
 */
export const IMAGE_FEATURES: ImageFeatureDef[] = [
  { name: 'intensity_mean', family: 'intensity', hypoxia: 0.0, proliferation: 0.0, siteBatch: 0.86, normalizable: 0.95 },
  { name: 'intensity_sd', family: 'intensity', hypoxia: 0.0, proliferation: 0.03, siteBatch: 0.72, normalizable: 0.95 },
  { name: 'intensity_p10', family: 'intensity', hypoxia: 0.0, proliferation: 0.0, siteBatch: 0.79, normalizable: 0.95 },
  { name: 'intensity_p90', family: 'intensity', hypoxia: 0.0, proliferation: 0.05, siteBatch: 0.68, normalizable: 0.95 },
  { name: 'intensity_skewness', family: 'intensity', hypoxia: 0.15, proliferation: 0.0, siteBatch: 0.15, normalizable: 0.8 },
  { name: 'intensity_kurtosis', family: 'intensity', hypoxia: 0.08, proliferation: 0.0, siteBatch: 0.12, normalizable: 0.8 },
  { name: 'intensity_entropy', family: 'intensity', hypoxia: 0.22, proliferation: 0.04, siteBatch: 0.18, normalizable: 0.75 },

  { name: 'shape_volume', family: 'shape', hypoxia: 0.08, proliferation: 0.34, siteBatch: 0.05, normalizable: 1.0 },
  { name: 'shape_surface_area', family: 'shape', hypoxia: 0.07, proliferation: 0.29, siteBatch: 0.04, normalizable: 1.0 },
  { name: 'shape_sphericity', family: 'shape', hypoxia: -0.18, proliferation: -0.22, siteBatch: 0.02, normalizable: 1.0 },
  { name: 'shape_elongation', family: 'shape', hypoxia: 0.04, proliferation: 0.19, siteBatch: 0.03, normalizable: 1.0 },
  { name: 'shape_flatness', family: 'shape', hypoxia: 0.02, proliferation: 0.11, siteBatch: 0.02, normalizable: 1.0 },

  { name: 'glcm_contrast', family: 'texture', hypoxia: 0.46, proliferation: 0.06, siteBatch: 0.04, normalizable: 0.55 },
  { name: 'glcm_homogeneity', family: 'texture', hypoxia: -0.42, proliferation: -0.04, siteBatch: 0.035, normalizable: 0.55 },
  { name: 'glcm_energy', family: 'texture', hypoxia: -0.38, proliferation: -0.03, siteBatch: 0.03, normalizable: 0.55 },
  { name: 'glcm_correlation', family: 'texture', hypoxia: -0.24, proliferation: 0.02, siteBatch: 0.025, normalizable: 0.55 },
  { name: 'glcm_dissimilarity', family: 'texture', hypoxia: 0.41, proliferation: 0.05, siteBatch: 0.04, normalizable: 0.55 },
  { name: 'glcm_entropy', family: 'texture', hypoxia: 0.49, proliferation: 0.07, siteBatch: 0.045, normalizable: 0.55 },
  { name: 'glrlm_run_variance', family: 'texture', hypoxia: 0.37, proliferation: 0.09, siteBatch: 0.03, normalizable: 0.5 },

  { name: 'log_sigma1_mean', family: 'edge', hypoxia: 0.31, proliferation: 0.05, siteBatch: 0.05, normalizable: 0.35 },
  { name: 'log_sigma3_mean', family: 'edge', hypoxia: 0.28, proliferation: 0.08, siteBatch: 0.05, normalizable: 0.35 },
  { name: 'gradient_mean', family: 'edge', hypoxia: 0.26, proliferation: 0.11, siteBatch: 0.06, normalizable: 0.3 },

  { name: 'wavelet_HL_energy', family: 'wavelet', hypoxia: 0.0, proliferation: 0.03, siteBatch: 0.58, normalizable: 0.12 },
  { name: 'wavelet_LH_energy', family: 'wavelet', hypoxia: 0.0, proliferation: 0.04, siteBatch: 0.61, normalizable: 0.12 },
];

export const N_IMAGE_FEATURES = IMAGE_FEATURES.length;

/**
 * How much of the scanner signature survives a given preprocessing recipe.
 *
 * This is what intensity normalization *is*: N4 bias correction and per-study z-scoring
 * exist precisely to remove the scanner's offset, and stain normalization does the same
 * job for slides. Modelling that faithfully matters for more than realism, without it,
 * every held-out-site validation fails indiscriminately, because even a tiny regression
 * weight on a feature that shifts by more than a standard deviation between hospitals
 * biases every prediction for the new site. Blanket pessimism teaches nothing.
 *
 * The floor is deliberate. Normalization reduces a scanner difference; it never removes it.
 */
export const BATCH_SUPPRESSION_PER_STEP = 0.62;
export const BATCH_SUPPRESSION_FLOOR = 0.22;

export function batchSuppressionFor(stepIds: Iterable<string>): number {
  const suppressing = new Set([
    'stain_normalize_macenko',
    'zscore_intensity',
    'n4_bias_correction',
    'suv_normalize',
  ]);
  let count = 0;
  for (const id of stepIds) if (suppressing.has(id)) count++;
  return Math.max(BATCH_SUPPRESSION_FLOOR, Math.pow(BATCH_SUPPRESSION_PER_STEP, count));
}

/**
 * Handcrafted features with the site signature damped by however much the recipe's
 * preprocessing suppresses it. `suppression` of 1 means no normalization was applied and
 * the full scanner offset is present.
 */
export function siteCorrectedFeatures(samples: Sample[], suppression: number): number[][] {
  const keep = Math.max(0, Math.min(1, suppression));
  const removed = IMAGE_FEATURES.map((f) => f.normalizable * (1 - keep));
  return samples.map((s) => {
    const sig = SITE_SIGNATURES[s.site];
    return s.imageFeatures.map((v, j) => v - removed[j] * sig[j]);
  });
}

/** Each site's scanner signature: a fixed offset per feature, scaled by how batch-sensitive
 * that feature is. Deterministic, so the confound is identical on every run. */
export const SITE_SIGNATURES: Record<string, number[]> = (() => {
  const rng = new Rng(SYNTH_SEED + 101);
  const out: Record<string, number[]> = {};
  for (const site of SITES) {
    out[site.id] = IMAGE_FEATURES.map((f) => rng.normal(0, 1) * f.siteBatch * SITE_SIGNATURE_STRENGTH);
  }
  return out;
})();

// ---------- Gene modules ----------

export interface ModuleDef {
  id: string;
  label: string;
  /** which latent this module's genes load on; 'none' means noise, i.e. a decoy */
  latent: 'hypoxia' | 'proliferation' | 'immune' | 'none';
  /** how tightly this module tracks its latent. Co-regulated modules share a latent at
   * reduced strength, which is what real pathway overlap looks like and keeps the
   * candidate ranking from being a four-way tie at the top. */
  latentScale: number;
  size: number;
  /** a handful of real HGNC symbols so the table reads like biology, not lorem ipsum */
  anchors: string[];
}

export const HALLMARK_MODULES: ModuleDef[] = [
  {
    id: 'HALLMARK_HYPOXIA',
    label: 'Hypoxia (Hallmark)',
    latent: 'hypoxia',
    latentScale: 1,
    size: 142,
    anchors: ['VEGFA', 'CA9', 'SLC2A1', 'LDHA', 'HIF1A', 'ADM', 'NDRG1', 'PGK1', 'ANGPTL4', 'BNIP3', 'P4HA1', 'ALDOA'],
  },
  {
    id: 'HALLMARK_G2M_CHECKPOINT',
    label: 'G2M checkpoint (Hallmark)',
    latent: 'proliferation',
    latentScale: 1,
    size: 158,
    anchors: ['MKI67', 'TOP2A', 'CCNB1', 'AURKA', 'BUB1', 'CDK1', 'PLK1', 'CENPF', 'TPX2', 'UBE2C', 'RRM2', 'FOXM1'],
  },
  {
    id: 'HALLMARK_INFLAMMATORY_RESPONSE',
    label: 'Inflammatory response (Hallmark)',
    latent: 'immune',
    latentScale: 1,
    size: 151,
    anchors: ['PTPRC', 'CD68', 'CD3E', 'HLA-DRA', 'CXCL9', 'CCL5', 'IL6', 'TNF', 'CD14', 'ITGAM', 'TLR2', 'C1QB'],
  },
  {
    id: 'HALLMARK_E2F_TARGETS',
    label: 'E2F targets (Hallmark)',
    latent: 'proliferation',
    latentScale: 0.72,
    size: 134,
    anchors: ['E2F1', 'MCM2', 'PCNA', 'TYMS', 'RRM1', 'CDC20', 'MYBL2', 'CHEK1'],
  },
  {
    id: 'HALLMARK_INTERFERON_GAMMA_RESPONSE',
    label: 'Interferon gamma response (Hallmark)',
    latent: 'immune',
    latentScale: 0.78,
    size: 126,
    anchors: ['STAT1', 'IRF1', 'GBP1', 'CXCL10', 'IDO1', 'PSMB9', 'TAP1', 'B2M'],
  },
  { id: 'HALLMARK_GLYCOLYSIS', label: 'Glycolysis (Hallmark)', latent: 'hypoxia', latentScale: 0.64, size: 118, anchors: ['ENO1', 'GAPDH', 'PFKP', 'HK2', 'PKM', 'SLC16A3'] },
  { id: 'HALLMARK_APOPTOSIS', label: 'Apoptosis (Hallmark)', latent: 'none', latentScale: 0, size: 111, anchors: ['CASP3', 'BAX', 'BCL2', 'FAS', 'CASP8'] },
  { id: 'HALLMARK_MYC_TARGETS_V1', label: 'MYC targets v1 (Hallmark)', latent: 'none', latentScale: 0, size: 145, anchors: ['MYC', 'NPM1', 'NCL', 'RPL3', 'EIF4E'] },
  { id: 'HALLMARK_TGF_BETA_SIGNALING', label: 'TGF-beta signaling (Hallmark)', latent: 'none', latentScale: 0, size: 88, anchors: ['TGFB1', 'SMAD3', 'SERPINE1', 'SKIL'] },
  { id: 'HALLMARK_ANGIOGENESIS', label: 'Angiogenesis (Hallmark)', latent: 'hypoxia', latentScale: 0.55, size: 72, anchors: ['KDR', 'TEK', 'PDGFB', 'FLT1'] },
  { id: 'HALLMARK_P53_PATHWAY', label: 'p53 pathway (Hallmark)', latent: 'none', latentScale: 0, size: 129, anchors: ['TP53', 'CDKN1A', 'MDM2', 'GADD45A'] },
  { id: 'HALLMARK_EPITHELIAL_MESENCHYMAL_TRANSITION', label: 'EMT (Hallmark)', latent: 'none', latentScale: 0, size: 155, anchors: ['VIM', 'CDH2', 'FN1', 'SNAI2', 'COL1A1'] },
  { id: 'HALLMARK_OXIDATIVE_PHOSPHORYLATION', label: 'Oxidative phosphorylation (Hallmark)', latent: 'none', latentScale: 0, size: 148, anchors: ['NDUFA4', 'COX5A', 'ATP5F1A', 'SDHB'] },
  { id: 'HALLMARK_UNFOLDED_PROTEIN_RESPONSE', label: 'Unfolded protein response (Hallmark)', latent: 'none', latentScale: 0, size: 96, anchors: ['XBP1', 'ATF4', 'HSPA5', 'DDIT3'] },
];

// ---------- Cohort ----------

export interface Sample {
  sampleId: string;
  site: string;
  /** latent program scores, the ground truth, never exposed in the UI */
  hypoxia: number;
  proliferation: number;
  immune: number;
  /** imaging-only, prognostic, and deliberately absent from the expression matrix */
  morphology: number;
  /** per-sample scanner characteristics: site offset plus jitter */
  scannerOffset: number;
  imageFeatures: number[];
  availableModalities: ModalityId[];
  /** MRI channels actually present; Site D is missing FLAIR for ~40% of its patients */
  mriChannels: string[];
  hasSegmentation: boolean;
  segmentationSource: 'expert' | 'automated' | null;
  survivalDays: number;
  survivalEvent: number;
  age: number;
  sexRaw: string;
  karnofsky: number;
  treatmentArmRaw: string;
  enrollmentDateRaw: string;
}

export interface Cohort {
  samples: Sample[];
  siteOf: Map<string, string>;
}

const SEX_SPELLINGS = ['Male', 'male', 'M', 'Female', 'female', 'F'];
const ARM_SPELLINGS = ['Standard', 'standard', 'STANDARD', 'Experimental', 'experimental', 'Exp.'];

function formatDateMessy(rng: Rng, date: Date): string {
  const y = date.getUTCFullYear;
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const style = rng.int(0, 3);
  if (style === 0) return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (style === 1) return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
  return `${String(d).padStart(2, '0')}-${months[m - 1]}-${y}`;
}

/** Exact coverage targets , applied by shuffled assignment rather than coin flips
 * so the stated percentages are the actual percentages. */
const COVERAGE_TARGETS: { modality: ModalityId; share: number }[] = [
  { modality: 'ct', share: 0.62 },
  { modality: 'pet', share: 0.28 },
  { modality: 'he', share: 0.45 },
  { modality: 'ihc', share: 0.2 },
  { modality: 'wsi', share: 0.045 },
];

export function generateCohort(seed = SYNTH_SEED): Cohort {
  const rng = new Rng(seed);
  const samples: Sample[] = [];
  const siteOf = new Map<string, string>;

  let counter = 1;
  for (const site of SITES) {
    const signature = SITE_SIGNATURES[site.id];
    for (let i = 0; i < site.n; i++) {
      const sampleId = `RG-${site.id.slice(-1)}-${String(counter).padStart(4, '0')}`;
      counter++;

      // ----- latent programs -----
      const hypoxia = rng.normal(0, 1);
      const proliferation = rng.normal(0, 1) + 0.18 * hypoxia; // mildly coupled, as in real tumors
      // The confound: immune is mostly a function of which hospital the patient came from.
      const immune = 0.98 * SITE_IMMUNE_OFFSET[site.id] + rng.normal(0, 0.62);
      const morphology = rng.normal(0, 1);

      // ----- image features -----
      // Real signal + this site's scanner signature + within-site drift + noise.
      const drift = rng.normal(0, WITHIN_SITE_DRIFT);
      const scannerOffset = drift;
      const imageFeatures = IMAGE_FEATURES.map((f, j) => {
        const signal =
          f.hypoxia * HYPOXIA_IMAGE_SCALE * hypoxia +
          f.proliferation * PROLIFERATION_IMAGE_SCALE * proliferation +
          (MORPHOLOGY_LOADINGS[f.name] ?? 0) * MORPHOLOGY_IMAGE_SCALE * morphology;
        const batch = signature[j] + f.siteBatch * drift;
        return signal + batch + rng.normal(0, 1);
      });

      // Site D is missing FLAIR for ~40% of its patients.
      const mriChannels = ['T1', 'T1CE', 'T2', 'FLAIR'].filter(
        (c) => !(c === 'FLAIR' && site.id === 'SITE-D' && rng.bernoulli(0.4)),
      );

      const hasSegmentation = rng.bernoulli(0.83);
      const segmentationSource = hasSegmentation ? (rng.bernoulli(0.55) ? 'expert' : 'automated') : null;

      // ----- survival: Weibull with a modest true effect of proliferation -----
      // Administrative censoring: everyone has a follow-up horizon, and a patient still
      // alive at theirs is censored. Tuned to land near the 20% asks for.
      const scale =
        760 * Math.exp((-0.72 * proliferation - MORPHOLOGY_SURVIVAL_EFFECT * morphology) / 1.35);
      const trueTime = rng.weibull(1.35, scale);
      const followUpHorizon = rng.range(240, 2300);
      const survivalDays = Math.round(Math.min(trueTime, followUpHorizon));
      const survivalEvent = trueTime <= followUpHorizon ? 1 : 0;

      const enrollment = new Date(Date.UTC(2018, 0, 1) + rng.int(0, 1600) * 86400000);

      samples.push({
        sampleId,
        site: site.id,
        hypoxia,
        proliferation,
        immune,
        morphology,
        scannerOffset,
        imageFeatures,
        availableModalities: ['mri'], // filled in below, to exact counts
        mriChannels,
        hasSegmentation,
        segmentationSource,
        survivalDays,
        survivalEvent,
        age: Math.round(rng.normal(58, 12)),
        sexRaw: rng.pick(SEX_SPELLINGS),
        karnofsky: Math.min(100, Math.max(40, Math.round(rng.normal(80, 12) / 10) * 10)),
        treatmentArmRaw: rng.pick(ARM_SPELLINGS),
        enrollmentDateRaw: formatDateMessy(rng, enrollment),
      });
      siteOf.set(sampleId, site.id);
    }
  }

  // ----- ragged modality coverage, to exact counts -----
  const indices = [...samples.keys()];
  for (const { modality: m, share } of COVERAGE_TARGETS) {
    const n = Math.round(share * samples.length);
    for (const idx of rng.sample(indices, n)) samples[idx].availableModalities.push(m);
  }

  return { samples, siteOf };
}

// ---------- Gene universe ----------

export interface GeneDef {
  geneId: string; // Ensembl-style, the canonical id
  symbol: string;
  moduleIds: string[];
  latent: 'hypoxia' | 'proliferation' | 'immune' | 'none';
  loading: number;
  baseline: number;
  dispersion: number;
  /** true for the ~2% of rows that will not resolve to a known symbol, so the CSV mapper
   * has something real to report */
  unresolved: boolean;
}

const SYMBOL_PREFIXES = [
  'ZNF', 'SLC', 'ABC', 'KRT', 'COL', 'MMP', 'ADAM', 'CDH', 'GPR', 'OR', 'RPL', 'RPS',
  'MRPL', 'NDUF', 'PSM', 'TUBB', 'ACT', 'MYH', 'HIST1H', 'FAM', 'TMEM', 'CCDC', 'LRRC',
  'ANKRD', 'PCDH', 'USP', 'RAB', 'ARHGAP', 'DNAJ', 'HSP', 'SNX', 'WDR', 'TRIM', 'IFI',
];

export function generateGeneUniverse(seed = SYNTH_SEED + 7): GeneDef[] {
  const rng = new Rng(seed);
  const genes: GeneDef[] = [];
  const usedSymbols = new Set<string>;

  const uniqueSymbol = (candidate: string): string => {
    let s = candidate;
    let i = 1;
    while (usedSymbols.has(s)) s = `${candidate}${i++}`;
    usedSymbols.add(s);
    return s;
  };

  const makeGene = (
    index: number,
    symbol: string,
    moduleIds: string[],
    latent: GeneDef['latent'],
    loading: number,
  ): GeneDef => {
    // log2-TPM-like: a big low-expression mass with a long right tail
    const baseline = Math.max(0, rng.weibull(1.15, 3.4) + rng.normal(0, 0.5));
    return {
      geneId: `ENSG${String(index).padStart(11, '0')}`,
      symbol: uniqueSymbol(symbol),
      moduleIds,
      latent,
      loading,
      baseline,
      dispersion: 0.35 + rng.uniform() * 0.75,
      unresolved: rng.bernoulli(0.021),
    };
  };

  let idx = 0;

  // module genes first, anchors named realistically
  for (const mod of HALLMARK_MODULES) {
    for (let i = 0; i < mod.size; i++) {
      const symbol =
        i < mod.anchors.length
          ? mod.anchors[i]
          : `${rng.pick(SYMBOL_PREFIXES)}${rng.int(1, 999)}`;
      // Loading sign varies: real modules contain both induced and repressed members.
      const magnitude =
        mod.latent === 'none'
          ? 0
          : rng.range(0.42, 1.15) * (i < mod.anchors.length ? 1.25 : 1) * mod.latentScale;
      const sign = mod.latent === 'none' ? 1 : rng.bernoulli(0.78) ? 1 : -1;
      genes.push(makeGene(idx++, symbol, [mod.id], mod.latent, magnitude * sign));
    }
  }

  // everything else is noise
  while (genes.length < N_GENES) {
    const symbol = `${rng.pick(SYMBOL_PREFIXES)}${rng.int(1, 9999)}`;
    genes.push(makeGene(idx++, symbol, [], 'none', 0));
  }

  return genes;
}

// ---------- Expression matrix ----------

/**
 * Generates the genes × samples matrix. ~6.8M draws; roughly half a second in a modern
 * browser, which is why the Feasibility Scan surfaces it as a real "preprocessing" phase
 * rather than pretending the work is free.
 */
export function generateExpression(
  cohort: Cohort,
  genes: GeneDef[],
  seed = SYNTH_SEED + 13,
  onProgress?: (fraction: number) => void,
): Float32Array[] {
  const rng = new Rng(seed);
  const n = cohort.samples.length;
  const rows: Float32Array[] = new Array(genes.length);
  const reportEvery = Math.max(1, Math.floor(genes.length / 20));

  for (let g = 0; g < genes.length; g++) {
    const gene = genes[g];
    const row = new Float32Array(n);
    for (let s = 0; s < n; s++) {
      const sample = cohort.samples[s];
      let latentValue = 0;
      if (gene.latent === 'hypoxia') latentValue = sample.hypoxia;
      else if (gene.latent === 'proliferation') latentValue = sample.proliferation;
      else if (gene.latent === 'immune') latentValue = sample.immune;
      row[s] = gene.baseline + gene.loading * latentValue + rng.normal(0, gene.dispersion);
    }
    rows[g] = row;
    if (onProgress && g % reportEvery === 0) onProgress(g / genes.length);
  }
  onProgress?.(1);
  return rows;
}

/** Mean z-scored expression of a module's genes, the standard module score. */
export function moduleScores(
  matrix: Float32Array[],
  genes: GeneDef[],
  moduleId: string,
  nSamples: number,
): number[] {
  const memberIdx: number[] = [];
  for (let g = 0; g < genes.length; g++) if (genes[g].moduleIds.includes(moduleId)) memberIdx.push(g);
  if (memberIdx.length === 0) return new Array(nSamples).fill(0);

  const out = new Float64Array(nSamples);
  for (const g of memberIdx) {
    const row = matrix[g];
    const m = mean(row);
    const s = sd(row) || 1;
    for (let i = 0; i < nSamples; i++) out[i] += (row[i] - m) / s;
  }
  return Array.from(out, (v) => v / memberIdx.length);
}

// ---------- Study construction ----------

export interface StudyRecord {
  id: string;
  sampleId: string;
  modality: ModalityId;
  availableChannels: string[];
  hasSegmentation: boolean;
  segmentationSource: 'expert' | 'automated' | null;
  acquisitionSite: string;
  previewKey: string;
}

const MODALITY_CHANNELS: Partial<Record<ModalityId, string[]>> = {
  ct: ['non-contrast', 'venous'],
  pet: ['FDG'],
  he: ['brightfield'],
  ihc: ['Ki67', 'GFAP'],
  wsi: ['brightfield'],
};

export function buildStudies(cohort: Cohort): StudyRecord[] {
  const out: StudyRecord[] = [];
  for (const s of cohort.samples) {
    for (const m of s.availableModalities) {
      const channels = m === 'mri' ? s.mriChannels : MODALITY_CHANNELS[m] ?? ['default'];
      const previewIndex = hashString(`${s.sampleId}:${m}`) % 12;
      out.push({
        id: `ST-${shortHash(`${s.sampleId}:${m}`, 8)}`,
        sampleId: s.sampleId,
        modality: m,
        availableChannels: channels,
        hasSegmentation: s.hasSegmentation,
        segmentationSource: s.segmentationSource,
        acquisitionSite: s.site,
        previewKey: `${m}_${previewIndex}`,
      });
    }
  }
  return out;
}

// ---------- Privacy fixtures ----------

export interface StagedFileFixture {
  fileName: string;
  sampleId: string;
  modality: ModalityId;
  site: string;
  /** which checks should fail or need review, and what evidence to show */
  problems: {
    check: 'header_phi' | 'burned_in_text' | 'slide_label_strip' | 'private_tags' | 'face_removal' | 'date_shift' | 'id_mapping';
    evidence: string[];
    evidenceImage?: string;
    severity: 'fail' | 'manual_review';
  }[];
}

/**
 * The staging batch the ingest demo opens with: 18 files, of which 3 carry burned-in
 * text, 2 carry PHI in the header, and 1 WSI has an un-stripped label image.
 */
export function privacyFixtures(): StagedFileFixture[] {
  const clean = (i: number, modality: ModalityId, site: string): StagedFileFixture => ({
    fileName:
      modality === 'wsi' || modality === 'he' || modality === 'ihc'
        ? `slide_${String(i).padStart(3, '0')}.svs`
        : `series_${String(i).padStart(3, '0')}.dcm`,
    sampleId: `RG-NEW-${String(i).padStart(4, '0')}`,
    modality,
    site,
    problems: [],
  });

  const batch: StagedFileFixture[] = [
    clean(1, 'mri', 'SITE-A'),
    clean(2, 'mri', 'SITE-A'),
    {
      ...clean(3, 'mri', 'SITE-B'),
      problems: [
        {
          check: 'burned_in_text',
          severity: 'fail',
          evidence: [
            'Text region detected at (12, 8)–(214, 30) on slices 1–4 of 24',
            'OCR: "DOE^JANE MRN 4417792 2019-04-11"',
          ],
          evidenceImage: 'burned_in_1',
        },
        {
          check: 'face_removal',
          severity: 'manual_review',
          evidence: [
            'Volume covers the orbit and nasal bridge; a renderable face surface is present.',
            'No defacing transform recorded in the series description.',
          ],
        },
      ],
    },
    clean(4, 'ct', 'SITE-A'),
    {
      ...clean(5, 'ct', 'SITE-C'),
      problems: [
        {
          check: 'header_phi',
          severity: 'fail',
          evidence: [
            '(0010,0010) PatientName = "RIVERA^MARCO"',
            '(0010,0020) PatientID = "MRN-88214470"',
            '(0008,0080) InstitutionName = "St. Aubin Regional Medical Center"',
            '(0008,0090) ReferringPhysicianName = "OKONKWO^A"',
          ],
        },
      ],
    },
    clean(6, 'ct', 'SITE-B'),
    {
      ...clean(7, 'pet', 'SITE-D'),
      problems: [
        {
          check: 'burned_in_text',
          severity: 'fail',
          evidence: [
            'Text region detected at (6, 178)–(190, 200) on all 42 slices',
            'OCR: "ACC 2019-77412 ST AUBIN NUC MED"',
          ],
          evidenceImage: 'burned_in_2',
        },
      ],
    },
    clean(8, 'pet', 'SITE-A'),
    {
      ...clean(9, 'mri', 'SITE-D'),
      problems: [
        {
          check: 'header_phi',
          severity: 'fail',
          evidence: [
            '(0010,0010) PatientName = "ANONYMOUS"',
            '(0010,1040) PatientAddress = "44 Cranbrook Ln, Dover"',
            '(0010,2154) PatientTelephoneNumbers = "555-0148"',
          ],
        },
        {
          check: 'private_tags',
          severity: 'manual_review',
          evidence: [
            '(0029,1010) SIEMENS CSA HEADER, 14.2 KB binary blob, contents not inspected',
            '(0043,102F) GEMS_PARM_01, vendor block retained',
          ],
        },
      ],
    },
    clean(10, 'he', 'SITE-A'),
    clean(11, 'he', 'SITE-B'),
    {
      ...clean(12, 'wsi', 'SITE-C'),
      problems: [
        {
          check: 'slide_label_strip',
          severity: 'fail',
          evidence: [
            'Associated image "label" present at 1024×420 px',
            'OCR on label: "HARLAND, T. S19-4471 04/22/19"',
          ],
          evidenceImage: 'slide_label_1',
        },
      ],
    },
    clean(13, 'ihc', 'SITE-A'),
    {
      ...clean(14, 'he', 'SITE-D'),
      problems: [
        {
          check: 'burned_in_text',
          severity: 'manual_review',
          evidence: [
            'High-contrast glyphs detected in slide margin at (940, 22)–(1180, 66)',
            'OCR low confidence: "S19-##8?", review the crop before deciding',
          ],
          evidenceImage: 'burned_in_3',
        },
      ],
    },
    clean(15, 'ct', 'SITE-D'),
    {
      ...clean(16, 'mri', 'SITE-C'),
      problems: [
        {
          check: 'date_shift',
          severity: 'manual_review',
          evidence: [
            'StudyDate 2019-04-11 and AcquisitionDate 2016-11-02 differ by 890 days',
            'A consistent shift was expected; this pair suggests one date was missed.',
          ],
        },
      ],
    },
    clean(17, 'ihc', 'SITE-B'),
    clean(18, 'mri', 'SITE-B'),
  ];

  return batch;
}

// ---------- Attribution case selection ----------

export interface AttributionCaseSpec {
  sampleId: string;
  modality: ModalityId;
  frames: number;
  /** three overlays land on the skull edge or slide background, not tissue */
  attentionOnTissue: boolean;
}

export function attributionCases(cohort: Cohort): AttributionCaseSpec[] {
  const rng = new Rng(SYNTH_SEED + 31);
  const volumetric = cohort.samples.filter((s) => s.availableModalities.includes('mri')).slice(0, 200);
  const slide = cohort.samples.filter((s) => s.availableModalities.includes('he'));

  const picked = [
    ...rng.sample(volumetric, 8).map((s) => ({ sampleId: s.sampleId, modality: 'mri' as ModalityId, frames: 9 })),
    ...rng.sample(slide, 4).map((s) => ({ sampleId: s.sampleId, modality: 'he' as ModalityId, frames: 12 })),
  ];

  // Exactly three cases have attention off-target. Deterministic, so tests can rely on it.
  const offTarget = new Set([2, 5, 9]);
  return picked.map((p, i) => ({ ...p, attentionOnTissue: !offTarget.has(i) }));
}
