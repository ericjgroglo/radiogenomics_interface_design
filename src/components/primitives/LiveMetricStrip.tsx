/**
 * metrics updating during training, with a sparkline of the last N epochs and a
 * "not yet stable" state for the first few epochs.
 *
 * "Never show a confident number before it means anything." The unstable state is not a
 * styling variant: the value is withheld entirely and replaced with an explanation of what
 * is being waited for. A reader glancing at this strip in the first ten seconds of a run
 * should not come away with a number in their head.
 */
import { cx } from '@/lib/cx';
import { STABILITY_MIN_EPOCHS } from '@/lib/training';
import type { EpochRecord, Metric } from '@/types/domain';
import { MetricValue } from './MetricValue';

export interface LiveMetricStripProps {
  metrics: Metric[];
  epochs: EpochRecord[];
  /** how many folds have finished. The interval is meaningless before a couple */
  completedFolds: number;
  totalFolds: number;
  sparklineWindow?: number;
  className?: string;
}

export function LiveMetricStrip({
  metrics,
  epochs,
  completedFolds,
  totalFolds,
  sparklineWindow = 40,
  className,
}: LiveMetricStripProps) {
  const unstable = epochs.length < STABILITY_MIN_EPOCHS;
  const provisional = !unstable && completedFolds < Math.min(2, totalFolds);

  return (
    <div className={cx('panel flex items-stretch divide-x divide-subtle', className)}>
      {metrics.map((m) => (
        <div key={m.name} className="flex-1 flex items-center justify-between gap-4 px-3 py-2 min-w-0">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-micro uppercase tracking-wide text-tertiary">{m.name}</span>
            {unstable ? (
              <div className="flex flex-col gap-0.5">
                <span className="text-md num text-tertiary">—</span>
                <span className="text-micro text-caution leading-snug">
                  not yet stable · {epochs.length}/{STABILITY_MIN_EPOCHS} epochs
                </span>
              </div>
            ) : (
              <>
                <MetricValue metric={m} size="md" showBar={false} />
                <span className={cx('text-micro leading-snug', provisional ? 'text-caution' : 'text-tertiary')}>
                  {provisional
                    ? `running estimate from fold ${completedFolds + 1} of ${totalFolds}. The interval will move`
                    : `across ${completedFolds} of ${totalFolds} completed folds`}
                </span>
              </>
            )}
          </div>
          <Sparkline epochs={epochs} window={sparklineWindow} />
        </div>
      ))}
    </div>
  );
}

function Sparkline({ epochs, window: win }: { epochs: EpochRecord[]; window: number }) {
  const recent = epochs.slice(-win);
  if (recent.length < 2) {
    return <div className="w-[96px] h-[30px] hatch-missing rounded-sm opacity-40 shrink-0" aria-hidden="true" />;
  }

  const values = recent.map((e) => e.valMetric);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const w = 96;
  const h = 30;

  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - lo) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  // Mark where folds change, so the sawtooth is legible as folds rather than instability.
  const foldBreaks: number[] = [];
  recent.forEach((e, i) => {
    if (i > 0 && e.fold !== recent[i - 1].fold) foldBreaks.push((i / (recent.length - 1)) * w);
  });

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 overflow-visible"
      role="img"
      aria-label={`Validation metric over the last ${recent.length} epochs`}
    >
      {foldBreaks.map((x, i) => (
        <line key={i} x1={x} y1={0} x2={x} y2={h} stroke="var(--border-subtle)" strokeWidth={1} />
      ))}
      <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />
      <circle
        cx={w}
        cy={h - ((values[values.length - 1] - lo) / span) * (h - 4) - 2}
        r={2}
        fill="var(--accent)"
      />
    </svg>
  );
}
