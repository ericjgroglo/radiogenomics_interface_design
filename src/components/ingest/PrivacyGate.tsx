/**
 * the privacy gate. Blocking, not advisory.
 *
 * Files land in a quarantine tray, visually separated, and cannot be added to a dataset
 * while any check is `fail`. `manual_review` results render the evidence, the detected
 * text crop, the offending tag list, next to accept/reject controls, because is
 * explicit: never ask someone to attest to something the interface didn't show them.
 *
 * Clearing requires an attestation naming the person and the basis, and the Clear button
 * stays disabled with a stated reason until every reviewable check has actually been
 * opened. That last part is the difference between a gate and a formality.
 */
import { useState } from 'react';
import { cx } from '@/lib/cx';
import { getService } from '@/services';
import { useWorkspace } from '@/store/workspace';
import {
  ATTESTATION_BASES,
  CHECK_DESCRIPTIONS,
  validateClearance,
} from '@/lib/deident';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import {
  Button,
  DeidentBadge,
  EmptyState,
  Panel,
  Spinner,
  TermGloss,
  TextInput,
  Toggle,
} from '@/components/primitives';
import type { Attestation, DeidentCheck, DeidentCheckId, DeidentReport } from '@/types/domain';
import { privacyFixtures } from '@/lib/synth';

export function PrivacyGate() {
  const staged = useWorkspace((s) => s.stagedReports);
  const setStaged = useWorkspace((s) => s.setStagedReports);
  const updateStaged = useWorkspace((s) => s.updateStagedReport);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  const upload = async () => {
    setLoading(true);
    try {
      const reports = await getService().uploadImages([]);
      setStaged(reports);
      setSelected(reports.find((r) => r.status !== 'pending')?.studyId ?? reports[0]?.studyId ?? null);
    } finally {
      setLoading(false);
    }
  };

  const failed = staged.filter((r) => r.status === 'failed');
  const quarantined = staged.filter((r) => r.status === 'quarantined');
  const ok = staged.filter((r) => r.status === 'pending' || r.status === 'cleared');
  const active = staged.find((r) => r.studyId === selected) ?? null;

  if (staged.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No files staged"
          detail="Upload imaging to run the de-identification checks. This demo stages a fixture batch of 18 studies, three carry text burned into the pixels, two carry identifiers in the header, and one whole-slide file has an un-stripped label photograph."
          action={
            loading ? (
              <Spinner label="running checks…" />
            ) : (
              <Button variant="primary" onClick={upload}>
                Stage the demo batch
              </Button>
            )
          }
        />
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* summary */}
      <div className="flex items-center gap-4 flex-wrap panel px-3 py-2">
        <span className="text-sec text-primary">{staged.length} files staged</span>
        <span className="text-sec num" style={{ color: 'var(--negative)' }}>
          {failed.length} blocked
        </span>
        <span className="text-sec num" style={{ color: 'var(--caution)' }}>
          {quarantined.length} need review
        </span>
        <span className="text-sec num text-tertiary">{ok.length} clean</span>
        <Button size="sm" onClick={upload} className="ml-auto">
          Re-run checks
        </Button>
      </div>

      {failed.length > 0 && (
        <div
          className="rounded border px-3 py-2.5 flex flex-col gap-1"
          style={{ borderColor: 'var(--negative)', background: 'rgba(248,81,73,0.08)' }}
          role="alert"
        >
          <span className="text-base font-medium" style={{ color: 'var(--negative)' }}>
            {failed.length} file{failed.length === 1 ? '' : 's'} cannot enter the workspace
          </span>
          <p className="text-sec text-secondary leading-relaxed max-w-[820px]">
            These carry identifiable information. There is no attestation that clears them and no
            setting that lets them through. The identifiers have to be removed from the files and
            the files re-uploaded. <TermGloss term="deidentification" /> is checked per file because
            one missed field compromises the entire dataset.
          </p>
        </div>
      )}

      <div className="grid grid-cols-[300px_1fr] gap-3 items-start">
        {/* quarantine tray, visually separated, */}
        <div className="flex flex-col gap-3">
          {failed.length > 0 && (
            <Tray title="Quarantined, blocked" tone="negative" reports={failed} selected={selected} onSelect={setSelected} />
          )}
          {quarantined.length > 0 && (
            <Tray title="Quarantined, needs review" tone="caution" reports={quarantined} selected={selected} onSelect={setSelected} />
          )}
          {ok.length > 0 && <Tray title="Passed all checks" tone="default" reports={ok} selected={selected} onSelect={setSelected} />}
        </div>

        {active ? (
          <ReviewPanel report={active} onUpdate={updateStaged} />
        ) : (
          <Panel>
            <EmptyState title="Select a file" detail="Pick a file from the tray to see its check results and evidence." />
          </Panel>
        )}
      </div>
    </div>
  );
}

