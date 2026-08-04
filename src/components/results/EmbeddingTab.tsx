/**
 * Embedding.
 *
 * "A visible site cluster here is how a user discovers a batch effect themselves rather
 * than being told."
 *
 * So the panel does two things: it puts colour-by-site one click away, and it computes
 * how separable the sites actually are, then reports that number, but only *after* the
 * plot. The order matters. A reader who sees the clustering first and then reads the
 * statistic has learned something; one who reads the statistic first has been told.
 */
import { useMemo, useState } from 'react';
import { EmbeddingScatter } from '@/components/primitives/EmbeddingScatter';
import { Panel, TermGloss } from '@/components/primitives';
import { num, percent } from '@/lib/format';
import { etaSquared } from '@/lib/stats';
import type { Experiment, ExperimentResult } from '@/types/domain';

export function EmbeddingTab({
  experiment,
  result,
  onRefit,
}: {
  experiment: Experiment;
  result: ExperimentResult;
  onRefit: (sampleIds: string[]) => void;
}) {
  const [method, setMethod] = useState<'pca' | 'umap'>('pca');
  const [inspected, setInspected] = useState<string[]>([]);

  const points = result.embedding;

  /** How much of the embedding's position is explained by which hospital the patient came from. */
  const siteSeparation = useMemo(() => {
    const p = points.filter((x) => x.method === method);
    if (p.length < 10) return null;
    const sites = p.map((x) => x.site);
    return (etaSquared(p.map((x) => x.x), sites) + etaSquared(p.map((x) => x.y), sites)) / 2;
  }, [points, method]);

  const residualBySite = useMemo(() => {
    const p = points.filter((x) => x.method === method && x.residual !== null);
    const by = new Map<string, number[]>;
    for (const x of p) {
      const arr = by.get(x.site) ?? [];
      arr.push(Math.abs(x.residual!));
      by.set(x.site, arr);
    }
    return [...by.entries()]
      .map(([site, vals]) => ({ site, mae: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length }))
      .sort((a, b) => b.mae - a.mae);
  }, [points, method]);

  if (points.length === 0) {
    return (
      <Panel>
        <span className="text-sec text-tertiary">No embedding was produced for this run.</span>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title={`Learned image features · ${method.toUpperCase()}`}
        bodyClassName="flex flex-col gap-3"
      >
        <EmbeddingScatter
          points={points}
          method={method}
          onMethodChange={setMethod}
          height={380}
          actions={[
            {
              label: 'Inspect these cases',
              onRun: (ids) => setInspected(ids),
              describe: (ids) => `Lists the ${ids.length} selected patients with their residuals`,
            },
            {
              label: 'Refit excluding these',
              onRun: onRefit,
              describe: (ids) => `Forks this experiment and re-runs without ${ids.length} patients`,
            },
          ]}
        />
      </Panel>

      {/* The statistic comes after the plot, deliberately. */}
      {siteSeparation !== null && (
        <Panel title="What this layout is showing" bodyClassName="flex flex-col gap-2">
          <p className="text-sec text-secondary leading-relaxed max-w-[860px]">
            Colour these points by acquisition site. If they separate into clumps, the model’s features
            carry information about which hospital the scan came from, which it will use, whether or not
            you gave it site as an input. Here, site explains{' '}
            <span
              className="num"
              style={{ color: siteSeparation > 0.25 ? 'var(--caution)' : 'var(--text-primary)' }}
            >
              {percent(siteSeparation, 0)}
            </span>{' '}
            of the variance in where a patient lands.
          </p>
          {siteSeparation > 0.25 ? (
            <p className="text-sec leading-relaxed max-w-[860px]" style={{ color: 'var(--caution)' }}>
              That is a substantial <TermGloss term="batch_effect">batch effect</TermGloss>. It does not
              automatically invalidate the result, but if the thing you are predicting is also associated
              with site, the model has a shortcut, and only{' '}
              <TermGloss term="leave_site_out">leave-site-out</TermGloss> validation will tell you whether
              it took it.
            </p>
          ) : (
            <p className="text-sec text-tertiary leading-relaxed max-w-[860px]">
              Sites are well mixed in this space, so the features are not obviously encoding which scanner
              produced the image.
            </p>
          )}

          {residualBySite.length > 1 && (
            <div className="flex flex-col gap-1 pt-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">
                Mean absolute residual by site
              </span>
              {residualBySite.map((r) => (
                <div key={r.site} className="flex items-center gap-2 text-sec">
                  <span className="num text-tertiary w-[70px]">{r.site}</span>
                  <div className="flex-1 h-[6px] bg-subtle rounded-sm overflow-hidden max-w-[280px]">
                    <div
                      className="h-full bg-accent"
                      style={{ width: `${(r.mae / (residualBySite[0].mae || 1)) * 100}%` }}
                    />
                  </div>
                  <span className="num text-micro text-secondary">{num(r.mae, 2)}</span>
                  <span className="num text-micro text-tertiary">n={r.n}</span>
                </div>
              ))}
              <p className="text-micro text-tertiary leading-snug mt-1 max-w-[700px]">
                A site the model is markedly worse at is worth looking into before reporting an average
                that hides it.
              </p>
            </div>
          )}
        </Panel>
      )}

      {inspected.length > 0 && (
        <Panel title={`${inspected.length} selected cases`} bodyClassName="p-0 max-h-[280px] overflow-y-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle sticky top-0 bg-panel">
                <th className="text-left font-normal px-3 py-1">Sample</th>
                <th className="text-left font-normal px-2 py-1">Site</th>
                <th className="text-right font-normal px-2 py-1">true</th>
                <th className="text-right font-normal px-2 py-1">predicted</th>
                <th className="text-right font-normal px-3 py-1">residual</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p.method === method && inspected.includes(p.sampleId))
                .map((p) => (
                  <tr key={p.sampleId} className="border-b border-subtle/60 last:border-0">
                    <td className="px-3 py-1 num text-sec text-primary">{p.sampleId}</td>
                    <td className="px-2 py-1 num text-sec text-secondary">{p.site}</td>
                    <td className="px-2 py-1 text-right num text-sec text-secondary">{num(p.trueValue, 2)}</td>
                    <td className="px-2 py-1 text-right num text-sec text-secondary">{num(p.predictedValue, 2)}</td>
                    <td className="px-3 py-1 text-right num text-sec text-primary">{num(p.residual, 2)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Panel>
      )}

      <p className="text-micro text-tertiary max-w-[860px] leading-snug">
        {method === 'umap'
          ? 'This layout is a neighbour-preserving force layout on a k-nearest-neighbour graph, labelled "approx." because it is not the UMAP algorithm. Read it for grouping, not geometry: distances between far-apart clusters are not meaningful.'
          : `Principal components of the ${experiment.encoder === 'radiomics_handcrafted' ? 'handcrafted' : 'learned'} image features. Axis distances here are meaningful, unlike in the neighbour layout.`}
      </p>
    </div>
  );
}
