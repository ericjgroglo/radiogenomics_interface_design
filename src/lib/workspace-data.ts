/**
 * The in-browser demo workspace.
 *
 * Regenerates the cohort, imaging studies and the full 18,000-gene expression matrix from
 * SYNTH_SEED rather than fetching them, so the app runs with `npm run dev` and nothing
 * else. The expensive piece, the matrix, is generated lazily and memoized, and the
 * Feasibility Scan surfaces that cost as a real preprocessing phase rather than hiding it.
 */
import {
  generateCohort,
  generateGeneUniverse,
  generateExpression,
  buildStudies,
  moduleScores,
  batchSuppressionFor,
  siteCorrectedFeatures,
  HALLMARK_MODULES,
  SITES,
  N_GENES,
  type Cohort,
  type GeneDef,
  type Sample,
} from './synth';
import { shortHash } from './rng';
import { bimodalityCoefficient, etaSquared, pcaScores, variance } from './stats';
import { MODALITY_REGISTRY, ALL_MODALITIES } from '@/domain/modalities';
import type {
  ClinicalColumn,
  ClinicalTable,
  Dataset,
  DatasetProfile,
  ImagingStudy,
  ModalityId,
} from '@/types/domain';
import { asset } from './assets';

export const DEMO_DATASET_ID = 'ds-demo-v3';
export const DEMO_DATASET_NAME = 'Glioma multimodal cohort v3';

let cohortCache: Cohort | null = null;
let genesCache: GeneDef[] | null = null;
let studiesCache: ImagingStudy[] | null = null;
let matrixCache: Float32Array[] | null = null;
let profileCache: DatasetProfile | null = null;
const moduleScoreCache = new Map<string, number[]>;

export function getCohort(): Cohort {
  if (!cohortCache) cohortCache = generateCohort();
  return cohortCache;
}

export function getGenes(): GeneDef[] {
  if (!genesCache) genesCache = generateGeneUniverse();
  return genesCache;
}

export function getSamples(): Sample[] {
  return getCohort().samples;
}

export function getSites(): string[] {
  return getSamples().map((s) => s.site);
}

/** True if the 18k matrix has already been paid for. Lets the UI decide whether to warn. */
export function isMatrixReady(): boolean {
  return matrixCache !== null;
}

export function getExpressionMatrix(onProgress?: (f: number) => void): Float32Array[] {
  if (!matrixCache) {
    matrixCache = generateExpression(getCohort(), getGenes(), undefined, onProgress);
  } else {
    onProgress?.(1);
  }
  return matrixCache;
}

export function getModuleScores(moduleId: string): number[] {
  const cached = moduleScoreCache.get(moduleId);
  if (cached) return cached;
  const scores = moduleScores(getExpressionMatrix(), getGenes(), moduleId, getSamples().length);
  moduleScoreCache.set(moduleId, scores);
  return scores;
}

/**
 * The handcrafted feature matrix, with the scanner signature damped by however much the
 * given preprocessing suppresses it. Defaults to the registry's default preprocessing for
 * the modalities present, which is what a dataset would arrive already carrying.
 */
export function getImageFeatureMatrix(suppression?: number): number[][] {
  const keep = suppression ?? defaultBatchSuppression();
  return siteCorrectedFeatures(getSamples(), keep);
}

let defaultSuppressionCache: number | null = null;

/** Batch suppression implied by the default preprocessing of the modalities in the cohort. */
export function defaultBatchSuppression(): number {
  if (defaultSuppressionCache !== null) return defaultSuppressionCache;
  const present = new Set<ModalityId>;
  for (const s of getSamples()) for (const m of s.availableModalities) present.add(m);
  const stepIds = new Set<string>;
  for (const m of present) {
    for (const step of MODALITY_REGISTRY[m].defaultPreprocessing) stepIds.add(step.id);
  }
  defaultSuppressionCache = batchSuppressionFor(stepIds);
  return defaultSuppressionCache;
}

// ---------------------------------------------------------------- studies

