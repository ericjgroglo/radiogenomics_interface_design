/**
 * Workspace state. Zustand, one store. The app is not large enough to need slicing, and
 * a single store keeps the "what has the user done so far" question answerable in one place.
 *
 * Deliberately *not* in here: anything derivable. Suggestions, comparability verdicts and
 * results are computed from the dataset and the experiments on demand, so there is no way
 * for a cached suggestion to disagree with the data it claims to cite.
 */
import { create } from 'zustand';
import type {
  Dataset,
  DeidentReport,
  DismissReason,
  Experiment,
  ExperimentDraft,
  FeasibilityScan,
  Goal,
  SuggestionDismissal,
} from '@/types/domain';
import { getService } from '@/services';
import { DEMO_DATASET_ID } from '@/lib/workspace-data';

interface WorkspaceState {
  // ---- data ----
  datasets: Dataset[];
  activeDatasetId: string;
  experiments: Experiment[];
  scans: Record<string, FeasibilityScan>;
  stagedReports: DeidentReport[];
  goal: Goal;
  dismissals: SuggestionDismissal[];
  /** experiment ids currently pinned into the comparison view */
  comparisonIds: string[];
  loading: boolean;

  // ---- actions ----
  init: () => Promise<void>;
  setGoal: (goal: Goal) => void;
  setActiveDataset: (id: string) => void;
  refreshExperiments: () => Promise<void>;
  createExperiment: (draft: ExperimentDraft) => Promise<Experiment>;
  runExperiment: (id: string) => Promise<void>;
  forkExperiment: (id: string, overrides: Partial<Experiment>) => Promise<Experiment>;
  cancelRun: (id: string) => Promise<void>;
  deleteExperiment: (id: string) => Promise<void>;
  setScan: (datasetId: string, scan: FeasibilityScan) => void;
  setStagedReports: (reports: DeidentReport[]) => void;
  updateStagedReport: (report: DeidentReport) => void;
  addDataset: (dataset: Dataset) => void;
  dismissSuggestion: (suggestionId: string, datasetId: string, reason: DismissReason) => void;
  toggleComparison: (id: string) => void;
  setComparison: (ids: string[]) => void;
}

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  datasets: [],
  activeDatasetId: DEMO_DATASET_ID,
  experiments: [],
  scans: {},
  stagedReports: [],
  goal: 'discovery',
  dismissals: [],
  comparisonIds: [],
  loading: true,

  async init() {
    const service = getService();
    const [datasets, experiments] = await Promise.all([service.listDatasets(), service.listExperiments()]);
    set({ datasets, experiments, loading: false });
  },

  setGoal(goal) {
    set({ goal });
  },

  setActiveDataset(id) {
    set({ activeDatasetId: id });
  },

  async refreshExperiments() {
    set({ experiments: await getService().listExperiments() });
  },

  async createExperiment(draft) {
    const exp = await getService().createExperiment(draft);
    await get().refreshExperiments;
    return exp;
  },

  async runExperiment(id) {
    const service = getService();
    await service.runExperiment(id);

    // Keep the store in step with the stream so list rows show live progress without every
    // screen subscribing separately. `subscribeToRun` may invoke the callback synchronously
    // if telemetry already exists, so the unsubscribe handle is held in a mutable box rather
    // than a const the callback would read before initialization.
    const handle: { off: (() => void) | null } = { off: null };
    handle.off = service.subscribeToRun(id, (telemetry) => {
      set((state) => ({
        experiments: state.experiments.map((e) =>
          e.id === id
            ? { ...e, telemetry, status: telemetry.phase === 'done' ? 'complete' : 'running' }
            : e,
        ),
      }));
      if (telemetry.phase === 'done') {
        handle.off?.();
        void get().refreshExperiments;
      }
    });
    await get().refreshExperiments;
  },

  async forkExperiment(id, overrides) {
    const exp = await getService().forkExperiment(id, overrides);
    await get().refreshExperiments;
    return exp;
  },

  async cancelRun(id) {
    await getService().cancelRun(id);
    await get().refreshExperiments;
  },

  async deleteExperiment(id) {
    await getService().deleteExperiment(id);
    set((s) => ({ comparisonIds: s.comparisonIds.filter((c) => c !== id) }));
    await get().refreshExperiments;
  },

  setScan(datasetId, scan) {
    set((s) => ({ scans: { ...s.scans, [datasetId]: scan } }));
  },

  setStagedReports(reports) {
    set({ stagedReports: reports });
  },

  updateStagedReport(report) {
    set((s) => ({
      stagedReports: s.stagedReports.map((r) => (r.studyId === report.studyId ? report : r)),
    }));
  },

  addDataset(dataset) {
    set((s) => ({ datasets: [...s.datasets.filter((d) => d.id !== dataset.id), dataset], activeDatasetId: dataset.id }));
  },

  dismissSuggestion(suggestionId, datasetId, reason) {
    set((s) => ({
      dismissals: [...s.dismissals, { suggestionId, datasetId, reason, at: new Date().toISOString() }],
    }));
  },

  toggleComparison(id) {
    set((s) => ({
      comparisonIds: s.comparisonIds.includes(id)
        ? s.comparisonIds.filter((c) => c !== id)
        : [...s.comparisonIds, id],
    }));
  },

  setComparison(ids) {
    set({ comparisonIds: ids });
  },
}));

/** Selector used in more than one screen. */
export const selectActiveDataset = (s: WorkspaceState): Dataset | undefined =>
  s.datasets.find((d) => d.id === s.activeDatasetId);

