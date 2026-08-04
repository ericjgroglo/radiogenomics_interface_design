/**
 * sample joining.
 *
 * A join Venn (matched / imaging-only / expression-only) and a fuzzy-match assist with
 * **explicit per-row confirmation**. Auto-applying a fuzzy join is how one patient’s expression gets attached to another’s scan. so the accept control is per row, the default is undecided, and
 * there is no "accept all" that skips looking at them.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { buildJoinReport } from '@/lib/csv';
import { getService } from '@/services';
import { useWorkspace } from '@/store/workspace';
import { getSamples, getStudies } from '@/lib/workspace-data';
import { integer, percent } from '@/lib/format';
import { Button, EmptyState, Panel, Spinner, TextInput } from '@/components/primitives';
import type { ClinicalTableDraft, ExpressionMatrixDraft, FuzzyJoinCandidate } from '@/types/domain';

export interface JoinReviewProps {
  expressionDraft: ExpressionMatrixDraft | null;
  expressionMatrixId: string | null;
  clinicalDraft: ClinicalTableDraft | null;
}

export function JoinReview({ expressionDraft, expressionMatrixId, clinicalDraft }: JoinReviewProps) {
  const navigate = useNavigate();
  const addDataset = useWorkspace((s) => s.addDataset);
  const staged = useWorkspace((s) => s.stagedReports);
  const [decisions, setDecisions] = useState<Record<string, boolean | null>>({});
  const [name, setName] = useState('My cohort v1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imagingIds = useMemo(() => getSamples().map((s) => s.sampleId), []);
  const report = useMemo(() => (expressionDraft ? buildJoinReport(imagingIds, expressionDraft.sampleIds) : null),
    [expressionDraft, imagingIds],
  );

  if (!expressionDraft || !report) {
    return (
      <Panel>
        <EmptyState
          title="Nothing to join yet"
          detail="Load an expression matrix first. The join compares its sample identifiers against the imaging studies already in the workspace and shows you exactly which patients survive the intersection."
        />
      </Panel>
    );
  }

  const total = report.matched.length + report.imagingOnly.length + report.expressionOnly.length;
  const accepted = report.fuzzyCandidates.filter((c) => decisions[c.imagingSampleId] === true);
  const undecided = report.fuzzyCandidates.filter((c) => decisions[c.imagingSampleId] === undefined || decisions[c.imagingSampleId] === null);
  const effectiveN = report.matched.length + accepted.length;

  const blockedByPrivacy = staged.filter((r) => r.status === 'failed').length;

  const build = async () => {
    setBusy(true);
    setError(null);
    try {
      const dataset = await getService().joinDataset({
        name,
        studyIds: getStudies().map((s) => s.id),
        expressionMatrixId,
        clinicalTableId: clinicalDraft ? 'clin-uploaded' : null,
        acceptedFuzzyJoins: report.fuzzyCandidates.map((c) => ({
          ...c,
          accepted: decisions[c.imagingSampleId] ?? null,
        })),
      });
      addDataset(dataset);
      navigate('/feasibility');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Sample join" bodyClassName="flex flex-col gap-4">
        <JoinVenn
          matched={report.matched.length}
          imagingOnly={report.imagingOnly.length}
          expressionOnly={report.expressionOnly.length}
          total={total}
        />

        <p className="text-sec text-secondary leading-relaxed max-w-[780px]">
          <span className="num text-primary">{integer(report.matched.length)}</span> patients have both
          imaging and expression and can be modelled. {integer(report.imagingOnly.length)} have imaging
          without expression and {integer(report.expressionOnly.length)} the reverse; both groups are kept
          in the workspace but excluded from any model that needs the missing half.
        </p>
      </Panel>

      {report.fuzzyCandidates.length > 0 && (
        <Panel
          title={`Near-miss identifiers, ${report.fuzzyCandidates.length} possible matches`}
          bodyClassName="flex flex-col gap-3"
        >
          <p className="text-sec text-secondary leading-relaxed max-w-[820px]">
            These identifiers are similar but not identical. They are frequently the same patient with a
            sample or vial suffix, and occasionally two different patients. Each one has to be confirmed
            individually; nothing here is applied automatically, because a wrong join silently attaches
            one patient’s expression to another’s scan and nothing downstream would reveal it.
          </p>

          <table className="w-full border-collapse">
            <thead>
              <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
                <th className="text-left font-normal py-1.5">Imaging sample</th>
                <th className="text-left font-normal py-1.5">Expression sample</th>
                <th className="text-right font-normal py-1.5 w-[90px]">Similarity</th>
                <th className="text-right font-normal py-1.5 w-[190px]">Decision</th>
              </tr>
            </thead>
            <tbody>
              {report.fuzzyCandidates.slice(0, 40).map((c) => (
                <FuzzyRow
                  key={c.imagingSampleId}
                  candidate={c}
                  decision={decisions[c.imagingSampleId] ?? null}
                  onDecide={(v) => setDecisions((d) => ({ ...d, [c.imagingSampleId]: v }))}
                />
              ))}
            </tbody>
          </table>

          {report.fuzzyCandidates.length > 40 && (
            <span className="text-micro text-tertiary">
              Showing the first 40 of {report.fuzzyCandidates.length}.
            </span>
          )}

          <div className="flex items-center gap-3 text-sec">
            <span className="text-secondary">
              <span className="num text-positive">{accepted.length}</span> accepted ·{' '}
              <span className="num text-tertiary">{undecided.length}</span> undecided
            </span>
            {undecided.length > 0 && (
              <span className="text-tertiary">
                Undecided matches are treated as not matched, the safe default.
              </span>
            )}
          </div>
        </Panel>
      )}

      <Panel title="Build the dataset" bodyClassName="flex flex-col gap-3">
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-micro uppercase tracking-wide text-tertiary">Dataset name</span>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} className="w-[280px]" />
          </label>
          <div className="flex flex-col gap-0.5">
            <span className="text-micro uppercase tracking-wide text-tertiary">Effective sample size</span>
            <span className="num text-md text-primary">{integer(effectiveN)}</span>
          </div>
        </div>

        {blockedByPrivacy > 0 && (
          <div
            className="rounded border px-2.5 py-2 text-sec"
            style={{ borderColor: 'var(--negative)', background: 'rgba(248,81,73,0.08)', color: 'var(--negative)' }}
          >
            {blockedByPrivacy} staged file{blockedByPrivacy === 1 ? '' : 's'} failed de-identification and will not
            be included. Clear or remove them on the Imaging &amp; privacy tab.
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            disabledReason={
              effectiveN < 20 ? 'Fewer than 20 matched samples, not enough to cross-validate anything.' : null
            }
            onClick={build}
          >
            {busy ? 'Building…' : 'Build dataset and run feasibility'}
          </Button>
          {busy && <Spinner />}
          {error && (
            <span className="text-sec" style={{ color: 'var(--negative)' }}>
              {error}
            </span>
          )}
        </div>
      </Panel>
    </div>
  );
}

function FuzzyRow({
  candidate,
  decision,
  onDecide,
}: {
  candidate: FuzzyJoinCandidate;
  decision: boolean | null;
  onDecide: (v: boolean | null) => void;
}) {
  return (
    <tr className="border-b border-subtle/60 last:border-0">
      <td className="num text-sec text-primary py-1">{candidate.imagingSampleId}</td>
      <td className="num text-sec text-primary py-1">
        <Diff a={candidate.imagingSampleId} b={candidate.expressionSampleId} />
      </td>
      <td className="num text-sec text-right text-secondary py-1">{percent(candidate.similarity, 0)}</td>
      <td className="py-1">
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={ () => onDecide(decision === true ? null : true)}
            aria-pressed={decision === true}
            className={cx(
              'h-[20px] px-2 rounded border text-micro transition-colors duration-fast ease-out',
              decision === true
                ? 'border-positive text-positive bg-positive/10'
                : 'border-subtle text-tertiary hover:text-secondary',
            )}
          >
            Same patient
          </button>
          <button
            type="button"
            onClick={ () => onDecide(decision === false ? null : false)}
            aria-pressed={decision === false}
            className={cx(
              'h-[20px] px-2 rounded border text-micro transition-colors duration-fast ease-out',
              decision === false
                ? 'border-negative text-negative bg-negative/10'
                : 'border-subtle text-tertiary hover:text-secondary',
            )}
          >
            Different
          </button>
        </div>
      </td>
    </tr>
  );
}

/** Highlights the characters that differ, so the decision is made on what actually differs. */
function Diff({ a, b }: { a: string; b: string }) {
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  return (
    <>
      <span className="text-tertiary">{b.slice(0, common)}</span>
      <span style={{ color: 'var(--caution)' }}>{b.slice(common)}</span>
    </>
  );
}

