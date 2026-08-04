/**
 * Comparability gate, .
 *
 * Evaluated *before* any side-by-side number renders. The rules:
 *
 * same dataset hash + same validation seed + same folds → comparable
 * same dataset, different preprocessing or encoder → caveated, differences listed
 * different dataset hash or split seed → incomparable
 *
 * When incomparable the comparison view must not rank, must not sort by metric, must grey
 * the deltas, and must offer a one-click re-run. The refusal has to feel like help rather
 * than obstruction, which is mostly a matter of the remedy being real and one click away.
 *
 * Note the deliberate trap in two experiments on a dataset with the same *name* but a
 * different hash are incomparable. The name is a label; the hash is the identity.
 */
import type {
  ComparabilityDifference,
  ComparabilityReport,
  ComparabilityVerdict,
  Experiment,
} from '@/types/domain';
import { ENCODER_LABELS } from '@/domain/modalities';
import { FUSION_LABELS, ROI_LABELS, TARGET_KIND_LABELS, VALIDATION_LABELS } from './format';

function describeValidation(e: Experiment): string {
  const label = VALIDATION_LABELS[e.validation.kind] ?? e.validation.kind;
  const folds = e.validation.folds ? `, ${e.validation.folds} folds` : '';
  return `${label}${folds}, seed ${e.validation.seed}`;
}

function describeTarget(e: Experiment): string {
  const kind = TARGET_KIND_LABELS[e.target.kind] ?? e.target.kind;
  return e.target.targetId ? `${kind}: ${e.target.targetId}` : kind;
}