export function getStudies(): ImagingStudy[] {
  if (studiesCache) return studiesCache;
  const records = buildStudies(getCohort());
  studiesCache = records.map((r) => ({
    id: r.id,
    sampleId: r.sampleId,
    modality: r.modality,
    availableChannels: r.availableChannels,
    hasSegmentation: r.hasSegmentation,
    segmentationSource: r.segmentationSource,
    acquisitionSite: r.acquisitionSite,
    deidentStatus: 'cleared' as const,
    previewUrl: asset(`img/preview/${r.previewKey}.png`),
  }));
  return studiesCache;
}

// ---------------------------------------------------------------- clinical

export function getClinicalTable(): ClinicalTable {
  const samples = getSamples();
  const rows = samples.map((s) => ({
    sample_id: s.sampleId,
    age_at_diagnosis: String(s.age),
    sex: s.sexRaw,
    karnofsky: String(s.karnofsky),
    os_days: String(s.survivalDays),
    os_event: String(s.survivalEvent),
    treatment_arm: s.treatmentArmRaw,
    enrollment_date: s.enrollmentDateRaw,
    acquisition_site: s.site,
  }));

  const columns: ClinicalColumn[] = [
    { name: 'sample_id', role: 'sample_id', kind: 'categorical', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.sample_id), issues: [] },
    { name: 'age_at_diagnosis', role: 'covariate', kind: 'numeric', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.age_at_diagnosis), issues: [] },
    {
      name: 'sex',
      role: 'covariate',
      kind: 'categorical',
      missingRate: 0,
      sampleValues: rows.slice(0, 4).map((r) => r.sex),
      issues: ['6 distinct spellings of 2 categories, casing is inconsistent'],
    },
    { name: 'karnofsky', role: 'covariate', kind: 'numeric', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.karnofsky), issues: [] },
    { name: 'os_days', role: 'survival_time', kind: 'numeric', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.os_days), issues: [] },
    { name: 'os_event', role: 'survival_event', kind: 'boolean', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.os_event), issues: [] },
    {
      name: 'treatment_arm',
      role: 'covariate',
      kind: 'categorical',
      missingRate: 0,
      sampleValues: rows.slice(0, 4).map((r) => r.treatment_arm),
      issues: ['6 distinct spellings of 2 categories'],
    },
    {
      name: 'enrollment_date',
      role: 'ignore',
      kind: 'categorical',
      missingRate: 0,
      sampleValues: rows.slice(0, 4).map((r) => r.enrollment_date),
      issues: ['3 date formats present in one column'],
    },
    { name: 'acquisition_site', role: 'site', kind: 'categorical', missingRate: 0, sampleValues: rows.slice(0, 4).map((r) => r.acquisition_site), issues: [] },
  ];

  return { id: 'clin-demo', sampleIds: samples.map((s) => s.sampleId), columns, rows };
}

export function getSurvival():  { time: number; event: number }[] {
  return getSamples().map((s) => ({ time: s.survivalDays, event: s.survivalEvent }));
}

// ---------------------------------------------------------------- dataset

export function getDemoDataset(): Dataset {
  const samples = getSamples();
  return {
    id: DEMO_DATASET_ID,
    name: DEMO_DATASET_NAME,
    hash: shortHash(`${DEMO_DATASET_ID}:${samples.length}:${N_GENES}`),
    createdAt: '2026-06-14T09:20:00.000Z',
    sampleIds: samples.map((s) => s.sampleId),
    studyIds: getStudies().map((s) => s.id),
    expressionMatrixId: 'expr-demo',
    clinicalTableId: 'clin-demo',
    joinReport: {
      matched: samples.map((s) => s.sampleId),
      imagingOnly: [],
      expressionOnly: [],
      fuzzyCandidates: [],
    },
  };
}

// ---------------------------------------------------------------- profile

/**
 * The dataset profile is what every Advisor rule reasons over. It is computed from
 * the real data, because a suggestion that cites evidence the data does not contain is
 * the failure mode names first.
 */
