/**
 * Fusion contribution. Goal B only.
 *
 * Shows each input's share of the prediction alongside performance under simulated modality
 * dropout, so a reader sees imaging alone, expression alone and the fused model on one axis.
 *
 * When the fused interval overlaps the single-input intervals, the panel says plainly that
 * fusion did not clearly help. That verdict line is computed from the interval overlap
 * rather than written by hand, so it cannot drift out of agreement with the numbers printed
 * directly above it.
 */
import { MetricValue } from '@/components/primitives/MetricValue';
import { Panel, TermGloss } from '@/components/primitives';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import { intervalsOverlap, num, percent } from '@/lib/format';
import { cx } from '@/lib/cx';
import type { ExperimentResult } from '@/types/domain';

export function FusionTab({ result }: { result: ExperimentResult }) {
  const ablations = result.ablations ?? [];
  const fused = ablations.find((a) => a.label === 'Fused');
  const singles = ablations.filter((a) => a.label !== 'Fused');
  const best = [...singles].sort((a, b) => b.metric.value - a.metric.value)[0];

  if (ablations.length === 0) {
    return (
      <Panel>
        <span className="text-sec text-tertiary">This run had only one input, so there is nothing to fuse.</span>
      </Panel>
    );
  }

  const overlaps = fused && best ? intervalsOverlap(fused.metric.ci95, best.metric.ci95) : true;
  const gain = fused && best ? fused.metric.value - best.metric.value : 0;

  // Shared axis, so the three bars are visually comparable rather than each self-scaled.
  const all = ablations.map((a) => a.metric);
  const nullValue = all[0]?.nullValue ?? 0;
  const lo = Math.min(nullValue, ...all.map((m) => m.ci95[0])) - 0.02;
  const hi = Math.max(...all.map((m) => m.ci95[1])) + 0.02;

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Each input alone, and together" bodyClassName="flex flex-col gap-4">
        {ablations.map((a) => (
          <div key={a.label} className="flex items-center gap-4">
            <span
              className={cx('text-base w-[150px] shrink-0', a.label === 'Fused' ? 'text-primary' : 'text-secondary')}
            >
              {a.label}
            </span>
            <MetricValue metric={a.metric} domain={[lo, hi]} className="flex-1" />
          </div>
        ))}
      </Panel>

      {/* the verdict, derived rather than authored */}
      <section
        className="rounded border p-3 flex flex-col gap-2"
        style={{
          borderColor: overlaps ? 'var(--caution)' : 'var(--positive)',
          background: overlaps ? 'rgba(210,153,34,0.08)' : 'rgba(63,185,80,0.08)',
        }}
      >
        <span className="text-base font-medium" style={{ color: overlaps ? 'var(--caution)' : 'var(--positive)' }}>
          {overlaps ? 'Fusion did not clearly help' : 'Fusion beat the best single input'}
        </span>
        <p className="text-sec text-secondary leading-relaxed max-w-[880px]">
          {fused && best ? (
            overlaps ? (
              <>
                Fused reached{' '}
                <span className="num text-primary">
                  {num(fused.metric.value, 3)} [{num(fused.metric.ci95[0], 2)}–{num(fused.metric.ci95[1], 2)}]
                </span>{' '}
                against {best.label.toLowerCase()} at{' '}
                <span className="num text-primary">
                  {num(best.metric.value, 3)} [{num(best.metric.ci95[0], 2)}–{num(best.metric.ci95[1], 2)}]
                </span>
                . The <TermGloss term="confidence_interval">intervals overlap</TermGloss>, so this dataset
                does not show that combining the inputs helped, the {gain >= 0 ? 'gain' : 'gap'} of{' '}
                <span className="num">{num(Math.abs(gain), 3)}</span> is within what the sample size can
                produce by chance. The fused model is more complex and needs both inputs at prediction
                time; on this evidence that cost is not yet justified.
              </>
            ) : (
              <>
                Fused reached{' '}
                <span className="num text-primary">
                  {num(fused.metric.value, 3)} [{num(fused.metric.ci95[0], 2)}–{num(fused.metric.ci95[1], 2)}]
                </span>
                , clear of {best.label.toLowerCase()} at{' '}
                <span className="num text-primary">{num(best.metric.value, 3)}</span>. The intervals do not
                overlap, so the improvement is larger than this sample size produces by chance.
              </>
            )
          ) : (
            'Not enough ablations to judge.'
          )}
        </p>
      </section>

      {result.modalityContribution && result.modalityContribution.length > 0 && (
        <Panel title="Share of the signal" bodyClassName="flex flex-col gap-2">
          <div className="flex h-[28px] rounded overflow-hidden border border-subtle max-w-[620px]">
            {result.modalityContribution.map((c, i) => (
              <div
                key={`${c.modality}-${i}`}
                className="flex items-center justify-center"
                style={{
                  width: `${c.share * 100}%`,
                  background: i === 0 ? 'var(--accent)' : 'var(--modality-slide)',
                }}
                title={`${c.modality}: ${percent(c.share, 0)}`}
              >
                <span className="num text-micro" style={{ color: 'var(--bg-base)' }}>
                  {percent(c.share, 0)}
                </span>
              </div>
            ))}
          </div>
          <div className="flex gap-4 text-micro text-tertiary">
            {result.modalityContribution.map((c, i) => (
              <span key={`${c.modality}-${i}`} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: i === 0 ? 'var(--accent)' : 'var(--modality-slide)' }}
                  aria-hidden="true"
                />
                {MODALITY_REGISTRY[c.modality]?.label ?? c.modality}
              </span>
            ))}
          </div>
          <p className="text-sec text-tertiary leading-relaxed max-w-[880px]">
            Shares are computed from how far each input gets above chance on its own, so they describe
            what each input can do alone rather than how the fused model weighted them internally. Two
            inputs carrying the *same* underlying signal will both look valuable here while adding nothing
            to each other, which is exactly the situation the interval comparison above is there to catch.
          </p>
        </Panel>
      )}

      <Panel title="Robustness to a missing input" bodyClassName="flex flex-col gap-2">
        <p className="text-sec text-secondary leading-relaxed max-w-[880px]">
          <TermGloss term="modality_dropout">Modality dropout</TermGloss> during training is what makes the
          single-input numbers above meaningful for the fused model: it can still produce a prediction when
          one input is missing, which matters because real patients frequently arrive with the MRI but not
          the expression profile. The single-input rows are the performance you should expect for those
          patients.
        </p>
      </Panel>
    </div>
  );
}
