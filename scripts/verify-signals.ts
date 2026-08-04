/**
 * Diagnostic for the synthetic cohort. Not part of the app, run it after touching
 * src/lib/synth.ts to confirm the three planted structures still behave behave as intended:
 *
 * - hypoxia is modestly imageable, and stays imageable under leave-site-out
 * - immune is highly "imageable" under k-fold and collapses under leave-site-out
 * - noise modules sit inside the permutation null
 *
 * If these stop holding, the product is telling users something false.
 */
import {
  generateCohort,
  generateGeneUniverse,
  generateExpression,
  moduleScores,
  HALLMARK_MODULES,
  IMAGE_FEATURES,
  batchSuppressionFor,
  siteCorrectedFeatures,
} from '../src/lib/synth';
import {
  crossValidateRidge,
  groupFoldIndices,
  kFoldIndices,
  etaSquared,
  pearson,
  variance,
  mean,
  sd,
} from '../src/lib/stats';
import { Rng } from '../src/lib/rng';

const cohort = generateCohort();
const genes = generateGeneUniverse();
console.log(`cohort: ${cohort.samples.length} samples, ${genes.length} genes`);

const sites = cohort.samples.map((s) => s.site);
const siteCounts = new Map<string, number>;
for (const s of sites) siteCounts.set(s, (siteCounts.get(s) ?? 0) + 1);
console.log('sites:', [...siteCounts.entries()].map(([k, v]) => `${k}=${v}`).join(' '));

const coverage = new Map<string, number>;
for (const s of cohort.samples) for (const m of s.availableModalities) coverage.set(m, (coverage.get(m) ?? 0) + 1);
console.log(
  'modality coverage:',
  [...coverage.entries()].map(([k, v]) => `${k}=${v} (${((v / 380) * 100).toFixed(0)}%)`).join(' '),
);

const flairMissingD = cohort.samples.filter((s) => s.site === 'SITE-D' && !s.mriChannels.includes('FLAIR')).length;
console.log(`site D missing FLAIR: ${flairMissingD}/40 (${((flairMissingD / 40) * 100).toFixed(0)}%)`);

console.log('\ngenerating expression matrix...');
const t0 = Date.now();
const matrix = generateExpression(cohort, genes);
console.log(` done in ${Date.now() - t0}ms`);

// Features as a recipe would actually see them: after the default intensity normalization.
// Testing the raw, un-normalized features would be testing a pipeline nobody runs, and
// under leave-site-out the un-normalized scanner offset swamps everything.
const suppression = batchSuppressionFor(['n4_bias_correction', 'zscore_intensity']);
const X = siteCorrectedFeatures(cohort.samples, suppression);
const Xraw = cohort.samples.map((s) => s.imageFeatures);
console.log(`\nbatch suppression from default MRI preprocessing: ${suppression.toFixed(3)}`);
const rng = new Rng(99);
const order = rng.shuffle([...Array(cohort.samples.length).keys()]);
const kfold = kFoldIndices(cohort.samples.length, 5, order);
const { folds: siteFolds } = groupFoldIndices(sites);

console.log('\n--- module imageability: 5-fold vs leave-site-out (CV R²) ---');
console.log('module'.padEnd(46), 'kfold'.padStart(8), 'LSO'.padStart(8), 'η²(site)'.padStart(9), 'var'.padStart(7));

const results: { label: string; kf: number; lso: number; eta: number; latent: string }[] = [];
for (const mod of HALLMARK_MODULES) {
  const y = moduleScores(matrix, genes, mod.id, cohort.samples.length);
  const kf = crossValidateRidge(X, y, kfold, 0.1).r2;
  const lso = crossValidateRidge(X, y, siteFolds, 0.1).r2;
  const eta = etaSquared(y, sites);
  results.push({ label: mod.label, kf, lso, eta, latent: mod.latent });
  console.log(
    mod.label.padEnd(46),
    kf.toFixed(3).padStart(8),
    lso.toFixed(3).padStart(8),
    eta.toFixed(3).padStart(9),
    variance(y).toFixed(3).padStart(7),
  );
}

console.log('\n--- effect of dropping intensity normalization (hypoxia module) ---');
{
  const yHyp = moduleScores(matrix, genes, 'HALLMARK_HYPOXIA', cohort.samples.length);
  const yImm = moduleScores(matrix, genes, 'HALLMARK_INFLAMMATORY_RESPONSE', cohort.samples.length);
  const row = (label: string, XX: number[][]) =>
    console.log(
      ` ${label.padEnd(26)} hypoxia LSO ${crossValidateRidge(XX, yHyp, siteFolds, 0.1).r2.toFixed(3).padStart(7)}` +
        ` immune k-fold ${crossValidateRidge(XX, yImm, kfold, 0.1).r2.toFixed(3).padStart(7)}`,
    );
  row('normalized (default)', X);
  row('raw, un-normalized', Xraw);
}

