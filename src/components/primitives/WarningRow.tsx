/**
 * three severities, each with an optional inline remedy action.
 *
 * The remedy is the reason this is a component rather than a styled paragraph: a warning
 * a user cannot act on from where they are reading it will be ignored.
 */
import { cx } from '@/lib/cx';
import type { Warning, WarningSeverity } from '@/types/domain';
import { GlossedText } from './TermGloss';

const SEVERITY: Record<WarningSeverity, { color: string; bg: string; glyph: string; label: string }> = {
  info: { color: 'var(--text-secondary)', bg: 'rgba(154,164,178,0.07)', glyph: 'i', label: 'Note' },
  caution: { color: 'var(--caution)', bg: 'rgba(210,153,34,0.09)', glyph: '!', label: 'Caution' },
  blocking: { color: 'var(--negative)', bg: 'rgba(248,81,73,0.09)', glyph: '✕', label: 'Blocking' },
};

export interface WarningRowProps {
  warning: Warning;
  onRemedy?: (warning: Warning) => void;
  className?: string;
}

export function WarningRow({ warning, onRemedy, className }: WarningRowProps) {
  const meta = SEVERITY[warning.severity];

  return (
    <div
      className={cx('flex items-start gap-2.5 rounded border p-2.5', className)}
      style={{ borderColor: meta.color, background: meta.bg }}
      role={warning.severity === 'blocking' ? 'alert' : 'status'}
    >
      <span
        className="num text-micro w-[16px] h-[16px] shrink-0 mt-[1px] rounded-sm flex items-center justify-center border"
        style={{ color: meta.color, borderColor: meta.color }}
        aria-hidden="true"
      >
        {meta.glyph}
      </span>

      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="text-base font-medium leading-snug" style={{ color: meta.color }}>
          {warning.title}
        </span>
        <p className="text-sec leading-[1.55] text-secondary">
          <GlossedText text={warning.detail} />
        </p>
      </div>

      {warning.remedy && onRemedy && (
        <button
          type="button"
          onClick={ () => onRemedy(warning)}
          className="shrink-0 h-[24px] px-2.5 rounded text-sec border transition-colors duration-fast ease-out hover:bg-raised"
          style={{ borderColor: meta.color, color: meta.color }}
        >
          {warning.remedy.label}
        </button>
      )}
    </div>
  );
}

export function WarningList({
  warnings,
  onRemedy,
  className,
}: {
  warnings: Warning[];
  onRemedy?: (w: Warning) => void;
  className?: string;
}) {
  if (warnings.length === 0) return null;
  // Blocking first, a reader who stops after one line should have read the worst one.
  const order: WarningSeverity[] = ['blocking', 'caution', 'info'];
  const sorted = [...warnings].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {sorted.map((w) => (
        <WarningRow key={w.id} warning={w} onRemedy={onRemedy} />
      ))}
    </div>
  );
}
