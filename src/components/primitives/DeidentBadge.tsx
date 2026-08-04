/**
 * cleared / pending / failed / quarantined, with a popover listing the specific
 * checks. The failure state is `--negative` and non-dismissible.
 *
 * "Non-dismissible" is load-bearing: there is no close affordance, no `onDismiss`, and the
 * popover for a failed report cannot be suppressed by a prop. lists a privacy check the
 * user can click past as a way this product fails.
 */
import { cx } from '@/lib/cx';
import { CHECK_DESCRIPTIONS } from '@/lib/deident';
import { shortDate } from '@/lib/format';
import type { DeidentCheck, DeidentReport, DeidentStatus } from '@/types/domain';
import { Popover } from './Popover';

const STATUS: Record<DeidentStatus, { label: string; color: string; bg: string; glyph: string }> = {
  cleared: { label: 'Cleared', color: 'var(--positive)', bg: 'rgba(63,185,80,0.10)', glyph: '✓' },
  pending: { label: 'Pending', color: 'var(--text-secondary)', bg: 'rgba(154,164,178,0.10)', glyph: '•' },
  quarantined: { label: 'Quarantined', color: 'var(--caution)', bg: 'rgba(210,153,34,0.12)', glyph: '⏸' },
  failed: { label: 'Failed', color: 'var(--negative)', bg: 'rgba(248,81,73,0.12)', glyph: '✕' },
};

const RESULT_COLOR: Record<DeidentCheck['result'], string> = {
  pass: 'var(--positive)',
  fail: 'var(--negative)',
  manual_review: 'var(--caution)',
  not_applicable: 'var(--text-tertiary)',
};

const RESULT_LABEL: Record<DeidentCheck['result'], string> = {
  pass: 'pass',
  fail: 'FAIL',
  manual_review: 'review',
  not_applicable: 'n/a',
};

export interface DeidentBadgeProps {
  report?: DeidentReport;
  status?: DeidentStatus;
  size?: 'sm' | 'md';
  className?: string;
}

export function DeidentBadge({ report, status, size = 'md', className }: DeidentBadgeProps) {
  const effective = report?.status ?? status ?? 'pending';
  const meta = STATUS[effective];

  const badge = (extra?: Record<string, unknown>) => (
    <span
      {...extra}
      className={cx(
        'inline-flex items-center gap-1 rounded border align-middle whitespace-nowrap',
        size === 'sm' ? 'h-[18px] px-1.5 text-micro' : 'h-[22px] px-2 text-sec',
        className,
      )}
      style={{ color: meta.color, borderColor: meta.color, background: meta.bg }}
    >
      <span aria-hidden="true">{meta.glyph}</span>
      {meta.label}
    </span>
  );

  if (!report) return badge();

  const failing = report.checks.filter((c) => c.result === 'fail');
  const review = report.checks.filter((c) => c.result === 'manual_review');

  return (
    <Popover
      width={400}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cx(
            'inline-flex items-center gap-1 rounded border align-middle whitespace-nowrap',
            'transition-colors duration-fast ease-out hover:brightness-125',
            size === 'sm' ? 'h-[18px] px-1.5 text-micro' : 'h-[22px] px-2 text-sec',
            className,
          )}
          style={{ color: meta.color, borderColor: meta.color, background: meta.bg }}
        >
          <span aria-hidden="true">{meta.glyph}</span>
          {meta.label}
          {(failing.length > 0 || review.length > 0) && (
            <span className="num opacity-80">{failing.length + review.length}</span>
          )}
        </button>
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-base font-medium text-primary">De-identification</span>
          <span className="num text-micro text-tertiary">{report.studyId}</span>
        </div>

        {effective === 'failed' && (
          <p className="text-sec leading-relaxed" style={{ color: 'var(--negative)' }}>
            This file contains identifiable information and cannot be added to a dataset. Attestation
            will not clear it. The identifiers have to be removed from the file itself.
          </p>
        )}

        <ul className="flex flex-col gap-1.5">
          {report.checks.map((c) => (
            <li key={c.id} className="flex flex-col gap-0.5">
              <div className="flex items-baseline gap-2">
                <span
                  className="num text-micro uppercase w-[46px] shrink-0"
                  style={{ color: RESULT_COLOR[c.result] }}
                >
                  {RESULT_LABEL[c.result]}
                </span>
                <span className="text-sec text-primary">{c.label}</span>
              </div>
              <p className="text-micro leading-snug text-tertiary pl-[54px]">
                {c.result === 'pass' ? CHECK_DESCRIPTIONS[c.id] : c.detail}
              </p>
              {c.evidence.length > 0 && (
                <ul className="pl-[54px] flex flex-col gap-0.5 mt-0.5">
                  {c.evidence.map((e, i) => (
                    <li key={i} className="num text-micro text-secondary break-words">
                      {e}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>

        {report.clearedBy && (
          <p className="text-micro text-tertiary border-t border-subtle pt-1.5">
            Cleared by {report.clearedBy}
            {report.clearedAt ? ` on ${shortDate(report.clearedAt)}` : ''}.
          </p>
        )}
      </div>
    </Popover>
  );
}
