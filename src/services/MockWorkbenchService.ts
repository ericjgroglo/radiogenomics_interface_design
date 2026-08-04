/**
 * MockWorkbenchService, .
 *
 * Streams telemetry on a timer with realistic epoch pacing, loss curves that plateau and
 * occasionally overfit, and results that respond honestly to the recipe. The honesty is
 * not implemented here: it lives in lib/oracle.ts, which cross-validates against the real
 * planted structure. This class is the transport.
 */
import type { WorkbenchService } from './WorkbenchService';
import type {
  Attestation,
  ClinicalTableDraft,
  Dataset,
  DatasetProfile,
  DatasetSpec,
  DeidentReport,
  Experiment,
  ExperimentDraft,
  ExpressionMatrix,
  ExpressionMatrixDraft,
  FeasibilityScan,
  Goal,
  QcFlag,
  QcFlagDraft,
  Suggestion,
  TrainingTelemetry,
} from '@/types/domain';
import { buildClinicalDraft, buildExpressionDraft, buildJoinReport, parseCsvFile } from '@/lib/csv';
import { applyClearance, runChecks, validateClearance } from '@/lib/deident';
import { getSuggestions as computeSuggestions } from '@/lib/advisor';
import { runFeasibilityScan as computeScan, type ScanProgress } from '@/lib/feasibility';
import { computeResult, recipeHash, resolveTarget, assembleFeatures, buildFolds, type ImageManifest } from '@/lib/oracle';
import { planRun, startRun } from '@/lib/training';
import { privacyFixtures } from '@/lib/synth';
import { shortHash } from '@/lib/rng';
import {
  DEMO_DATASET_ID,
  getDatasetProfile,
  getDemoDataset,
  getSamples,
} from '@/lib/workspace-data';
import { asset, withAssetBase } from '@/lib/assets';

const CODE_VERSION = 'workbench@0.1.0';
const OPERATOR = 'you';

let manifestPromise: Promise<ImageManifest | null> | null = null;
function loadImageManifest(): Promise<ImageManifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetch(asset('data/image-manifest.json'))
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => (m ? withAssetBase(m) : null))
      .catch(() => null);
  }
  return manifestPromise;
}

