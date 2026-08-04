/**
 * Performance.
 *
 * The figures on this tab answer three different questions, and used to be laid out as one
 * undifferentiated wall. They are now grouped by question, in the order a reader needs them:
 *
 *   1. What is the answer?          the headline metric, at headline size
 *   2. How much should I trust it?  the interval, the fold spread, the calibration
 *   3. What produced it?            effective n, folds, seed, what was excluded
 *
 * The order matters as much as the grouping. A reader who stops after the first group has
 * the number; one who stops after the second knows whether to believe it. Putting "what
 * produced it" first, which is the order the data model suggests, buries the answer.
 */

import { MetricValue } from '@/components/primitives/MetricValue';
import { Figure, FigureRow, Panel, Section, StatGroup, TermGloss } from '@/components/primitives';
import { integer, num, pValue } from '@/lib/format';
import { mean, sd } from '@/lib/stats';
import type { Experiment, ExperimentResult, SurvivalCurve } from '@/types/domain';

export function PerformanceTab({ experiment, result }: { experiment: Experiment; result: ExperimentResult }) {
  const perFold = result.perFold.filter((f) => Number.isFinite(f.metric));
  const primary = result.metrics[0];
  const secondary = result.metrics.slice(1);
  const scored = result.embedding.filter((p) => p.method === 'pca').length;

  const values = perFold.map((f) => f.metric);
  const spread = values.length > 1 ? sd(values) : 0;
  const intervalWidth = primary ? primary.ci95[1] - primary.ci95[0] : NaN;

  return (
    <div className="flex flex-col gap-5">
      {/* ------------------------------------------------ 1. the answer */}
      <Section title="The result" caption="What this run measured, on the patients it held out.">
        <div className="grid grid-cols-[minmax(340px,1fr)_1.1fr] gap-3 items-stretch">
          <Panel bodyClassName="flex flex-col gap-4 justify-center h-full">
            {primary ? (
              <MetricValue metric={primary} size="lg" showName />
            ) : (
              <span className="text-sec text-tertiary">No metric was produced.</span>
            )}
            {secondary.map((m) => (
              <MetricValue key={m.name} metric={m} size="md" showName />
            ))}
          </Panel>

          <StatGroup label="How to read this" hint="every figure carries its interval">
            <p className="text-sec text-secondary leading-relaxed">
              The bar under each number marks the{' '}
              <TermGloss term="confidence_interval">95% interval</TermGloss> and the vertical tick shows the
              value that would mean no skill at all. An interval that straddles that tick has not
              demonstrated anything, however good the headline looks.
            </p>
            <p className="text-sec text-tertiary leading-relaxed">
              There is no display mode in this workbench that shows a metric without its interval.
            </p>
          </StatGroup>
        </div>
      </Section>

      {/* ------------------------------------------------ 2. how much to trust it */}
      <Section
        title="How reliable is it"
        caption="The same result, viewed as the spread it came from. Two runs whose fold clouds overlap have not been shown to differ, whatever their means do."
      >
        <div className="grid grid-cols-[1.4fr_minmax(300px,1fr)] gap-3 items-start">
          <Panel title={`Per-fold spread · ${perFold.length} folds`} bodyClassName="flex flex-col gap-3">
            <FoldStrip perFold={perFold} nullValue={primary?.nullValue ?? 0} />
          </Panel>

          <div className="flex flex-col gap-3">
            <StatGroup label="Stability">
              <FigureRow cols={2}>
                <Figure
                  value={num(intervalWidth, 2)}
                  label="interval width"
                  tone={intervalWidth > 0.3 ? 'caution' : 'default'}
                  title="Upper bound minus lower bound of the 95% interval"
                />
                <Figure
                  value={num(spread, 3)}
                  label="fold-to-fold sd"
                  tone={spread > 0.12 ? 'caution' : 'default'}
                  title="Standard deviation of the per-fold metric"
                />
              </FigureRow>
              <p
                className="text-micro leading-snug"
                style={{ color: spread > 0.12 || intervalWidth > 0.3 ? 'var(--caution)' : 'var(--text-tertiary)' }}
              >
                {spread > 0.12
                  ? 'The answer depends substantially on which patients were held out. Treat the headline as a hypothesis.'
                  : intervalWidth > 0.3
                    ? 'Folds agree, but the sample size cannot pin down how large the effect is.'
                    : 'Folds agree closely, so the headline is not an artifact of one convenient split.'}
              </p>
            </StatGroup>

            {result.calibration && result.calibration.length > 2 && (
              <StatGroup label="Calibration" hint="do the probabilities mean anything">
                <div className="flex gap-3 items-start">
                  <CalibrationPlot points={result.calibration} />
                  <p className="text-micro text-tertiary leading-snug">
                    Of the cases called 70% likely, about 70% should be positive. A model can rank cases
                    correctly and still be badly calibrated, which starts to matter the moment the number
                    is used to make a decision rather than to sort a list.
                  </p>
                </div>
              </StatGroup>
            )}
          </div>
        </div>
      </Section>

      {/* ------------------------------------------------ survival, when it applies */}
      {result.survivalCurves && result.survivalCurves.length > 0 && (
        <Section
          title="Survival by predicted risk"
          caption="Curves separating is suggestive. The log-rank test is what decides whether the separation is more than chance."
        >
          <Panel bodyClassName="flex gap-6 items-start flex-wrap">
            <KaplanMeier curves={result.survivalCurves} />
            <SurvivalReadout curves={result.survivalCurves} result={result} />
          </Panel>
        </Section>
      )}

      {/* ------------------------------------------------ 3. what produced it */}
      <Section
        title="What produced this"
        caption="The conditions the number was measured under. Anything that changes these changes what the number means."
      >
        <StatGroup label="Run conditions">
          <FigureRow cols={5}>
            <Figure value={integer(scored)} label="patients scored" />
            <Figure value={String(result.perFold.length)} label="folds" />
            <Figure value={String(experiment.validation.seed)} label="split seed" />
            <Figure value={integer(result.geneRankings.length)} label="genes ranked" />
            <Figure
              value={integer(result.attributions.length)}
              label="cases with attributions"
              tone={result.attributions.length ? 'default' : 'muted'}
            />
          </FigureRow>
        </StatGroup>
      </Section>
    </div>
  );
}