function JoinVenn({
  matched,
  imagingOnly,
  expressionOnly,
  total,
}: {
  matched: number;
  imagingOnly: number;
  expressionOnly: number;
  total: number;
}) {
  // Proportional bar rather than overlapping circles: at these ratios a Venn's areas are
  // unreadable, and the question a user actually has is "how many survive the join".
  const pct = (n: number) => (total === 0 ? 0 : (n / total) * 100);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-[36px] w-full rounded overflow-hidden border border-subtle" role="img" aria-label="Sample join breakdown">
        {imagingOnly > 0 && (
          <div
            className="flex items-center justify-center bg-raised"
            style={{ width: `${pct(imagingOnly)}%` }}
            title={`${imagingOnly} imaging only`}
          >
            <span className="num text-micro text-tertiary">{imagingOnly}</span>
          </div>
        )}
        <div
          className="flex items-center justify-center"
          style={{ width: `${pct(matched)}%`, background: 'var(--accent)' }}
          title={`${matched} matched`}
        >
          <span className="num text-sec" style={{ color: 'var(--bg-base)' }}>
            {matched} matched
          </span>
        </div>
        {expressionOnly > 0 && (
          <div
            className="flex items-center justify-center bg-raised"
            style={{ width: `${pct(expressionOnly)}%` }}
            title={`${expressionOnly} expression only`}
          >
            <span className="num text-micro text-tertiary">{expressionOnly}</span>
          </div>
        )}
      </div>
      <div className="flex justify-between text-micro text-tertiary">
        <span>imaging only · {integer(imagingOnly)}</span>
        <span className="text-secondary">both · {integer(matched)}</span>
        <span>expression only · {integer(expressionOnly)}</span>
      </div>
    </div>
  );
}
