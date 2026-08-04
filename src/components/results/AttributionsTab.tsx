/**
 * Attributions.
 *
 * `<AttributionViewer>` per case, rendered according to the modality's viewer mode. Cases
 * sortable by confidence, by residual, or by flagged.
 *
 * "Include a QC flag action, a reviewer marking 'this attention is on a preprocessing
 * artifact, not tissue' writes a QcFlag back to the experiment and increments a visible
 * counter. That is the human-in-the-loop story: clinical expertise re-enters as structured
 * data."
 *
 * The counter is the part that makes it a story rather than a gesture. A flag that
 * disappears into a log teaches nobody; a flag that changes a number on the screen the
 * whole team reads is a contribution.
 */
import { useMemo, useState } from 'react';
import { cx } from '@/lib/cx';
import { AttributionViewer } from '@/components/primitives/AttributionViewer';
import { Panel, TermGloss } from '@/components/primitives';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import { num, percent } from '@/lib/format';
import type { Experiment, ExperimentResult, QcFlag } from '@/types/domain';

type SortKey = 'confidence' | 'residual' | 'flagged';

export function AttributionsTab({
  experiment,
  result,
  onFlag,
}: {
  experiment: Experiment;
  result: ExperimentResult;
  onFlag: (sampleId: string, reason: QcFlag['reason'], note: string) => Promise<void>;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('residual');
  const [selected, setSelected] = useState<string | null>(result.attributions[0]?.sampleId ?? null);

  const sorted = useMemo(() => {
    const list = [...result.attributions];
    if (sortKey === 'confidence') return list.sort((a, b) => b.confidence - a.confidence);
    if (sortKey === 'flagged') return list.sort((a, b) => b.qcFlags.length - a.qcFlags.length);
    return list.sort(
      (a, b) => Math.abs(b.predicted - b.actual) - Math.abs(a.predicted - a.actual),
    );
  }, [result.attributions, sortKey]);

  const active = sorted.find((a) => a.sampleId === selected) ?? sorted[0];
  const flagCount = result.attributions.reduce((n, a) => n + a.qcFlags.length, 0);
  const flaggedCases = result.attributions.filter((a) => a.qcFlags.length > 0).length;
  const viewer = MODALITY_REGISTRY[experiment.modalities[0] ?? 'mri'].viewer;

  return (
    <div className="flex flex-col gap-3">
      <Panel bodyClassName="flex items-center gap-5 flex-wrap">
        <div className="flex flex-col gap-0.5">
          <span className="text-micro uppercase tracking-wide text-tertiary">QC flags raised</span>
          <span className={cx('num text-md', flagCount > 0 ? 'text-caution' : 'text-tertiary')}>
            {flagCount}
            <span className="text-micro text-tertiary"> across {flaggedCases} cases</span>
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-micro uppercase tracking-wide text-tertiary">Cases reviewed</span>
          <span className="num text-md text-tertiary">
            {flaggedCases}
            <span className="text-micro"> / {result.attributions.length}</span>
          </span>
        </div>
        <p className="text-sec text-secondary leading-relaxed max-w-[560px] ml-auto">
          Flagging an attribution writes a record back to this experiment. It is how a reader who can
          tell tissue from artifact contributes that judgement as data rather than as a comment in a
          meeting.
        </p>
      </Panel>

      <div className="grid grid-cols-[280px_1fr] gap-3 items-start">
        {/* case list */}
        <Panel
          title="Cases"
          actions={
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              aria-label="Sort cases"
              className="h-[20px] rounded border border-subtle bg-raised px-1 text-micro text-secondary"
            >
              <option value="residual">by residual</option>
              <option value="confidence">by confidence</option>
              <option value="flagged">by flagged</option>
            </select>
          }
          bodyClassName="p-0 max-h-[560px] overflow-y-auto"
        >
          <ul>
            {sorted.map((a) => {
              const residual = a.predicted - a.actual;
              return (
                <li key={a.sampleId}>
                  <button
                    type="button"
                    onClick={ () => setSelected(a.sampleId)}
                    className={cx(
                      'w-full text-left px-2.5 py-1.5 flex items-center gap-2 border-b border-subtle/60 last:border-0',
                      'transition-colors duration-fast ease-out hover:bg-raised',
                      active?.sampleId === a.sampleId && 'bg-raised',
                    )}
                  >
                    <span className="num text-sec text-primary flex-1 truncate">{a.sampleId}</span>
                    <span className="num text-micro text-tertiary">{a.site}</span>
                    <span
                      className={cx(
                        'num text-micro w-[46px] text-right',
                        Math.abs(residual) > 1 ? 'text-caution' : 'text-tertiary',
                      )}
                      title={`residual ${num(residual, 2)}`}
                    >
                      {num(residual, 2)}
                    </span>
                    {a.qcFlags.length > 0 && (
                      <span className="text-micro" style={{ color: 'var(--caution)' }} title={`${a.qcFlags.length} flags`}>
                        ⚑{a.qcFlags.length}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>

        {/* viewer */}
        <Panel
          title={`${MODALITY_REGISTRY[active?.modality ?? 'mri'].label} · ${viewer.replace('_', ' ')}`}
          bodyClassName="flex flex-col gap-3"
        >
          {active ? (
            <>
              <AttributionViewer
                attribution={active}
                onFlag={(sampleId, reason, note) => void onFlag(sampleId, reason, note)}
              />
              <p className="text-sec text-tertiary leading-relaxed max-w-[640px] border-t border-subtle pt-2">
                A <TermGloss term="gradcam">heatmap</TermGloss> shows where the model looked, which is not
                the same as showing that it was right. Attention sitting on the skull rim, the image
                border, or the glass rather than on tissue means the model found something that correlates
                with the target without being the target, the kind of shortcut that scores well on
                held-out data from the same scanners and fails everywhere else.
              </p>
            </>
          ) : (
            <span className="text-sec text-tertiary">No attribution cases for this run.</span>
          )}
        </Panel>
      </div>

      {flagCount > 0 && (
        <Panel title="Flags on this experiment" bodyClassName="flex flex-col gap-1.5">
          {result.attributions
            .filter((a) => a.qcFlags.length > 0)
            .map((a) =>
              a.qcFlags.map((f) => (
                <div key={f.id} className="flex items-baseline gap-2 text-sec">
                  <span className="num text-tertiary w-[110px] shrink-0">{a.sampleId}</span>
                  <span className="text-secondary flex-1">{REASON_LABELS[f.reason]}</span>
                  {f.note && <span className="text-tertiary italic">“{f.note}”</span>}
                  <span className="text-micro text-tertiary">{f.flaggedBy}</span>
                </div>
              )),
            )}
          <p className="text-micro text-tertiary leading-snug pt-1">
            {percent(flaggedCases / result.attributions.length, 0)} of reviewed cases carry a flag. A high
            rate here is a finding about the pipeline, not about the patients.
          </p>
        </Panel>
      )}
    </div>
  );
}

const REASON_LABELS: Record<QcFlag['reason'], string> = {
  attention_on_artifact: 'Attention is on a preprocessing artifact',
  attention_off_tissue: 'Attention is off the tissue entirely',
  segmentation_wrong: 'The segmentation is wrong',
  other: 'Something else',
};
