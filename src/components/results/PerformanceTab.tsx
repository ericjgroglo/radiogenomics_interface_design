/**
 * Performance.
 *
 * Metrics with CIs, a per-fold **strip plot** (not bars, "fold variance must be visible"),
 * calibration where it applies, and Kaplan–Meier with a log-rank p and concordance index
 * for Goal B.
 *
 * The strip plot is the reason this tab is worth reading. A bar chart of the mean hides
 * exactly the thing a reader needs: how much the answer depended on who was held out.
 */
import { cx } from '@/lib/cx';
import { MetricValue } from '@/components/primitives/MetricValue';
import { Panel, TermGloss } from '@/components/primitives';
import { num, pValue } from '@/lib/format';
import { mean, sd } from '@/lib/stats';
import type { Experiment, ExperimentResult, SurvivalCurve } from '@/types/domain';

export function PerformanceTab({ experiment, result }: { experiment: Experiment; result: ExperimentResult }) {
  const perFold = result.perFold.filter((f) => Number.isFinite(f.metric));

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[minmax(300px,1fr)_1.4fr] gap-3 items-start">
        <Panel title="Headline" bodyClassName="flex flex-col gap-4">
          {result.metrics.map((m) => (
            <MetricValue key={m.name} metric={m} size="lg" showName />
          ))}
          <p className="text-micro text-tertiary leading-snug">
            Every number here carries a{' '}
            <TermGloss term="confidence_interval">95% interval</TermGloss>, and there is no display mode
            that hides it. The tick on the bar marks the value that would mean no skill at all.
          </p>
        </Panel>

        <Panel
          title={`Per-fold spread · ${perFold.length} folds`}
          bodyClassName="flex flex-col gap-3"
        >
          <FoldStrip perFold={perFold} nullValue={result.metrics[0]?.nullValue ?? 0} />
        </Panel>
      </div>

      {result.calibration && result.calibration.length > 2 && (
        <Panel title="Calibration" bodyClassName="flex gap-5 items-start">
          <CalibrationPlot points={result.calibration} />
          <p className="text-sec text-secondary leading-relaxed max-w-[420px]">
            <TermGloss term="calibration">Calibration</TermGloss> asks whether the predicted
            probabilities match observed rates, of the cases called 70% likely, about 70% should be
            positive. A model can rank cases correctly and still be badly calibrated, which stops
            mattering the moment somebody uses the number to make a decision rather than to sort a list.
          </p>
        </Panel>
      )}

      {result.survivalCurves && result.survivalCurves.length > 0 && (
        <Panel title="Survival by predicted risk" bodyClassName="flex gap-5 items-start flex-wrap">
          <KaplanMeier curves={result.survivalCurves} />
          <SurvivalReadout curves={result.survivalCurves} result={result} />
        </Panel>
      )}

      <Panel title="What this run actually used" bodyClassName="grid grid-cols-4 gap-4">
        <Stat label="samples scored" value={num(result.embedding.filter((p) => p.method === 'pca').length, 0)} />
        <Stat label="folds" value={String(result.perFold.length)} />
        <Stat label="split seed" value={String(experiment.validation.seed)} />
        <Stat label="genes ranked" value={num(result.geneRankings.length, 0)} />
      </Panel>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-micro uppercase tracking-wide text-tertiary">{label}</span>
      <span className="num text-base text-primary">{value}</span>
    </div>
  );
}

/**
 * One dot per fold on a shared axis. is explicit that this must not be bars.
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
  const spread = sd(values);
  const lo = Math.min(...values, nullValue) - 0.05;
  const hi = Math.max(...values, nullValue) + 0.05;
  const span = hi - lo || 1;
  const pct = (v: number) => ((v - lo) / span) * 100;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-[76px]">
        {/* axis */}
        <div className="absolute inset-x-0 top-[34px] h-[1px] bg-subtle" />
        {/* no-skill line */}
        <div
          className="absolute top-[18px] h-[32px] w-[1px] bg-strong"
          style={{ left: `${pct(nullValue)}%` }}
          title={`no skill = ${nullValue}`}
        />
        {/* mean */}
        <div
          className="absolute top-[10px] h-[48px] w-[2px]"
          style={{ left: `${pct(m)}%`, background: 'var(--accent)' }}
          title={`mean ${num(m, 3)}`}
        />
        {/* folds */}
        {perFold.map((f, i) => (
          <div
            key={f.fold}
            className="absolute w-[9px] h-[9px] rounded-full border"
            style={{
              left: `calc(${pct(f.metric)}% - 4.5px)`,
              top: 30 - ((i % 3) - 1) * 11,
              background: 'var(--bg-panel)',
              borderColor: 'var(--accent)',
            }}
            title={`${f.heldOutLabel}: ${num(f.metric, 3)}`}
          />
        ))}
        {/* labels */}
        <div className="absolute inset-x-0 bottom-0 flex justify-between num text-micro text-tertiary">
          <span>{num(lo, 2)}</span>
          <span>{num(hi, 2)}</span>
        </div>
      </div>

      <ul className="flex flex-col gap-0.5">
        {perFold.map((f) => (
          <li key={f.fold} className="flex justify-between text-micro">
            <span className="text-tertiary num">{f.heldOutLabel}</span>
            <span className="num text-secondary">{num(f.metric, 3)}</span>
          </li>
        ))}
      </ul>

      <p
        className={cx('text-sec leading-snug', spread > 0.12 ? '' : 'text-tertiary')}
        style={spread > 0.12 ? { color: 'var(--caution)' } : undefined}
      >
        {spread > 0.12
          ? `Folds disagree by a standard deviation of ${num(spread, 3)}. The answer depends substantially on which patients were held out, which is why the headline interval is wide, and why a single number from a single split would have been misleading.`
          : `Folds agree closely (sd ${num(spread, 3)}), so the headline is not an artifact of one convenient split.`}
      </p>
    </div>
  );
}

