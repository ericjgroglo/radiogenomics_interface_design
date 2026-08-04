/**
 * "Null distribution plotted behind the observed scores, so 'above noise' is visual,
 * not a number to be trusted on faith. This is the single most teaching-effective plot in
 * the app."
 *
 * Design decisions that follow from that sentence:
 *
 * - The null is a filled *area*, not bars. It reads as a region, "the range of scores
 * this dataset produces from nothing", which is the concept being taught. Bars invite
 * reading individual permutations, which carry no meaning.
 * - Candidates sit above the null on the same axis, so the comparison is a spatial fact
 * rather than an arithmetic one. Nothing about "above the noise floor" needs computing.
 * - Candidates that fail to clear the floor are drawn *inside* the grey, not hidden or
 * greyed out at the edge. A null result should be as legible as a positive one.
 * - The 95th-percentile line is labelled in words, because "p95 of the permutation null"
 * means nothing to the radiologist this screen exists for.
 */
import { useMemo, useState } from 'react';
import { cx } from '@/lib/cx';
import { quantile } from '@/lib/stats';
import { num } from '@/lib/format';
import { TermGloss } from '@/components/primitives';
import type { ImageabilityCandidate } from '@/types/domain';

export interface NullDistributionPlotProps {
  nullDistribution: number[];
  candidates: ImageabilityCandidate[];
  /** highlight one candidate (e.g. the row hovered in the table) */
  activeTargetId?: string | null;
  onSelect?: (c: ImageabilityCandidate) => void;
  /** site association per target, so the confounded ones can be marked in place */
  siteAssociation?: Record<string, number>;
  className?: string;
}

const W = 720;
const NULL_H = 96;
const LANE_H = 19;
const PAD = { top: 26, right: 18, bottom: 40, left: 18 };

