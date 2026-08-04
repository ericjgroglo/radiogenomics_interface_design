/**
 * Stage 1. The entry point.
 *
 * Someone landing here has to learn three things before they can act: what this tool is
 * for, what data is loaded, and what to do first. So the screen is ordered by that, not by
 * what is easiest to query: a one-paragraph framing with the primary action attached, then
 * the cohort in three labelled groups, then the run history.
 *
 * The cohort figures are grouped by the question they answer rather than listed flat.
 * "How much data" and "how evenly distributed" are different questions and a reader
 * scanning for one should not have to filter out the other.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace, selectActiveDataset } from '@/store/workspace';
import { buildWorkflow, nextAction } from '@/components/layout/workflow';
import { getDatasetProfile, siteLabel } from '@/lib/workspace-data';
import { MODALITY_REGISTRY, ENCODER_LABELS } from '@/domain/modalities';
import { VALIDATION_LABELS, integer, num, percent, shortDate } from '@/lib/format';
import { MetricValue } from '@/components/primitives/MetricValue';
import {
  Button,
  EmptyState,
  Figure,
  FigureRow,
  HatchedCell,
  ModalityChip,
  Page,
  PageHeader,
  Panel,
  PhaseProgress,
  Section,
  StatGroup,
  TermGloss,
} from '@/components/primitives';
import type { Experiment, ResultVerdictKind } from '@/types/domain';

const VERDICT: Record<ResultVerdictKind, { color: string; label: string }> = {
  signal: { color: 'var(--positive)', label: 'signal' },
  weak: { color: 'var(--caution)', label: 'weak' },
  null: { color: 'var(--text-tertiary)', label: 'no signal' },
  suspect: { color: 'var(--negative)', label: 'suspect' },
};

export function Workspace() {
  const navigate = useNavigate();
  const experiments = useWorkspace((s) => s.experiments);
  const dataset = useWorkspace(selectActiveDataset);
  const activeId = useWorkspace((s) => s.activeDatasetId);
  const scans = useWorkspace((s) => s.scans);
  const comparisonIds = useWorkspace((s) => s.comparisonIds);
  const toggleComparison = useWorkspace((s) => s.toggleComparison);
  const deleteExperiment = useWorkspace((s) => s.deleteExperiment);

  const profile = useMemo(() => getDatasetProfile(), []);
  const scan = scans[activeId] ?? null;
  const stages = buildWorkflow({
    dataset,
    scan,
    experiments,
    comparisonCount: comparisonIds.length,
    pathname: '/',
  });
  const next = nextAction(stages);

  const dominant = profile.sites[0];
  const partialGaps = profile.channelGaps.filter((g) => {
    const cov = profile.modalityCoverage.find((c) => c.modality === g.modality);
    return g.missingCount > 0 && g.missingCount < (cov?.n ?? 0);
  });
  const completed = experiments.filter((e) => e.status === 'complete' && e.result);

  return (
    <Page>
      <PageHeader
        step={{ n: 1, of: 5 }}
        title={dataset?.name ?? "Workspace"}
        lede="This workbench tests whether what a tumour looks like on a scan relates to what its cells are doing. If that relationship holds, a scan can stand in for a biopsy: repeatedly, across the whole lesion, without a needle."
        actions={
          <>
            <Button onClick={() => navigate('/ingest')}>Import data</Button>
            <Button variant="primary" onClick={() => navigate(next.to)}>
              {next.label}
            </Button>
          </>
        }
      />

      {/* the opening move, stated once, in full */}
      <div
        className="rounded-md border p-3.5 flex items-start gap-3"
        style={{ borderColor: 'var(--teaching)', background: 'rgba(163,113,247,0.06)' }}
      >
        <span className="num text-micro mt-0.5 shrink-0" style={{ color: 'var(--teaching)' }}>
          →
        </span>
        <p className="text-base leading-relaxed max-w-[80ch]" style={{ color: 'var(--teaching)' }}>
          {next.why}
        </p>
      </div>

      {/* ------------------------------------------------ the cohort, in groups */}
      <Section
        title="Cohort composition"
        caption="What is loaded, how it is distributed, and where it came from. Coverage is uneven, as it is in every retrospective cohort, and the composer shows the cost of requiring a scarce modality before you run rather than after."
      >
        <div className="grid grid-cols-3 gap-3">
          <StatGroup label="Scale" hint="what there is to work with">
            <FigureRow cols={2}>
              <Figure value={integer(profile.nSamples)} label="patients" />
              <Figure value={integer(profile.nGenes)} label="genes measured" />
            </FigureRow>
            <p className="text-micro text-tertiary leading-snug">
              More genes than patients by a factor of {Math.round(profile.nGenes / profile.nSamples)}, which is
              why the Advisor pushes toward pathway modules rather than single genes.
            </p>
          </StatGroup>

          <StatGroup label="Distribution" hint="how evenly it is spread">
            <FigureRow cols={2}>
              <Figure value={String(profile.sites.length)} label="contributing sites" />
              <Figure
                value={percent(dominant?.share ?? 0)}
                label={`largest is ${dominant?.site ?? '—'}`}
                tone={(dominant?.share ?? 0) > 0.5 ? 'caution' : 'default'}
              />
            </FigureRow>
            <p className="text-micro leading-snug" style={{ color: (dominant?.share ?? 0) > 0.5 ? 'var(--caution)' : 'var(--text-tertiary)' }}>
              {(dominant?.share ?? 0) > 0.5
                ? 'One site dominates, so ordinary cross-validation will flatter anything correlated with it.'
                : 'No single site dominates the cohort.'}
            </p>
          </StatGroup>

          <StatGroup label="Completeness" hint="who survives a filter">
            <FigureRow cols={2}>
              <Figure
                value={integer(profile.nWithBothModalities)}
                label="have 2+ scan types"
                tone={profile.nWithBothModalities < profile.nSamples * 0.5 ? 'caution' : 'default'}
              />
              <Figure
                value={String(partialGaps.length)}
                label="partial channel gaps"
                tone={partialGaps.length ? 'caution' : 'muted'}
              />
            </FigureRow>
            <p className="text-micro text-tertiary leading-snug">
              {partialGaps.length
                ? partialGaps
                    .map((g) => `${g.channel} missing from ${g.missingCount} ${MODALITY_REGISTRY[g.modality].label} studies`)
                    .join('; ')
                : 'Every acquired channel is present on every study.'}
            </p>
          </StatGroup>
        </div>

        {/* coverage, given its own row because it is a distribution, not a figure */}
        <Panel title="Modality coverage" bodyClassName="flex flex-col gap-1.5">
          {profile.modalityCoverage.map((c) => (
            <div key={c.modality} className="flex items-center gap-3">
              <div className="w-[168px] shrink-0">
                <ModalityChip modality={c.modality} size="sm" />
              </div>
              <div className="flex-1 h-[8px] rounded-sm overflow-hidden bg-subtle max-w-[440px]">
                <div
                  className="h-full rounded-sm"
                  style={{
                    width: `${c.share * 100}%`,
                    background: `var(${MODALITY_REGISTRY[c.modality].colorVar})`,
                    opacity: 0.85,
                  }}
                />
              </div>
              <span className="num text-sec text-secondary w-[96px]">
                {integer(c.n)} <span className="text-tertiary">({percent(c.share)})</span>
              </span>
              {c.share < 1 && (
                <span className="flex items-center gap-1.5 text-micro text-tertiary">
                  <HatchedCell title={`${profile.nSamples - c.n} patients lack this modality`} />
                  {integer(profile.nSamples - c.n)} without
                </span>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-x-5 gap-y-1 pt-2 mt-1 border-t border-subtle">
            {profile.sites.map((s) => (
              <span key={s.site} className="text-micro text-tertiary">
                <span className="text-secondary">{siteLabel(s.site)}</span>{' '}
                <span className="num">n={s.n}</span>
              </span>
            ))}
          </div>
        </Panel>
      </Section>

      {/* ------------------------------------------------ runs */}
      <Section
        title={`Runs · ${experiments.length}`}
        caption={
          completed.length >= 2
            ? 'Select two or more to compare them. The comparison view decides whether they can be ranked before it shows you any numbers.'
            : 'Each run records the recipe that produced it, so any result can be reproduced or forked.'
        }
        actions={
          <>
            {comparisonIds.length >= 2 && (
              <Button size="sm" onClick={() => navigate(`/compare?ids=${comparisonIds.join(',')}`)}>
                Compare {comparisonIds.length}
              </Button>
            )}
            <Button size="sm" onClick={() => navigate('/compose')}>
              New run
            </Button>
          </>
        }
      >
        <Panel bodyClassName="p-0">
          {experiments.length === 0 ? (
            <EmptyState
              title="No runs yet"
              detail="If you already know what you want to predict, go straight to the composer. If you do not, which is the usual case the first time, screen the data first. It ranks every pathway module against the images in about a second and tells you which are worth the compute, or that none are."
              action={
                <div className="flex gap-2">
                  <Button variant="primary" onClick={() => navigate('/feasibility')}>
                    Screen the data
                  </Button>
                  <Button onClick={() => navigate('/compose')}>Compose directly</Button>
                </div>
              }
            />
          ) : (
            <ul>
              {experiments.map((e) => (
                <RunRow
                  key={e.id}
                  experiment={e}
                  inComparison={comparisonIds.includes(e.id)}
                  onOpen={() =>
                    navigate(e.status === 'running' ? `/experiments/${e.id}/run` : `/experiments/${e.id}`)
                  }
                  onToggleCompare={() => toggleComparison(e.id)}
                  onDelete={() => void deleteExperiment(e.id)}
                />
              ))}
            </ul>
          )}
        </Panel>
      </Section>

      <p className="text-micro text-tertiary max-w-[86ch] leading-snug">
        Every number here is synthetic and generated from a fixed seed. The cohort contains one genuine
        imaging-expression relationship, one that is really a{' '}
        <TermGloss term="batch_effect">difference between hospitals</TermGloss> wearing a biological label,
        and a great deal of noise, so the interface has something true to find and something plausible to
        be wrong about.
      </p>
    </Page>
  );
}

function RunRow({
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
      <div className="flex items-center gap-4 px-3 py-2.5 hover:bg-raised transition-colors duration-fast ease-out">
        <button type="button" onClick={onOpen} className="flex flex-col gap-1 min-w-0 flex-1 text-left">
          <span className="text-base text-primary truncate">{experiment.name}</span>
          <span className="num text-micro text-tertiary truncate">
            {experiment.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')} ·{' '}
            {ENCODER_LABELS[experiment.encoder].label} · {VALIDATION_LABELS[experiment.validation.kind]} ·{' '}
            {shortDate(experiment.createdAt)}
          </span>
        </button>

        {experiment.status === 'running' && (
          <div style={{ width: 190 }}>
            <PhaseProgress telemetry={experiment.telemetry} compact />
          </div>
        )}

        {verdict && (
          <span
            className="num text-micro uppercase tracking-wide px-1.5 py-0.5 rounded-sm border whitespace-nowrap"
            style={{ color: VERDICT[verdict.kind].color, borderColor: VERDICT[verdict.kind].color }}
            title={verdict.headline}
          >
            {VERDICT[verdict.kind].label}
          </span>
        )}

        {metric ? (
          <div className="w-[186px] shrink-0">
            <MetricValue metric={metric} size="sm" showName />
          </div>
        ) : (
          <span className="num text-sec text-tertiary w-[186px] shrink-0">
            {experiment.status === 'running'
              ? `${num((experiment.telemetry?.overallProgress ?? 0) * 100, 0)}%`
              : experiment.status}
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
          title="Delete this run"
          className="h-[22px] px-1.5 rounded text-micro text-tertiary hover:text-negative transition-colors duration-fast ease-out shrink-0"
        >
          ✕
        </button>
      </div>
    </li>
  );
}
