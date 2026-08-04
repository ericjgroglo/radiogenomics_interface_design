/**
 * Diagnostic for the result oracle. Confirms the claims makes about the mock service:
 * plain k-fold on the immune program looks great and leave-site-out destroys it; fusion
 * beats single-modality by a margin whose CI overlaps; requiring a scarce modality widens
 * the interval rather than silently shrinking the cohort.
 */
import { computeResult, recipeHash } from '../src/lib/oracle';
import { runFeasibilityScan } from '../src/lib/feasibility';
import { getDemoDataset, getDatasetProfile } from '../src/lib/workspace-data';
import { getSuggestions } from '../src/lib/advisor';
import { MODALITY_REGISTRY } from '../src/domain/modalities';
import type { Experiment, EncoderId, ModalityId, ValidationScheme, Goal } from '../src/types/domain';

const dataset = getDemoDataset();

function make(overrides: Partial<Experiment>): Experiment {
  const base: Experiment = {
    id: 'exp-test',
    name: 'test',
    goal: 'predict_expression',
    datasetId: dataset.id,
    datasetHash: dataset.hash,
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
    provenance: { datasetHash: dataset.hash, codeVersion: 'test', createdBy: 'test', createdAt: '', lineage: [], recipeHash: '' },
    telemetry: null,
    result: null,
    forkedFrom: null,
    originSuggestionId: null,
    createdAt: '2026-01-01T00:00:00Z',
  };
  const exp = { ...base, ...overrides };
  exp.provenance.recipeHash = recipeHash(exp);
  return exp;
}

const fmt = (v: number, ci: [number, number]) =>
  `${v.toFixed(3)} [${ci[0].toFixed(3)}–${ci[1].toFixed(3)}]`;

function run(label: string, overrides: Partial<Experiment>) {
  const exp = make(overrides);
  const out = computeResult(exp, null);
  const m = out.result.metrics[0];
  console.log(
    `${label.padEnd(52)} ${m ? fmt(m.value, m.ci95).padEnd(26) : 'n/a'.padEnd(26)} n=${String(out.effectiveN).padStart(3)} ${out.result.verdict.kind}`,
  );
  return { exp, out };
}

console.log('=== the trap: site-confounded target, two validation schemes ===');
console.log('run'.padEnd(52), 'metric [95% CI]'.padEnd(26), 'n', ' verdict');
const immuneKf = run('Immune module · 5-fold · resnet3d', {
  target: { kind: 'module_score', targetId: 'HALLMARK_INFLAMMATORY_RESPONSE', binarizationRule: null, customThreshold: null },
});
const immuneLso = run('Immune module · leave-site-out · resnet3d', {
  target: { kind: 'module_score', targetId: 'HALLMARK_INFLAMMATORY_RESPONSE', binarizationRule: null, customThreshold: null },
  validation: { kind: 'leave_site_out', seed: 42 } as ValidationScheme,
});

console.log('\n=== the true positive: hypoxia, same two schemes ===');
const hypKf = run('Hypoxia module · 5-fold · resnet3d', {});
const hypLso = run('Hypoxia module · leave-site-out · resnet3d', {
  validation: { kind: 'leave_site_out', seed: 42 } as ValidationScheme,
});

console.log('\n=== encoders (hypoxia, leave-site-out) ===');
for (const enc of ['radiomics_handcrafted', 'resnet3d', 'vit2d', 'user_model'] as EncoderId[]) {
  run(` ${enc}`, { encoder: enc, validation: { kind: 'leave_site_out', seed: 42 } as ValidationScheme });
}

console.log('\n=== encoder batch pickup on the confound (immune, k-fold) ===');
for (const enc of ['radiomics_handcrafted', 'stain_aware_cnn', 'resnet3d', 'vit2d'] as EncoderId[]) {
  run(` ${enc}`, {
    encoder: enc,
    target: { kind: 'module_score', targetId: 'HALLMARK_INFLAMMATORY_RESPONSE', binarizationRule: null, customThreshold: null },
  });
}

console.log('\n=== ragged coverage: requiring scarcer modalities ===');
for (const mods of [['mri'], ['mri', 'ct'], ['mri', 'ct', 'pet']] as ModalityId[][]) {
  run(` ${mods.join(' + ')}`, { modalities: mods });
}

