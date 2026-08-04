/**
 * Training simulation, .
 *
 * "Mock runs take 20–40s wall clock with realistic epoch pacing. Do not make them
 * instantaneous, the design problem is *waiting well*."
 *
 * The curves are not decoration. The final validation metric the curve converges to is the
 * metric the oracle computed from the real data, so the live view and the results screen
 * cannot disagree. Whether the run overfits is determined by the recipe: a high-capacity
 * encoder on a small effective cohort diverges, and the divergence annotation fires because
 * validation loss genuinely rose, not on a timer.
 */
import { Rng } from './rng';
import type {
  EpochRecord,
  Experiment,
  LogLine,
  Metric,
  TrainingPhase,
  TrainingTelemetry,
} from '@/types/domain';
import { ENCODER_LABELS, MODALITY_REGISTRY } from '@/domain/modalities';
import { VALIDATION_LABELS } from './format';

export interface RunPlan {
  totalFolds: number;
  epochsPerFold: number;
  /** wall-clock milliseconds per epoch tick */
  tickMs: number;
  /** the value the validation metric converges to, from the oracle, not invented */
  finalMetric: number;
  metricName: string;
  higherIsBetter: boolean;
  nullValue: number;
  /** epoch (within a fold) at which validation loss starts rising, or null */
  overfitFrom: number | null;
  effectiveN: number;
  droppedN: number;
  foldLabels: string[];
}

/** Share of total wall clock each phase gets. Training dominates, as it should. */
const PHASE_WEIGHTS: Record<Exclude<TrainingPhase, 'done'>, number> = {
  preprocessing: 0.1,
  feature_extraction: 0.14,
  training: 0.58,
  validating: 0.12,
  testing: 0.06,
};

export function planRun(
  exp: Experiment,
  finalMetric: number,
  metric: Metric | undefined,
  effectiveN: number,
  droppedN: number,
  foldLabels: string[],
): RunPlan {
  const totalFolds = exp.validation.kind === 'leave_site_out' ? foldLabels.length : (exp.validation.folds ?? 5);
  const epochsPerFold = Math.min(exp.computeBudget.maxEpochs, 40);

  // 20–40s total, scaled by how much work the recipe implies.
  const capacity = exp.encoder === 'radiomics_handcrafted' ? 0.55 : 1;
  const targetSeconds = 20 + 20 * capacity * Math.min(1, (totalFolds * epochsPerFold) / 200);
  const totalTicks = totalFolds * epochsPerFold;
  const tickMs = Math.max(40, Math.round((targetSeconds * 1000 * PHASE_WEIGHTS.training) / totalTicks));

  // Overfitting is a property of the recipe: capacity against effective sample size.
  const paramsPerSample = capacity * 40 / Math.max(1, effectiveN);
  const overfitFrom =
    paramsPerSample > 0.12 ? Math.max(4, Math.round(epochsPerFold * 0.45)) : null;

  return {
    totalFolds,
    epochsPerFold,
    tickMs,
    finalMetric,
    metricName: metric?.name ?? 'Metric',
    higherIsBetter: metric?.higherIsBetter ?? true,
    nullValue: metric?.nullValue ?? 0,
    overfitFrom,
    effectiveN,
    droppedN,
    foldLabels,
  };
}

function emptyTelemetry(plan: RunPlan): TrainingTelemetry {
  return {
    phase: 'preprocessing',
    phaseProgress: 0,
    overallProgress: 0,
    currentFold: 0,
    totalFolds: plan.totalFolds,
    currentEpoch: 0,
    totalEpochs: plan.epochsPerFold,
    etaSeconds: null,
    epochs: [],
    liveMetrics: [],
    log: [],
    earlyStopTriggered: false,
    completedFolds: [],
    divergenceEpoch: null,
  };
}

/**
 * Drives a run on a timer, calling `onUpdate` with a fresh telemetry object each tick.
 * Returns a cancel function; cancelling is immediate.
 */
