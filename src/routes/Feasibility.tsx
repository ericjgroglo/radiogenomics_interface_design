/**
 * Feasibility Scan. "Is this variation imageable at all?"
 *
 * A cheap pre-modeling screen whose purpose is to stop users spending a week training a
 * network on a signal that isn't there, and to give newcomers a defensible starting target.
 *
 * Two things here are load-bearing and easy to get wrong:
 *
 * - The scan runs for real (variance filter → PCA → cross-validated ridge → 200
 * permutations), which takes a second or two. The phase display reports that honestly
 * rather than animating a progress bar over an instant computation.
 * - If nothing clears the null, the screen says so in a full-width caution panel with
 * concrete next steps. "Do not soften a negative result." There is no encouraging
 * variant of that copy anywhere in this file.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { getService } from '@/services';
import { useWorkspace } from '@/store/workspace';
import { getDatasetProfile } from '@/lib/workspace-data';
import { SCAN_PERMUTATIONS, SCAN_TOP_K_GENES, type ScanProgress } from '@/lib/feasibility';
import { integer, num, pValue, shortTime } from '@/lib/format';
import { quantile } from '@/lib/stats';
import { NullDistributionPlot } from '@/components/feasibility/NullDistributionPlot';
import { AdvisorRail, buildDefaultDiscoveryRecipe } from '@/components/advisor/AdvisorRail';
import {
  Button,
  EmptyState,
  ModalityChipRow,
  Panel,
  TermGloss,
  WarningList,
} from '@/components/primitives';
import type { FeasibilityScan, ImageabilityCandidate } from '@/types/domain';

export function Feasibility() {
  const navigate = useNavigate();
  const datasetId = useWorkspace((s) => s.activeDatasetId);
  const scans = useWorkspace((s) => s.scans);
  const setScan = useWorkspace((s) => s.setScan);
  const createExperiment = useWorkspace((s) => s.createExperiment);
  const runExperiment = useWorkspace((s) => s.runExperiment);
  const datasets = useWorkspace((s) => s.datasets);

  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [guided, setGuided] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  const scan = scans[datasetId] ?? null;
  const dataset = datasets.find((d) => d.id === datasetId);
  const profile = getDatasetProfile();

  const run = async () => {
    setRunning(true);
    setProgress({ phase: 'variance_filter', label: 'Starting', fraction: 0 });
    try {
      const result = await getService().runFeasibilityScan(datasetId, setProgress);
      setScan(datasetId, result);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  /** The "I don't know what to ask" path, end to end. */
  const runGuided = async () => {
    setGuided(true);
    try {
      let current = scan;
      if (!current) {
        current = await getService().runFeasibilityScan(datasetId, setProgress);
        setScan(datasetId, current);
      }
      const assoc = new Map(profile.moduleSiteAssociation.map((m) => [m.moduleId, m.etaSquared]));
      // The best candidate that is a real annotated module and is not site-confounded.
      // Handing a newcomer the confound as their first result would be the opposite of help.
      const pick =
        current.candidates.find(
          (c) => assoc.has(c.targetId) && (assoc.get(c.targetId) ?? 0) < 0.25 && c.fdrQ < 0.1,
        ) ??
        current.candidates.find((c) => assoc.has(c.targetId)) ??
        current.candidates[0];

      const exp = await createExperiment(
        buildDefaultDiscoveryRecipe(pick?.targetId ?? null, datasetId, dataset?.hash ?? ''),
      );
      await runExperiment(exp.id);
      navigate(`/experiments/${exp.id}/run`);
    } finally {
      setGuided(false);
      setProgress(null);
    }
  };

  const p95 = useMemo(() => {
    if (!scan) return 0;
    const effects = scan.nullDistribution.map((r2) => (r2 > 0 ? Math.sqrt(r2) : -Math.sqrt(-r2)));
    return quantile([...effects].sort((a, b) => a - b), 0.95);
  }, [scan]);

  const siteAssociation = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of profile.moduleSiteAssociation) out[m.moduleId] = m.etaSquared;
    return out;
  }, [profile]);

  const cleared = scan?.candidates.filter((c) => c.imageabilityScore > p95 && c.fdrQ < 0.1) ?? [];
  const nothingCleared = Boolean(scan) && cleared.length === 0;

  return (
    <div className="p-4 grid grid-cols-[1fr_336px] gap-4 items-start max-w-[1460px]">
      <div className="flex flex-col gap-3 min-w-0">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl text-primary">Feasibility scan</h1>
          <p className="text-sec text-secondary max-w-[790px] leading-relaxed">
            Before committing a week of GPU time to a target, ask a cheaper question: does anything in
            this expression data track what the images look like at all? This measures a few dozen fast
            image properties. Nothing is trained, and scores every candidate against what{' '}
            <TermGloss term="permutation_null">shuffled labels</TermGloss> produce on the same data.
          </p>
        </header>

        {!scan && !running && !guided && (
          <Panel>
            <EmptyState
              title="No scan yet"
              detail={`The scan variance-filters ${integer(profile.nGenes)} genes down to the top ${integer(SCAN_TOP_K_GENES)}, summarises them as components and pathway scores, cross-validates a simple model from image measurements to each one, then repeats the whole thing ${SCAN_PERMUTATIONS} times with the patient labels shuffled. It takes a couple of seconds, and it is the cheapest honest answer available.`}
              action={
                <Button variant="primary" onClick={run}>
                  Run the scan
                </Button>
              }
            />
          </Panel>
        )}

        {(running || guided) && progress && <ScanProgressPanel progress={progress} />}

        {scan && !running && (
          <>
            {nothingCleared ? (
              <NullResultPanel scan={scan} />
            ) : (
              <Panel title="Observed scores against the noise floor" bodyClassName="pt-4">
                <NullDistributionPlot
                  nullDistribution={scan.nullDistribution}
                  candidates={scan.candidates}
                  activeTargetId={active}
                  siteAssociation={siteAssociation}
                  onSelect={(c) => setActive(c.targetId)}
                />
              </Panel>
            )}

            {scan.warnings.length > 0 && <WarningList warnings={scan.warnings} />}

            <CandidateTable
              scan={scan}
              p95={p95}
              siteAssociation={siteAssociation}
              active={active}
              onHover={setActive}
              onBuild={(c) => navigate(`/compose?target=${encodeURIComponent(c.targetId)}&kind=${c.kind}`)}
            />

            <div className="flex items-center gap-3">
              <Button onClick={run}>Re-run scan</Button>
              <span className="text-micro text-tertiary num">
                {scan.nGenesRetained.toLocaleString()} genes retained · {scan.nullDistribution.length}{' '}
                permutations · n={scan.nSamples} · {shortTime(scan.runAt)}
              </span>
            </div>
          </>
        )}
      </div>

      <AdvisorRail onDontKnow={runGuided} dontKnowBusy={guided} className="sticky top-0" />
    </div>
  );
}

