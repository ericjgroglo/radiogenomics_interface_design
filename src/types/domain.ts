/**
 * Domain contract, The design brief.
 *
 * Everything downstream (services, screens, tests) types against this file. Types the
 * spec references without declaring (Warning, QcFlag, Dataset, the *Draft shapes) are
 * declared here too, marked with the section that implies them.
 */

// ---------- Modality abstraction (the expandability mechanism) ----------

export type ModalityId = 'mri' | 'ct' | 'pet' | 'he' | 'ihc' | 'special_stain' | 'wsi';

export type ModalityClass = 'volumetric' | 'planar' | 'slide';

export interface ModalityProfile {
  id: ModalityId;
  label: string;
  klass: ModalityClass;
  /** named channels/sequences/stains, e.g. ['T1','T1CE','T2','FLAIR'] or ['Ki67','GFAP'] */
  channels: string[];
  defaultPreprocessing: PreprocessingStep[];
  compatibleEncoders: EncoderId[];
  /** how results are visualized: slice scroll, single image, or tile mosaic */
  viewer: 'slice_scroll' | 'single' | 'tile_mosaic';
  /** slide modalities need stain normalization; volumetric need registration */
  notes: string;
  /** which color token encodes this modality; paired with a glyph, never used alone */
  colorVar: string;
  /** short glyph so modality is legible without color ( accessibility) */
  glyph: string;
  /** de-identification checks that apply to this modality */
  deidentChecks: DeidentCheckId[];
}

// ---------- Preprocessing ----------

export type PreprocessingStepId =
  | 'resample_iso'
  | 'n4_bias_correction'
  | 'skull_strip'
  | 'zscore_intensity'
  | 'register_to_t1'
  | 'window_level'
  | 'suv_normalize'
  | 'stain_normalize_macenko'
  | 'tile_extract'
  | 'tissue_mask'
  | 'downsample_20x';

export interface PreprocessingStep {
  id: PreprocessingStepId;
  label: string;
  /** true when removing it would invalidate the modality's comparability */
  required: boolean;
  params?: Record<string, string | number | boolean>;
}

// ---------- Imaging ----------

export interface ImagingStudy {
  id: string;
  sampleId: string; // joins to the expression matrix
  modality: ModalityId;
  availableChannels: string[];
  hasSegmentation: boolean;
  segmentationSource: 'expert' | 'automated' | null;
  acquisitionSite: string;
  deidentStatus: DeidentStatus;
  previewUrl: string;
}

// ---------- Genomic input ----------

export type ExpressionUnits = 'tpm' | 'fpkm' | 'counts' | 'log2_tpm' | 'unknown';
export type ExpressionNormalization = 'none' | 'log2' | 'zscore' | 'vst' | 'unknown';
export type ExpressionPlatform = 'rnaseq_bulk' | 'microarray' | 'nanostring' | 'other';

export interface ExpressionMatrix {
  id: string;
  filename: string;
  geneIds: string[]; // rows
  sampleIds: string[]; // columns
  units: ExpressionUnits;
  normalization: ExpressionNormalization;
  platform: ExpressionPlatform;
  values: number[][]; // genes × samples
  uploadedAt: string;
  hash: string;
}

export type GeneIdType = 'hgnc_symbol' | 'ensembl' | 'entrez' | 'probe_id' | 'unknown';

export interface GeneModule {
  id: string;
  label: string; // e.g. 'Hypoxia (Hallmark)' or 'PC1'
  source: 'hallmark' | 'user_defined' | 'derived_pc' | 'derived_nmf';
  geneIds: string[];
  varianceExplained: number | null;
}

export interface ClinicalTable {
  id: string;
  sampleIds: string[];
  columns: ClinicalColumn[];
  /** row-major values keyed by column name, retained for the mapper preview */
  rows: Record<string, string>[];
}

export type ClinicalRole =
  | 'sample_id'
  | 'survival_time'
  | 'survival_event'
  | 'covariate'
  | 'site'
  | 'ignore';

export interface ClinicalColumn {
  name: string;
  role: ClinicalRole;
  kind: 'numeric' | 'categorical' | 'boolean';
  missingRate: number;
  /** first few raw values, so the mapper can show what it is deciding about */
  sampleValues: string[];
  /** parser notes, e.g. 'mixed date formats detected' */
  issues: string[];
}

// ---------- Privacy ----------

export type DeidentStatus = 'cleared' | 'pending' | 'failed' | 'quarantined';