console.log('\n--- direct latent correlations with image features ---');
const hyp = cohort.samples.map((s) => s.hypoxia);
const imm = cohort.samples.map((s) => s.immune);
const pro = cohort.samples.map((s) => s.proliferation);
for (const [name, latent] of [['hypoxia', hyp], ['proliferation', pro], ['immune', imm]] as const) {
  const best = IMAGE_FEATURES.map((f, j) => ({
    f: f.name,
    r: pearson(latent, X.map((row) => row[j])),
  })).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  console.log(`${name.padEnd(15)} top: ${best.slice(0, 3).map((b) => `${b.f}=${b.r.toFixed(2)}`).join(' ')}`);
}

console.log('\n--- permutation null (5-fold, shuffled labels, hypoxia module) ---');
const hypY = moduleScores(matrix, genes, 'HALLMARK_HYPOXIA', cohort.samples.length);
const nullScores: number[] = [];
const permRng = new Rng(5);
for (let p = 0; p < 200; p++) {
  const shuffled = permRng.shuffle(hypY);
  nullScores.push(crossValidateRidge(X, shuffled, kfold, 0.1).r2);
}
nullScores.sort((a, b) => a - b);
console.log(
  `null: mean=${mean(nullScores).toFixed(4)} sd=${sd(nullScores).toFixed(4)} ` +
    `p95=${nullScores[Math.floor(0.95 * nullScores.length)].toFixed(4)} max=${nullScores[nullScores.length - 1].toFixed(4)}`,
);

console.log('\n--- survival: proliferation effect ---');
const events = cohort.samples.filter((s) => s.survivalEvent === 1).length;
console.log(`events ${events}/380 (${((events / 380) * 100).toFixed(0)}%), censored ${(((380 - events) / 380) * 100).toFixed(0)}%`);
const hiPro = cohort.samples.filter((s) => s.proliferation > 0.5);
const loPro = cohort.samples.filter((s) => s.proliferation < -0.5);
console.log(
  `median OS: high-proliferation ${median(hiPro.map((s) => s.survivalDays))}d vs low ${median(loPro.map((s) => s.survivalDays))}d`,
);

function median(xs: number[]) {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

// ---------- assertions ----------
console.log('\n--- checks ---');
const hypRow = results.find((r) => r.label.startsWith('Hypoxia'))!;
const immRow = results.find((r) => r.label.startsWith('Inflammatory'))!;
const noiseRows = results.filter((r) => r.latent === 'none');

// Where the confounded modules land in the k-fold ranking. The trap only teaches anything
// if it is genuinely tempting, near the top, not obviously wrong, so rank matters more
// than the raw score.
const kfoldRank = [...results].sort((a, b) => b.kf - a.kf);
const immRank = kfoldRank.findIndex((r) => r.label === immRow.label) + 1;

const checks: [string, boolean, string][] = [
  ['hypoxia imageable under k-fold', hypRow.kf > 0.15, `R²=${hypRow.kf.toFixed(3)}`],
  ['hypoxia SURVIVES leave-site-out', hypRow.lso > 0.08, `R²=${hypRow.lso.toFixed(3)}`],
  ['immune is a tempting candidate under k-fold', immRow.kf > 0.2 && immRank <= 3, `R²=${immRow.kf.toFixed(3)}, rank #${immRank}`],
  ['immune COLLAPSES under leave-site-out', immRow.lso < 0 && immRow.lso < hypRow.lso - 0.2, `R²=${immRow.lso.toFixed(3)}`],
  ['immune is site-confounded', immRow.eta > 0.35, `η²=${immRow.eta.toFixed(3)}`],
  ['hypoxia is NOT site-confounded', hypRow.eta < 0.1, `η²=${hypRow.eta.toFixed(3)}`],
  ['noise modules sit near zero', Math.max(...noiseRows.map((r) => r.kf)) < 0.06, `max R²=${Math.max(...noiseRows.map((r) => r.kf)).toFixed(3)}`],
  ['null is centered below zero', mean(nullScores) < 0.01, `mean=${mean(nullScores).toFixed(4)}`],
];

let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(` ${ok ? 'PASS' : 'FAIL'} ${name.padEnd(42)} ${detail}`);
  if (!ok) failed++;
}
console.log(failed === 0 ? '\nAll planted signals behave as specified.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