/** A little latency, so loading states are exercised rather than theoretical. */
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class MockWorkbenchService implements WorkbenchService {
  private experiments = new Map<string, Experiment>;
  private datasets = new Map<string, Dataset>;
  private scans = new Map<string, FeasibilityScan>;
  private reports = new Map<string, DeidentReport>;
  private expressionMatrices = new Map<string, ExpressionMatrix>;
  private runCancels = new Map<string, () => void>;
  private runSubscribers = new Map<string, Set<(t: TrainingTelemetry) => void>>;
  private counter = 0;

  constructor() {
    const demo = getDemoDataset();
    this.datasets.set(demo.id, demo);
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${shortHash(`${prefix}:${this.counter}:${Date.now()}`, 6)}`;
  }

  // ------------------------------------------------------------ ingest

  async uploadImages(files: File[]): Promise<DeidentReport[]> {
    await delay(500);
    const manifest = await loadImageManifest();
    const evidenceUrls = manifest?.evidence ?? {};

    // The demo batch is the fixture set; a real upload maps files onto it by position
    // so the privacy surfaces have genuine evidence to display.
    const fixtures = privacyFixtures();
    const chosen = files.length > 0 ? fixtures.slice(0, Math.max(files.length, 6)) : fixtures;

    const reports = chosen.map((f, i) => {
      const report = runChecks(f, evidenceUrls);
      const named = files[i]
        ? { ...report, studyId: `${report.studyId}` }
        : report;
      this.reports.set(named.studyId, named);
      return named;
    });
    return reports;
  }

  async clearStudy(studyId: string, attestation: Attestation): Promise<DeidentReport> {
    await delay(220);
    const report = this.reports.get(studyId);
    if (!report) throw new Error(`No de-identification report for study ${studyId}`);
    const problem = validateClearance(report, attestation);
    if (problem) throw new Error(problem.reason);
    const cleared = applyClearance(report, attestation);
    this.reports.set(studyId, cleared);
    return cleared;
  }

  async listDeidentReports(): Promise<DeidentReport[]> {
    return [...this.reports.values()];
  }

  async parseExpressionCsv(file: File): Promise<ExpressionMatrixDraft> {
    const grid = await parseCsvFile(file);
    await delay(320);
    return buildExpressionDraft(file.name, grid, false);
  }

  async commitExpressionMatrix(draft: ExpressionMatrixDraft): Promise<ExpressionMatrix> {
    if (!draft.unitsConfirmed) {
      // silently inferring expression units is a listed failure. The service refuses
      // rather than trusting the screen to have asked.
      throw new Error(
        'Expression units have not been confirmed. The workbench will not commit a matrix whose units it only guessed at.',
      );
    }
    await delay(280);
    const matrix: ExpressionMatrix = {
      id: this.nextId('expr'),
      filename: draft.filename,
      geneIds: draft.geneIds,
      sampleIds: draft.sampleIds,
      units: draft.inferredUnits,
      normalization: draft.inferredNormalization,
      platform: 'rnaseq_bulk',
      values: draft.values,
      uploadedAt: new Date().toISOString(),
      hash: draft.hash,
    };
    this.expressionMatrices.set(matrix.id, matrix);
    return matrix;
  }

  async parseClinicalCsv(file: File): Promise<ClinicalTableDraft> {
    const grid = await parseCsvFile(file);
    await delay(260);
    return buildClinicalDraft(file.name, grid);
  }

  async joinDataset(spec: DatasetSpec): Promise<Dataset> {
    await delay(400);
    const matrix = spec.expressionMatrixId ? this.expressionMatrices.get(spec.expressionMatrixId) : null;
    const imagingIds = getSamples().map((s) => s.sampleId);
    const expressionIds = matrix?.sampleIds ?? imagingIds;

    const base = buildJoinReport(imagingIds, expressionIds);
    const accepted = new Map(spec.acceptedFuzzyJoins.map((c) => [c.imagingSampleId, c]));
    const joinReport = {
      ...base,
      fuzzyCandidates: base.fuzzyCandidates.map((c) => accepted.get(c.imagingSampleId) ?? c),
    };
    const confirmed = joinReport.fuzzyCandidates.filter((c) => c.accepted === true);

    const dataset: Dataset = {
      id: this.nextId('ds'),
      name: spec.name,
      hash: shortHash(`${spec.name}:${joinReport.matched.length}:${matrix?.hash ?? 'demo'}:${confirmed.length}`),
      createdAt: new Date().toISOString(),
      sampleIds: [...joinReport.matched, ...confirmed.map((c) => c.imagingSampleId)],
      studyIds: spec.studyIds,
      expressionMatrixId: spec.expressionMatrixId,
      clinicalTableId: spec.clinicalTableId,
      joinReport,
    };
    this.datasets.set(dataset.id, dataset);
    return dataset;
  }

  // ------------------------------------------------------------ advise + screen

  async profileDataset(_datasetId: string): Promise<DatasetProfile> {
    await delay(120);
    return getDatasetProfile();
  }

  async getSuggestions(datasetId: string, goal: Goal): Promise<Suggestion[]> {
    await delay(140);
    return computeSuggestions({
      profile: getDatasetProfile(),
      goal,
      scan: this.scans.get(datasetId) ?? null,
    });
  }

  async runFeasibilityScan(datasetId: string, onProgress?: (p: ScanProgress) => void): Promise<FeasibilityScan> {
    // Yield to the event loop between phases so the progress UI actually paints. The scan
    // is real work, a few hundred milliseconds, and pretending otherwise would make the
    // phase display a lie.
    await delay(80);
    const { scan } = await new Promise<{ scan: FeasibilityScan }>((resolve) => {
      setTimeout(() => resolve(computeScan(datasetId, onProgress)), 30);
    });
    this.scans.set(datasetId, scan);
    return scan;
  }

  async getFeasibilityScan(datasetId: string): Promise<FeasibilityScan | null> {
    return this.scans.get(datasetId) ?? null;
  }

  // ------------------------------------------------------------ experiments

  async createExperiment(draft: ExperimentDraft): Promise<Experiment> {
    await delay(160);
    const id = this.nextId('exp');
    const createdAt = new Date().toISOString();
    const parent = draft.forkedFrom ? this.experiments.get(draft.forkedFrom) : null;

    const experiment: Experiment = {
      ...draft,
      id,
      status: 'draft',
      createdAt,
      telemetry: null,
      result: null,
      provenance: {
        datasetHash: draft.datasetHash,
        codeVersion: CODE_VERSION,
        createdBy: OPERATOR,
        createdAt,
        lineage: parent ? [...parent.provenance.lineage, parent.id] : [],
        recipeHash: recipeHash(draft),
      },
    };
    this.experiments.set(id, experiment);
    return experiment;
  }

  async runExperiment(id: string): Promise<void> {
    const exp = this.experiments.get(id);
    if (!exp) throw new Error(`No experiment ${id}`);

    const manifest = await loadImageManifest();
    const oracle = computeResult(exp, manifest);

    // Fold labels have to match what the run will actually hold out, so the live fold
    // table and the results table agree.
    const bundle = assembleFeatures(exp);
    const { labels } = buildFolds(exp, bundle.sampleIdx);
    const target = resolveTarget(exp);

    const plan = planRun(
      exp,
      oracle.finalMetric,
      oracle.result.metrics[0],
      oracle.effectiveN,
      oracle.droppedN,
      labels,
    );

    this.experiments.set(id, { ...exp, status: 'running' });

    const emit = (t: TrainingTelemetry) => {
      const current = this.experiments.get(id);
      if (!current) return;
      this.experiments.set(id, { ...current, telemetry: t });
      for (const cb of this.runSubscribers.get(id) ?? []) cb(t);
    };

    const cancel = startRun(
      exp,
      plan,
      emit,
      (finalTelemetry) => {
        const current = this.experiments.get(id);
        if (!current) return;
        this.experiments.set(id, {
          ...current,
          status: 'complete',
          telemetry: finalTelemetry,
          // The oracle's per-fold numbers are authoritative; the live view was an animation
          // converging on them, and now the two agree.
          result: {
            ...oracle.result,
            perFold: oracle.result.perFold.length ? oracle.result.perFold : finalTelemetry.completedFolds,
          },
          name: current.name || (target?.label ?? 'Experiment'),
        });
        this.runCancels.delete(id);
        for (const cb of this.runSubscribers.get(id) ?? []) cb(finalTelemetry);
      },
    );

    this.runCancels.set(id, cancel);
  }

  subscribeToRun(id: string, cb: (t: TrainingTelemetry) => void): () => void {
    const set = this.runSubscribers.get(id) ?? new Set;
    set.add(cb);
    this.runSubscribers.set(id, set);

    const current = this.experiments.get(id);
    if (current?.telemetry) cb(current.telemetry);

    return () => {
      set.delete(cb);
      if (set.size === 0) this.runSubscribers.delete(id);
    };
  }

  async cancelRun(id: string): Promise<void> {
    // Immediate, always. No await before the cancel fires.
    this.runCancels.get(id)?.();
    this.runCancels.delete(id);
    const exp = this.experiments.get(id);
    if (exp) this.experiments.set(id, { ...exp, status: 'cancelled' });
  }

  async forkExperiment(id: string, overrides: Partial<Experiment>): Promise<Experiment> {
    const parent = this.experiments.get(id);
    if (!parent) throw new Error(`No experiment ${id}`);

    const draft: ExperimentDraft = {
      name: overrides.name ?? `${parent.name} (fork)`,
      goal: overrides.goal ?? parent.goal,
      datasetId: overrides.datasetId ?? parent.datasetId,
      datasetHash: overrides.datasetHash ?? parent.datasetHash,
      modalities: overrides.modalities ?? parent.modalities,
      channels: overrides.channels ?? parent.channels,
      preprocessing: overrides.preprocessing ?? parent.preprocessing,
      roiSource: overrides.roiSource ?? parent.roiSource,
      encoder: overrides.encoder ?? parent.encoder,
      fusion: overrides.fusion !== undefined ? overrides.fusion : parent.fusion,
      target: overrides.target ?? parent.target,
      validation: overrides.validation ?? parent.validation,
      computeBudget: overrides.computeBudget ?? parent.computeBudget,
      forkedFrom: id,
      originSuggestionId: overrides.originSuggestionId ?? null,
    };
    return this.createExperiment(draft);
  }

  async addQcFlag(experimentId: string, sampleId: string, flag: QcFlagDraft): Promise<void> {
    const exp = this.experiments.get(experimentId);
    if (!exp?.result) return;
    const qcFlag: QcFlag = {
      ...flag,
      id: this.nextId('qc'),
      flaggedAt: new Date().toISOString(),
    };
    this.experiments.set(experimentId, {
      ...exp,
      result: {
        ...exp.result,
        attributions: exp.result.attributions.map((a) =>
          a.sampleId === sampleId ? { ...a, qcFlags: [...a.qcFlags, qcFlag] } : a,
        ),
      },
    });
  }

  // ------------------------------------------------------------ reads

  async listExperiments(): Promise<Experiment[]> {
    return [...this.experiments.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getExperiment(id: string): Promise<Experiment | null> {
    return this.experiments.get(id) ?? null;
  }

  async listDatasets(): Promise<Dataset[]> {
    return [...this.datasets.values()];
  }

  async getDataset(id: string): Promise<Dataset | null> {
    return this.datasets.get(id) ?? getDemoDataset0(id);
  }

  async deleteExperiment(id: string): Promise<void> {
    this.runCancels.get(id)?.();
    this.experiments.delete(id);
  }
}

function getDemoDataset0(id: string): Dataset | null {
  return id === DEMO_DATASET_ID ? getDemoDataset() : null;
}
