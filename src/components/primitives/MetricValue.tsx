/**
 * value + CI, tabular numerals, subtle bar showing CI width.
 *
 * Rendering a metric without a confidence interval is the easiest way to mislead a reader, so
 * the interval is not a prop you can omit. It is required by the type, and when it is
 * absent or non-finite the component renders an explicit "no interval" state rather than
 * a bare number. There is no prop that hides it.
 */
import { useId } from 'react';
import { cx } from '@/lib/cx';
import { MISSING, num } from '@/lib/format';
import type { Metric } from '@/types/domain';

export interface MetricValueProps {
  metric: Metric;
  size?: 'sm' | 'md' | 'lg';
  /** show the label above the value */
  showName?: boolean;
  /** draw the CI-width bar; off in dense table cells where the column is too narrow */
  showBar?: boolean;
  /** the axis the bar is drawn against; defaults to a sensible range around the null */
  domain?: [number, number];
  decimals?: number;
  className?: string;
  /** flags the value as not yet trustworthy, used by the live view */
  unstable?: boolean;
}

const SIZES = {
  sm: { value: 'text-base', ci: 'text-micro', name: 'text-micro' },
  md: { value: 'text-md', ci: 'text-sec', name: 'text-sec' },
  lg: { value: 'text-xl', ci: 'text-sec', name: 'text-sec' },
};

function defaultDomain(metric: Metric): [number, number] {
  const nullValue = metric.nullValue ?? 0;
  if (nullValue === 0.5) return [0.4, 1]; // AUC / c-index
  // The interval is required by the type, but data arriving from a real backend can
  // violate that. Falling over is not an acceptable way to notice.
  const lower = Number.isFinite(metric.ci95?.[0]) ? metric.ci95[0] : metric.value;
  const upper = Number.isFinite(metric.ci95?.[1]) ? metric.ci95[1] : metric.value;
  const value = Number.isFinite(metric.value) ? metric.value : nullValue;
  const lo = Math.min(nullValue, lower, value);
  const hi = Math.max(upper, value, nullValue + 0.5);
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

export function MetricValue({
  metric,
  size = 'md',
  showName = false,
  showBar = true,
  domain,
  decimals = 2,
  className,
  unstable = false,
}: MetricValueProps) {
  const id = useId();
  const s = SIZES[size];
  const hasInterval =
    Array.isArray(metric.ci95) && Number.isFinite(metric.ci95?.[0]) && Number.isFinite(metric.ci95?.[1]);
  const hasValue = Number.isFinite(metric.value);
  const nullValue = metric.nullValue ?? 0;

  const [d0, d1] = domain ?? defaultDomain(metric);
  const span = d1 - d0 || 1;
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - d0) / span) * 100));

  // Does the interval include the value that means "no skill"? That is the single most
  // important thing a reader can know about a metric, so it changes the color.
  const includesNull = hasInterval && metric.ci95[0] <= nullValue && nullValue <= metric.ci95[1];

  const ciText = hasInterval
    ? `[${num(metric.ci95[0], decimals)}–${num(metric.ci95[1], decimals)}]`
    : 'no interval, not enough data';

  return (
    <div className={cx('inline-flex flex-col gap-[2px] align-top', className)}>
      {showName && (
        <span className={cx(s.name, 'text-tertiary uppercase tracking-wide')}>{metric.name}</span>
      )}
      <div className="flex items-baseline gap-1.5">
        <span
          className={cx(
            'num font-medium tabular-nums',
            s.value,
            unstable ? 'text-tertiary' : includesNull ? 'text-caution' : 'text-primary',
          )}
          aria-describedby={id}
        >
          {unstable ? MISSING : hasValue ? num(metric.value, decimals) : MISSING}
        </span>
        <span
          id={id}
          className={cx('num', s.ci, hasInterval ? 'text-tertiary' : 'text-caution')}
        >
          {unstable ? 'stabilizing…' : ciText}
        </span>
      </div>

      {showBar && hasInterval && hasValue && !unstable && (
        <div className="relative h-[5px] w-full min-w-[64px] mt-[1px]" aria-hidden="true">
          <div className="absolute inset-x-0 top-[2px] h-[1px] bg-subtle" />
          {/* the no-skill line, so "is this better than nothing" is visible not computed */}
          <div
            className="absolute top-0 h-[5px] w-[1px] bg-strong"
            style={{ left: `${pct(nullValue)}%` }}
          />
          <div
            className={cx('absolute top-[1px] h-[3px] rounded-sm', includesNull ? 'bg-caution' : 'bg-accent')}
            style={{
              left: `${pct(metric.ci95[0])}%`,
              width: `${Math.max(1.5, pct(metric.ci95[1]) - pct(metric.ci95[0]))}%`,
              opacity: 0.45,
            }}
          />
          <div
            className={cx('absolute top-0 h-[5px] w-[2px]', includesNull ? 'bg-caution' : 'bg-accent')}
            style={{ left: `${pct(metric.value)}%` }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * A metric in a table cell: right-aligned, decimal-aligned, interval underneath.
 * "Metric columns align on the decimal."
 */
export function MetricCell({ metric, decimals = 2 }: { metric: Metric; decimals?: number }) {
  const hasInterval =
    Array.isArray(metric.ci95) && Number.isFinite(metric.ci95?.[0]) && Number.isFinite(metric.ci95?.[1]);
  const nullValue = metric.nullValue ?? 0;
  const includesNull = hasInterval && metric.ci95[0] <= nullValue && nullValue <= metric.ci95[1];
  const id = useId();

  return (
    <div className="flex flex-col items-end leading-tight">
      <span
        className={cx('num text-base tabular-nums', includesNull ? 'text-caution' : 'text-primary')}
        aria-describedby={id}
      >
        {num(metric.value, decimals)}
      </span>
      <span id={id} className={cx('num text-micro', hasInterval ? 'text-tertiary' : 'text-caution')}>
        {hasInterval ? `[${num(metric.ci95[0], decimals)}–${num(metric.ci95[1], decimals)}]` : 'no CI'}
      </span>
    </div>
  );
}
