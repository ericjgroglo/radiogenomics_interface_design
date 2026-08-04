/**
 * comparable / caveated / incomparable, with the specific differences listed.
 *
 * The incomparable state is the most important thing this component does, and what makes it land is that the refusal is specific: it names which fields differ and what each one
 * would do to the comparison, rather than saying "these cannot be compared" and stopping.
 */
import { cx } from '@/lib/cx';
import { VERDICT_COPY } from '@/lib/comparability';
import type { ComparabilityReport, ComparabilityVerdict } from '@/types/domain';
import { Popover } from './Popover';

const VERDICT: Record<ComparabilityVerdict, { color: string; bg: string; glyph: string }> = {
  comparable: { color: 'var(--positive)', bg: 'rgba(63,185,80,0.10)', glyph: '=' },
  caveated: { color: 'var(--caution)', bg: 'rgba(210,153,34,0.12)', glyph: '≈' },
  incomparable: { color: 'var(--negative)', bg: 'rgba(248,81,73,0.12)', glyph: '≠' },
};

export interface ComparabilityBadgeProps {
  report: ComparabilityReport;
  size?: 'sm' | 'md';
  className?: string;
}

export function ComparabilityBadge({ report, size = 'md', className }: ComparabilityBadgeProps) {
  const meta = VERDICT[report.verdict];
  const copy = VERDICT_COPY[report.verdict];

  return (
    <Popover
      width={430}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cx(
            'inline-flex items-center gap-1.5 rounded border align-middle whitespace-nowrap',
            'transition-colors duration-fast ease-out hover:brightness-125',
            size === 'sm' ? 'h-[20px] px-2 text-micro' : 'h-[24px] px-2.5 text-sec',
            className,
          )}
          style={{ color: meta.color, borderColor: meta.color, background: meta.bg }}
        >
          <span className="num" aria-hidden="true">
            {meta.glyph}
          </span>
          {copy.label}
          {report.differences.length > 0 && (
            <span className="num opacity-75">{report.differences.length}</span>
          )}
        </button>
      )}
    >
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium" style={{ color: meta.color }}>
          {copy.label}
        </span>
        <p className="text-sec leading-[1.55] text-secondary">{report.explanation}</p>

        {report.differences.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-subtle pt-2">
            <span className="text-micro uppercase tracking-wide text-tertiary">Differences</span>
            {report.differences.map((d) => (
              <div key={d.field} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-sec text-primary">{d.label}</span>
                  {d.fatal && (
                    <span className="text-micro num" style={{ color: 'var(--negative)' }}>
                      blocks comparison
                    </span>
                  )}
                </div>
                <ul className="flex flex-col gap-0.5 pl-2">
                  {d.values.map((v, i) => (
                    <li key={i} className="num text-micro text-secondary">
                      <span className="text-tertiary">{String.fromCharCode(65 + i)}</span> {v}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </Popover>
  );
}