export type DeidentCheckId =
  | 'header_phi'
  | 'burned_in_text'
  | 'date_shift'
  | 'id_mapping'
  | 'private_tags'
  | 'slide_label_strip'
  | 'face_removal';

export interface DeidentReport {
  studyId: string;
  status: DeidentStatus;
  checks: DeidentCheck[];
  clearedBy: string | null;
  clearedAt: string | null;
}

export interface DeidentCheck {
  id: DeidentCheckId;
  label: string;
  result: 'pass' | 'fail' | 'not_applicable' | 'manual_review';
  detail: string;
  /** offending DICOM tags / detected text regions, for the review UI */
  evidence: string[];
  /** image crops backing the evidence, forbids attestation without display */
  evidenceImageUrls?: string[];
}

/**, clearing requires a named person and a stated legal basis. */
export interface Attestation {
  personName: string;
  basis: 'irb_protocol' | 'safe_harbor' | 'expert_determination';
  /** IRB protocol number when basis is irb_protocol */
  reference: string | null;
  /** the check ids the person explicitly reviewed evidence for */
  reviewedCheckIds: DeidentCheckId[];
  attestedAt: string;
}

// ---------- Warnings ( references these from FeasibilityScan) ----------

export type WarningSeverity = 'info' | 'caution' | 'blocking';

export interface Warning {
  id: string;
  severity: WarningSeverity;
  title: string;
  detail: string;
  /** optional inline remedy, <WarningRow> */
  remedy?: { label: string; patch: Partial<Experiment> } | { label: string; route: string };
}

// ---------- Feasibility (the "is this even imageable?" screen) ----------

export interface FeasibilityScan {
  id: string;
  datasetId: string;
  runAt: string;
  method: 'variance_filter_pca_probe';
  nSamples: number;
  nGenesRetained: number;
  candidates: ImageabilityCandidate[];
  nullDistribution: number[]; // permutation baseline scores
  warnings: Warning[];
}

export interface ImageabilityCandidate {
  targetId: string; // gene id or module id
  targetLabel: string;
  kind: 'gene' | 'module';
  /** effect size of association between quick image features and this target */
  imageabilityScore: number;
  ci95: [number, number];
  permutationP: number;
  fdrQ: number;
  expressionVariance: number;
  detectableAtN: number | null; // est. sample size for 80% power, null if hopeless
  contributingModalities: ModalityId[];
}

// ---------- Experiment ----------

export type Goal = 'predict_expression' | 'fusion_survival' | 'discovery';

export type EncoderId =
  | 'radiomics_handcrafted'
  | 'resnet3d'
  | 'vit2d'
  | 'wsi_mil' // multiple-instance learning over tiles
  | 'stain_aware_cnn'
  | 'user_model'; // the author's own in-progress model, as a plug-in

export type RoiSource = 'expert_segmentation' | 'automated_segmentation' | 'whole_image' | 'tissue_mask';

export interface Experiment {
  id: string;
  name: string;
  goal: Goal;
  datasetId: string;
  datasetHash: string;
  modalities: ModalityId[];
  channels: Partial<Record<ModalityId, string[]>>;
  preprocessing: PreprocessingStep[];
  roiSource: RoiSource;
  encoder: EncoderId;
  fusion: FusionSpec | null; // required for goal 'fusion_survival'
  target: TargetSpec;
  validation: ValidationScheme;
  computeBudget: ComputeBudget;
  status: 'draft' | 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  provenance: Provenance;
  telemetry: TrainingTelemetry | null;
  result: ExperimentResult | null;
  forkedFrom: string | null;
  /** which Advisor suggestion, if any, produced this experiment */
  originSuggestionId: string | null;
  createdAt: string;
}

export interface ComputeBudget {
  maxEpochs: number;
  patience: number;
  batchSize: number;
}

export interface FusionSpec {
  strategy: 'early_concat' | 'late_average' | 'gated_attention' | 'cross_attention';
  modalityDropout: number; // robustness to missing modality at inference
}

export interface TargetSpec {
  kind: 'continuous_expression' | 'binarized_expression' | 'module_score' | 'survival';
  targetId: string | null;
  binarizationRule: 'median' | 'tertile_extremes' | 'custom_threshold' | null;
  customThreshold: number | null;
}

export interface ValidationScheme {
  kind: 'kfold' | 'stratified_kfold' | 'leave_site_out' | 'holdout' | 'nested_cv';
  folds?: number;
  seed: number;
  stratifyBy?: string;
}

