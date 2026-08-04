/**
 * /kitchen-sink, requires every primitive to have a demo here showing *every state*.
 *
 * This is an explicit deliverable, not a scratchpad. It is the fastest way to check that
 * the missing-data states, the failure states and the "not yet stable" states all look
 * deliberate rather than broken, since those are the states real screens rarely show you
 * during development and always show your users.
 */
import { useEffect, useState } from 'react';
import {
  AttributionViewer,
  ComparabilityBadge,
  CsvColumnMapper,
  DeidentBadge,
  EmbeddingScatter,
  GeneRankTable,
  LiveMetricStrip,
  MetricValue,
  MetricCell,
  ModalityChip,
  PhaseProgress,
  ProvenanceStrip,
  SuggestionCard,
  TermGloss,
  WarningRow,
  Button,
  ActionWithReason,
  EmptyState,
  HatchedCell,
  Missing,
  Panel,
  Spinner,
  StatPair,
} from '@/components/primitives';
import { ALL_MODALITIES, MODALITY_REGISTRY } from '@/domain/modalities';
import { GLOSSARY } from '@/domain/glossary';
import { compareExperiments } from '@/lib/comparability';
import { runChecks } from '@/lib/deident';
import { privacyFixtures } from '@/lib/synth';
import { Rng } from '@/lib/rng';
import type {
  Attribution,
  ClinicalColumn,
  DeidentReport,
  EmbeddingPoint,
  EpochRecord,
  Experiment,
  GeneRanking,
  Metric,
  Suggestion,
  TrainingTelemetry,
  Warning,
} from '@/types/domain';
import { asset, withAssetBase } from '@/lib/assets';

// ---------------------------------------------------------------- fixtures

const metrics: { label: string; metric: Metric }[] = [
  {
    label: 'Clear signal',
    metric: { name: 'AUC', value: 0.81, ci95: [0.74, 0.87], higherIsBetter: true, nullValue: 0.5 },
  },
  {
    label: 'Interval crosses the no-skill line',
    metric: { name: 'AUC', value: 0.56, ci95: [0.47, 0.65], higherIsBetter: true, nullValue: 0.5 },
  },
  {
    label: 'Wide interval, small n',
    metric: { name: 'AUC', value: 0.72, ci95: [0.51, 0.9], higherIsBetter: true, nullValue: 0.5 },
  },
  {
    label: 'Negative R², worse than the mean',
    metric: { name: 'CV R²', value: -0.31, ci95: [-0.52, -0.12], higherIsBetter: true, nullValue: 0 },
  },
  {
    label: 'No interval available',
    metric: { name: 'AUC', value: 0.68, ci95: [NaN, NaN], higherIsBetter: true, nullValue: 0.5 },
  },
];

const suggestions: Suggestion[] = [
  {
    id: 'ks-1',
    rank: 1,
    kind: 'caution',
    title: 'The top-ranked candidate is mostly a fact about hospitals',
    rationale:
      'Inflammatory response scored highest in the scan, and 51% of its variation between patients is explained by which site they came from. The scan used ordinary {{kfold|cross-validation}}, which mixes sites across the training and test halves, so a model that learns to recognize the scanner gets this target almost for free. Run it under {{leave_site_out}} and watch what happens.',
    evidence: [
      'Inflammatory response ranked #1 with score 0.51 [0.45–0.58]',
      'η² with acquisition site = 0.51',
      'Sites: SITE-A n=160, SITE-B n=110, SITE-C n=70, SITE-D n=40',
    ],
    expectedPayoff: 'Avoiding a result that would not survive review.',
    patch: {},
    confidence: 'high',
    explainMore:
      'This is the most common way a radiogenomics result fails to replicate, and it is difficult to see from the inside because the model is genuinely predicting the target, just through a route that does not exist at a new hospital.',
  },
  {
    id: 'ks-2',
    rank: 2,
    kind: 'model',
    title: 'Run handcrafted radiomics as a baseline first',
    rationale:
      'With 380 patients, a deep network has far more parameters than you have examples. A fixed list of {{radiomics|shape, brightness and texture measurements}} has no parameters to overfit and takes seconds to run.',
    evidence: ['n=380, below the ~400 where deep encoders typically start to pay'],
    expectedPayoff: 'A defensible floor, and a fast answer about whether depth is worth it.',
    patch: {},
    confidence: 'medium',
    explainMore: 'Handcrafted radiomics features are the standard baseline in this literature.',
  },
  {
    id: 'ks-3',
    rank: 3,
    kind: 'target',
    title: 'A suggestion with no evidence (defect state)',
    rationale: 'This card demonstrates what the component does when a rule fires without citing data.',
    evidence: [],
    expectedPayoff: 'Nothing. This state should never ship.',
    patch: {},
    confidence: 'exploratory',
    explainMore: 'a suggestion without evidence is a horoscope.',
  },
];

