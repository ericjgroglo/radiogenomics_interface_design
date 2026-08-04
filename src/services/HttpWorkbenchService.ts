/**
 * Phase 6, the real-backend slice.
 *
 * Wraps a FastAPI service that serves one recipe path with the author's in-progress model
 * as EncoderId 'user_model'. Everything else falls through to the mock, which is the
 * honest shape of a partial integration: the app must keep working when the backend only
 * covers part of the surface.
 *
 * forbids hardcoding the author's model anywhere outside the EncoderId slot. This
 * class routes on `encoder === 'user_model'` and nothing else, no screen, no reducer and
 * no type knows this backend exists.
 */
import type { WorkbenchService } from './WorkbenchService';
import { MockWorkbenchService } from './MockWorkbenchService';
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
  QcFlagDraft,
  Suggestion,
  TrainingTelemetry,
} from '@/types/domain';
import type { ScanProgress } from '@/lib/feasibility';

export class HttpWorkbenchService implements WorkbenchService {
  private fallback = new MockWorkbenchService;

  constructor(private baseUrl: string) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} failed: ${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  }

  /** Only runs served by the real backend are routed there. */
  private servedRemotely(exp: Experiment | null): boolean {
    return exp?.encoder === 'user_model';
  }

  // ---- routed ----

  async runExperiment(id: string): Promise<void> {
    const exp = await this.fallback.getExperiment(id);
    if (!this.servedRemotely(exp)) return this.fallback.runExperiment(id);

    await this.post('/runs', { experiment: exp });

    // Server-sent events carry telemetry in the same shape the mock emits, so the live
    // training view is unchanged.
    const source = new EventSource(`${this.baseUrl}/runs/${id}/stream`);
    source.onmessage = (event) => {
      const telemetry = JSON.parse(event.data) as TrainingTelemetry;
      if (telemetry.phase === 'done') source.close;
    };
  }

  async cancelRun(id: string): Promise<void> {
    const exp = await this.fallback.getExperiment(id);
    if (this.servedRemotely(exp)) {
      await this.post(`/runs/${id}/cancel`, {});
      return;
    }
    return this.fallback.cancelRun(id);
  }

  // ---- delegated ----

  uploadImages(files: File[]): Promise<DeidentReport[]> {
    return this.fallback.uploadImages(files);
  }
  clearStudy(studyId: string, attestation: Attestation): Promise<DeidentReport> {
    return this.fallback.clearStudy(studyId, attestation);
  }
  parseExpressionCsv(file: File): Promise<ExpressionMatrixDraft> {
    return this.fallback.parseExpressionCsv(file);
  }
  commitExpressionMatrix(draft: ExpressionMatrixDraft): Promise<ExpressionMatrix> {
    return this.fallback.commitExpressionMatrix(draft);
  }
  parseClinicalCsv(file: File): Promise<ClinicalTableDraft> {
    return this.fallback.parseClinicalCsv(file);
  }
  joinDataset(spec: DatasetSpec): Promise<Dataset> {
    return this.fallback.joinDataset(spec);
  }
  profileDataset(datasetId: string): Promise<DatasetProfile> {
    return this.fallback.profileDataset(datasetId);
  }
  getSuggestions(datasetId: string, goal: Goal): Promise<Suggestion[]> {
    return this.fallback.getSuggestions(datasetId, goal);
  }
  runFeasibilityScan(datasetId: string, onProgress?: (p: ScanProgress) => void): Promise<FeasibilityScan> {
    return this.fallback.runFeasibilityScan(datasetId, onProgress);
  }
  createExperiment(draft: ExperimentDraft): Promise<Experiment> {
    return this.fallback.createExperiment(draft);
  }
  subscribeToRun(id: string, cb: (t: TrainingTelemetry) => void): () => void {
    return this.fallback.subscribeToRun(id, cb);
  }
  forkExperiment(id: string, overrides: Partial<Experiment>): Promise<Experiment> {
    return this.fallback.forkExperiment(id, overrides);
  }
  addQcFlag(experimentId: string, sampleId: string, flag: QcFlagDraft): Promise<void> {
    return this.fallback.addQcFlag(experimentId, sampleId, flag);
  }
  listExperiments(): Promise<Experiment[]> {
    return this.fallback.listExperiments();
  }
  getExperiment(id: string): Promise<Experiment | null> {
    return this.fallback.getExperiment(id);
  }
  listDatasets(): Promise<Dataset[]> {
    return this.fallback.listDatasets();
  }
  getDataset(id: string): Promise<Dataset | null> {
    return this.fallback.getDataset(id);
  }
  getFeasibilityScan(datasetId: string): Promise<FeasibilityScan | null> {
    return this.fallback.getFeasibilityScan(datasetId);
  }
  deleteExperiment(id: string): Promise<void> {
    return this.fallback.deleteExperiment(id);
  }
}
