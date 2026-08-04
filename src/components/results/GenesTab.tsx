/**
 * Genes. Module enrichment summary above the table; every score carries a CI and a
 * q-value.
 *
 * The enrichment summary is deliberately a *count against expectation* rather than a
 * p-value soup: "14 of the 40 genes above the threshold belong to Hypoxia, where you would
 * expect 3 by chance" is a sentence a radiologist can act on.
 */
import { useMemo } from 'react';
import { GeneRankTable } from '@/components/primitives/GeneRankTable';
import { Panel, TermGloss } from '@/components/primitives';
import { moduleLabel } from '@/lib/workspace-data';
import { num, pValue } from '@/lib/format';
import { cx } from '@/lib/cx';
import type { Experiment, ExperimentResult } from '@/types/domain';

const SIGNIFICANCE = 0.05;

export function GenesTab({ experiment, result }: { experiment: Experiment; result: ExperimentResult }) {
  const rankings = result.geneRankings;

  const enrichment = useMemo(() => {
    const significant = rankings.filter((r) => r.fdrQ < SIGNIFICANCE);
    if (significant.length === 0) return [];

    const total = rankings.length;
    const byModule = new Map<string, { observed: number; inUniverse: number }>;
    for (const r of rankings) {
      for (const m of r.moduleMemberships) {
        const entry = byModule.get(m) ?? { observed: 0, inUniverse: 0 };
        entry.inUniverse += 1;
        if (r.fdrQ < SIGNIFICANCE) entry.observed += 1;
        byModule.set(m, entry);
      }
    }

    return [...byModule.entries()]
      .map(([moduleId, { observed, inUniverse }]) => {
        const expected = (inUniverse / total) * significant.length;
        return {
          moduleId,
          label: moduleLabel(moduleId),
          observed,
          expected,
          inUniverse,
          enrichment: expected > 0 ? observed / expected : 0,
        };
      })
      .filter((e) => e.observed > 0)
      .sort((a, b) => b.enrichment - a.enrichment);
  }, [rankings]);

  const significantCount = rankings.filter((r) => r.fdrQ < SIGNIFICANCE).length;
  const targetModule = experiment.target.targetId;

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Module enrichment" bodyClassName="flex flex-col gap-3">
        <p className="text-sec text-secondary leading-relaxed max-w-[880px]">
          {significantCount === 0 ? (
            <>
              No gene’s association with the model’s predictions survives correction for the number of
              genes tested. With {rankings.length.toLocaleString()} genes examined, that is the honest
              outcome unless the effect is strong, and it means there is no gene-level story to tell here.
            </>
          ) : (
            <>
              <span className="num text-primary">{significantCount}</span> of{' '}
              <span className="num">{rankings.length.toLocaleString()}</span> genes correlate with the
              model’s held-out predictions at <TermGloss term="q_value">q</TermGloss> &lt; {SIGNIFICANCE}.
              These are genes whose expression tracks what the model saw, not necessarily genes the model
              used, and not a causal claim.
            </>
          )}
        </p>

        {enrichment.length > 0 && (
          <table className="w-full border-collapse max-w-[820px]">
            <thead>
              <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
                <th className="text-left font-normal py-1.5">Module</th>
                <th className="text-right font-normal py-1.5 w-[90px]">significant</th>
                <th className="text-right font-normal py-1.5 w-[90px]">expected</th>
                <th className="text-right font-normal py-1.5 w-[80px]">fold</th>
                <th className="text-right font-normal py-1.5 w-[90px]">in universe</th>
              </tr>
            </thead>
            <tbody>
              {enrichment.map((e) => (
                <tr
                  key={e.moduleId}
                  className={cx(
                    'border-b border-subtle/60 last:border-0',
                    e.moduleId === targetModule && 'bg-accent/[0.06]',
                  )}
                >
                  <td className="py-1.5 text-base text-primary">
                    {e.label}
                    {e.moduleId === targetModule && (
                      <span className="text-micro text-tertiary ml-2">the target</span>
                    )}
                  </td>
                  <td className="py-1.5 text-right num text-base text-primary">{e.observed}</td>
                  <td className="py-1.5 text-right num text-sec text-tertiary">{num(e.expected, 1)}</td>
                  <td
                    className={cx('py-1.5 text-right num text-sec', e.enrichment > 2 ? 'text-primary' : 'text-tertiary')}
                  >
                    {num(e.enrichment, 1)}×
                  </td>
                  <td className="py-1.5 text-right num text-sec text-tertiary">{e.inUniverse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {enrichment.length > 0 && targetModule && (
          <p className="text-micro text-tertiary leading-snug max-w-[820px]">
            The target’s own module appearing near the top is expected and is not evidence of anything.
            Those genes define the score being predicted. The rows worth reading are the{' '}
            <em>other</em> modules, which say what else moves with this signal.
          </p>
        )}
      </Panel>

      <Panel title="Gene rankings" bodyClassName="flex flex-col gap-2">
        <p className="text-sec text-tertiary leading-snug max-w-[880px]">
          Ranked by the strength of association between each gene’s expression and the model’s held-out
          predictions. Only the {rankings.length.toLocaleString()} highest-variance genes are tested,
          testing all 18,000 against one prediction vector is precisely the multiple-comparison problem
          the Advisor warns about, and correcting for it would leave nothing standing.
        </p>
        <GeneRankTable rankings={rankings} height={400} highlightModuleId={targetModule} />
      </Panel>

      {significantCount > 0 && (
        <p className="text-micro text-tertiary max-w-[880px] leading-snug">
          Smallest q-value in this table: {pValue(Math.min(...rankings.map((r) => r.fdrQ)))}. A gene
          correlating with a prediction means the model’s features carry information that also happens to
          track that gene. It does not mean the model detected that gene, and it does not mean the gene
          causes the imaging appearance.
        </p>
      )}
    </div>
  );
}