function describePreprocessing(e: Experiment): string {
  return e.preprocessing.length ? e.preprocessing.map((p) => p.label).join(' · ') : 'none';
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * A difference is `fatal` when it changes what the metric is measured *over*, the data,
 * the split, or the question. Those cannot be reconciled by caveating; the numbers are
 * answers to different questions. Everything else is a legitimate thing to compare.
 */
const DIMENSIONS: {
  field: string;
  label: string;
  fatal: boolean;
  get: (e: Experiment) => string;
}[] = [
  { field: 'datasetHash', label: 'Dataset', fatal: true, get: (e) => e.datasetHash },
  { field: 'validation.seed', label: 'Split seed', fatal: true, get: (e) => String(e.validation.seed) },
  { field: 'validation.kind', label: 'Validation scheme', fatal: true, get: (e) => describeValidation(e) },
  { field: 'target', label: 'Target', fatal: true, get: describeTarget },
  { field: 'goal', label: 'Goal', fatal: true, get: (e) => e.goal },
  { field: 'encoder', label: 'Encoder', fatal: false, get: (e) => ENCODER_LABELS[e.encoder]?.label ?? e.encoder },
  { field: 'preprocessing', label: 'Preprocessing', fatal: false, get: describePreprocessing },
  { field: 'modalities', label: 'Modalities', fatal: false, get: (e) => [...e.modalities].sort().join(', ') },
  { field: 'roiSource', label: 'ROI source', fatal: false, get: (e) => ROI_LABELS[e.roiSource] ?? e.roiSource },
  {
    field: 'fusion',
    label: 'Fusion strategy',
    fatal: false,
    get: (e) => (e.fusion ? `${FUSION_LABELS[e.fusion.strategy]} (dropout ${e.fusion.modalityDropout})` : 'none'),
  },
  {
    field: 'computeBudget',
    label: 'Compute budget',
    fatal: false,
    get: (e) => `${e.computeBudget.maxEpochs} epochs, patience ${e.computeBudget.patience}`,
  },
];

export function compareExperiments(experiments: Experiment[]): ComparabilityReport {
  if (experiments.length < 2) {
    return {
      verdict: 'comparable',
      differences: [],
      remedy: null,
      explanation: 'Nothing to compare yet.',
    };
  }

  const differences: ComparabilityDifference[] = [];
  for (const dim of DIMENSIONS) {
    const values = experiments.map(dim.get);
    if (unique(values).length > 1) {
      differences.push({ field: dim.field, label: dim.label, values, fatal: dim.fatal });
    }
  }

  const fatal = differences.filter((d) => d.fatal);
  const verdict: ComparabilityVerdict =
    fatal.length > 0 ? 'incomparable' : differences.length > 0 ? 'caveated' : 'comparable';

  return {
    verdict,
    differences,
    remedy: verdict === 'incomparable' ? buildRemedy(experiments, fatal) : null,
    explanation: explain(verdict, differences, fatal, experiments),
  };
}

function buildRemedy(
  experiments: Experiment[],
  fatal: ComparabilityDifference[],
): ComparabilityReport['remedy'] {
  // Re-run the *later* experiment against the earlier one's terms. The earlier is more
  // likely to be the reference the user already reported.
  const sorted = [...experiments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const reference = sorted[0];
  const toRerun = sorted[sorted.length - 1];

  const overrides: Partial<Experiment> = {};
  const parts: string[] = [];

  for (const d of fatal) {
    if (d.field === 'datasetHash') {
      overrides.datasetId = reference.datasetId;
      overrides.datasetHash = reference.datasetHash;
      parts.push(`on ${reference.datasetHash.slice(0, 7)}`);
    }
    if (d.field === 'validation.seed' || d.field === 'validation.kind') {
      overrides.validation = { ...reference.validation };
      parts.push(`with ${VALIDATION_LABELS[reference.validation.kind] ?? reference.validation.kind}, seed ${reference.validation.seed}`);
    }
    if (d.field === 'target') {
      overrides.target = { ...reference.target };
      parts.push(`predicting ${reference.target.targetId ?? TARGET_KIND_LABELS[reference.target.kind]}`);
    }
    if (d.field === 'goal') {
      overrides.goal = reference.goal;
    }
  }

  return {
    label: `Re-run ${toRerun.name} ${unique(parts).join(' ')}`,
    targetExperimentId: toRerun.id,
    overrides,
  };
}

function explain(
  verdict: ComparabilityVerdict,
  differences: ComparabilityDifference[],
  fatal: ComparabilityDifference[],
  experiments: Experiment[],
): string {
  if (verdict === 'comparable') {
    return (
      `All ${experiments.length} runs used the same data, the same split and the same held-out patients. ` +
      `Differences in the metrics reflect the models, not the setup.`
    );
  }

  if (verdict === 'caveated') {
    const fields = differences.map((d) => d.label.toLowerCase()).join(', ');
    return (
      `These runs share a dataset, a split seed and a validation scheme, so they were scored on the same ` +
      `held-out patients and the numbers can be read side by side. They differ in ${fields}, which is ` +
      `usually the point of the comparison, just note that any difference you see is attributable to ` +
      `all of those changes together, not to one of them.`
    );
  }

  const reasons = fatal.map((d) => {
    if (d.field === 'datasetHash') return 'they ran on different data';
    if (d.field === 'validation.seed') return 'they used different random splits, so different patients were held out';
    if (d.field === 'validation.kind') return 'they used different validation schemes, which answer different questions';
    if (d.field === 'target') return 'they predicted different things';
    if (d.field === 'goal') return 'they pursued different goals';
    return d.label.toLowerCase();
  });

  return (
    `These runs cannot be ranked against each other because ${unique(reasons).join(', and ')}. ` +
    `The metrics below are each valid on their own terms, but the difference between them is not a ` +
    `measurement of anything, put a leave-site-out number next to a k-fold number and the k-fold one ` +
    `wins by construction. Re-run one of them on the other's terms and the comparison becomes meaningful.`
  );
}

export const VERDICT_COPY: Record<ComparabilityVerdict, { label: string; short: string }> = {
  comparable: { label: 'Comparable', short: 'Same data, same split, same held-out patients.' },
  caveated: { label: 'Caveated', short: 'Same split, but the recipes differ. Differences listed.' },
  incomparable: { label: 'Incomparable', short: 'Different data or different split. No winner can be declared.' },
};
