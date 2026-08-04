/**
 * virtualized, sortable, with effect size + CI + q-value columns, module membership
 * chips, and a search box accepting symbol or Ensembl ID.
 *
 * Virtualized by hand: the ranking can be hundreds of rows and this table sits inside a
 * results tab that must stay responsive. Windowing over a fixed row height is enough here
 * and avoids a dependency for a single table.
 */
import { useMemo, useRef, useState } from 'react';
import { cx } from '@/lib/cx';
import { num, pValue } from '@/lib/format';
import { moduleLabel } from '@/lib/workspace-data';
import type { GeneRanking } from '@/types/domain';
import { TermGloss } from './TermGloss';

const ROW_HEIGHT = 26;
const OVERSCAN = 8;

type SortKey = 'score' | 'fdrQ' | 'geneSymbol';

export interface GeneRankTableProps {
  rankings: GeneRanking[];
  height?: number;
  /** highlights genes belonging to this module */
  highlightModuleId?: string | null;
  onSelectGene?: (gene: GeneRanking) => void;
  className?: string;
}

export function GeneRankTable({
  rankings,
  height = 380,
  highlightModuleId,
  onSelectGene,
  className,
}: GeneRankTableProps) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [ascending, setAscending] = useState(false);
  const [significantOnly, setSignificantOnly] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = rankings;
    if (q) {
      out = out.filter(
        (r) =>
          r.geneSymbol.toLowerCase().includes(q) ||
          r.geneId.toLowerCase().includes(q) ||
          r.moduleMemberships.some((m) => m.toLowerCase().includes(q)),
      );
    }
    if (significantOnly) out = out.filter((r) => r.fdrQ < 0.05);

    const sorted = [...out].sort((a, b) => {
      if (sortKey === 'geneSymbol') return a.geneSymbol.localeCompare(b.geneSymbol);
      if (sortKey === 'fdrQ') return a.fdrQ - b.fdrQ;
      return Math.abs(b.score) - Math.abs(a.score);
    });
    return ascending ? sorted.reverse() : sorted;
  }, [rankings, query, sortKey, ascending, significantOnly]);

  const total = rows.length;
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2;
  const window = rows.slice(first, first + visibleCount);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAscending((v) => !v);
    else {
      setSortKey(key);
      setAscending(key === 'fdrQ' || key === 'geneSymbol');
    }
  };

  const maxAbs = useMemo(() => Math.max(0.05, ...rankings.map((r) => Math.abs(r.score))), [rankings]);

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search symbol, Ensembl ID or module"
          aria-label="Search genes"
          className="h-[26px] w-[280px] rounded border border-subtle bg-raised px-2 text-sec text-primary placeholder:text-tertiary hover:border-strong focus:border-accent transition-colors duration-fast ease-out"
        />
        <label className="flex items-center gap-1.5 text-sec text-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={significantOnly}
            onChange={(e) => setSignificantOnly(e.target.checked)}
            className="accent-[color:var(--accent)]"
          />
          <TermGloss term="q_value">q</TermGloss> &lt; 0.05 only
        </label>
        <span className="num text-micro text-tertiary ml-auto">
          {total.toLocaleString()} of {rankings.length.toLocaleString()} genes
        </span>
      </div>

      <div className="panel overflow-hidden">
        {/* header */}
        <div
          className="grid items-center border-b border-subtle text-micro uppercase tracking-wide text-tertiary"
          style={{ gridTemplateColumns: '130px 1fr 96px 120px 76px 1fr', height: 26 }}
        >
          <HeaderCell label="Gene" onClick={ () => toggleSort('geneSymbol')} active={sortKey === 'geneSymbol'} ascending={ascending} className="pl-2.5" />
          <div className="px-2 flex items-center">
            <TermGloss term="effect_size">effect</TermGloss>
          </div>
          <HeaderCell label="score" onClick={ () => toggleSort('score')} active={sortKey === 'score'} ascending={ascending} align="right" />
          <div className="px-2 text-right flex items-center justify-end">
            <TermGloss term="confidence_interval">95% CI</TermGloss>
          </div>
          <HeaderCell label="q" onClick={ () => toggleSort('fdrQ')} active={sortKey === 'fdrQ'} ascending={ascending} align="right" />
          <div className="px-2">modules</div>
        </div>

        {/* virtualized body */}
        <div
          ref={viewport}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          style={{ height }}
          className="overflow-y-auto relative"
          role="grid"
          aria-rowcount={total}
        >
          {total === 0 ? (
            <div className="flex items-center justify-center h-full text-sec text-tertiary">
              No genes match “{query}”.
            </div>
          ) : (
            <div style={{ height: total * ROW_HEIGHT, position: 'relative' }}>
              <div style={{ transform: `translateY(${first * ROW_HEIGHT}px)` }}>
                {window.map((r, i) => {
                  const inModule = highlightModuleId ? r.moduleMemberships.includes(highlightModuleId) : false;
                  const significant = r.fdrQ < 0.05;
                  return (
                    <div
                      key={r.geneId}
                      role="row"
                      aria-rowindex={first + i + 1}
                      onClick={ () => onSelectGene?.(r)}
                      className={cx(
                        'grid items-center border-b border-subtle/60 last:border-0',
                        onSelectGene && 'cursor-pointer hover:bg-raised',
                        inModule && 'bg-accent/[0.06]',
                      )}
                      style={{ gridTemplateColumns: '130px 1fr 96px 120px 76px 1fr', height: ROW_HEIGHT }}
                    >
                      <div className="pl-2.5 pr-1 truncate">
                        <span className="num text-base text-primary">{r.geneSymbol}</span>
                      </div>

                      {/* effect bar, centered on zero so direction is visible at a glance */}
                      <div className="px-2">
                        <EffectBar value={r.score} max={maxAbs} muted={!significant} />
                      </div>

                      <div className="px-2 text-right num text-base tabular-nums text-primary">
                        {num(r.score, 3)}
                      </div>
                      <div className="px-2 text-right num text-micro text-tertiary tabular-nums">
                        [{num(r.ci95[0], 2)}–{num(r.ci95[1], 2)}]
                      </div>
                      <div
                        className={cx(
                          'px-2 text-right num text-micro tabular-nums',
                          significant ? 'text-primary' : 'text-tertiary',
                        )}
                      >
                        {pValue(r.fdrQ)}
                      </div>
                      <div className="px-2 flex gap-1 overflow-hidden">
                        {r.moduleMemberships.length === 0 ? (
                          <span className="text-micro text-tertiary">—</span>
                        ) : (
                          r.moduleMemberships.slice(0, 2).map((m) => (
                            <span
                              key={m}
                              title={moduleLabel(m)}
                              className="text-micro px-1 rounded-sm border border-subtle text-secondary whitespace-nowrap truncate max-w-[150px]"
                            >
                              {moduleLabel(m).replace(' (Hallmark)', '')}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HeaderCell({
  label,
  onClick,
  active,
  ascending,
  align = 'left',
  className,
}: {
  label: string;
  onClick: () => void;
  active: boolean;
  ascending: boolean;
  align?: 'left' | 'right';
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'px-2 h-full flex items-center gap-1 hover:text-secondary transition-colors duration-fast ease-out',
        align === 'right' && 'justify-end',
        active && 'text-primary',
        className,
      )}
      aria-sort={active ? (ascending ? 'ascending' : 'descending') : 'none'}
    >
      {label}
      {active && <span aria-hidden="true">{ascending ? '▲' : '▼'}</span>}
    </button>
  );
}

function EffectBar({ value, max, muted }: { value: number; max: number; muted: boolean }) {
  const half = 50;
  const width = Math.min(half, (Math.abs(value) / max) * half);
  const positive = value >= 0;
  return (
    <div className="relative h-[8px] w-full" aria-hidden="true">
      <div className="absolute inset-y-0 left-1/2 w-[1px] bg-strong" />
      <div
        className={cx('absolute top-[1px] h-[6px] rounded-sm', muted ? 'opacity-30' : 'opacity-90')}
        style={{
          left: positive ? '50%' : `${50 - width}%`,
          width: `${width}%`,
          background: positive ? 'var(--accent)' : 'var(--modality-pet)',
        }}
      />
    </div>
  );
}
