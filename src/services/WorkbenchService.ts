/**
 * Service interface, . Screens import this and never the implementation.
 *
 * Phase 6 swaps in HttpWorkbenchService behind VITE_USE_REAL_BACKEND, hitting a FastAPI
 * service that wraps the author's model as EncoderId 'user_model'. Nothing above this
 * boundary changes when that happens, which is the point of having it.
 */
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

export interface WorkbenchService {
  // ---- ingest ----
  uploadImages(files: File[]): Promise<DeidentReport[]>;
  clearStudy(studyId: string, attestation: Attestation): Promise<DeidentReport>;
  parseExpressionCsv(file: File): Promise<ExpressionMatrixDraft>;
  commitExpressionMatrix(draft: ExpressionMatrixDraft): Promise<ExpressionMatrix>;
  parseClinicalCsv(file: File): Promise<ClinicalTableDraft>;
  joinDataset(spec: DatasetSpec): Promise<Dataset>;

  // ---- advise + screen ----
  profileDataset(datasetId: string): Promise<DatasetProfile>;
  getSuggestions(datasetId: string, goal: Goal): Promise<Suggestion[]>;
  runFeasibilityScan(datasetId: string, onProgress?: (p: ScanProgress) => void): Promise<FeasibilityScan>;

  // ---- experiment ----
  createExperiment(draft: ExperimentDraft): Promise<Experiment>;
  runExperiment(id: string): Promise<void>;
  subscribeToRun(id: string, cb: (t: TrainingTelemetry) => void): () => void;
  cancelRun(id: string): Promise<void>;
  forkExperiment(id: string, overrides: Partial<Experiment>): Promise<Experiment>;
  addQcFlag(experimentId: string, sampleId: string, flag: QcFlagDraft): Promise<void>;

  // ---- reads the screens need that 's sketch omits ----
  listExperiments(): Promise<Experiment[]>;
  getExperiment(id: string): Promise<Experiment | null>;
  listDatasets(): Promise<Dataset[]>;
  getDataset(id: string): Promise<Dataset | null>;
  getFeasibilityScan(datasetId: string): Promise<FeasibilityScan | null>;
  deleteExperiment(id: string): Promise<void>;
}
