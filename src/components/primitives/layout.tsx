/**
 * Page-level structure.
 *
 * Every screen was previously assembling its own header out of raw divs, which is why the
 * spacing drifted between them. These four components are the whole vocabulary: a page
 * frame, a page header, a titled section, and a labelled cluster of figures.
 *
 * The grouping rule they exist to enforce: a reader should be able to tell what a number is
 * *for* from where it sits, before reading its label. So figures are clustered by the
 * question they answer, not by which object they happened to come from.
 */
import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';

// ---------------------------------------------------------------- page frame

export function Page({
  children,
  width = 'normal',
  className,
}: {
  children: ReactNode;
  /** narrow reads better for long prose; wide is for dense tables */
  width?: 'normal' | 'wide' | 'full';
  className?: string;
}) {
  const max = width === 'full' ? 'none' : width === 'wide' ? '1520px' : '1240px';
  return (
    <div className={cx('px-6 py-5 flex flex-col gap-5', className)} style={{ maxWidth: max }}>
      {children}
    </div>
  );
}

/**
 * The band at the top of every screen: where am I, what is this for, what can I do here.
 * `step` renders the workflow position so the page agrees with the rail.
 */
export function PageHeader({
  step,
  title,
  lede,
  actions,
  meta,
}: {
  step?: { n: number; of: number };
  title: string;
  lede?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-8">
        <div className="flex flex-col gap-1.5 min-w-0">
          {step && (
            <span className="num text-micro uppercase tracking-[0.12em] text-tertiary">
              Step {step.n} of {step.of}
            </span>
          )}
          <h1 className="text-xl text-primary leading-tight">{title}</h1>
          {lede && (
            <p className="text-base text-secondary leading-relaxed max-w-[74ch]">{lede}</p>
          )}
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0 pt-1">{actions}</div>}
      </div>
      {meta && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-tertiary">
          {meta}
        </div>
      )}
    </header>
  );
}

// ---------------------------------------------------------------- section

/**
 * A titled region of a page. `caption` carries the one line that says how to read what
 * follows, which is otherwise the first thing to get cut and the first thing a newcomer
 * needs.
 */
export function Section({
  title,
  caption,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  caption?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('flex flex-col gap-2.5 min-w-0', className)}>
      <div className="flex items-end justify-between gap-4 border-b border-subtle pb-1.5">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="text-sec uppercase tracking-[0.1em] text-secondary">{title}</h2>
          {caption && <p className="text-sec text-tertiary leading-snug max-w-[80ch]">{caption}</p>}
        </div>
        {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- figure clusters

/**
 * A labelled cluster of related figures. The label states the question the group answers,
 * so the numbers inside it do not each have to re-explain their own relevance.
 */
export function StatGroup({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('well flex flex-col gap-2.5 p-3', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-micro uppercase tracking-[0.1em] text-tertiary">{label}</span>
        {hint && <span className="text-micro text-tertiary">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** One figure inside a StatGroup. Value first, label under it, at a readable size. */
export function Figure({
  value,
  label,
  sub,
  tone = 'default',
  title,
}: {
  value: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  tone?: 'default' | 'caution' | 'positive' | 'negative' | 'muted';
  title?: string;
}) {
  const color =
    tone === 'caution'
      ? 'var(--caution)'
      : tone === 'positive'
        ? 'var(--positive)'
        : tone === 'negative'
          ? 'var(--negative)'
          : tone === 'muted'
            ? 'var(--text-tertiary)'
            : 'var(--text-primary)';
  return (
    <div className="flex flex-col gap-0.5 min-w-0" title={title}>
      <span className="num text-lg leading-none tabular-nums truncate" style={{ color }}>
        {value}
      </span>
      <span className="text-micro text-tertiary leading-snug">{label}</span>
      {sub && <span className="text-micro leading-snug" style={{ color }}>{sub}</span>}
    </div>
  );
}

/** Even columns for a row of figures. */
export function FigureRow({ cols = 4, children }: { cols?: number; children: ReactNode }) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {children}
    </div>
  );
}

/**
 * The single most important number on a screen, given the space that implies.
 * Everything else on the page is support for this.
 */
export function Headline({
  eyebrow,
  children,
  note,
  tone,
}: {
  eyebrow?: ReactNode;
  children: ReactNode;
  note?: ReactNode;
  tone?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {eyebrow && (
        <span className="text-micro uppercase tracking-[0.1em]" style={{ color: tone ?? 'var(--text-tertiary)' }}>
          {eyebrow}
        </span>
      )}
      {children}
      {note && <p className="text-sec text-tertiary leading-snug max-w-[70ch]">{note}</p>}
    </div>
  );
}

/** A labelled key/value line, for recipe and provenance readouts. */
export function DefRow({ term, children }: { term: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 text-sec">
      <span className="text-tertiary w-[132px] shrink-0">{term}</span>
      <span className="text-secondary min-w-0 num">{children}</span>
    </div>
  );
}