const warnings: Warning[] = [
  {
    id: 'w1',
    severity: 'blocking',
    title: 'No candidate cleared the permutation null',
    detail:
      'Nothing in this dataset scored above what shuffled labels produce by chance. That is a real result, not a configuration problem.',
  },
  {
    id: 'w2',
    severity: 'caution',
    title: 'Interferon gamma response is 52% explained by acquisition site',
    detail: 'Validate this candidate with {{leave_site_out}} before believing it.',
    remedy: { label: 'Switch to leave-site-out', patch: {} },
  },
  {
    id: 'w3',
    severity: 'info',
    title: 'Every candidate that cleared the null is a module, not a single gene',
    detail: 'Individual genes are noisy across patients; averaging a co-regulated set cancels much of that noise.',
  },
];

const clinicalColumns: ClinicalColumn[] = [
  { name: 'sample_id', role: 'sample_id', kind: 'categorical', missingRate: 0, sampleValues: ['RG-A-0001', 'RG-A-0002'], issues: [] },
  { name: 'os_days', role: 'survival_time', kind: 'numeric', missingRate: 0, sampleValues: ['412', '866'], issues: [] },
  {
    name: 'enrollment_date',
    role: 'ignore',
    kind: 'categorical',
    missingRate: 0.04,
    sampleValues: ['2019-03-14', '03/14/2019', '14-Mar-2019', ''],
    issues: ['3 date formats in one column (YYYY-MM-DD, MM/DD/YYYY, DD-Mon-YYYY). These will not sort or subtract correctly until they are reconciled.'],
  },
  {
    name: 'sex',
    role: 'covariate',
    kind: 'categorical',
    missingRate: 0.28,
    sampleValues: ['Male', 'male', 'M', 'Female'],
    issues: ['6 distinct spellings collapse to 2 once case is ignored.', '28% of rows are missing a value.'],
  },
];

function makeEpochs(count: number, folds: number): EpochRecord[] {
  const rng = new Rng(7);
  const out: EpochRecord[] = [];
  for (let i = 0; i < count; i++) {
    const fold = Math.floor(i / Math.max(1, Math.floor(count / folds))) + 1;
    const t = (i % Math.max(1, Math.floor(count / folds))) / Math.max(1, Math.floor(count / folds));
    out.push({
      epoch: (i % 20) + 1,
      fold,
      trainLoss: 0.9 * Math.exp(-3 * t) + 0.08,
      valLoss: 0.85 * Math.exp(-2.4 * t) + 0.18 + (t > 0.6 ? (t - 0.6) * 0.5 : 0),
      trainMetric: 0.5 + 0.35 * (1 - Math.exp(-4 * t)),
      valMetric: 0.5 + 0.24 * (1 - Math.exp(-3.4 * t)) + rng.normal(0, 0.02),
      learningRate: 1e-3,
    });
  }
  return out;
}

function telemetryAt(phase: TrainingTelemetry['phase'], epochCount: number): TrainingTelemetry {
  const epochs = makeEpochs(epochCount, 3);
  return {
    phase,
    phaseProgress: 0.42,
    overallProgress: phase === 'done' ? 1 : 0.38,
    currentFold: phase === 'preprocessing' ? 0 : 2,
    totalFolds: 5,
    currentEpoch: 14,
    totalEpochs: 40,
    etaSeconds: phase === 'done' ? 0 : 26,
    epochs,
    liveMetrics: [
      { name: 'AUC', value: 0.71, ci95: [0.63, 0.78], higherIsBetter: true, nullValue: 0.5 },
    ],
    log: [],
    earlyStopTriggered: false,
    completedFolds: [
      { fold: 1, metric: 0.69, heldOutLabel: 'fold 1' },
      { fold: 2, metric: 0.74, heldOutLabel: 'fold 2' },
    ],
    divergenceEpoch: null,
  };
}

