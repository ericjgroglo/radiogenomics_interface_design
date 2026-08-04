/**
 * one step of the recipe stack.
 *
 * Collapsed by default with a working default and a one-line effective-params summary.
 * A step modified from default keeps a persistent `--accent` left border; a step set by an
 * Advisor suggestion gets a `--teaching` marker and a link back to the card that set it.
 *
 * That second marker matters more than it looks: it is what lets someone reading their own
 * experiment three weeks later tell which choices were theirs and which the system made
 * for them.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import type { StepId } from '@/lib/recipe';

export interface RecipeStepProps {
  id: StepId;
  index: number;
  label: string;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  modified: boolean;
  /** title of the suggestion that set this step, if any */
  setBySuggestion?: string | null;
  onOpenSuggestion?: () => void;
  issueCount?: { blocking: number; caution: number };
  /** scroll into view and flash when a footer remedy jumps here */
  focused?: boolean;
  children: ReactNode;
}

export function RecipeStep({
  id,
  index,
  label,
  summary,
  expanded,
  onToggle,
  modified,
  setBySuggestion,
  onOpenSuggestion,
  issueCount,
  focused,
  children,
}: RecipeStepProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focused]);

  const borderColor = setBySuggestion
    ? 'var(--teaching)'
    : modified
      ? 'var(--accent)'
      : 'transparent';

  return (
    <section
      ref={ref}
      id={`step-${id}`}
      className={cx(
        'panel transition-colors duration-fast ease-out',
        focused && 'ring-1 ring-[color:var(--accent)]',
      )}
      style={{ borderLeftWidth: 2, borderLeftColor: borderColor }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-3 h-[34px] text-left hover:bg-raised transition-colors duration-fast ease-out"
      >
        <span className="num text-micro text-tertiary w-[16px] shrink-0">{index}</span>
        <span className="text-base text-primary w-[168px] shrink-0">{label}</span>
        <span className="text-sec text-secondary truncate flex-1 num">{summary}</span>

        {setBySuggestion && (
          <span
            className="text-micro px-1 rounded-sm border whitespace-nowrap shrink-0"
            style={{ color: 'var(--teaching)', borderColor: 'var(--teaching)' }}
            title={`Set by the Advisor: ${setBySuggestion}`}
          >
            advisor
          </span>
        )}
        {issueCount && issueCount.blocking > 0 && (
          <span className="num text-micro shrink-0" style={{ color: 'var(--negative)' }}>
            {issueCount.blocking} blocking
          </span>
        )}
        {issueCount && issueCount.caution > 0 && issueCount.blocking === 0 && (
          <span className="num text-micro shrink-0" style={{ color: 'var(--caution)' }}>
            {issueCount.caution} caution
          </span>
        )}
        <span className="text-micro text-tertiary shrink-0" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-1 border-t border-subtle flex flex-col gap-3">
          {setBySuggestion && onOpenSuggestion && (
            <button
              type="button"
              onClick={onOpenSuggestion}
              className="self-start text-micro underline decoration-dotted underline-offset-2"
              style={{ color: 'var(--teaching)' }}
            >
              Set by: {setBySuggestion}, see the reasoning
            </button>
          )}
          {children}
        </div>
      )}
    </section>
  );
}