function Tray({
  title,
  tone,
  reports,
  selected,
  onSelect,
}: {
  title: string;
  tone: 'negative' | 'caution' | 'default';
  reports: DeidentReport[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const color =
    tone === 'negative' ? 'var(--negative)' : tone === 'caution' ? 'var(--caution)' : 'var(--border-subtle)';
  const fixtures = privacyFixtures();

  return (
    <section
      className="rounded border overflow-hidden"
      style={{ borderColor: color, background: tone === 'default' ? 'var(--bg-panel)' : 'rgba(0,0,0,0.15)' }}
    >
      <header className="px-2.5 h-[26px] flex items-center justify-between border-b" style={{ borderColor: color }}>
        <span className="text-micro uppercase tracking-wide" style={{ color: tone === 'default' ? 'var(--text-tertiary)' : color }}>
          {title}
        </span>
        <span className="num text-micro text-tertiary">{reports.length}</span>
      </header>
      <ul>
        {reports.map((r) => {
          const fixture = fixtures.find((f) => f.sampleId === r.studyId);
          return (
            <li key={r.studyId}>
              <button
                type="button"
                onClick={ () => onSelect(r.studyId)}
                className={cx(
                  'w-full text-left px-2.5 py-1.5 flex items-center gap-2 border-b border-subtle/60 last:border-0',
                  'transition-colors duration-fast ease-out hover:bg-raised',
                  selected === r.studyId && 'bg-raised',
                )}
              >
                <span className="num text-micro text-secondary truncate flex-1">
                  {fixture?.fileName ?? r.studyId}
                </span>
                {fixture && (
                  <span
                    className="num text-micro"
                    style={{ color: `var(${MODALITY_REGISTRY[fixture.modality].colorVar})` }}
                  >
                    {MODALITY_REGISTRY[fixture.modality].glyph}
                  </span>
                )}
                <DeidentBadge status={r.status} size="sm" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReviewPanel({ report, onUpdate }: { report: DeidentReport; onUpdate: (r: DeidentReport) => void }) {
  const [reviewed, setReviewed] = useState<Set<DeidentCheckId>>(new Set);
  const [opened, setOpened] = useState<Set<DeidentCheckId>>(new Set);
  const [personName, setPersonName] = useState('');
  const [basis, setBasis] = useState<Attestation['basis']>('irb_protocol');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fixture = privacyFixtures().find((f) => f.sampleId === report.studyId);
  const needsReview = report.checks.filter((c) => c.result === 'manual_review');
  const failing = report.checks.filter((c) => c.result === 'fail');
  const cleared = report.status === 'cleared';

  const attestation: Attestation = {
    personName,
    basis,
    reference: basis === 'irb_protocol' ? reference : null,
    reviewedCheckIds: [...reviewed],
    attestedAt: new Date().toISOString(),
  };
  const problem = validateClearance(report, attestation);

  // An accept control that is live before the reviewer has opened the evidence would make
  // the attestation a formality. It stays disabled until the crop has actually been shown.
  const unopened = needsReview.filter((c) => !opened.has(c.id));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onUpdate(await getService().clearStudy(report.studyId, attestation));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title={fixture?.fileName ?? report.studyId}
      actions={<DeidentBadge report={report} />}
      bodyClassName="flex flex-col gap-3"
    >
      {fixture && (
        <div className="flex items-center gap-3 text-micro text-tertiary">
          <span className="num">{MODALITY_REGISTRY[fixture.modality].label}</span>
          <span className="num">{fixture.site}</span>
          <span className="num">{report.checks.length} checks run for this modality</span>
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {report.checks.map((c) => (
          <CheckRow
            key={c.id}
            check={c}
            reviewed={reviewed.has(c.id)}
            opened={opened.has(c.id)}
            onOpen={ () => setOpened((s) => new Set(s).add(c.id))}
            onReview={(accept) =>
              setReviewed((s) => {
                const next = new Set(s);
                if (accept) next.add(c.id);
                else next.delete(c.id);
                return next;
              })
            }
            locked={cleared}
          />
        ))}
      </ul>

      {/* attestation */}
      {failing.length > 0 ? (
        <div
          className="rounded border px-3 py-2.5"
          style={{ borderColor: 'var(--negative)', background: 'rgba(248,81,73,0.08)' }}
        >
          <p className="text-sec leading-relaxed" style={{ color: 'var(--negative)' }}>
            {failing.length} check{failing.length === 1 ? '' : 's'} failed. This file is blocked. Remove
            the identifiers listed above and upload it again. There is no override.
          </p>
        </div>
      ) : cleared ? (
        <div
          className="rounded border px-3 py-2.5 text-sec"
          style={{ borderColor: 'var(--positive)', background: 'rgba(63,185,80,0.08)', color: 'var(--positive)' }}
        >
          Cleared by {report.clearedBy}. This file can now be added to a dataset.
        </div>
      ) : (
        <div className="panel-raised flex flex-col gap-2.5 p-3">
          <span className="text-base text-primary font-medium">Attestation</span>
          <p className="text-sec text-secondary leading-relaxed">
            Clearing a file is a statement by a named person about a legal basis. It is recorded with
            the file and shown to anyone who uses the resulting dataset.
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">Cleared by</span>
              <TextInput
                value={personName}
                onChange={(e) => setPersonName(e.target.value)}
                placeholder="Your full name"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">Basis</span>
              <select
                value={basis}
                onChange={(e) => setBasis(e.target.value as Attestation['basis'])}
                className="h-[26px] rounded border border-subtle bg-raised px-2 text-sec text-primary hover:border-strong transition-colors duration-fast ease-out"
              >
                {ATTESTATION_BASES.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="text-micro text-tertiary leading-snug">
            {ATTESTATION_BASES.find((b) => b.value === basis)?.detail}{' '}
            {basis !== 'irb_protocol' && <TermGloss term="safe_harbor" />}
          </p>

          {basis === 'irb_protocol' && (
            <label className="flex flex-col gap-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">IRB protocol number</span>
              <TextInput
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. i21-00417"
                className="max-w-[220px]"
              />
            </label>
          )}

          {needsReview.length > 0 && (
            <Toggle
              checked={reviewed.size === needsReview.length}
              onChange={(v) => setReviewed(v ? new Set(needsReview.map((c) => c.id)) : new Set)}
              label={
                <>
                  I have reviewed the evidence for {needsReview.length} flagged check
                  {needsReview.length === 1 ? '' : 's'} and accept {needsReview.length === 1 ? 'it' : 'them'}.
                </>
              }
            />
          )}

          {error && (
            <span className="text-sec" style={{ color: 'var(--negative)' }}>
              {error}
            </span>
          )}

          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              disabledReason={
                unopened.length > 0
                  ? `Open the evidence for ${unopened.length} flagged check${unopened.length === 1 ? '' : 's'} first`
                  : (problem?.reason ?? null)
              }
              onClick={submit}
            >
              {busy ? 'Clearing…' : 'Clear this file'}
            </Button>
            {(unopened.length > 0 || problem) && (
              <span className="text-sec" style={{ color: 'var(--caution)' }}>
                {unopened.length > 0
                  ? `Open the evidence for ${unopened.length} flagged check${unopened.length === 1 ? '' : 's'} before attesting.`
                  : problem?.reason}
              </span>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

function CheckRow({
  check,
  reviewed,
  opened,
  onOpen,
  onReview,
  locked,
}: {
  check: DeidentCheck;
  reviewed: boolean;
  opened: boolean;
  onOpen: () => void;
  onReview: (accept: boolean) => void;
  locked: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const color =
    check.result === 'fail'
      ? 'var(--negative)'
      : check.result === 'manual_review'
        ? 'var(--caution)'
        : check.result === 'pass'
          ? 'var(--positive)'
          : 'var(--text-tertiary)';

  const needsAttention = check.result === 'fail' || check.result === 'manual_review';

  return (
    <li
      className="rounded border"
      style={{ borderColor: needsAttention ? color : 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={ () => {
          setExpanded((v) => !v);
          if (!expanded) onOpen;
        }}
        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left hover:bg-raised transition-colors duration-fast ease-out"
        aria-expanded={expanded}
      >
        <span className="num text-micro uppercase w-[52px] shrink-0" style={{ color }}>
          {check.result === 'manual_review' ? 'review' : check.result === 'not_applicable' ? 'n/a' : check.result}
        </span>
        <span className="text-base text-primary flex-1">{check.label}</span>
        {needsAttention && !opened && (
          <span className="text-micro" style={{ color: 'var(--caution)' }}>
            evidence not yet viewed
          </span>
        )}
        {reviewed && <span className="text-micro text-positive">accepted</span>}
        <span className="text-micro text-tertiary" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
      </button>

      {expanded && (
        <div className="px-2.5 pb-2.5 pt-0.5 flex flex-col gap-2 border-t border-subtle">
          {/* The teaching bit: what this check is, even when it passes. */}
          <p className="text-sec text-secondary leading-relaxed">{CHECK_DESCRIPTIONS[check.id]}</p>
          {check.result !== 'pass' && <p className="text-sec leading-relaxed" style={{ color }}>{check.detail}</p>}

          {check.evidence.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">Evidence</span>
              <ul className="flex flex-col gap-0.5">
                {check.evidence.map((e, i) => (
                  <li key={i} className="num text-micro text-secondary break-words leading-snug">
                    {e}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* the actual crop, forbids attestation without showing it */}
          {check.evidenceImageUrls && check.evidenceImageUrls.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-micro uppercase tracking-wide text-tertiary">Detected region</span>
              <div className="flex flex-wrap gap-2">
                {check.evidenceImageUrls.map((url) => (
                  <img
                    key={url}
                    src={url}
                    alt="Detected text region containing identifiable information"
                    className="rounded border border-strong max-w-[340px]"
                  />
                ))}
              </div>
            </div>
          )}

          {check.result === 'manual_review' && !locked && (
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant={reviewed ? 'primary' : 'secondary'} onClick={ () => onReview(true)}>
                Accept, not identifiable
              </Button>
              <Button size="sm" variant="secondary" onClick={ () => onReview(false)}>
                Reject
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