const SCAN_PHASES: { id: ScanProgress['phase']; label: string; explain: string }[] = [
  {
    id: 'variance_filter',
    label: 'Variance filter',
    explain: 'Dropping the genes that read about the same in every patient. They cannot explain why one scan looks different from another.',
  },
  { id: 'reduce', label: 'Reduce', explain: 'Summarising the survivors as principal components and pathway module scores.' },
  { id: 'probe', label: 'Probe', explain: 'Cross-validating a simple regularized model from the image measurements to each candidate.' },
  {
    id: 'permute',
    label: 'Permutation null',
    explain: 'Repeating the whole thing with the patient labels shuffled, to find out what chance looks like on this particular dataset.',
  },
  { id: 'done', label: 'Assembling', explain: '' },
];

function ScanProgressPanel({ progress }: { progress: ScanProgress }) {
  const index = Math.max(0, SCAN_PHASES.findIndex((p) => p.id === progress.phase));

  return (
    <Panel title="Running" bodyClassName="flex flex-col gap-3">
      <div className="flex gap-[3px] h-[8px]">
        {SCAN_PHASES.slice(0, 4).map((p, i) => (
          <div key={p.id} className="flex-1 rounded-sm bg-subtle overflow-hidden">
            <div
              className="h-full bg-accent transition-[width] duration-300 ease-out"
              style={{ width: i < index ? '100%' : i === index ? '60%' : '0%' }}
            />
          </div>
        ))}
      </div>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-base text-primary">{SCAN_PHASES[index]?.label ?? 'Working'}</span>
        <span className="num text-micro text-tertiary">{Math.round(progress.fraction * 100)}%</span>
      </div>
      <p className="text-sec text-secondary leading-snug max-w-[700px]">{SCAN_PHASES[index]?.explain}</p>
      <span className="num text-micro text-tertiary">{progress.label}</span>
    </Panel>
  );
}

/** if nothing clears the null, say so unambiguously. Full width, --caution, no softening. */
function NullResultPanel({ scan }: { scan: FeasibilityScan }) {
  const best = scan.candidates[0];
  return (
    <section
      className="rounded border p-4 flex flex-col gap-3"
      style={{ borderColor: 'var(--caution)', background: 'rgba(210,153,34,0.08)' }}
      role="alert"
    >
      <h2 className="text-lg font-medium" style={{ color: 'var(--caution)' }}>
        Nothing in this dataset is imageable at this sample size
      </h2>
      <p className="text-base text-secondary leading-relaxed max-w-[830px]">
        Every candidate scored inside the range that shuffled labels produce. The best of them,{' '}
        <span className="text-primary">{best?.targetLabel}</span>, reached{' '}
        <span className="num text-primary">{num(best?.imageabilityScore, 3)}</span> with{' '}
        <TermGloss term="q_value">q</TermGloss> = <span className="num">{pValue(best?.fdrQ)}</span>. This is
        a result, not a configuration problem, a larger model on the same inputs will reach the same
        conclusion more slowly, with more chances to fool yourself on the way.
      </p>
      <div className="flex flex-col gap-1.5">
        <span className="text-micro uppercase tracking-wide" style={{ color: 'var(--caution)' }}>
          What is actually worth trying
        </span>
        <ol className="flex flex-col gap-1.5 text-sec text-secondary leading-relaxed list-decimal pl-4 max-w-[830px]">
          <li>
            <span className="text-primary">More samples.</span> The table below reports, per candidate, the
            number needed for an 80% chance of detecting an effect that size. Where that number is within
            reach, the effect may be real but under-detected.
          </li>
          <li>
            <span className="text-primary">A different modality.</span> Bulk expression averaged over a whole
            lesion may not correspond to anything the current scan type resolves.
          </li>
          <li>
            <span className="text-primary">Spatial rather than bulk expression.</span> If the transcriptional
            variation is regional, averaging it across the lesion destroys exactly the structure imaging
            could have seen.
          </li>
        </ol>
      </div>
    </section>
  );
}