export function NullDistributionPlot({
  nullDistribution,
  candidates,
  activeTargetId,
  onSelect,
  siteAssociation = {},
  className,
}: NullDistributionPlotProps) {
  const [hovered, setHovered] = useState<string | null>(null);

  const model = useMemo(() => {
    // The null is stored as R²; candidates are reported as signed sqrt(R²) so both sit on
    // an interpretable correlation-like scale. Convert the null the same way.
    const nullEffects = nullDistribution.map((r2) => (r2 > 0 ? Math.sqrt(r2) : -Math.sqrt(-r2)));
    const sortedNull = [...nullEffects].sort((a, b) => a - b);
    const p95 = quantile(sortedNull, 0.95);
    const nullMax = sortedNull[sortedNull.length - 1];

    const scores = candidates.map((c) => c.imageabilityScore);
    const lo = Math.min(...sortedNull, ...scores, 0) - 0.05;
    const hi = Math.max(...sortedNull, ...scores, 0.1) + 0.06;

    // Smooth density for the null area
    const bins = 44;
    const width = (hi - lo) / bins;
    const counts = new Array(bins).fill(0);
    for (const v of nullEffects) {
      const b = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / width)));
      counts[b] += 1;
    }
    const smoothed = counts.map((_, i) => {
      const w = [counts[i - 2] ?? 0, counts[i - 1] ?? 0, counts[i], counts[i + 1] ?? 0, counts[i + 2] ?? 0];
      return (w[0] + 2 * w[1] + 3 * w[2] + 2 * w[3] + w[4]) / 9;
    });
    const peak = Math.max(...smoothed, 1);

    return { nullEffects, p95, nullMax, lo, hi, smoothed, peak, bins, width };
  }, [nullDistribution, candidates]);

  const innerW = W - PAD.left - PAD.right;
  const x = (v: number) => PAD.left + ((v - model.lo) / (model.hi - model.lo)) * innerW;

  // Lay candidates into lanes so labels do not collide.
  const lanes = useMemo(() => {
    const sorted = [...candidates].sort((a, b) => b.imageabilityScore - a.imageabilityScore);
    const placed: { candidate: ImageabilityCandidate; lane: number }[] = [];
    const laneRight: number[] = [];
    for (const c of sorted) {
      const px = x(c.imageabilityScore);
      const labelWidth = Math.min(190, c.targetLabel.length * 5.6 + 20);
      const left = px - labelWidth - 6;
      let lane = laneRight.findIndex((r) => r < left);
      if (lane === -1) {
        lane = laneRight.length;
        laneRight.push(0);
      }
      laneRight[lane] = px + 8;
      placed.push({ candidate: c, lane });
    }
    return placed;
  }, [candidates, model.lo, model.hi]);

  const laneCount = Math.max(1, Math.max(...lanes.map((l) => l.lane)) + 1);
  const H = PAD.top + NULL_H + laneCount * LANE_H + PAD.bottom;
  const nullBase = PAD.top + NULL_H;

  const areaPath = useMemo(() => {
    const step = (model.hi - model.lo) / model.bins;
    const pts = model.smoothed.map((v, i) => {
      const cx0 = x(model.lo + (i + 0.5) * step);
      const cy = nullBase - (v / model.peak) * (NULL_H - 8);
      return `${cx0.toFixed(1)},${cy.toFixed(1)}`;
    });
    return `M${x(model.lo).toFixed(1)},${nullBase} L${pts.join(' L')} L${x(model.hi).toFixed(1)},${nullBase} Z`;
  }, [model, nullBase]);

  const clearedCount = candidates.filter((c) => c.imageabilityScore > model.p95 && c.fdrQ < 0.1).length;

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Permutation null distribution with ${candidates.length} candidate scores plotted against it`}
      >
        {/* zero line */}
        <line x1={x(0)} y1={PAD.top - 8} x2={x(0)} y2={nullBase} stroke="var(--border-strong)" strokeWidth={1} />

        {/* the null: what this dataset produces from nothing */}
        <path d={areaPath} fill="var(--border-strong)" fillOpacity={0.5} />
        <path d={areaPath} fill="none" stroke="var(--text-tertiary)" strokeWidth={1} strokeOpacity={0.6} />

        {/* noise floor */}
        <line
          x1={x(model.p95)}
          y1={PAD.top - 14}
          x2={x(model.p95)}
          y2={nullBase + laneCount * LANE_H + 4}
          stroke="var(--caution)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        <text x={x(model.p95) + 5} y={PAD.top - 6} fill="var(--caution)" fontSize={10}>
          noise floor
        </text>

        {/* baseline */}
        <line x1={PAD.left} y1={nullBase} x2={W - PAD.right} y2={nullBase} stroke="var(--border-subtle)" strokeWidth={1} />

        {/* candidates */}
        {lanes.map(({ candidate: c, lane }) => {
          const px = x(c.imageabilityScore);
          const py = nullBase + 10 + lane * LANE_H;
          const cleared = c.imageabilityScore > model.p95 && c.fdrQ < 0.1;
          const confounded = (siteAssociation[c.targetId] ?? 0) > 0.25;
          const isActive = activeTargetId === c.targetId || hovered === c.targetId;
          const color = !cleared
            ? 'var(--text-tertiary)'
            : confounded
              ? 'var(--caution)'
              : 'var(--accent)';

          return (
            <g
              key={c.targetId}
              onMouseEnter={ () => setHovered(c.targetId)}
              onMouseLeave={ () => setHovered(null)}
              onClick={ () => onSelect?.(c)}
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
            >
              {/* stem down from the null baseline, so the comparison is spatial */}
              <line x1={px} y1={nullBase} x2={px} y2={py} stroke={color} strokeWidth={isActive ? 1.5 : 1} strokeOpacity={0.55} />
              {/* interval */}
              <line
                x1={x(c.ci95[0])}
                y1={py}
                x2={x(c.ci95[1])}
                y2={py}
                stroke={color}
                strokeWidth={isActive ? 3 : 2}
                strokeOpacity={0.35}
                strokeLinecap="round"
              />
              <circle cx={px} cy={py} r={isActive ? 4 : 3} fill={color} />
              <text
                x={px - 8}
                y={py + 3.5}
                textAnchor="end"
                fontSize={10}
                fill={isActive ? 'var(--text-primary)' : cleared ? 'var(--text-secondary)' : 'var(--text-tertiary)'}
                className="pointer-events-none"
              >
                {confounded && cleared ? '⚠ ' : ''}
                {c.targetLabel.replace(' (Hallmark)', '')}
              </text>
            </g>
          );
        })}

        {/* axis */}
        {[model.lo, 0, model.p95, model.hi].map((v, i) => (
          <text
            key={i}
            x={x(v)}
            y={H - PAD.bottom + 26}
            textAnchor="middle"
            fontSize={10}
            fill="var(--text-tertiary)"
            className="num"
          >
            {num(v, 2)}
          </text>
        ))}
        <text x={W / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="var(--text-tertiary)">
          how much of this target’s variation the quick image measurements explain →
        </text>
      </svg>

      {/* the reading, in words */}
      <div className="flex flex-col gap-1.5 text-sec leading-relaxed">
        <p className="text-secondary">
          The grey hill is what this dataset scores when the patient labels are{' '}
          <TermGloss term="permutation_null">deliberately shuffled</TermGloss>, {nullDistribution.length} times over.
          That is the score you get from nothing at all. Anything to the right of the dashed line beat
          95% of those attempts;{' '}
          <span className={clearedCount > 0 ? 'text-primary' : 'text-caution'}>
            {clearedCount === 0
              ? 'nothing here did'
              : `${clearedCount} candidate${clearedCount === 1 ? '' : 's'} did`}
          </span>
          .
        </p>
        <div className="flex flex-wrap items-center gap-4 text-micro text-tertiary">
          <Key color="var(--accent)" label="cleared the noise floor" />
          <Key color="var(--caution)" label="cleared it, but is site-confounded" />
          <Key color="var(--text-tertiary)" label="inside the noise" />
          <span>horizontal bars are 95% intervals</span>
        </div>
      </div>
    </div>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="w-2 h-2 rounded-full" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