function makeGeneRankings(): GeneRanking[] {
  const rng = new Rng(11);
  const symbols = ['VEGFA', 'CA9', 'SLC2A1', 'LDHA', 'HIF1A', 'ADM', 'NDRG1', 'PGK1', 'MKI67', 'TOP2A', 'CCNB1', 'AURKA', 'PTPRC', 'CD68', 'CD3E', 'HLA-DRA'];
  return Array.from({ length: 260 }, (_, i) => {
    const score = rng.normal(0, 0.28);
    const q = Math.min(1, Math.abs(rng.normal(0, 0.4)) + (Math.abs(score) > 0.4 ? 0 : 0.3));
    return {
      geneId: `ENSG${String(i).padStart(11, '0')}`,
      geneSymbol: symbols[i % symbols.length] + (i >= symbols.length ? i : ''),
      score,
      ci95: [score - 0.12, score + 0.12] as [number, number],
      fdrQ: q,
      direction: score > 0 ? ('up' as const) : ('down' as const),
      moduleMemberships: i % 3 === 0 ? ['HALLMARK_HYPOXIA'] : i % 5 === 0 ? ['HALLMARK_G2M_CHECKPOINT'] : [],
    };
  });
}

function makeEmbedding(): EmbeddingPoint[] {
  const rng = new Rng(23);
  const sites = ['SITE-A', 'SITE-B', 'SITE-C', 'SITE-D'];
  const out: EmbeddingPoint[] = [];
  for (let i = 0; i < 220; i++) {
    const siteIdx = i % 4;
    // deliberate site clustering, so the batch-effect story is visible in the demo
    const cx0 = [-1.2, 1.1, 0.2, 1.9][siteIdx];
    const cy0 = [0.8, -1.0, 1.6, 0.9][siteIdx];
    const trueValue = rng.normal(0, 1);
    const predicted = trueValue * 0.55 + rng.normal(0, 0.7);
    for (const method of ['pca', 'umap'] as const) {
      out.push({
        sampleId: `RG-${sites[siteIdx].slice(-1)}-${String(i).padStart(4, '0')}`,
        x: cx0 + rng.normal(0, 0.55) + (method === 'umap' ? 0.4 : 0),
        y: cy0 + rng.normal(0, 0.55),
        method,
        trueValue,
        predictedValue: predicted,
        residual: trueValue - predicted,
        site: sites[siteIdx],
        modality: 'mri',
      });
    }
  }
  return out;
}

const baseExperiment: Experiment = {
  id: 'exp-a',
  name: 'Hypoxia · 5-fold',
  goal: 'predict_expression',
  datasetId: 'ds-demo-v3',
  datasetHash: 'a1b2c3d4e5f6',
  modalities: ['mri'],
  channels: {},
  preprocessing: MODALITY_REGISTRY.mri.defaultPreprocessing,
  roiSource: 'expert_segmentation',
  encoder: 'resnet3d',
  fusion: null,
  target: { kind: 'module_score', targetId: 'HALLMARK_HYPOXIA', binarizationRule: null, customThreshold: null },
  validation: { kind: 'kfold', folds: 5, seed: 42 },
  computeBudget: { maxEpochs: 40, patience: 6, batchSize: 8 },
  status: 'complete',
  provenance: {
    datasetHash: 'a1b2c3d4e5f6',
    codeVersion: 'workbench@0.1.0',
    createdBy: 'you',
    createdAt: '2026-07-02T10:00:00Z',
    lineage: ['exp-root'],
    recipeHash: '9f8e7d6c5b4a',
  },
  telemetry: null,
  result: null,
  forkedFrom: 'exp-root',
  originSuggestionId: null,
  createdAt: '2026-07-02T10:00:00Z',
};

// ---------------------------------------------------------------- page

