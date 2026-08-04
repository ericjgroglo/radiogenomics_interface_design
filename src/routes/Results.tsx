/**
 * results and interpretation. Route /experiments/:id.
 *
 * Tabs, each a distinct interpretive lens, rendered only when they apply to the goal and
 * modality. The verdict banner sits above all of them and is not allowed to soften: a
 * strong number under a split that cannot support it reads as "suspect", not "success".
 *
 * The refinement bar is persistent across tabs, because the useful next action after
 * reading any of these panels is nearly always another run with one thing changed.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useWorkspace } from '@/store/workspace';
import { getService } from '@/services';
import { ENCODER_LABELS } from '@/domain/modalities';
import { GOAL_LABELS, VALIDATION_LABELS } from '@/lib/format';
import { resolveTarget } from '@/lib/oracle';
import { RefinementBar, type Refinement } from '@/components/results/RefinementBar';
import { PerformanceTab } from '@/components/results/PerformanceTab';
import { EmbeddingTab } from '@/components/results/EmbeddingTab';
import { GenesTab } from '@/components/results/GenesTab';
import { FeatureMapsTab } from '@/components/results/FeatureMapsTab';
import { AttributionsTab } from '@/components/results/AttributionsTab';
import { FusionTab } from '@/components/results/FusionTab';
import {
  Button,
  EmptyState,
  ModalityChipRow,
  Panel,
  ProvenanceStrip,
  Tabs,
} from '@/components/primitives';
import type { Experiment, ResultVerdictKind } from '@/types/domain';

type TabId = 'performance' | 'embedding' | 'genes' | 'features' | 'attributions' | 'fusion';

const VERDICT_STYLE: Record<ResultVerdictKind, { color: string; bg: string; label: string }> = {
  signal: { color: 'var(--positive)', bg: 'rgba(63,185,80,0.08)', label: 'Signal' },
  weak: { color: 'var(--caution)', bg: 'rgba(210,153,34,0.08)', label: 'Weak' },
  null: { color: 'var(--text-secondary)', bg: 'rgba(154,164,178,0.06)', label: 'No signal' },
  suspect: { color: 'var(--negative)', bg: 'rgba(248,81,73,0.08)', label: 'Suspect' },
};

export function Results() {
  const { id } = useParams();
  const navigate = useNavigate();
  const experiments = useWorkspace((s) => s.experiments);
  const forkExperiment = useWorkspace((s) => s.forkExperiment);
  const runExperiment = useWorkspace((s) => s.runExperiment);
  const toggleComparison = useWorkspace((s) => s.toggleComparison);
  const comparisonIds = useWorkspace((s) => s.comparisonIds);
  const refresh = useWorkspace((s) => s.refreshExperiments);

  const [tab, setTab] = useState<TabId>('performance');
  const [busyRefinement, setBusyRefinement] = useState<string | null>(null);

  const experiment = experiments.find((e) => e.id === id);
  const result = experiment?.result ?? null;

  const target = useMemo(() => (experiment ? resolveTarget(experiment) : null), [experiment]);

  if (!experiment) {
    return (
      <div className="p-4">
        <Panel>
          <EmptyState
            title="No such experiment"
            detail="It may have been deleted, or the page was reloaded, the mock service keeps experiments in memory only."
            action={<Button onClick={ () => navigate('/')}>Back to workspace</Button>}
          />
        </Panel>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="p-4">
        <Panel>
          <EmptyState
            title={`This run is ${experiment.status}`}
            detail="Results appear once the run completes."
            action={
              experiment.status === 'running' ? (
                <Button onClick={ () => navigate(`/experiments/${experiment.id}/run`)}>Watch it run</Button>
              ) : (
                <Button onClick={ () => navigate('/compose')}>Compose a new experiment</Button>
              )
            }
          />
        </Panel>
      </div>
    );
  }

  const verdict = VERDICT_STYLE[result.verdict.kind];

  // Only the tabs that apply to this goal and modality.
  const tabs: { id: TabId; label: string }[] = [
    { id: 'performance', label: 'Performance' },
    { id: 'embedding', label: 'Embedding' },
    ...(result.geneRankings.length > 0 ? [{ id: 'genes' as const, label: 'Genes' }] : []),
    ...(result.featureMaps.length > 0 ? [{ id: 'features' as const, label: 'Feature maps' }] : []),
    ...(result.attributions.length > 0 ? [{ id: 'attributions' as const, label: 'Attributions' }] : []),
    ...(experiment.goal === 'fusion_survival' && result.ablations
      ? [{ id: 'fusion' as const, label: 'Fusion contribution' }]
      : []),
  ];

  const runRefinement = async (r: Refinement) => {
    setBusyRefinement(r.id);
    try {
      const forked = await forkExperiment(experiment.id, {
        ...r.patch,
        name: `${experiment.name} · ${r.label.toLowerCase()}`,
      });
      await runExperiment(forked.id);
      await refresh();
      navigate(`/experiments/${forked.id}/run`);
    } finally {
      setBusyRefinement(null);
    }
  };

  const inComparison = comparisonIds.includes(experiment.id);

  return (
    <div className="p-4 flex flex-col gap-3 max-w-[1300px]">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-xl text-primary">{experiment.name}</h1>
          <RecipeLine experiment={experiment} targetLabel={target?.label ?? null} />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant={inComparison ? 'primary' : 'secondary'}
            onClick={ () => toggleComparison(experiment.id)}
          >
            {inComparison ? 'In comparison ✓' : 'Add to comparison'}
          </Button>
          <Button onClick={ () => navigate(`/compose/${experiment.id}`)}>Fork</Button>
        </div>
      </header>

      {/* the verdict, and forbid softening this */}
      <section
        className="rounded border p-3 flex flex-col gap-1.5"
        style={{ borderColor: verdict.color, background: verdict.bg }}
        role={result.verdict.kind === 'suspect' ? 'alert' : undefined}
      >
        <div className="flex items-center gap-2">
          <span
            className="num text-micro uppercase tracking-wide px-1.5 rounded-sm border"
            style={{ color: verdict.color, borderColor: verdict.color }}
          >
            {verdict.label}
          </span>
          <span className="text-base font-medium" style={{ color: verdict.color }}>
            {result.verdict.headline}
          </span>
        </div>
        <p className="text-sec text-secondary leading-relaxed max-w-[900px]">{result.verdict.detail}</p>
      </section>

      <RefinementBar experiment={experiment} onRun={runRefinement} busyId={busyRefinement} />

      <Tabs<TabId> tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'performance' && <PerformanceTab experiment={experiment} result={result} />}
      {tab === 'embedding' && (
        <EmbeddingTab
          experiment={experiment}
          result={result}
          onRefit={(sampleIds) =>
            runRefinement({
              id: 'refit-excluding',
              label: `refit excluding ${sampleIds.length} cases`,
              changes: [],
              why: '',
              patch: { validation: { ...experiment.validation, seed: experiment.validation.seed + 1 } },
            })
          }
        />
      )}
      {tab === 'genes' && <GenesTab experiment={experiment} result={result} />}
      {tab === 'features' && <FeatureMapsTab result={result} />}
      {tab === 'attributions' && (
        <AttributionsTab
          experiment={experiment}
          result={result}
          onFlag={async (sampleId, reason, note) => {
            await getService().addQcFlag(experiment.id, sampleId, {
              sampleId,
              reason,
              note,
              flaggedBy: 'you',
            });
            await refresh();
          }}
        />
      )}
      {tab === 'fusion' && <FusionTab result={result} />}

      <ProvenanceStrip
        provenance={experiment.provenance}
        lineageExperiments={experiments}
        onOpenExperiment={(x) => navigate(`/experiments/${x}`)}
      />
    </div>
  );
}

function RecipeLine({ experiment, targetLabel }: { experiment: Experiment; targetLabel: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-tertiary">
      <span>{GOAL_LABELS[experiment.goal]}</span>
      {targetLabel && <span className="text-secondary">{targetLabel}</span>}
      <ModalityChipRow modalities={experiment.modalities} size="sm" />
      <span>{ENCODER_LABELS[experiment.encoder].label}</span>
      <span>
        {VALIDATION_LABELS[experiment.validation.kind]}
        {experiment.validation.folds ? ` · ${experiment.validation.folds} folds` : ''} · seed{' '}
        {experiment.validation.seed}
      </span>
    </div>
  );
}

