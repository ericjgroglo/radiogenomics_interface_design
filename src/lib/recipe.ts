/**
 * Recipe defaults, cross-step validation and diffing, the logic behind 's composer.
 *
 * Kept out of the component so the "why is Run disabled" answer is a pure function that
 * tests can assert on. "Run is never disabled without an explicit adjacent reason
 * string", the way to guarantee that is for the disabled state and the reason to be the
 * same value.
 */
import {
  MODALITY_REGISTRY,
  compatibleEncoders,
  defaultPreprocessingFor,
} from '@/domain/modalities';
import { HALLMARK_MODULES } from './synth';
import { getSamples } from './workspace-data';
import { FUSION_LABELS, ROI_LABELS, TARGET_KIND_LABELS, VALIDATION_LABELS } from './format';
import { ENCODER_LABELS } from '@/domain/modalities';
import type {
  Experiment,
  ExperimentDraft,
  Goal,
  ModalityId,
} from '@/types/domain';

export type StepId =
  | 'goal'
  | 'dataset'
  | 'modalities'
  | 'preprocessing'
  | 'roi'
  | 'encoder'
  | 'fusion'
  | 'target'
  | 'validation'
  | 'compute';

/** Fixed order. `fusion` appears only for goal B; `target` is optional for goal C. */
export const STEP_ORDER: StepId[] = [
  'goal',
  'dataset',
  'modalities',
  'preprocessing',
  'roi',
  'encoder',
  'fusion',
  'target',
  'validation',
  'compute',
];

export const STEP_LABELS: Record<StepId, string> = {
  goal: 'Goal',
  dataset: 'Dataset',
  modalities: 'Modalities & channels',
  preprocessing: 'Preprocessing',
  roi: 'ROI source',
  encoder: 'Encoder',
  fusion: 'Fusion',
  target: 'Target',
  validation: 'Validation',
  compute: 'Compute budget',
};

export function stepsForGoal(goal: Goal): StepId[] {
  return STEP_ORDER.filter((s) => (s === 'fusion' ? goal === 'fusion_survival' : true));
}

export function defaultRecipe(datasetId: string, datasetHash: string, goal: Goal): ExperimentDraft {
  const modalities: ModalityId[] = ['mri'];
  return {
    name: '',
    goal,
    datasetId,
    datasetHash,
    modalities,
    channels: { mri: [...MODALITY_REGISTRY.mri.channels] },
    preprocessing: defaultPreprocessingFor(modalities),
    roiSource: 'expert_segmentation',
    encoder: 'radiomics_handcrafted',
    fusion: goal === 'fusion_survival' ? { strategy: 'gated_attention', modalityDropout: 0.3 } : null,
    // Discovery has no target the user has chosen, but it still has to predict *something*
    // or there is nothing to score. The honest default is the dominant axis of expression
    // variation, "what is the biggest thing varying between these patients, and can the
    // images see it?", which is exactly the question Goal C asks.
    target:
      goal === 'fusion_survival'
        ? { kind: 'survival', targetId: null, binarizationRule: null, customThreshold: null }
        : goal === 'discovery'
          ? { kind: 'module_score', targetId: 'PC1', binarizationRule: null, customThreshold: null }
          : { kind: 'module_score', targetId: null, binarizationRule: null, customThreshold: null },
    validation: { kind: 'kfold', folds: 5, seed: 42 },
    computeBudget: { maxEpochs: 40, patience: 6, batchSize: 8 },
    forkedFrom: null,
    originSuggestionId: null,
  };
}

// ---------------------------------------------------------------- effective params