console.log('\n=== noise target (should be null) ===');
run(' MYC targets (no planted signal) · 5-fold', {
  target: { kind: 'module_score', targetId: 'HALLMARK_MYC_TARGETS_V1', binarizationRule: null, customThreshold: null },
});

console.log('\n=== fusion for survival ===');
const fusion = run(' MRI + expression → survival · gated attention', {
  goal: 'fusion_survival' as Goal,
  target: { kind: 'survival', targetId: null, binarizationRule: null, customThreshold: null },
  fusion: { strategy: 'gated_attention', modalityDropout: 0.3 },
  validation: { kind: 'kfold', folds: 5, seed: 42 },
});
for (const a of fusion.out.result.ablations ?? []) {
  console.log(` ${a.label.padEnd(20)} ${fmt(a.metric.value, a.metric.ci95)}`);
}
console.log(` verdict: ${fusion.out.result.verdict.headline}`);

console.log('\n=== binarized target (AUC) ===');
run(' Hypoxia high-vs-low · 5-fold', {
  target: { kind: 'binarized_expression', targetId: 'HALLMARK_HYPOXIA', binarizationRule: 'median', customThreshold: null },
});

console.log('\n=== advisor ===');
const profile = getDatasetProfile();
const suggestions = getSuggestions({ profile, goal: 'discovery' });
console.log(` ${suggestions.length} suggestions fired for goal=discovery, no scan:`);
for (const s of suggestions) console.log(` ${s.rank}. [${s.kind}] ${s.title}`);

console.log('\n=== feasibility scan ===');
const t0 = Date.now();
const { scan } = runFeasibilityScan(dataset.id);
console.log(` ran in ${Date.now() - t0}ms · ${scan.nGenesRetained} genes retained · ${scan.nullDistribution.length} permutations`);
console.log(' top candidates:');
for (const c of scan.candidates.slice(0, 6)) {
  console.log(
    ` ${c.targetLabel.padEnd(46)} ${c.imageabilityScore.toFixed(3)} [${c.ci95[0].toFixed(2)}–${c.ci95[1].toFixed(2)}] q=${c.fdrQ.toFixed(3)} n80=${c.detectableAtN ?? '—'}`,
  );
}
console.log(' warnings:');
for (const w of scan.warnings) console.log(` [${w.severity}] ${w.title}`);

const withScan = getSuggestions({ profile, goal: 'discovery', scan });
console.log(`\n advisor after scan: ${withScan.length} suggestions`);
for (const s of withScan) console.log(` ${s.rank}. [${s.kind}] ${s.title}`);

// ---------- assertions ----------
console.log('\n=== checks ===');
const checks: [string, boolean, string][] = [
  [
    'immune k-fold beats immune leave-site-out by a wide margin',
    immuneKf.out.finalMetric - immuneLso.out.finalMetric > 0.3,
    `${immuneKf.out.finalMetric.toFixed(2)} vs ${immuneLso.out.finalMetric.toFixed(2)}`,
  ],
  [
    'immune k-fold is flagged suspect, not celebrated',
    immuneKf.out.result.verdict.kind === 'suspect',
    immuneKf.out.result.verdict.kind,
  ],
  [
    'hypoxia survives leave-site-out',
    hypLso.out.result.metrics[0].ci95[0] > 0,
    fmt(hypLso.out.finalMetric, hypLso.out.result.metrics[0].ci95),
  ],
  [
    'hypoxia degrades less than immune under LSO',
    hypKf.out.finalMetric - hypLso.out.finalMetric < immuneKf.out.finalMetric - immuneLso.out.finalMetric,
    'ok',
  ],
  ['feasibility scan surfaces the site confound', scan.warnings.some((w) => w.id === 'site-confounded-candidate'), 'ok'],
  ['advisor escalates the confound after the scan', withScan.some((s) => s.id === 'scan-top-candidate-confounded'), 'ok'],
  ['advisor proposes the scan before it has run', suggestions.some((s) => s.id === 'run-feasibility-scan'), 'ok'],
];

let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(` ${ok ? 'PASS' : 'FAIL'} ${name.padEnd(52)} ${detail}`);
  if (!ok) failed++;
}
process.exit(failed === 0 ? 0 : 1);
