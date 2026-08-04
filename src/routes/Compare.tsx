/**
 * comparison. Route /experiments/compare?ids=a,b,c
 *
 * The comparability gate is evaluated **before any side-by-side numbers render**. When the
 * verdict is `incomparable` this screen must not rank, must not sort by metric, must grey
 * the deltas, and must offer a one-click remedy, and the refusal has to feel helpful
 * rather than obstructive.
 *
 * Two details do most of that work. First, the refusal is specific: it names the field that
 * blocks the comparison and explains what that field does to the numbers, rather than
 * saying "these cannot be compared". Second, the remedy is a real button that produces a
 * real forked run, being told what would fix it and being able to do it are different
 * experiences.
 *
 * The metrics are still shown when incomparable. Hiding them would be a different lie: each
 * number is valid on its own terms, and it is only the *difference* that means nothing.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace } from '@/store/workspace';
import { compareExperiments } from '@/lib/comparability';
import { ENCODER_LABELS, MODALITY_REGISTRY } from '@/domain/modalities';
import { VALIDATION_LABELS, num, shortDate } from '@/lib/format';
import { MetricValue } from '@/components/primitives/MetricValue';
import {
  Button,
  ComparabilityBadge,
  EmptyState,
  Panel,
  Select,
} from '@/components/primitives';
import type { Experiment } from '@/types/domain';

export function Compare() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const experiments = useWorkspace((s) => s.experiments);
  const comparisonIds = useWorkspace((s) => s.comparisonIds);
  const setComparison = useWorkspace((s) => s.setComparison);
  const forkExperiment = useWorkspace((s) => s.forkExperiment);
  const runExperiment = useWorkspace((s) => s.runExperiment);
  const [busy, setBusy] = useState(false);

  // The URL is the source of truth so a comparison can be linked to ('s route shape).
  const urlIds = useMemo(() => (params.get('ids') ?? '').split(',').filter(Boolean), [params]);

  useEffect(() => {
    if (urlIds.length > 0) setComparison(urlIds);
    else if (comparisonIds.length > 0) setParams({ ids: comparisonIds.join(',') }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlIds.join(',')]);

  const selected = (urlIds.length > 0 ? urlIds : comparisonIds)
    .map((id) => experiments.find((e) => e.id === id))
    .filter((e): e is Experiment => Boolean(e) && Boolean(e!.result));

  const completed = experiments.filter((e) => e.status === 'complete' && e.result);
  const report = useMemo(() => compareExperiments(selected), [selected]);

  const setIds = (ids: string[]) => {
    setComparison(ids);
    setParams(ids.length ? { ids: ids.join(',') } : {}, { replace: true });
  };

  const applyRemedy = async () => {
    if (!report.remedy) return;
    setBusy(true);
    try {
      const forked = await forkExperiment(report.remedy.targetExperimentId, {
        ...report.remedy.overrides,
        name: `${experiments.find((e) => e.id === report.remedy!.targetExperimentId)?.name ?? 'Run'} · re-run to match`,
      });
      await runExperiment(forked.id);
      setIds([...selected.filter((e) => e.id !== report.remedy!.targetExperimentId).map((e) => e.id), forked.id]);
      navigate(`/experiments/${forked.id}/run`);
    } finally {
      setBusy(false);
    }
  };

  if (completed.length === 0) {
    return (
      <div className="p-4">
        <Panel>
          <EmptyState
            title="Nothing to compare yet"
            detail="Comparison needs at least two completed runs. Run one from the composer, then use a refinement to fork it, a fork that changes one thing is the comparison this view is built for."
            action={<Button variant="primary" onClick={ () => navigate('/compose')}>Compose an experiment</Button>}
          />
        </Panel>
      </div>
    );
  }

  return (
    <div className="p-4 flex flex-col gap-3 max-w-[1400px]">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl text-primary">Compare</h1>
          <p className="text-sec text-secondary max-w-[760px] leading-relaxed">
            Whether two numbers can be read side by side is decided before the numbers are drawn. Runs on
            different data, different splits or different targets are each valid on their own terms, the
            difference between them is not a measurement of anything.
          </p>
        </div>
        {selected.length >= 2 && <ComparabilityBadge report={report} />}
      </header>

      <Panel title="Runs in this comparison" bodyClassName="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          {completed.map((e) => {
            const on = selected.some((s) => s.id === e.id);
            return (
              <button
                key={e.id}
                type="button"
                onClick={ () => setIds(on ? selected.filter((s) => s.id !== e.id).map((s) => s.id) : [...selected.map((s) => s.id), e.id])}
                aria-pressed={on}
                className={cx(
                  'h-[24px] px-2.5 rounded border text-sec transition-colors duration-fast ease-out max-w-[340px] truncate',
                  on ? 'border-accent text-primary' : 'border-subtle text-tertiary hover:text-secondary',
                )}
              >
                {e.name}
              </button>
            );
          })}
        </div>
      </Panel>

      {selected.length < 2 ? (
        <Panel>
          <EmptyState title="Select two or more runs" detail="Pick runs above to compare them." />
        </Panel>
      ) : (
        <>
          {/* the gate, before any numbers */}
          <ComparabilityPanel report={report} onRemedy={applyRemedy} busy={busy} />

          <MetricTable experiments={selected} incomparable={report.verdict === 'incomparable'} />

          <FoldSpreadRow experiments={selected} />

          <RecipeDiffTable experiments={selected} report={report} />
        </>
      )}
    </div>
  );
}