function CandidateTable({
  scan,
  p95,
  siteAssociation,
  active,
  onHover,
  onBuild,
}: {
  scan: FeasibilityScan;
  p95: number;
  siteAssociation: Record<string, number>;
  active: string | null;
  onHover: (id: string | null) => void;
  onBuild: (c: ImageabilityCandidate) => void;
}) {
  return (
    <Panel title="Ranked candidates" bodyClassName="p-0 overflow-x-auto">
      <table className="w-full border-collapse min-w-[900px]">
        <thead>
          <tr className="text-micro uppercase tracking-wide text-tertiary border-b border-subtle">
            <th className="text-left font-normal px-3 py-1.5">Target</th>
            <th className="text-left font-normal px-2 py-1.5 w-[60px]">Kind</th>
            <th className="text-right font-normal px-2 py-1.5 w-[160px]">
              <TermGloss term="imageability">score</TermGloss> [95% CI]
            </th>
            <th className="text-right font-normal px-2 py-1.5 w-[62px]">
              <TermGloss term="q_value">q</TermGloss>
            </th>
            <th className="text-right font-normal px-2 py-1.5 w-[72px]">variance</th>
            <th className="text-right font-normal px-2 py-1.5 w-[86px]">
              <TermGloss term="power">n for 80%</TermGloss>
            </th>
            <th className="text-left font-normal px-2 py-1.5 w-[124px]">modalities</th>
            <th className="px-2 py-1.5 w-[120px]" />
          </tr>
        </thead>
        <tbody>
          {scan.candidates.map((c) => {
            const cleared = c.imageabilityScore > p95 && c.fdrQ < 0.1;
            const assoc = siteAssociation[c.targetId];
            const confounded = (assoc ?? 0) > 0.25;
            const underpowered = c.detectableAtN !== null && c.detectableAtN > scan.nSamples;

            return (
              <tr
                key={c.targetId}
                onMouseEnter={ () => onHover(c.targetId)}
                onMouseLeave={ () => onHover(null)}
                className={cx(
                  'border-b border-subtle/60 last:border-0 transition-colors duration-fast ease-out',
                  active === c.targetId && 'bg-raised',
                )}
              >
                <td className="px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className={cx('text-base', cleared ? 'text-primary' : 'text-tertiary')}>
                      {c.targetLabel}
                    </span>
                    {confounded && cleared && (
                      <span
                        className="text-micro num px-1 rounded-sm border whitespace-nowrap"
                        style={{ color: 'var(--caution)', borderColor: 'var(--caution)' }}
                        title={`${Math.round((assoc ?? 0) * 100)}% of this target's variation is explained by acquisition site. A model can reach it by recognizing the scanner`}
                      >
                        site {Math.round((assoc ?? 0) * 100)}%
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-2 py-1.5 text-micro text-tertiary">{c.kind}</td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  <span className={cx('num text-base tabular-nums', cleared ? 'text-primary' : 'text-tertiary')}>
                    {num(c.imageabilityScore, 3)}
                  </span>
                  <span className="num text-micro text-tertiary ml-1">
                    [{num(c.ci95[0], 2)}–{num(c.ci95[1], 2)}]
                  </span>
                </td>
                <td
                  className={cx('px-2 py-1.5 text-right num text-micro', c.fdrQ < 0.05 ? 'text-primary' : 'text-tertiary')}
                >
                  {pValue(c.fdrQ)}
                </td>
                <td className="px-2 py-1.5 text-right num text-micro text-tertiary">
                  {num(c.expressionVariance, 3)}
                </td>
                <td
                  className={cx('px-2 py-1.5 text-right num text-micro', underpowered ? 'text-caution' : 'text-tertiary')}
                  title={
                    c.detectableAtN === null
                      ? 'The observed effect is indistinguishable from zero; no sample size rescues it.'
                      : `About ${c.detectableAtN} samples gives an 80% chance of detecting an effect this size. You have ${scan.nSamples}.`
                  }
                >
                  {c.detectableAtN === null ? '—' : integer(c.detectableAtN)}
                </td>
                <td className="px-2 py-1.5">
                  <ModalityChipRow modalities={c.contributingModalities.slice(0, 2)} size="sm" />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Button size="sm" onClick={ () => onBuild(c)}>
                    Build experiment
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