/**
 * One dot per fold on a shared axis, rather than a bar of the mean. A bar would hide the
 * one thing a reader needs here: how much the answer depended on who was held out.
 */
function FoldStrip({
  perFold,
  nullValue,
}: {
  perFold: { fold: number; metric: number; heldOutLabel: string }[];
  nullValue: number;
}) {
  if (perFold.length === 0) {
    return <span className="text-sec text-tertiary">No per-fold results.</span>;
  }

  const values = perFold.map((f) => f.metric);
  const m = mean(values);
  const lo = Math.min(...values, nullValue) - 0.06;
  const hi = Math.max(...values, nullValue) + 0.06;
  const span = hi - lo || 1;
  const pct = (v: number) => ((v - lo) / span) * 100;

  return (
    <div className="flex flex-col gap-3">
      <div className="relative h-[72px]">
        <div className="absolute inset-x-0 top-[36px] h-px bg-subtle" />
        <div
          className="absolute top-[20px] h-[32px] w-px bg-strong"
          style={{ left: `${pct(nullValue)}%` }}
          title={`no skill = ${nullValue}`}
        />
        <div
          className="absolute top-[12px] h-[48px] w-[2px] rounded-full"
          style={{ left: `${pct(m)}%`, background: 'var(--accent)' }}
          title={`mean ${num(m, 3)}`}
        />
        {perFold.map((f, i) => (
          <div
            key={f.fold}
            className="absolute w-[10px] h-[10px] rounded-full border-2"
            style={{
              left: `calc(${pct(f.metric)}% - 5px)`,
              top: 31 - ((i % 3) - 1) * 12,
              background: 'var(--bg-panel)',
              borderColor: 'var(--accent)',
            }}
            title={`${f.heldOutLabel}: ${num(f.metric, 3)}`}
          />
        ))}
        {/* the no-skill marker is labelled where it sits, not in the middle of the axis */}
        <span
          className="absolute num text-micro whitespace-nowrap"
          style={{ left: `${pct(nullValue)}%`, top: 0, transform: 'translateX(-50%)', color: 'var(--text-tertiary)' }}
        >
          no skill
        </span>
        <div className="absolute inset-x-0 bottom-0 flex justify-between num text-micro text-tertiary">
          <span>{num(lo, 2)}</span>
          <span>{num(hi, 2)}</span>
        </div>
      </div>

      <ul className="grid grid-cols-2 gap-x-6 gap-y-0.5">
        {perFold.map((f) => (
          <li key={f.fold} className="flex justify-between text-micro">
            <span className="text-tertiary num truncate">{f.heldOutLabel}</span>
            <span className="num text-secondary">{num(f.metric, 3)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CalibrationPlot({ points }: { points: { predicted: number; observed: number }[] }) {
  const size = 132;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      role="img"
      aria-label="Calibration plot"
    >
      <rect x={0} y={0} width={size} height={size} rx={4} fill="var(--bg-base)" stroke="var(--border-subtle)" />
      <line x1={0} y1={size} x2={size} y2={0} stroke="var(--border-strong)" strokeDasharray="3 3" />
      <polyline
        points={points.map((p) => `${p.predicted * size},${size - p.observed * size}`).join(' ')}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={1.6}
      />
      {points.map((p, i) => (
        <circle key={i} cx={p.predicted * size} cy={size - p.observed * size} r={2.5} fill="var(--accent)" />
      ))}
    </svg>
  );
}

function KaplanMeier({ curves }: { curves: SurvivalCurve[] }) {
  const w = 400;
  const h = 220;
  const maxT = Math.max(...curves.flatMap((c) => c.points.map((p) => p.t)), 1);
  const colors = ['var(--negative)', 'var(--accent)'];

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Kaplan-Meier curves by predicted risk">
      <rect x={30} y={6} width={w - 40} height={h - 34} rx={4} fill="var(--bg-base)" stroke="var(--border-subtle)" />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line
            x1={30}
            y1={6 + (1 - f) * (h - 40)}
            x2={w - 10}
            y2={6 + (1 - f) * (h - 40)}
            stroke="var(--border-subtle)"
            strokeOpacity={0.5}
          />
          <text x={26} y={10 + (1 - f) * (h - 40)} fontSize={9} fill="var(--text-tertiary)" textAnchor="end">
            {(f * 100).toFixed(0)}
          </text>
        </g>
      ))}
      {curves.map((c, i) => {
        let d = `M30,6`;
        for (const p of c.points) {
          const x = 30 + (p.t / maxT) * (w - 40);
          const y = 6 + (1 - p.survival) * (h - 40);
          d += ` H${x.toFixed(1)} V${y.toFixed(1)}`;
        }
        return <path key={c.stratum} d={d} fill="none" stroke={colors[i % colors.length]} strokeWidth={1.6} />;
      })}
      <text x={w - 10} y={h - 6} fontSize={9} fill="var(--text-tertiary)" textAnchor="end">
        days →
      </text>
    </svg>
  );
}

function SurvivalReadout({ curves, result }: { curves: SurvivalCurve[]; result: ExperimentResult }) {
  const high = curves.find((c) => c.stratum === 'predicted_high_risk');
  const low = curves.find((c) => c.stratum === 'predicted_low_risk');
  const cIndex = result.metrics.find((m) => m.name.toLowerCase().includes('concordance'));

  const medianOf = (c?: SurvivalCurve) => c?.points.find((p) => p.survival <= 0.5)?.t ?? null;
  const p = logRankApprox(high, low);

  return (
    <div className="flex flex-col gap-3 max-w-[420px] min-w-[300px]">
      <div className="flex flex-col gap-1">
        {curves.map((c, i) => (
          <div key={c.stratum} className="flex items-center gap-2 text-sec">
            <span
              className="w-3 h-[2px]"
              style={{ background: i === 0 ? 'var(--negative)' : 'var(--accent)' }}
              aria-hidden="true"
            />
            <span className="text-secondary">{c.label}</span>
            <span className="num text-tertiary">n={c.n}</span>
            <span className="num text-tertiary ml-auto">
              median {medianOf(c) === null ? 'not reached' : `${medianOf(c)}d`}
            </span>
          </div>
        ))}
      </div>

      <StatGroup label="Does the separation hold up">
        <FigureRow cols={2}>
          <Figure
            value={p === null ? '—' : pValue(p)}
            label="log-rank p"
            tone={p !== null && p < 0.05 ? 'default' : 'caution'}
          />
          {cIndex && (
            <Figure
              value={num(cIndex.value, 3)}
              label="concordance index"
              sub={`[${num(cIndex.ci95[0], 2)}–${num(cIndex.ci95[1], 2)}]`}
              tone="muted"
            />
          )}
        </FigureRow>
        <p className="text-micro text-tertiary leading-snug">
          {p !== null && p < 0.05
            ? 'The curves separate by more than chance would produce. The split into high and low risk used the model’s own predictions, so this describes the model rather than independently validating it.'
            : 'The curves do not separate by more than chance at this sample size. Visual separation between two Kaplan-Meier curves is easy to over-read.'}
        </p>
      </StatGroup>
    </div>
  );
}

/** Mantel-Haenszel log-rank, approximated from the step curves already computed. */
function logRankApprox(a?: SurvivalCurve, b?: SurvivalCurve): number | null {
  if (!a || !b || a.points.length < 3 || b.points.length < 3) return null;

  const events = (c: SurvivalCurve) => {
    const out: { t: number; d: number; atRisk: number }[] = [];
    for (let i = 1; i < c.points.length; i++) {
      const prev = c.points[i - 1];
      const cur = c.points[i];
      const died = prev.survival > 0 ? Math.round((1 - cur.survival / prev.survival) * prev.atRisk) : 0;
      if (died > 0) out.push({ t: cur.t, d: died, atRisk: prev.atRisk });
    }
    return out;
  };

  const ea = events(a);
  const eb = events(b);
  const times = [...new Set([...ea, ...eb].map((e) => e.t))].sort((x, y) => x - y);

  let O = 0;
  let E = 0;
  let V = 0;
  for (const t of times) {
    const na = a.points.find((p) => p.t >= t)?.atRisk ?? 0;
    const nb = b.points.find((p) => p.t >= t)?.atRisk ?? 0;
    const da = ea.find((e) => e.t === t)?.d ?? 0;
    const db = eb.find((e) => e.t === t)?.d ?? 0;
    const n = na + nb;
    const d = da + db;
    if (n < 2 || d === 0) continue;
    O += da;
    E += (d * na) / n;
    V += (d * (na / n) * (1 - na / n) * (n - d)) / (n - 1);
  }
  if (V <= 0) return null;
  const chi = ((O - E) * (O - E)) / V;
  return Math.exp(-0.5 * chi) * Math.sqrt(2 / (Math.PI * Math.max(chi, 1e-6)));
}