function ComparabilityPanel({
  report,
  onRemedy,
  busy,
}: {
  report: ReturnType<typeof compareExperiments>;
  onRemedy: () => void;
  busy: boolean;
}) {
  const color =
    report.verdict === 'comparable'
      ? 'var(--positive)'
      : report.verdict === 'caveated'
        ? 'var(--caution)'
        : 'var(--negative)';
  const bg =
    report.verdict === 'comparable'
      ? 'rgba(63,185,80,0.08)'
      : report.verdict === 'caveated'
        ? 'rgba(210,153,34,0.08)'
        : 'rgba(248,81,73,0.08)';

  return (
    <section
      className="rounded border p-3 flex flex-col gap-2.5"
      style={{ borderColor: color, background: bg }}
      role={report.verdict === 'incomparable' ? 'alert' : undefined}
    >
      <span className="text-base font-medium" style={{ color }}>
        {report.verdict === 'comparable'
          ? 'These runs can be compared directly'
          : report.verdict === 'caveated'
            ? 'These runs can be compared, with a caveat'
            : 'These runs cannot be ranked against each other'}
      </span>
      <p className="text-sec text-secondary leading-relaxed max-w-[920px]">{report.explanation}</p>

      {report.differences.filter((d) => d.fatal).length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {report.differences
            .filter((d) => d.fatal)
            .map((d) => (
              <li key={d.field} className="flex flex-col gap-0.5">
                <span className="text-sec text-primary">{d.label}</span>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                  {d.values.map((v, i) => (
                    <span key={i} className="num text-micro text-secondary">
                      <span className="text-tertiary">{String.fromCharCode(65 + i)}</span> {v}
                    </span>
                  ))}
                </div>
              </li>
            ))}
        </ul>
      )}

      {report.remedy && (
        <div className="flex items-center gap-2 pt-0.5">
          <Button variant="primary" onClick={onRemedy} disabledReason={busy ? 'Running…' : null}>
            {report.remedy.label}
          </Button>
          <span className="text-sec text-secondary">
            One click forks that run onto the other’s terms and re-runs it. Both results are kept.
          </span>
        </div>
      )}
    </section>
  );
}

/**
 * Metrics per run. When incomparable: no ranking, no sorting by metric, greyed deltas.
 */