/** The one-line summary each collapsed step shows. */
export function stepSummary(step: StepId, r: ExperimentDraft): string {
  switch (step) {
    case 'goal':
      return r.goal === 'predict_expression'
        ? 'Predict expression from imaging'
        : r.goal === 'fusion_survival'
          ? 'Fuse imaging and expression for survival'
          : 'Discovery, find what is there';
    case 'dataset':
      return `${r.datasetId} · ${r.datasetHash.slice(0, 7)}`;
    case 'modalities': {
      const parts = r.modalities.map((m) => {
        const ch = r.channels[m];
        const total = MODALITY_REGISTRY[m].channels.length;
        return ch && ch.length < total ? `${MODALITY_REGISTRY[m].label} (${ch.length}/${total})` : MODALITY_REGISTRY[m].label;
      });
      return parts.join(' + ') || 'none selected';
    }
    case 'preprocessing':
      return r.preprocessing.length === 0 ? 'none' : `${r.preprocessing.length} steps · ${r.preprocessing.map((p) => p.label).join(', ')}`;
    case 'roi':
      return ROI_LABELS[r.roiSource];
    case 'encoder':
      return ENCODER_LABELS[r.encoder].label;
    case 'fusion':
      return r.fusion ? `${FUSION_LABELS[r.fusion.strategy]} · dropout ${r.fusion.modalityDropout}` : 'none';
    case 'target': {
      if (r.target.kind === 'survival') return 'Overall survival';
      if (!r.target.targetId) return 'not chosen';
      const mod = HALLMARK_MODULES.find((m) => m.id === r.target.targetId);
      const label = mod?.label ?? (PC_LABELS[r.target.targetId] ?? r.target.targetId);
      return r.target.kind === 'binarized_expression'
        ? `${label} · split at ${r.target.binarizationRule ?? 'median'}`
        : `${label} · ${TARGET_KIND_LABELS[r.target.kind].toLowerCase()}`;
    }
    case 'validation':
      return `${VALIDATION_LABELS[r.validation.kind]}${r.validation.folds ? ` · ${r.validation.folds} folds` : ''} · seed ${r.validation.seed}`;
    case 'compute':
      return `${r.computeBudget.maxEpochs} epochs · patience ${r.computeBudget.patience} · batch ${r.computeBudget.batchSize}`;
  }
}

// ---------------------------------------------------------------- effective n

/**
 * How many patients this recipe can actually use. shows it continuously because the
 * ragged coverage means a modality requirement can quietly halve the cohort, and
 * discovering that in the results is too late.
 */
export function effectiveSampleSize(r: ExperimentDraft): { n: number; dropped: number; reasons: string[] } {
  const samples = getSamples();
  const reasons: string[] = [];

  const byModality = new Map<ModalityId, number>;
  for (const m of r.modalities) {
    byModality.set(m, samples.filter((s) => s.availableModalities.includes(m)).length);
  }

  const requiredMriChannels = r.channels.mri ?? [];
  let n = 0;
  for (const s of samples) {
    const hasModalities = r.modalities.every((m) => s.availableModalities.includes(m));
    const hasChannels = requiredMriChannels.every((c) => s.mriChannels.includes(c));
    if (hasModalities && hasChannels) n++;
  }

  for (const [m, count] of byModality) {
    if (count < samples.length) {
      reasons.push(`${MODALITY_REGISTRY[m].label} is present for ${count} of ${samples.length}`);
    }
  }
  const missingFlair = samples.filter((s) => !s.mriChannels.includes('FLAIR')).length;
  if (requiredMriChannels.includes('FLAIR') && missingFlair > 0) {
    reasons.push(`FLAIR is missing for ${missingFlair} patients`);
  }

  return { n, dropped: samples.length - n, reasons };
}

// ---------------------------------------------------------------- validation

export interface RecipeIssue {
  step: StepId;
  severity: 'blocking' | 'caution';
  message: string;
  /** an inline remedy that jumps to the offending step and fixes it */
  remedy?: { label: string; patch: Partial<ExperimentDraft> };
}