export function getDatasetProfile(): DatasetProfile {
  if (profileCache) return profileCache;

  const samples = getSamples();
  const sites = getSites();
  const n = samples.length;

  const modalityCoverage = ALL_MODALITIES.map((m) => {
    const count = samples.filter((s) => s.availableModalities.includes(m)).length;
    return { modality: m, n: count, share: count / n };
  }).filter((c) => c.n > 0);

  // Channel gaps: a channel the modality profile declares, that some studies lack.
  const channelGaps: DatasetProfile['channelGaps'] = [];
  for (const { modality: m } of modalityCoverage) {
    const withModality = getStudies().filter((s) => s.modality === m);
    for (const channel of MODALITY_REGISTRY[m].channels) {
      const missing = withModality.filter((s) => !s.availableChannels.includes(channel)).length;
      if (missing > 0) channelGaps.push({ modality: m, channel, missingCount: missing });
    }
  }

  const siteCounts = new Map<string, number>;
  for (const s of sites) siteCounts.set(s, (siteCounts.get(s) ?? 0) + 1);
  const siteStats = [...siteCounts.entries()]
    .map(([site, count]) => ({ site, n: count, share: count / n }))
    .sort((a, b) => b.n - a.n);

  // Module statistics require the matrix. Worth the ~200ms: without them the Advisor has
  // nothing concrete to cite.
  const moduleVariance: DatasetProfile['moduleVariance'] = [];
  const moduleSiteAssociation: DatasetProfile['moduleSiteAssociation'] = [];
  const targetDistributions: DatasetProfile['targetDistributions'] = [];

  for (const mod of HALLMARK_MODULES) {
    const scores = getModuleScores(mod.id);
    moduleVariance.push({ moduleId: mod.id, label: mod.label, variance: variance(scores) });
    moduleSiteAssociation.push({ moduleId: mod.id, label: mod.label, etaSquared: etaSquared(scores, sites) });
    targetDistributions.push({
      targetId: mod.id,
      label: mod.label,
      bimodalityCoefficient: bimodalityCoefficient(scores),
    });
  }
  moduleVariance.sort((a, b) => b.variance - a.variance);
  moduleSiteAssociation.sort((a, b) => b.etaSquared - a.etaSquared);

  // Top PC variance explained, over the variance-filtered gene space.
  const matrix = getExpressionMatrix();
  const genes = getGenes();
  const varRanked = genes
    .map((_, i) => ({ i, v: variance(matrix[i]) }))
    .sort((a, b) => b.v - a.v)
    .slice(0, 1500);
  const subset: number[][] = samples.map((_, sIdx) => varRanked.map((r) => matrix[r.i][sIdx]));
  const { varianceExplained } = pcaScores(subset, 2);

  const nWithBoth = samples.filter(
    (s) => s.availableModalities.filter((m) => MODALITY_REGISTRY[m].klass !== 'slide').length >= 2,
  ).length;

  profileCache = {
    datasetId: DEMO_DATASET_ID,
    nSamples: n,
    nGenes: N_GENES,
    modalityCoverage,
    channelGaps,
    sites: siteStats,
    moduleVariance,
    moduleSiteAssociation,
    targetDistributions,
    hasSurvival: true,
    hasClinical: true,
    nWithBothModalities: nWithBoth,
    topPcVarianceExplained: varianceExplained[0] ?? 0,
  };
  return profileCache;
}

// ---------------------------------------------------------------- helpers

export function siteLabel(siteId: string): string {
  return SITES.find((s) => s.id === siteId)?.label ?? siteId;
}

export function moduleLabel(moduleId: string): string {
  return HALLMARK_MODULES.find((m) => m.id === moduleId)?.label ?? moduleId;
}

/** Samples carrying every modality in the list, the ragged-coverage arithmetic. */
export function samplesWithModalities(modalities: ModalityId[]): Sample[] {
  return getSamples().filter((s) => modalities.every((m) => s.availableModalities.includes(m)));
}

/** Test seam: drop every memo so a test can regenerate with a different seed. */
export function __resetWorkspaceCaches(): void {
  cohortCache = null;
  genesCache = null;
  studiesCache = null;
  matrixCache = null;
  profileCache = null;
  moduleScoreCache.clear();
}