function MetricTable({ experiments, incomparable }: { experiments: Experiment[]; incomparable: boolean }) {
  const metricNames = [...new Set(experiments.flatMap((e) => e.result?.metrics.map((m) => m.name) ?? []))];
  const [sortBy, setSortBy] = useState<'created' | 'metric'>('created');

  // Sorting by metric is a form of ranking, so it is unavailable when incomparable.
  const ordered = useMemo(() => {
    if (incomparable || sortBy === 'created') {
      return [...experiments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
    return [...experiments].sort(
      (a, b) => (b.result?.metrics[0]?.value ?? 0) - (a.result?.metrics[0]?.value ?? 0),
    );
  }, [experiments, sortBy, incomparable]);

  const best = incomparable
    ? null
    : ordered.reduce<Experiment | null>(
        (acc, e) =>
          !acc || (e.result?.metrics[0]?.value ?? -Infinity) > (acc.result?.metrics[0]?.value ?? -Infinity)
            ? e
            : acc,
        null,
      );

  // A "winner" is only declared when its interval clears every other interval.
  const bestMetric = best?.result?.metrics[0];
  const decisive =
    bestMetric &&
    ordered
      .filter((e) => e.id !== best!.id)
      .every((e) => {
        const m = e.result?.metrics[0];
        return m ? bestMetric.ci95[0] > m.ci95[1] : true;
      });

  return (
    <Panel
      title="Metrics"
      actions={
        incomparable ? (
          <span className="text-micro text-tertiary">sorting by metric is unavailable</span>
        ) : (
          <Select
            value={sortBy}
            onChange={setSortBy}
            options={[
              { value: 'created', label: 'order created' },
              { value: 'metric', label: 'best first' },
            ]}
            className="h-[20px] text-micro"
          />
        )
      }
      bodyClassName="p-0 overflow-x-auto"
    >
      <table className="w-full border-collapse min-w-[720px]">
        <thead>
          <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
            <th className="text-left font-normal px-3 py-1.5 w-[36px]" />
            <th className="text-left font-normal px-2 py-1.5">Run</th>
            {metricNames.map((n) => (
              <th key={n} className="text-left font-normal px-2 py-1.5 w-[210px]">
                {n}
              </th>
            ))}
            <th className="text-right font-normal px-3 py-1.5 w-[120px]">Δ vs first</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((e, i) => {
            const reference = ordered[0].result?.metrics[0];
            const own = e.result?.metrics[0];
            const delta = reference && own ? own.value - reference.value : null;
            const isBest = !incomparable && decisive && best?.id === e.id;

            return (
              <tr key={e.id} className={cx('border-b border-subtle/60 last:border-0', isBest && 'bg-positive/[0.06]')}>
                <td className="px-3 py-2 num text-micro text-tertiary align-top">{String.fromCharCode(65 + i)}</td>
                <td className="px-2 py-2 align-top">
                  <div className="flex flex-col gap-0.5 max-w-[280px]">
                    <span className="text-base text-primary truncate">{e.name}</span>
                    <span className="num text-micro text-tertiary">
                      {ENCODER_LABELS[e.encoder].label} · {VALIDATION_LABELS[e.validation.kind]} · seed{' '}
                      {e.validation.seed}
                    </span>
                    <span className="num text-micro text-tertiary">
                      {e.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')} ·{' '}
                      {shortDate(e.createdAt)}
                    </span>
                    {isBest && (
                      <span className="text-micro" style={{ color: 'var(--positive)' }}>
                        best, and its interval clears the others
                      </span>
                    )}
                  </div>
                </td>
                {metricNames.map((n) => {
                  const m = e.result?.metrics.find((x) => x.name === n);
                  return (
                    <td key={n} className="px-2 py-2 align-top">
                      {m ? <MetricValue metric={m} showBar /> : <span className="text-tertiary num">—</span>}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right align-top">
                  {/* greyed when incomparable. The delta is not a measurement of anything */}
                  <span
                    className={cx('num text-base', incomparable ? 'text-tertiary line-through' : 'text-secondary')}
                    title={incomparable ? 'These runs are not comparable, so this difference is not meaningful' : undefined}
                  >
                    {i === 0 ? '—' : delta === null ? '—' : `${delta > 0 ? '+' : ''}${num(delta, 3)}`}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {!incomparable && !decisive && experiments.length >= 2 && (
        <p className="text-sec px-3 py-2 border-t border-subtle leading-relaxed" style={{ color: 'var(--caution)' }}>
          No run is clearly best: the confidence intervals overlap. The differences you can see in the
          point estimates are within what this sample size produces by chance, so ordering them would be
          reading noise.
        </p>
      )}
    </Panel>
  );
}

/** Fold spread per run on a shared axis, how much each result depended on its split. */
function FoldSpreadRow({ experiments }: { experiments: Experiment[] }) {
  const all = experiments.flatMap((e) => e.result?.perFold.map((f) => f.metric) ?? []).filter(Number.isFinite);
  if (all.length === 0) return null;
  const lo = Math.min(...all) - 0.03;
  const hi = Math.max(...all) + 0.03;
  const span = hi - lo || 1;

  return (
    <Panel title="Per-fold spread, shared axis" bodyClassName="flex flex-col gap-3">
      {experiments.map((e, idx) => {
        const folds = e.result?.perFold.filter((f) => Number.isFinite(f.metric)) ?? [];
        return (
          <div key={e.id} className="flex items-center gap-3">
            <span className="num text-micro text-tertiary w-[16px]">{String.fromCharCode(65 + idx)}</span>
            <span className="text-sec text-secondary w-[220px] truncate">{e.name}</span>
            <div className="relative flex-1 h-[18px]">
              <div className="absolute inset-x-0 top-[8px] h-[1px] bg-subtle" />
              {folds.map((f) => (
                <div
                  key={f.fold}
                  className="absolute w-[8px] h-[8px] rounded-full border border-[color:var(--accent)] bg-panel top-[5px]"
                  style={{ left: `calc(${((f.metric - lo) / span) * 100}% - 4px)` }}
                  title={`${f.heldOutLabel}: ${num(f.metric, 3)}`}
                />
              ))}
            </div>
            <span className="num text-micro text-tertiary w-[54px] text-right">
              {folds.length} folds
            </span>
          </div>
        );
      })}
      <div className="flex justify-between num text-micro text-tertiary pl-[252px]">
        <span>{num(lo, 2)}</span>
        <span>{num(hi, 2)}</span>
      </div>
      <p className="text-sec text-tertiary leading-snug max-w-[860px]">
        Two runs whose fold clouds overlap this much have not been shown to differ, whatever their means
        do. This is the same information as the confidence intervals above, in the form that makes it
        hardest to talk yourself out of.
      </p>
    </Panel>
  );
}

function RecipeDiffTable({
  experiments,
  report,
}: {
  experiments: Experiment[];
  report: ReturnType<typeof compareExperiments>;
}) {
  if (report.differences.length === 0) {
    return (
      <Panel title="Recipe differences">
        <span className="text-sec text-tertiary">
          These runs used identical recipes. Any difference in the metrics is run-to-run variation.
        </span>
      </Panel>
    );
  }

  return (
    <Panel title="Recipe differences" bodyClassName="p-0 overflow-x-auto">
      <table className="w-full border-collapse min-w-[700px]">
        <thead>
          <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
            <th className="text-left font-normal px-3 py-1.5 w-[170px]">Field</th>
            {experiments.map((e, i) => (
              <th key={e.id} className="text-left font-normal px-2 py-1.5">
                {String.fromCharCode(65 + i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.differences.map((d) => (
            <tr key={d.field} className="border-b border-subtle/60 last:border-0">
              <td className="px-3 py-1.5 align-top">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sec text-primary">{d.label}</span>
                  {d.fatal && (
                    <span className="text-micro" style={{ color: 'var(--negative)' }}>
                      blocks comparison
                    </span>
                  )}
                </div>
              </td>
              {d.values.map((v, i) => (
                <td key={i} className="px-2 py-1.5 num text-sec text-secondary align-top">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

