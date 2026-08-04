/**
 * multi-phase progress bar (preprocess → extract → train → validate → test) with
 * per-phase fill, current-phase label, ETA, and a fold/epoch counter.
 *
 * "Must remain legible at 200px wide for embedding in list rows", hence the `compact`
 * mode, which drops the phase labels but keeps the segmented fill, so a reader scanning a
 * list can still see *which* phase a run is in from the bar alone.
 */
import { cx } from '@/lib/cx';
import { duration } from '@/lib/format';
import type { TrainingPhase, TrainingTelemetry } from '@/types/domain';

const PHASES: { id: Exclude<TrainingPhase, 'done'>; label: string; short: string; weight: number }[] = [
  { id: 'preprocessing', label: 'Preprocess', short: 'Pre', weight: 1 },
  { id: 'feature_extraction', label: 'Extract', short: 'Ext', weight: 1.2 },
  { id: 'training', label: 'Train', short: 'Trn', weight: 4 },
  { id: 'validating', label: 'Validate', short: 'Val', weight: 1.2 },
  { id: 'testing', label: 'Test', short: 'Tst', weight: 0.8 },
];

const TOTAL_WEIGHT = PHASES.reduce((s, p) => s + p.weight, 0);

export interface PhaseProgressProps {
  telemetry: TrainingTelemetry | null;
  compact?: boolean;
  className?: string;
}

export function PhaseProgress({ telemetry, compact = false, className }: PhaseProgressProps) {
  const phase = telemetry?.phase ?? 'preprocessing';
  const done = phase === 'done';
  const currentIndex = done ? PHASES.length : PHASES.findIndex((p) => p.id === phase);

  return (
    <div className={cx('flex flex-col gap-1 w-full', className)}>
      <div
        className={cx('flex w-full gap-[2px]', compact ? 'h-[6px]' : 'h-[10px]')}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((telemetry?.overallProgress ?? 0) * 100)}
        aria-label={`Run progress: ${phase}`}
      >
        {PHASES.map((p, i) => {
          const state = done || i < currentIndex ? 'complete' : i === currentIndex ? 'active' : 'pending';
          const fill = state === 'complete' ? 1 : state === 'active' ? (telemetry?.phaseProgress ?? 0) : 0;
          return (
            <div
              key={p.id}
              className="relative overflow-hidden rounded-sm bg-subtle"
              style={{ flexGrow: p.weight / TOTAL_WEIGHT }}
              title={`${p.label}${state === 'active' ? `, ${Math.round(fill * 100)}%` : ''}`}
            >
              <div
                className={cx(
                  'absolute inset-y-0 left-0 transition-[width] duration-300 ease-out',
                  state === 'complete' ? 'bg-accent/55' : 'bg-accent',
                )}
                style={{ width: `${fill * 100}%` }}
              />
            </div>
          );
        })}
      </div>

      {!compact && (
        <div className="flex items-center justify-between gap-3 text-micro">
          <div className="flex items-center gap-3">
            {PHASES.map((p, i) => {
              const state = done || i < currentIndex ? 'complete' : i === currentIndex ? 'active' : 'pending';
              return (
                <span
                  key={p.id}
                  className={cx(
                    state === 'active' ? 'text-primary font-medium' : state === 'complete' ? 'text-secondary' : 'text-tertiary',
                  )}
                >
                  {p.label}
                </span>
              );
            })}
          </div>
          <PhaseCounters telemetry={telemetry} />
        </div>
      )}

      {compact && telemetry && (
        <div className="flex items-center justify-between text-micro text-tertiary">
          <span>{done ? 'complete' : (PHASES[currentIndex]?.short ?? '')}</span>
          <PhaseCounters telemetry={telemetry} terse />
        </div>
      )}
    </div>
  );
}

function PhaseCounters({ telemetry, terse = false }: { telemetry: TrainingTelemetry | null; terse?: boolean }) {
  if (!telemetry) return <span className="text-tertiary">—</span>;
  const { currentFold, totalFolds, currentEpoch, totalEpochs, etaSeconds, phase } = telemetry;

  if (phase === 'done') {
    return <span className="num text-positive">done</span>;
  }

  return (
    <span className="num text-tertiary flex items-center gap-2">
      {currentFold > 0 && (
        <span>
          {terse ? 'f' : 'fold '}
          {currentFold}/{totalFolds}
        </span>
      )}
      {phase === 'training' && currentEpoch > 0 && (
        <span>
          {terse ? 'e' : 'epoch '}
          {currentEpoch}/{totalEpochs}
        </span>
      )}
      {etaSeconds !== null && etaSeconds > 0 && <span>{duration(etaSeconds)} left</span>}
    </span>
  );
}
