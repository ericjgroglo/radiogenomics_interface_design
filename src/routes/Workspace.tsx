/**
 * The workspace home: what data is here, what has been run, and what to do next.
 *
 * The entry point matters for the adoption problem . Someone who has never heard of
 * radiogenomics lands here, and the screen has to answer "what is this and what do I do"
 * without a tutorial modal. So the primary action is the same one the Advisor rail carries
 *, the guided path, and the cohort summary doubles as an explanation of what the system
 * is looking at.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace } from '@/store/workspace';
import { getDatasetProfile, siteLabel } from '@/lib/workspace-data';
import { MODALITY_REGISTRY, ENCODER_LABELS } from '@/domain/modalities';
import { VALIDATION_LABELS, integer, percent, shortDate, num } from '@/lib/format';
import { MetricValue } from '@/components/primitives/MetricValue';
import {
  Button,
  DeidentBadge,
  EmptyState,
  HatchedCell,
  ModalityChip,
  Panel,
  PhaseProgress,
  TermGloss,
} from '@/components/primitives';
import type { Experiment, ResultVerdictKind } from '@/types/domain';

const VERDICT_COLOR: Record<ResultVerdictKind, string> = {
  signal: 'var(--positive)',
  weak: 'var(--caution)',
  null: 'var(--text-tertiary)',
  suspect: 'var(--negative)',
};

export function Workspace() {
  const navigate = useNavigate();
  const experiments = useWorkspace((s) => s.experiments);
  const datasets = useWorkspace((s) => s.datasets);
  const activeId = useWorkspace((s) => s.activeDatasetId);
  const scans = useWorkspace((s) => s.scans);
  const toggleComparison = useWorkspace((s) => s.toggleComparison);
  const comparisonIds = useWorkspace((s) => s.comparisonIds);
  const deleteExperiment = useWorkspace((s) => s.deleteExperiment);

  const profile = useMemo(() => getDatasetProfile, []);
  const dataset = datasets.find((d) => d.id === activeId);
  const scan = scans[activeId] ?? null;

  return (
    <div className="p-4 flex flex-col gap-3 max-w-[1300px]">
      <header className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl text-primary">Workspace</h1>
          <p className="text-sec text-secondary max-w-[820px] leading-relaxed">
            A workbench for testing whether what a tumour <em>looks like</em> on a scan relates to what
            its cells are <em>doing</em>. If that relationship holds, a scan can stand in for a biopsy,
            repeatedly, across the whole lesion, without a needle.
          </p>
        </div>
        <div className="flex flex-col items-end gap-2 shrink-0">
          <Button variant="primary" onClick={ () => navigate('/feasibility')}>
            {scan ? 'Open feasibility scan' : 'Start here, screen the data'}
          </Button>
          <span className="text-micro text-tertiary">
            {scan ? `${scan.candidates.length} candidates ranked` : 'takes a couple of seconds'}
          </span>
        </div>
      </header>

      {/* cohort at a glance, the ragged coverage is the point, not a caveat */}
      <Panel title={dataset?.name ?? 'Dataset'} bodyClassName="flex flex-col gap-4">
        <div className="flex flex-wrap gap-6">
          <Stat label="patients" value={integer(profile().nSamples)} />
          <Stat label="genes" value={integer(profile().nGenes)} />
          <Stat label="contributing sites" value={String(profile().sites.length)} />
          <Stat
            label="with 2+ volumetric modalities"
            value={integer(profile().nWithBothModalities)}
            tone={profile().nWithBothModalities < profile().nSamples * 0.5 ? 'caution' : 'default'}
          />
          <div className="flex flex-col gap-0.5">
            <span className="text-micro uppercase tracking-wide text-tertiary">de-identification</span>
            <DeidentBadge status="cleared" size="sm" />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-micro uppercase tracking-wide text-tertiary">Modality coverage</span>
          <div className="flex flex-col gap-1">
            {profile().modalityCoverage.map((c) => (
              <div key={c.modality} className="flex items-center gap-2">
                <div className="w-[170px] shrink-0">
                  <ModalityChip modality={c.modality} size="sm" />
                </div>
                <div className="flex-1 h-[10px] bg-subtle rounded-sm overflow-hidden max-w-[420px]">
                  <div
                    className="h-full"
                    style={{
                      width: `${c.share * 100}%`,
                      background: `var(${MODALITY_REGISTRY[c.modality].colorVar})`,
                      opacity: 0.8,
                    }}
                  />
                </div>
                <span className="num text-sec text-secondary w-[92px]">
                  {integer(c.n)} <span className="text-tertiary">({percent(c.share)})</span>
                </span>
                {c.share < 1 && (
                  <span className="flex items-center gap-1.5 text-micro text-tertiary">
                    <HatchedCell title={`${profile().nSamples - c.n} patients lack this modality`} />
                    {integer(profile().nSamples - c.n)} without
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="text-micro text-tertiary leading-snug max-w-[760px] mt-1">
            Coverage is uneven, as it is in every retrospective cohort. Requiring a scarce modality in a
            recipe silently drops the patients who lack it, so the composer shows the effective sample
            size as you change the requirements rather than after the run.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-micro uppercase tracking-wide text-tertiary">Sites</span>
          <div className="flex flex-wrap gap-4">
            {profile().sites.map((s) => (
              <div key={s.site} className="flex flex-col gap-0.5">
                <span className="text-sec text-secondary">{siteLabel(s.site)}</span>
                <span className="num text-micro text-tertiary">
                  n={s.n} · {percent(s.share)}
                  {s.share > 0.5 && (
                    <span style={{ color: 'var(--caution)' }}>, dominates the cohort</span>
                  )}
                </span>
              </div>
            ))}
          </div>
          {profile().channelGaps.length > 0 && (
            <p className="text-micro leading-snug max-w-[760px]" style={{ color: 'var(--caution)' }}>
              {profile().channelGaps
                .filter((g) => {
                  const cov = profile().modalityCoverage.find((c) => c.modality === g.modality);
                  return g.missingCount > 0 && g.missingCount < (cov?.n ?? 0);
                })
                .map((g) => `${g.channel} missing from ${g.missingCount} ${MODALITY_REGISTRY[g.modality].label} studies`)
                .join(' · ')}
            </p>
          )}
        </div>
      </Panel>

      {/* experiments */}
      <Panel
        title={`Experiments · ${experiments.length}`}
        actions={
          <>
            {comparisonIds.length >= 2 && (
              <Button size="sm" onClick={ () => navigate(`/compare?ids=${comparisonIds.join(',')}`)}>
                Compare {comparisonIds.length}
              </Button>
            )}
            <Button size="sm" onClick={ () => navigate('/compose')}>
              New experiment
            </Button>
          </>
        }
        bodyClassName="p-0"
      >
        {experiments.length === 0 ? (
          <EmptyState
            title="No experiments yet"
            detail="If you already know what you want to predict, compose an experiment. If you do not, which is the usual case the first time, run the feasibility scan instead. It screens every pathway module against the images and tells you which ones are worth the compute, or that none are."
            action={
              <div className="flex gap-2">
                <Button variant="primary" onClick={ () => navigate('/feasibility')}>
                  Run the feasibility scan
                </Button>
                <Button onClick={ () => navigate('/compose')}>Compose directly</Button>
              </div>
            }
          />
        ) : (
          <ul>
            {experiments.map((e) => (
              <ExperimentRow
                key={e.id}
                experiment={e}
                inComparison={comparisonIds.includes(e.id)}
                onOpen={ () =>
                  navigate(e.status === 'running' ? `/experiments/${e.id}/run` : `/experiments/${e.id}`)
                }
                onToggleCompare={ () => toggleComparison(e.id)}
                onDelete={ () => void deleteExperiment(e.id)}
              />
            ))}
          </ul>
        )}
      </Panel>

      <p className="text-micro text-tertiary max-w-[860px] leading-snug">
        Every number in this workbench is synthetic and generated from a fixed seed. The cohort contains
        one genuine imaging–expression relationship, one that is really a{' '}
        <TermGloss term="batch_effect">difference between hospitals</TermGloss> wearing a biological
        label, and a great deal of noise, so the interface has something true to find and something
        plausible to be wrong about.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'caution';
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-micro uppercase tracking-wide text-tertiary">{label}</span>
      <span
        className="num text-md"
        style={{ color: tone === 'caution' ? 'var(--caution)' : 'var(--text-primary)' }}
      >
        {value}
      </span>
    </div>
  );
}

function ExperimentRow({
  experiment,
  inComparison,
  onOpen,
  onToggleCompare,
  onDelete,
}: {
  experiment: Experiment;
  inComparison: boolean;
  onOpen: () => void;
  onToggleCompare: () => void;
  onDelete: () => void;
}) {
  const metric = experiment.result?.metrics[0];
  const verdict = experiment.result?.verdict;

  return (
    <li className="border-b border-subtle/60 last:border-0">
      <div className="flex items-center gap-3 px-3 py-2 hover:bg-raised transition-colors duration-fast ease-out">
        <button type="button" onClick={onOpen} className="flex flex-col gap-0.5 min-w-0 flex-1 text-left">
          <span className="text-base text-primary truncate">{experiment.name}</span>
          <span className="num text-micro text-tertiary truncate">
            {experiment.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')} ·{' '}
            {ENCODER_LABELS[experiment.encoder].label} · {VALIDATION_LABELS[experiment.validation.kind]} ·{' '}
            {shortDate(experiment.createdAt)}
          </span>
        </button>

        {/* compact phase progress in the row, requires it to stay legible at 200px */}
        {experiment.status === 'running' && (
          <div style={{ width: 200 }}>
            <PhaseProgress telemetry={experiment.telemetry} compact />
          </div>
        )}

        {verdict && (
          <span
            className="num text-micro uppercase px-1.5 rounded-sm border whitespace-nowrap"
            style={{ color: VERDICT_COLOR[verdict.kind], borderColor: VERDICT_COLOR[verdict.kind] }}
            title={verdict.headline}
          >
            {verdict.kind}
          </span>
        )}

        {metric ? (
          <div className="w-[190px] shrink-0">
            <MetricValue metric={metric} size="sm" showName />
          </div>
        ) : (
          <span className="num text-sec text-tertiary w-[190px] shrink-0">
            {experiment.status === 'running' ? `${num((experiment.telemetry?.overallProgress ?? 0) * 100, 0)}%` : experiment.status}
          </span>
        )}

        <button
          type="button"
          onClick={onToggleCompare}
          aria-pressed={inComparison}
          title="Add to comparison"
          className={cx(
            'h-[22px] px-2 rounded border text-micro transition-colors duration-fast ease-out shrink-0',
            inComparison ? 'border-accent text-accent' : 'border-subtle text-tertiary hover:text-secondary',
          )}
        >
          {inComparison ? 'comparing' : 'compare'}
        </button>
        <button
          type="button"
          onClick={onDelete}
          title="Delete this experiment"
          className="h-[22px] px-1.5 rounded text-micro text-tertiary hover:text-negative transition-colors duration-fast ease-out shrink-0"
        >
          ✕
        </button>
      </div>
    </li>
  );
}