export function validateRecipe(r: ExperimentDraft): RecipeIssue[] {
  const issues: RecipeIssue[] = [];
  const { n, dropped } = effectiveSampleSize(r);

  if (r.modalities.length === 0) {
    issues.push({ step: 'modalities', severity: 'blocking', message: 'Select at least one modality.' });
  }

  const validEncoders = r.modalities.length ? compatibleEncoders(r.modalities) : [];
  if (r.modalities.length > 0 && !validEncoders.includes(r.encoder)) {
    issues.push({
      step: 'encoder',
      severity: 'blocking',
      message: `${ENCODER_LABELS[r.encoder].label} cannot read ${r.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')}.`,
      remedy: validEncoders.length
        ? { label: `Use ${ENCODER_LABELS[validEncoders[0]].label}`, patch: { encoder: validEncoders[0] } }
        : undefined,
    });
  }

  if (r.goal === 'discovery' && !r.target.targetId) {
    issues.push({
      step: 'target',
      severity: 'blocking',
      message:
        'Discovery still has to predict something in order to score anything. Pick a principal component, the dominant axis of expression variation is the usual starting point.',
      remedy: {
        label: 'Use PC1',
        patch: { target: { kind: 'module_score', targetId: 'PC1', binarizationRule: null, customThreshold: null } },
      },
    });
  }

  if (r.goal !== 'discovery' && r.target.kind !== 'survival' && !r.target.targetId) {
    issues.push({
      step: 'target',
      severity: 'blocking',
      message: 'Choose something to predict. The feasibility scan will propose one if you are not sure.',
    });
  }

  if (r.goal === 'fusion_survival' && !r.fusion) {
    issues.push({
      step: 'fusion',
      severity: 'blocking',
      message: 'A fusion goal needs a fusion strategy.',
      remedy: {
        label: 'Use gated attention',
        patch: { fusion: { strategy: 'gated_attention', modalityDropout: 0.3 } },
      },
    });
  }

  if (n < 30) {
    issues.push({
      step: 'modalities',
      severity: 'blocking',
      message: `Only ${n} patients satisfy this recipe, too few to cross-validate. ${dropped} were dropped for lacking a required modality or channel.`,
      remedy:
        r.modalities.length > 1
          ? { label: `Require only ${MODALITY_REGISTRY[r.modalities[0]].label}`, patch: { modalities: [r.modalities[0]] } }
          : undefined,
    });
  } else if (dropped > 0.4 * (n + dropped)) {
    issues.push({
      step: 'modalities',
      severity: 'caution',
      message: `This recipe uses ${n} of ${n + dropped} patients. The ${dropped} excluded are unlikely to be a random sample, missing scans cluster by site.`,
    });
  }

  // Site-confounded target under a split that cannot detect it.
  const mod = HALLMARK_MODULES.find((m) => m.id === r.target.targetId);
  if (mod?.latent === 'immune' && r.validation.kind !== 'leave_site_out') {
    issues.push({
      step: 'validation',
      severity: 'caution',
      message:
        'This target is strongly associated with acquisition site. Ordinary k-fold will flatter it, a model that recognizes the scanner scores well without learning anything about the tumor.',
      remedy: { label: 'Switch to leave-site-out', patch: { validation: { kind: 'leave_site_out', seed: r.validation.seed } } },
    });
  }

  // Slide modalities without stain normalization.
  const slideModalities = r.modalities.filter((m) => MODALITY_REGISTRY[m].klass === 'slide');
  if (slideModalities.length > 0 && !r.preprocessing.some((p) => p.id === 'stain_normalize_macenko')) {
    issues.push({
      step: 'preprocessing',
      severity: 'caution',
      message:
        'Slide data without stain normalization. Colour varies by lab and batch, and a model can score well by recognizing which laboratory processed the tissue.',
      remedy: {
        label: 'Add stain normalization',
        patch: { preprocessing: defaultPreprocessingFor(r.modalities) },
      },
    });
  }

  if (r.validation.kind === 'holdout') {
    issues.push({
      step: 'validation',
      severity: 'caution',
      message:
        'A single hold-out split gives one estimate with no measure of how much it would move under a different split. Cross-validation costs more compute and tells you far more.',
      remedy: { label: 'Use 5-fold instead', patch: { validation: { kind: 'kfold', folds: 5, seed: r.validation.seed } } },
    });
  }

  return issues;
}