export interface Provenance {
  datasetHash: string;
  codeVersion: string;
  createdBy: string;
  createdAt: string;
  /** every ancestor experiment id, oldest first */
  lineage: string[];
  /** hash over the recipe, so identical recipes collide and different ones don't */
  recipeHash: string;
}

// ---------- Live training ----------

export type TrainingPhase =
  | 'preprocessing'
  | 'feature_extraction'
  | 'training'
  | 'validating'
  | 'testing'
  | 'done';

export interface TrainingTelemetry {
  phase: TrainingPhase;
  phaseProgress: number; // 0..1
  overallProgress: number; // 0..1
  currentFold: number;
  totalFolds: number;
  currentEpoch: number;
  totalEpochs: number;
  etaSeconds: number | null;
  epochs: EpochRecord[];
  liveMetrics: Metric[]; // updated per epoch, CIs widen/narrow live
  log: LogLine[];
  earlyStopTriggered: boolean;
  /** fold results accumulate as they finish so partial signal is visible */
  completedFolds: { fold: number; metric: number; heldOutLabel: string }[];
  /** set when val loss has risen for `patience` epochs, drives the plain-language note */
  divergenceEpoch: number | null;
}

export interface EpochRecord {
  epoch: number;
  fold: number;
  trainLoss: number;
  valLoss: number;
  trainMetric: number;
  valMetric: number;
  learningRate: number;
}

export interface LogLine {
  t: string;
  severity: 'info' | 'warn' | 'error';
  message: string;
}

// ---------- Results ----------

export interface ExperimentResult {
  metrics: Metric[];
  perFold: { fold: number; metric: number; heldOutLabel: string }[];
  embedding: EmbeddingPoint[]; // PCA/UMAP of learned image features
  geneRankings: GeneRanking[];
  featureMaps: FeatureMapSet[];
  attributions: Attribution[]; // Grad-CAM / IG per case
  modalityContribution: { modality: ModalityId; share: number }[] | null;
  survivalCurves: SurvivalCurve[] | null;
  calibration: { predicted: number; observed: number }[] | null;
  /** single-modality baselines for the fusion panel */
  ablations: { label: string; metric: Metric }[] | null;
  /** honest headline the results screen must not soften */
  verdict: ResultVerdict;
}

export type ResultVerdictKind = 'signal' | 'weak' | 'null' | 'suspect';

export interface ResultVerdict {
  kind: ResultVerdictKind;
  headline: string;
  detail: string;
}

export interface Metric {
  name: string;
  value: number;
  ci95: [number, number]; // ALWAYS present. Never render a bare point estimate.
  higherIsBetter: boolean;
  /** the value that means "no skill", 0.5 for AUC, 0 for R² */
  nullValue?: number;
}

export interface EmbeddingPoint {
  sampleId: string;
  x: number;
  y: number;
  method: 'pca' | 'umap';
  trueValue: number | null;
  predictedValue: number | null;
  residual: number | null;
  site: string;
  modality: ModalityId;
}

export interface GeneRanking {
  geneId: string;
  geneSymbol: string;
  score: number; // model-derived importance or association strength
  ci95: [number, number];
  fdrQ: number;
  direction: 'up' | 'down' | null;
  moduleMemberships: string[];
}

export interface FeatureMapSet {
  layerLabel: string;
  depth: 'early' | 'mid' | 'late';
  /** one URL per channel in the mosaic */
  channelUrls: string[];
  note: string;
}

export interface SurvivalCurve {
  label: string;
  stratum: 'predicted_high_risk' | 'predicted_low_risk';
  n: number;
  points: { t: number; survival: number; atRisk: number; censored: number }[];
}

export interface QcFlag {
  id: string;
  sampleId: string;
  reason: 'attention_on_artifact' | 'attention_off_tissue' | 'segmentation_wrong' | 'other';
  note: string;
  flaggedBy: string;
  flaggedAt: string;
}

export type QcFlagDraft = Omit<QcFlag, 'id' | 'flaggedAt'>;

export interface Attribution {
  sampleId: string;
  method: 'gradcam' | 'integrated_gradients' | 'attention';
  /** URLs of overlay images, one per slice/tile */
  overlayUrls: string[];
  baseUrls: string[];
  predicted: number;
  actual: number;
  qcFlags: QcFlag[];
  /** drives the "sort by confidence / residual / flagged" control */
  confidence: number;
  modality: ModalityId;
  site: string;
  /** ground truth we hide from the UI but use to seed the honest QC story */
  attentionOnTissue: boolean;
}

// ---------- Advisor ----------

export type SuggestionKind =
  | 'feasibility'
  | 'target'
  | 'preprocessing'
  | 'validation'
  | 'model'
  | 'caution';