export function startRun(
  exp: Experiment,
  plan: RunPlan,
  onUpdate: (t: TrainingTelemetry) => void,
  onComplete: (t: TrainingTelemetry) => void,
): () => void {
  const rng = new Rng(`${exp.id}:telemetry`);
  let telemetry = emptyTelemetry(plan);
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const startedAt = Date.now();
  const log = (severity: LogLine['severity'], message: string) => {
    telemetry.log = [...telemetry.log, { t: new Date().toISOString(), severity, message }].slice(-400);
  };

  const push = () => {
    if (!cancelled) onUpdate({ ...telemetry, epochs: [...telemetry.epochs], log: [...telemetry.log] });
  };

  // ---- opening log lines, describing what is actually about to happen ----
  log('info', `Experiment ${exp.id} · ${exp.name}`);
  log('info', `Dataset ${exp.datasetHash} · recipe ${exp.provenance.recipeHash}`);
  log(
    'info',
    `Modalities: ${exp.modalities.map((m) => MODALITY_REGISTRY[m].label).join(', ')} · encoder ${ENCODER_LABELS[exp.encoder].label}`,
  );
  log('info', `Validation: ${VALIDATION_LABELS[exp.validation.kind]} (${plan.totalFolds} folds), seed ${exp.validation.seed}`);
  if (plan.droppedN > 0) {
    log(
      'warn',
      `${plan.droppedN} samples excluded: required modality or channel not present. Effective n=${plan.effectiveN}.`,
    );
  }

  // ---- phase machine ----
  type Step = { phase: TrainingPhase; fold: number; epoch: number };
  const steps: Step[] = [];
  const preSteps = 6;
  const extractSteps = 8;
  for (let i = 0; i < preSteps; i++) steps.push({ phase: 'preprocessing', fold: 0, epoch: i });
  for (let i = 0; i < extractSteps; i++) steps.push({ phase: 'feature_extraction', fold: 0, epoch: i });
  for (let f = 1; f <= plan.totalFolds; f++) {
    for (let e = 1; e <= plan.epochsPerFold; e++) steps.push({ phase: 'training', fold: f, epoch: e });
    steps.push({ phase: 'validating', fold: f, epoch: plan.epochsPerFold });
  }
  for (let i = 0; i < 4; i++) steps.push({ phase: 'testing', fold: plan.totalFolds, epoch: i });

  const phaseCounts = steps.reduce<Record<string, number>>((acc, s) => {
    acc[s.phase] = (acc[s.phase] ?? 0) + 1;
    return acc;
  }, {});
  const phaseSeen: Record<string, number> = {};

  // Per-fold noise, so folds differ from one another the way real folds do.
  const foldOffsets = Array.from({ length: plan.totalFolds }, () => rng.normal(0, 0.055));

  let cursor = 0;
  let earlyStoppedFold = new Set<number>;

  const tick = () => {
    if (cancelled) return;
    if (cursor >= steps.length) {
      telemetry.phase = 'done';
      telemetry.phaseProgress = 1;
      telemetry.overallProgress = 1;
      telemetry.etaSeconds = 0;
      log('info', `Run complete in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      // Deliberately no push here. The service stores the result inside onComplete and
      // notifies subscribers itself; emitting a 'done' frame first would let a listener see
      // the run finish before the result exists, and land on an empty results screen.
      onComplete({ ...telemetry, epochs: [...telemetry.epochs], log: [...telemetry.log] });
      return;
    }

    const step = steps[cursor];
    const prevPhase = telemetry.phase;
    telemetry.phase = step.phase;
    phaseSeen[step.phase] = (phaseSeen[step.phase] ?? 0) + 1;
    telemetry.phaseProgress = phaseSeen[step.phase] / (phaseCounts[step.phase] ?? 1);
    telemetry.overallProgress = (cursor + 1) / steps.length;

    if (prevPhase !== step.phase) {
      log('info', `--- ${step.phase.replace('_', ' ')} ---`);
      if (step.phase === 'preprocessing') {
        for (const p of exp.preprocessing.slice(0, 4)) log('info', ` ${p.label}`);
      }
      if (step.phase === 'feature_extraction') {
        log('info', ` ${ENCODER_LABELS[exp.encoder].label} over ${plan.effectiveN} studies`);
      }
    }

    if (step.phase === 'training') {
      if (step.fold !== telemetry.currentFold) {
        telemetry.currentFold = step.fold;
        telemetry.divergenceEpoch = null;
        log('info', `Fold ${step.fold}/${plan.totalFolds}, ${plan.foldLabels[step.fold - 1] ?? ''}`);
      }
      telemetry.currentEpoch = step.epoch;

      if (!earlyStoppedFold.has(step.fold)) {
        const record = epochRecord(step.fold, step.epoch, plan, foldOffsets[step.fold - 1], rng);
        telemetry.epochs = [...telemetry.epochs, record];

        // Divergence detection, from the data rather than a schedule.
        const foldEpochs = telemetry.epochs.filter((e) => e.fold === step.fold);
        if (telemetry.divergenceEpoch === null && foldEpochs.length > exp.computeBudget.patience) {
          const window = foldEpochs.slice(-exp.computeBudget.patience - 1);
          const best = Math.min(...foldEpochs.map((e) => e.valLoss));
          const risingFor = window.slice(1).every((e, i) => e.valLoss >= window[i].valLoss - 1e-6);
          if (risingFor && window[window.length - 1].valLoss > best) {
            telemetry.divergenceEpoch = step.epoch;
            log(
              'warn',
              `Validation loss has risen for ${exp.computeBudget.patience} epochs. The model is starting to memorize the training patients.`,
            );
            telemetry.earlyStopTriggered = true;
            earlyStoppedFold.add(step.fold);
          }
        }

        if (step.epoch % 5 === 0 || step.epoch === 1) {
          log(
            'info',
            ` epoch ${String(step.epoch).padStart(2)}/${plan.epochsPerFold} train ${record.trainLoss.toFixed(4)} val ${record.valLoss.toFixed(4)} ${plan.metricName} ${record.valMetric.toFixed(3)}`,
          );
        }
      }

      telemetry.liveMetrics = liveMetrics(telemetry.epochs, plan);
    }

    if (step.phase === 'validating') {
      const foldEpochs = telemetry.epochs.filter((e) => e.fold === step.fold);
      const best = foldEpochs.reduce(
        (acc, e) => (e.valLoss < acc.valLoss ? e : acc),
        foldEpochs[0] ?? { valMetric: plan.finalMetric, valLoss: 1 },
      );
      telemetry.completedFolds = [
        ...telemetry.completedFolds,
        {
          fold: step.fold,
          metric: best.valMetric,
          heldOutLabel: plan.foldLabels[step.fold - 1] ?? `fold ${step.fold}`,
        },
      ];
      log('info', `Fold ${step.fold} complete · ${plan.metricName} ${best.valMetric.toFixed(3)}`);
    }

    // ETA from observed pace, not from the plan, so it corrects itself.
    const elapsed = Date.now() - startedAt;
    const rate = elapsed / (cursor + 1);
    telemetry.etaSeconds = ((steps.length - cursor - 1) * rate) / 1000;

    cursor++;
    push();

    const delay =
      step.phase === 'training'
        ? plan.tickMs
        : step.phase === 'preprocessing' || step.phase === 'feature_extraction'
          ? 220
          : 320;
    timer = setTimeout(tick, delay);
  };

  timer = setTimeout(tick, 120);

  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}

/**
 * One epoch's numbers.
 *
 * Training loss decays smoothly; validation loss decays more slowly, plateaus, and, when
 * the recipe has too much capacity for the cohort, turns back upward. The validation
 * metric converges toward the value the oracle derived from the real data.
 */
function epochRecord(
  fold: number,
  epoch: number,
  plan: RunPlan,
  foldOffset: number,
  rng: Rng,
): EpochRecord {
  const t = epoch / plan.epochsPerFold;

  const trainLoss = 0.92 * Math.exp(-3.1 * t) + 0.08 + rng.normal(0, 0.012);

  let valLoss = 0.86 * Math.exp(-2.5 * t) + 0.16 + rng.normal(0, 0.02);
  if (plan.overfitFrom !== null && epoch > plan.overfitFrom) {
    const over = (epoch - plan.overfitFrom) / plan.epochsPerFold;
    valLoss += over * 0.55;
  }

  // The metric climbs toward the oracle's value for this fold.
  const ceiling = plan.finalMetric + foldOffset;
  const approach = 1 - Math.exp(-3.4 * t);
  const valMetric = plan.nullValue + (ceiling - plan.nullValue) * approach + rng.normal(0, 0.02 * (1 - approach * 0.7));
  const trainMetric = plan.nullValue + (ceiling - plan.nullValue + 0.16) * (1 - Math.exp(-4.2 * t)) + rng.normal(0, 0.012);

  return {
    epoch,
    fold,
    trainLoss: Math.max(0.02, trainLoss),
    valLoss: Math.max(0.04, valLoss),
    trainMetric,
    valMetric,
    learningRate: 1e-3 * Math.pow(0.5, Math.floor(epoch / 12)),
  };
}

/** never show a confident number before it means anything. */
export const STABILITY_MIN_EPOCHS = 6;

function liveMetrics(epochs: EpochRecord[], plan: RunPlan): Metric[] {
  const recent = epochs.slice(-STABILITY_MIN_EPOCHS);
  if (epochs.length < STABILITY_MIN_EPOCHS) {
    return [
      {
        name: plan.metricName,
        value: NaN,
        ci95: [NaN, NaN],
        higherIsBetter: plan.higherIsBetter,
        nullValue: plan.nullValue,
      },
    ];
  }
  const values = recent.map((e) => e.valMetric);
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  const spread = Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, values.length - 1));
  // The interval narrows as folds accumulate. This is a running estimate, and it says so.
  const se = spread / Math.sqrt(values.length);
  return [
    {
      name: plan.metricName,
      value: m,
      ci95: [m - 1.96 * se, m + 1.96 * se],
      higherIsBetter: plan.higherIsBetter,
      nullValue: plan.nullValue,
    },
  ];
}
