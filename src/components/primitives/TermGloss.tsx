/**
 * inline dotted-underline wrapper showing a two-sentence definition on hover/focus.
 *
 * Rendered in `--teaching`, which reserves for "the system explaining itself". A user
 * should be able to learn the convention without being told: purple dotted underline means
 * there is an explanation waiting.
 */
import { GLOSSARY } from '@/domain/glossary';
import { cx } from '@/lib/cx';
import { Popover } from './Popover';

export interface TermGlossProps {
  /** key into the glossary */
  term: keyof typeof GLOSSARY | string;
  /** override the displayed text; defaults to the glossary's canonical term */
  children?: React.ReactNode;
  className?: string;
}

export function TermGloss({ term, children, className }: TermGlossProps) {
  const entry = GLOSSARY[term];

  if (!entry) {
    // A missing definition is a content bug, not a runtime one. Render the text plainly
    // rather than a broken affordance, and make it obvious in development.
    if (import.meta.env?.DEV) {
      console.warn(`TermGloss: no glossary entry for "${term}". Add it to src/domain/glossary.ts.`);
    }
    return <span className={className}>{children ?? term}</span>;
  }

  return (
    <Popover
      width={330}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cx(
            'inline text-left underline decoration-dotted decoration-from-font underline-offset-[3px]',
            'text-teaching decoration-teaching/70 hover:decoration-teaching',
            'transition-colors duration-fast ease-out cursor-help',
            className,
          )}
        >
          {children ?? entry.term}
        </button>
      )}
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-base font-medium text-primary">{entry.term}</span>
        <p className="text-sec leading-[1.55] text-secondary">{entry.definition}</p>
      </div>
    </Popover>
  );
}

/**
 * Renders a string with `{{term}}` markers replaced by glossed terms, so Advisor rationale
 * and other long-form copy can carry definitions without the rule files importing JSX.
 *
 * `{{leave_site_out}}` uses the canonical wording; `{{fdr|false discovery rate}}` overrides it.
 */
export function GlossedText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        const match = /^\{\{([^}|]+)(?:\|([^}]+))?\}\}$/.exec(part);
        if (!match) return <span key={i}>{part}</span>;
        const [, key, label] = match;
        return (
          <TermGloss key={i} term={key.trim()}>
            {label?.trim() ?? GLOSSARY[key.trim()]?.term ?? key.trim()}
          </TermGloss>
        );
      })}
    </span>
  );
}