export interface Suggestion {
  id: string;
  rank: number;
  title: string; // "Screen for imageable expression modules first"
  kind: SuggestionKind;
  rationale: string; // plain language, no jargon without <TermGloss>
  evidence: string[]; // "n=118 with both modalities", "PC1 explains 31%"
  expectedPayoff: string;
  patch: Partial<Experiment>; // one-click apply
  confidence: 'high' | 'medium' | 'exploratory';
  /** set when the suggestion's action is a route rather than a recipe patch */
  route?: string;
  /** longer teaching text behind "Explain more" */
  explainMore: string;
}

export type DismissReason =
  | 'already_knew'
  | 'not_relevant'
  | 'disagree_with_reasoning'
  | 'too_expensive'
  | 'will_do_later';

export interface SuggestionDismissal {
  suggestionId: string;
  datasetId: string;
  reason: DismissReason;
  at: string;
}

// ---------- Dataset + profile ----------

export interface Dataset {
  id: string;
  name: string;
  hash: string;
  createdAt: string;
  sampleIds: string[];
  studyIds: string[];
  expressionMatrixId: string | null;
  clinicalTableId: string | null;
  /** samples present in imaging but not expression, and vice versa */
  joinReport: JoinReport;
}

export interface JoinReport {
  matched: string[];
  imagingOnly: string[];
  expressionOnly: string[];
  /** fuzzy candidates awaiting explicit per-row confirmation, never auto-applied */
  fuzzyCandidates: FuzzyJoinCandidate[];
}

export interface FuzzyJoinCandidate {
  imagingSampleId: string;
  expressionSampleId: string;
  similarity: number;
  accepted: boolean | null; // null = undecided
}

export interface DatasetProfile {
  datasetId: string;
  nSamples: number;
  nGenes: number;
  modalityCoverage: { modality: ModalityId; n: number; share: number }[];
  channelGaps: { modality: ModalityId; channel: string; missingCount: number }[];
  sites: { site: string; n: number; share: number }[];
  /** hallmark modules ranked by expression variance across samples */
  moduleVariance: { moduleId: string; label: string; variance: number }[];
  /** module → strongest association with a categorical covariate (the confound detector) */
  moduleSiteAssociation: { moduleId: string; label: string; etaSquared: number }[];
  /** for the bimodality rule */
  targetDistributions: { targetId: string; label: string; bimodalityCoefficient: number }[];
  hasSurvival: boolean;
  hasClinical: boolean;
  nWithBothModalities: number;
  topPcVarianceExplained: number;
}

// ---------- Drafts (service layer, ) ----------

export interface ExpressionMatrixDraft {
  filename: string;
  /** raw parsed grid as read, before any transpose */
  rawHeader: string[];
  rawPreview: string[][];
  detectedOrientation: 'genes_x_samples' | 'samples_x_genes';
  transposed: boolean;
  geneIdType: GeneIdType;
  unresolvedGeneCount: number;
  inferredUnits: ExpressionUnits;
  inferredNormalization: ExpressionNormalization;
  /** why we guessed that, shown as a question, never applied silently */
  inferenceRationale: string;
  unitsConfirmed: boolean;
  geneIds: string[];
  sampleIds: string[];
  values: number[][];
  valueHistogram: { bin: number; count: number }[];
  librarySizes: { sampleId: string; total: number }[];
  hash: string;
}

export interface ClinicalTableDraft {
  filename: string;
  columns: ClinicalColumn[];
  rows: Record<string, string>[];
  hash: string;
}

export interface DatasetSpec {
  name: string;
  studyIds: string[];
  expressionMatrixId: string | null;
  clinicalTableId: string | null;
  acceptedFuzzyJoins: FuzzyJoinCandidate[];
}

export type ExperimentDraft = Omit<
  Experiment,
  'id' | 'status' | 'provenance' | 'telemetry' | 'result' | 'createdAt'
>;

// ---------- Comparability ----------

export type ComparabilityVerdict = 'comparable' | 'caveated' | 'incomparable';

export interface ComparabilityDifference {
  field: string;
  label: string;
  values: string[];
  /** a difference that pushes the verdict to incomparable rather than caveated */
  fatal: boolean;
}

export interface ComparabilityReport {
  verdict: ComparabilityVerdict;
  differences: ComparabilityDifference[];
  /** one-click fix offered when incomparable */
  remedy: { label: string; targetExperimentId: string; overrides: Partial<Experiment> } | null;
  explanation: string;
}
