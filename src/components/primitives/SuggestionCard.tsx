/**
 * the teaching surface.
 *
 * Title, expected payoff, a `--teaching` rationale paragraph in plain language, an
 * evidence row (what in the data triggered it), and Apply / Dismiss / Explain more.
 * Dismissing asks why, in one click, from a fixed list.
 *
 * The evidence row is not decoration. "A suggestion without evidence is a horoscope."
 * This component renders a visible defect when `evidence` is empty rather than hiding the
 * row, because a rule that fires without citing the user's data is a bug worth seeing.
 */
import { useState } from 'react';
import { cx } from '@/lib/cx';
import { DISMISS_REASONS } from '@/lib/advisor';
import type { DismissReason, Suggestion, SuggestionKind } from '@/types/domain';
import { GlossedText } from './TermGloss';

const KIND_META: Record<SuggestionKind, { label: string; color: string }> = {
  caution: { label: 'Caution', color: 'var(--caution)' },
  feasibility: { label: 'Screen first', color: 'var(--teaching)' },
  validation: { label: 'Validation', color: 'var(--accent)' },
  target: { label: 'Target', color: 'var(--accent)' },
  preprocessing: { label: 'Preprocessing', color: 'var(--accent)' },
  model: { label: 'Model', color: 'var(--accent)' },
};

const CONFIDENCE_LABEL: Record<Suggestion['confidence'], string> = {
  high: 'high confidence',
  medium: 'medium confidence',
  exploratory: 'exploratory',
};

export interface SuggestionCardProps {
  suggestion: Suggestion;
  onApply?: (s: Suggestion) => void;
  onDismiss?: (s: Suggestion, reason: DismissReason) => void;
  /** already applied. The card stays, showing what it did */
  applied?: boolean;
  compact?: boolean;
  className?: string;
}

export function SuggestionCard({
  suggestion,
  onApply,
  onDismiss,
  applied = false,
  compact = false,
  className,
}: SuggestionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const meta = KIND_META[suggestion.kind];

  return (
    <article
      className={cx(
        'panel flex flex-col gap-2 p-3 transition-colors duration-fast ease-out',
        applied && 'opacity-70',
        className,
      )}
      style={{ borderLeft: `2px solid ${meta.color}` }}
      aria-labelledby={`sg-${suggestion.id}`}
    >
      {/* header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="num text-micro uppercase tracking-wide" style={{ color: meta.color }}>
              {meta.label}
            </span>
            <span className="text-micro text-tertiary">{CONFIDENCE_LABEL[suggestion.confidence]}</span>
            {applied && <span className="text-micro text-positive">applied</span>}
          </div>
          <h3 id={`sg-${suggestion.id}`} className="text-base font-medium text-primary leading-snug">
            {suggestion.title}
          </h3>
        </div>
        <span className="num text-micro text-tertiary shrink-0 pt-0.5">#{suggestion.rank}</span>
      </div>

      {/* rationale, the curriculum, in --teaching */}
      <p className="text-sec leading-[1.6]" style={{ color: 'var(--teaching)' }}>
        <GlossedText text={suggestion.rationale} />
      </p>

      {/* evidence, what in *this* dataset triggered it */}
      <div className="flex flex-col gap-1 rounded bg-base/60 border border-subtle p-2">
        <span className="text-micro uppercase tracking-wide text-tertiary">From your data</span>
        {suggestion.evidence.length === 0 ? (
          <span className="text-sec text-negative">
            This rule fired without citing any evidence. That is a defect, not a suggestion.
          </span>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {suggestion.evidence.map((e, i) => (
              <li key={i} className="num text-micro text-secondary leading-snug">
                {e}
              </li>
            ))}
          </ul>
        )}
      </div>

      {!compact && (
        <p className="text-sec text-secondary leading-snug">
          <span className="text-tertiary">Expected payoff: </span>
          {suggestion.expectedPayoff}
        </p>
      )}

      {expanded && (
        <div
          className="rounded border p-2 text-sec leading-[1.6]"
          style={{ borderColor: 'var(--teaching)', color: 'var(--teaching)', background: 'rgba(163,113,247,0.06)' }}
        >
          <GlossedText text={suggestion.explainMore} />
        </div>
      )}

      {/* actions */}
      {!dismissing ? (
        <div className="flex items-center gap-1.5 pt-0.5">
          {onApply && !applied && (
            <button
              type="button"
              onClick={ () => onApply(suggestion)}
              className="h-[24px] px-2.5 rounded text-sec font-medium bg-accent text-base transition-opacity duration-fast ease-out hover:opacity-90"
              style={{ color: 'var(--bg-base)' }}
            >
              Apply
            </button>
          )}
          <button
            type="button"
            onClick={ () => setExpanded((v) => !v)}
            className="h-[24px] px-2 rounded text-sec border border-subtle text-secondary hover:border-strong hover:text-primary transition-colors duration-fast ease-out"
            aria-expanded={expanded}
          >
            {expanded ? 'Less' : 'Explain more'}
          </button>
          {onDismiss && !applied && (
            <button
              type="button"
              onClick={ () => setDismissing(true)}
              className="h-[24px] px-2 rounded text-sec text-tertiary hover:text-secondary transition-colors duration-fast ease-out ml-auto"
            >
              Dismiss
            </button>
          )}
        </div>
      ) : (
        /* one click, from a fixed list, */
        <div className="flex flex-col gap-1.5 pt-0.5">
          <span className="text-micro uppercase tracking-wide text-tertiary">Why dismiss?</span>
          <div className="flex flex-wrap gap-1">
            {DISMISS_REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={ () => {
                  onDismiss?.(suggestion, r.value);
                  setDismissing(false);
                }}
                className="h-[22px] px-2 rounded text-micro border border-subtle text-secondary hover:border-strong hover:text-primary transition-colors duration-fast ease-out"
              >
                {r.label}
              </button>
            ))}
            <button
              type="button"
              onClick={ () => setDismissing(false)}
              className="h-[22px] px-2 rounded text-micro text-tertiary hover:text-secondary"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