/** The single string requires beside a disabled Run. Null when Run is allowed. */
export function runBlockedReason(r: ExperimentDraft): string | null {
  const blocking = validateRecipe(r).filter((i) => i.severity === 'blocking');
  if (blocking.length === 0) return null;
  return blocking.length === 1
    ? blocking[0].message
    : `${blocking.length} problems must be fixed first, see the footer.`;
}

// ---------------------------------------------------------------- diff

export interface RecipeDiffEntry {
  step: StepId;
  label: string;
  from: string;
  to: string;
}

/** Diff against defaults or against the parent experiment (, right rail). */
export function diffRecipe(current: ExperimentDraft, baseline: ExperimentDraft): RecipeDiffEntry[] {
  const out: RecipeDiffEntry[] = [];
  for (const step of stepsForGoal(current.goal)) {
    const from = stepSummary(step, baseline);
    const to = stepSummary(step, current);
    if (from !== to) out.push({ step, label: STEP_LABELS[step], from, to });
  }
  return out;
}

/** Which steps differ from the default, drives the persistent accent left border. */
export function modifiedSteps(current: ExperimentDraft, baseline: ExperimentDraft): Set<StepId> {
  return new Set(diffRecipe(current, baseline).map((d) => d.step));
}

export function toDraft(exp: Experiment): ExperimentDraft {
  const { id, status, provenance, telemetry, result, createdAt, ...draft } = exp;
  void id;
  void status;
  void provenance;
  void telemetry;
  void result;
  void createdAt;
  return draft;
}

/** Applies a Partial<Experiment> patch from a Suggestion onto a draft. */
export function applyPatch(draft: ExperimentDraft, patch: Partial<Experiment>): ExperimentDraft {
  const next: ExperimentDraft = { ...draft };
  if (patch.goal) next.goal = patch.goal;
  if (patch.modalities) next.modalities = patch.modalities;
  if (patch.channels) next.channels = patch.channels;
  if (patch.preprocessing) next.preprocessing = patch.preprocessing;
  if (patch.roiSource) next.roiSource = patch.roiSource;
  if (patch.encoder) next.encoder = patch.encoder;
  if (patch.fusion !== undefined) next.fusion = patch.fusion;
  if (patch.target) {
    // A patch that names a target kind but no id should not wipe an id the user already chose.
    next.target = {
      ...next.target,
      ...patch.target,
      targetId: patch.target.targetId ?? next.target.targetId,
    };
  }
  if (patch.validation) next.validation = { ...next.validation, ...patch.validation };
  if (patch.computeBudget) next.computeBudget = { ...next.computeBudget, ...patch.computeBudget };

  // Keep dependent fields coherent rather than leaving an invalid recipe behind.
  if (patch.modalities) {
    const valid = compatibleEncoders(next.modalities);
    if (valid.length > 0 && !valid.includes(next.encoder)) next.encoder = valid[0];
    if (!patch.preprocessing) next.preprocessing = defaultPreprocessingFor(next.modalities);
  }
  if (next.goal !== 'fusion_survival') next.fusion = null;
  else if (!next.fusion) next.fusion = { strategy: 'gated_attention', modalityDropout: 0.3 };

  return next;
}

/** Principal components are offered for discovery: unsupervised axes, not curated pathways. */
export const PC_LABELS: Record<string, string> = {
  PC1: 'PC1, dominant axis of expression variation',
  PC2: 'PC2, second axis',
  PC3: 'PC3, third axis',
  PC4: 'PC4, fourth axis',
};

export function targetOptions(goal?: Goal): { value: string; label: string }[] {
  const modules = HALLMARK_MODULES.map((m) => ({ value: m.id, label: m.label }));
  if (goal !== 'discovery') return modules;
  return [...Object.entries(PC_LABELS).map(([value, label]) => ({ value, label })), ...modules];
}
