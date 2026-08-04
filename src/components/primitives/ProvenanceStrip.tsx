/**
 * truncated hashes, copy-on-click, lineage drawer.
 *
 * Provenance is what makes a result re-runnable by someone else. The strip is deliberately
 * quiet, tertiary, monospace, no chrome, until you need it, at which point the lineage
 * drawer shows the whole fork chain back to the original.
 */
import { useState } from 'react';
import { cx } from '@/lib/cx';
import { shortDate, truncateHash } from '@/lib/format';
import type { Experiment, Provenance } from '@/types/domain';

export interface ProvenanceStripProps {
  provenance: Provenance;
  /** used to render the lineage drawer with names rather than bare ids */
  lineageExperiments?: Experiment[];
  onOpenExperiment?: (id: string) => void;
  className?: string;
}

export function ProvenanceStrip({
  provenance,
  lineageExperiments = [],
  onOpenExperiment,
  className,
}: ProvenanceStripProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-tertiary">
        <HashChip label="dataset" value={provenance.datasetHash} />
        <HashChip label="recipe" value={provenance.recipeHash} />
        <span className="num">{provenance.codeVersion}</span>
        <span>
          {provenance.createdBy} · {shortDate(provenance.createdAt)}
        </span>
        {provenance.lineage.length > 0 && (
          <button
            type="button"
            onClick={ () => setDrawerOpen((v) => !v)}
            className="underline decoration-dotted underline-offset-2 hover:text-secondary transition-colors duration-fast ease-out"
            aria-expanded={drawerOpen}
          >
            forked from {provenance.lineage.length} earlier run
            {provenance.lineage.length === 1 ? '' : 's'}
          </button>
        )}
      </div>

      {drawerOpen && provenance.lineage.length > 0 && (
        <ol className="flex flex-col gap-1 border-l border-subtle pl-3 ml-1 mt-0.5">
          {provenance.lineage.map((id, i) => {
            const exp = lineageExperiments.find((e) => e.id === id);
            return (
              <li key={id} className="flex items-baseline gap-2 text-micro">
                <span className="num text-tertiary">{i + 1}.</span>
                {onOpenExperiment ? (
                  <button
                    type="button"
                    onClick={ () => onOpenExperiment(id)}
                    className="text-accent hover:underline text-left"
                  >
                    {exp?.name ?? id}
                  </button>
                ) : (
                  <span className="text-secondary">{exp?.name ?? id}</span>
                )}
                <span className="num text-tertiary">{truncateHash(exp?.provenance.recipeHash ?? '', 7)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function HashChip({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // Clipboard can be unavailable (permissions, insecure origin). Showing the full hash
      // is a working fallback. The point is that the value is obtainable.
      window.prompt(`Copy the ${label} hash:`, value);
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      title={`${label}: ${value}, click to copy`}
      className="num inline-flex items-center gap-1 hover:text-secondary transition-colors duration-fast ease-out"
    >
      <span className="text-tertiary">{label}</span>
      <span className={cx(copied ? 'text-positive' : 'text-secondary')}>
        {copied ? 'copied' : truncateHash(value, 7)}
      </span>
    </button>
  );
}