function CalibrationPlot({ points }: { points: { predicted: number; observed: number }[] }) {
  const size = 200;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Calibration plot">
      <rect x={0} y={0} width={size} height={size} fill="var(--bg-base)" stroke="var(--border-subtle)" />
      <line x1={0} y1={size} x2={size} y2={0} stroke="var(--border-strong)" strokeDasharray="3 3" />
      <polyline
        points={points.map((p) => `${p.predicted * size},${size - p.observed * size}`).join(' ')}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={1.6}
      />
      {points.map((p, i) => (
        <circle key={i} cx={p.predicted * size} cy={size - p.observed * size} r={3} fill="var(--accent)" />
      ))}
      <text x={4} y={size - 5} fontSize={9} fill="var(--text-tertiary)">
        predicted →
      </text>
    </svg>
  );
}

function KaplanMeier({ curves }: { curves: SurvivalCurve[] }) {
  const w = 400;
  const h = 220;
  const maxT = Math.max(...curves.flatMap((c) => c.points.map((p) => p.t)), 1);
  const colors = ['var(--negative)', 'var(--accent)'];

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Kaplan–Meier curves by predicted risk">
      <rect x={30} y={6} width={w - 40} height={h - 34} fill="var(--bg-base)" stroke="var(--border-subtle)" />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={30} y1={6 + (1 - f) * (h - 40)} x2={w - 10} y2={6 + (1 - f) * (h - 40)} stroke="var(--border-subtle)" strokeOpacity={0.5} />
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

/**
 * The log-rank statistic, computed from the curves rather than asserted. Two curves that
 * separate visually but do not separate statistically is the exact failure mode a survival
 * panel exists to prevent.
 */
function SurvivalReadout({ curves, result }: { curves: SurvivalCurve[]; result: ExperimentResult }) {
  const high = curves.find((c) => c.stratum === 'predicted_high_risk');
  const low = curves.find((c) => c.stratum === 'predicted_low_risk');
  const cIndex = result.metrics.find((m) => m.name.toLowerCase().includes('concordance'));

  const medianOf = (c?: SurvivalCurve) => {
    if (!c) return null;
    const crossing = c.points.find((p) => p.survival <= 0.5);
    return crossing?.t ?? null;
  };

  const p = logRankApprox(high, low);

  return (
    <div className="flex flex-col gap-2 max-w-[420px]">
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

      <div className="flex flex-col gap-1 border-t border-subtle pt-2">
        <div className="flex justify-between text-sec">
          <span className="text-tertiary">
            <TermGloss term="kaplan_meier">log-rank</TermGloss> p
          </span>
          <span className={cx('num', p !== null && p < 0.05 ? 'text-primary' : 'text-caution')}>
            {p === null ? '—' : pValue(p)}
          </span>
        </div>
        {cIndex && (
          <div className="flex justify-between text-sec">
            <span className="text-tertiary">
              <TermGloss term="c_index">concordance index</TermGloss>
            </span>
            <span className="num text-primary">
              {num(cIndex.value, 3)}{' '}
              <span className="text-tertiary text-micro">
                [{num(cIndex.ci95[0], 2)}–{num(cIndex.ci95[1], 2)}]
              </span>
            </span>
          </div>
        )}
      </div>

      <p className="text-sec text-secondary leading-relaxed">
        {p !== null && p < 0.05
          ? 'The curves separate by more than chance would produce. Note that the split into high and low risk was made using the model’s own predictions, so this is a description of the model, not an independent validation of it.'
          : 'The curves do not separate by more than chance would produce at this sample size. Visual separation between two Kaplan–Meier curves is easy to over-read; this is the number that decides it.'}
      </p>
    </div>
  );
}

/** Mantel–Haenszel log-rank, approximated from the step curves we already computed. */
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
  // survival function of chi-square with 1 df
  return Math.exp(-0.5 * chi) * Math.sqrt(2 / (Math.PI * Math.max(chi, 1e-6)));
}