export function KitchenSink() {
  const [report, setReport] = useState<DeidentReport | null>(null);
  const [failedReport, setFailedReport] = useState<DeidentReport | null>(null);
  const [columns, setColumns] = useState(clinicalColumns);
  const [embeddingMethod, setEmbeddingMethod] = useState<'pca' | 'umap'>('pca');
  const [attribution, setAttribution] = useState<Attribution | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const fixtures = privacyFixtures();
    fetch(asset('data/image-manifest.json'))
      .then((r) => r.json())
      .then((m) => withAssetBase(m))
      .then((m) => {
        setReport(runChecks(fixtures.find((f) => f.problems.length === 0)!, m.evidence));
        setFailedReport(runChecks(fixtures.find((f) => f.problems.some((p) => p.severity === 'fail'))!, m.evidence));
        const c = m.cases[0];
        setAttribution({
          sampleId: c.sampleId,
          method: 'gradcam',
          overlayUrls: c.overlayUrls,
          baseUrls: c.baseUrls,
          predicted: 0.62,
          actual: 0.71,
          qcFlags: [],
          confidence: 0.8,
          modality: c.modality,
          site: 'SITE-A',
          attentionOnTissue: c.attentionOnTissue,
        });
      })
      .catch((e) => console.error('kitchen-sink: image manifest failed to load', e));
  }, []);

  // drive the live-metric demo so the "not yet stable" transition is observable
  useEffect(() => {
    const t = setInterval(() => setTick((v) => (v + 1) % 30), 700);
    return () => clearInterval(t);
  }, []);

  const embedding = makeEmbedding();
  const rankings = makeGeneRankings();

  const comparable = compareExperiments([baseExperiment, { ...baseExperiment, id: 'b', encoder: 'resnet3d' }]);
  const caveated = compareExperiments([baseExperiment, { ...baseExperiment, id: 'b', encoder: 'radiomics_handcrafted' }]);
  const incomparable = compareExperiments([
    baseExperiment,
    {
      ...baseExperiment,
      id: 'b',
      name: 'Hypoxia · leave-site-out',
      validation: { kind: 'leave_site_out', seed: 7 },
      createdAt: '2026-07-03T10:00:00Z',
    },
  ]);

  return (
    <div className="p-4 flex flex-col gap-5 max-w-[1180px]">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl text-primary">Component system</h1>
        <p className="text-sec text-secondary max-w-[720px] leading-relaxed">
          The fourteen primitives , each in every state it can reach. The states worth looking
          hardest at are the ones a screen rarely shows during development and always shows a user:
          missing data, refused actions, and numbers that do not yet mean anything.
        </p>
      </header>

      {/* 1, MetricValue */}
      <Section n={1} name="MetricValue" note="Value + CI, tabular numerals, bar showing interval width against the no-skill line. There is no prop that hides the interval.">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          {metrics.map((m) => (
            <div key={m.label} className="flex flex-col gap-1">
              <span className="text-micro text-tertiary">{m.label}</span>
              <MetricValue metric={m.metric} showName />
            </div>
          ))}
          <div className="flex flex-col gap-1">
            <span className="text-micro text-tertiary">In a table cell (decimal-aligned)</span>
            <div className="flex flex-col items-end gap-1 pr-8">
              <MetricCell metric={metrics[0].metric} />
              <MetricCell metric={metrics[1].metric} />
            </div>
          </div>
        </div>
        <div className="flex gap-6 mt-3">
          <MetricValue metric={metrics[0].metric} size="sm" />
          <MetricValue metric={metrics[0].metric} size="md" />
          <MetricValue metric={metrics[0].metric} size="lg" />
        </div>
      </Section>

      {/* 2, ModalityChip */}
      <Section n={2} name="ModalityChip" note="Every modality in the registry. Colour is always paired with the two-letter glyph, so the encoding survives colourblindness and greyscale printing.">
        <div className="flex flex-wrap gap-2">
          {ALL_MODALITIES.map((m) => (
            <ModalityChip key={m} modality={m} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <ModalityChip modality="mri" channels={['T1', 'T1CE', 'T2', 'FLAIR']} />
          <ModalityChip modality="mri" channels={['T1', 'T2']} />
          <ModalityChip modality="mri" channels={[]} />
          <ModalityChip modality="ct" channels={['non-contrast']} selected onClick={ () => undefined} />
          <ModalityChip modality="pet" channels={['FDG']} size="sm" />
        </div>
      </Section>

      {/* 3, DeidentBadge */}
      <Section n={3} name="DeidentBadge" note="Click a badge for the check list. The failed state is non-dismissible: there is no close affordance and no prop to suppress it.">
        <div className="flex flex-wrap items-center gap-3">
          <DeidentBadge status="cleared" />
          <DeidentBadge status="pending" />
          <DeidentBadge status="quarantined" />
          <DeidentBadge status="failed" />
          {report && <DeidentBadge report={report} />}
          {failedReport && <DeidentBadge report={failedReport} />}
        </div>
      </Section>

      {/* 4, SuggestionCard */}
      <Section n={4} name="SuggestionCard" note="The teaching surface. Rationale in --teaching; evidence from the user's actual data; dismissal asks why in one click.">
        <div className="grid lg:grid-cols-2 gap-3">
          {suggestions.map((s) => (
            <SuggestionCard key={s.id} suggestion={s} onApply={ () => undefined} onDismiss={ () => undefined} />
          ))}
          <SuggestionCard suggestion={suggestions[1]} applied />
        </div>
      </Section>

      {/* 5, TermGloss */}
      <Section n={5} name="TermGloss" note="Every jargon term in the product, defined once. Purple dotted underline is a learnable convention: the system is explaining itself.">
        <p className="text-base text-secondary leading-[1.8] max-w-[760px]">
          {Object.keys(GLOSSARY).map((k, i) => (
            <span key={k}>
              {i > 0 && ' · '}
              <TermGloss term={k} />
            </span>
          ))}
        </p>
      </Section>

      {/* 6, PhaseProgress */}
      <Section n={6} name="PhaseProgress" note="Full and compact. The compact form must stay legible at 200px for embedding in list rows.">
        <div className="flex flex-col gap-4">
          {(['preprocessing', 'feature_extraction', 'training', 'validating', 'done'] as const).map((p) => (
            <div key={p} className="flex items-center gap-4">
              <span className="text-micro text-tertiary w-[120px] shrink-0">{p}</span>
              <PhaseProgress telemetry={telemetryAt(p, 24)} className="max-w-[520px]" />
            </div>
          ))}
          <div className="flex items-center gap-4">
            <span className="text-micro text-tertiary w-[120px] shrink-0">compact @200px</span>
            <div style={{ width: 200 }}>
              <PhaseProgress telemetry={telemetryAt('training', 24)} compact />
            </div>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-micro text-tertiary w-[120px] shrink-0">no run yet</span>
            <PhaseProgress telemetry={null} className="max-w-[520px]" />
          </div>
        </div>
      </Section>

      {/* 7, LiveMetricStrip */}
      <Section n={7} name="LiveMetricStrip" note="Cycles through the run so you can watch the unstable → provisional → settled transition. Before enough epochs, the number is withheld rather than styled differently.">
        <div className="flex flex-col gap-3">
          <LiveMetricStrip
            metrics={telemetryAt('training', 40).liveMetrics}
            epochs={makeEpochs(Math.max(1, tick * 2), 3)}
            completedFolds={Math.min(4, Math.floor(tick / 8))}
            totalFolds={5}
          />
          <div className="grid lg:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-micro text-tertiary">epoch 2 of 40, not yet stable</span>
              <LiveMetricStrip metrics={telemetryAt('training', 40).liveMetrics} epochs={makeEpochs(2, 1)} completedFolds={0} totalFolds={5} />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-micro text-tertiary">4 folds complete, settled</span>
              <LiveMetricStrip metrics={telemetryAt('training', 40).liveMetrics} epochs={makeEpochs(90, 4)} completedFolds={4} totalFolds={5} />
            </div>
          </div>
        </div>
      </Section>

      {/* 8, CsvColumnMapper */}
      <Section n={8} name="CsvColumnMapper" note="Detected type, sample values, missing rate and role. Issues sit beside the column they concern. Required roles are flagged when the goal needs them.">
        <CsvColumnMapper
          columns={columns}
          goal="fusion_survival"
          onChange={(name, role) => setColumns((c) => c.map((col) => (col.name === name ? { ...col, role } : col)))}
        />
      </Section>

      {/* 9, GeneRankTable */}
      <Section n={9} name="GeneRankTable" note="Virtualized over 260 rows, sortable, searchable by symbol or Ensembl ID. Effect bars are centred on zero so direction reads at a glance.">
        <GeneRankTable rankings={rankings} height={260} highlightModuleId="HALLMARK_HYPOXIA" />
      </Section>

      {/* 10, AttributionViewer */}
      <Section n={10} name="AttributionViewer" note="Viewer mode comes from the modality registry, slice scroll here, tile mosaic for slides. Scroll the image to move through the volume.">
        {attribution ? (
          <div className="max-w-[420px]">
            <AttributionViewer attribution={attribution} onFlag={ () => undefined} />
          </div>
        ) : (
          <Spinner label="loading image manifest…" />
        )}
      </Section>

      {/* 11, EmbeddingScatter */}
      <Section n={11} name="EmbeddingScatter" note="Drag to lasso. Colour by site to see the deliberate batch clustering in this fixture. That separation is what a user is meant to discover for themselves.">
        <EmbeddingScatter
          points={embedding}
          method={embeddingMethod}
          onMethodChange={setEmbeddingMethod}
          height={320}
          actions={[
            { label: 'Inspect these cases', onRun: () => undefined },
            { label: 'Refit excluding these', onRun: () => undefined },
          ]}
        />
      </Section>

      {/* 12, ProvenanceStrip */}
      <Section n={12} name="ProvenanceStrip" note="Click a hash to copy it. The lineage drawer walks the fork chain back to the original run.">
        <ProvenanceStrip provenance={baseExperiment.provenance} lineageExperiments={[{ ...baseExperiment, id: 'exp-root', name: 'Hypoxia · first pass' }]} />
      </Section>

      {/* 13, ComparabilityBadge */}
      <Section n={13} name="ComparabilityBadge" note="All three verdicts. Open the incomparable one, the refusal names which field blocks the comparison and why.">
        <div className="flex flex-wrap items-center gap-3">
          <ComparabilityBadge report={comparable} />
          <ComparabilityBadge report={caveated} />
          <ComparabilityBadge report={incomparable} />
        </div>
      </Section>

      {/* 14, WarningRow */}
      <Section n={14} name="WarningRow" note="Three severities. The remedy is inline, because a warning you cannot act on from where you read it gets ignored.">
        <div className="flex flex-col gap-2">
          {warnings.map((w) => (
            <WarningRow key={w.id} warning={w} onRemedy={ () => undefined} />
          ))}
        </div>
      </Section>

      {/* supporting atoms */}
      <Section n={null} name="Supporting atoms" note="Buttons, empty states and the explicit representations of missing data required by .">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary">Run</Button>
            <Button variant="secondary">Fork</Button>
            <Button variant="ghost">Dismiss</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="primary" size="sm">
              Small
            </Button>
          </div>

          <ActionWithReason
            label="Run"
            reason="Survival requires both a time and an event column. Map them in step 2."
            onClick={ () => undefined}
          />
          <ActionWithReason label="Run" reason={null} onClick={ () => undefined} />

          <div className="flex flex-wrap items-center gap-6">
            <StatPair label="samples" value="380" />
            <StatPair label="dropped" value="144" tone="caution" title="Lack a required modality" />
            <StatPair label="q < 0.05" value="41" tone="positive" />
            <div className="flex items-center gap-2 text-sec text-tertiary">
              missing value <Missing />
            </div>
            <div className="flex items-center gap-2 text-sec text-tertiary">
              not acquired <HatchedCell title="FLAIR not acquired at this site" />
            </div>
            <Spinner label="running feasibility scan…" />
          </div>

          <Panel title="Empty state">
            <EmptyState
              title="No experiments yet"
              detail="Run the feasibility scan first if you are not sure what to ask. It will propose a target and prefill the composer."
              action={<Button variant="primary">Run feasibility scan</Button>}
            />
          </Panel>
        </div>
      </Section>
    </div>
  );
}

function Section({
  n,
  name,
  note,
  children,
}: {
  n: number | null;
  name: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-1 border-b border-subtle pb-1.5">
        <div className="flex items-baseline gap-2">
          {n !== null && <span className="num text-micro text-tertiary">{String(n).padStart(2, '0')}</span>}
          <h2 className="text-md text-primary">{name}</h2>
        </div>
        <p className="text-sec text-tertiary max-w-[760px] leading-snug">{note}</p>
      </div>
      <div className="pt-1">{children}</div>
    </section>
  );
}
