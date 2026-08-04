/**
 * Tabular fixture generation, .
 *
 * Writes the CSVs the ingest flow parses for real with Papaparse. The cohort,
 * studies and the full 18,000-gene matrix are *not* written to disk: they regenerate
 * deterministically in the browser from SYNTH_SEED, which keeps a 48MB JSON out of the
 * repo. What ships here is what a user would plausibly be handed as a file.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  generateCohort,
  generateGeneUniverse,
  generateExpression,
  buildStudies,
  HALLMARK_MODULES,
  N_GENES,
  SITES,
  SYNTH_SEED,
} from '../src/lib/synth';
import { variance, mean } from '../src/lib/stats';

const ROOT = join(import.meta.dirname, '..');
const DATA = join(ROOT, 'public', 'data');
mkdirSync(DATA, { recursive: true });

/** How many genes the shipped excerpt carries. The full matrix is 18,000; a CSV of that
 * size is ~48MB, which is not a reasonable thing to put in a repo. The UI labels this
 * file as an excerpt so nobody is misled about what they uploaded. */
const EXCERPT_GENES = 2400;
const ORIENTATION_DEMO_GENES = 250;

console.log(`seed ${SYNTH_SEED}`);
const cohort = generateCohort();
const genes = generateGeneUniverse();
const studies = buildStudies(cohort);
console.log(`cohort ${cohort.samples.length} samples · ${genes.length} genes · ${studies.length} imaging studies`);

console.log('generating expression matrix …');
const matrix = generateExpression(cohort, genes);

// ---------------------------------------------------------------- variance filter
const varByGene = genes.map((g, i) => ({ i, v: variance(matrix[i]), g }));
varByGene.sort((a, b) => b.v - a.v);
const excerpt = varByGene.slice(0, EXCERPT_GENES);

// Keep the excerpt in a shuffled-but-deterministic row order rather than sorted by
// variance, a file that arrives pre-sorted by the very statistic the user is about to
// compute would be a misleading fixture.
excerpt.sort((a, b) => a.i - b.i);

const sampleIds = cohort.samples.map((s) => s.sampleId);
const fmt = (x: number) => (Math.round(x * 1000) / 1000).toString;

// ---------------------------------------------------------------- expression CSV
console.log(`writing expression_demo.csv (${EXCERPT_GENES} genes × ${sampleIds.length} samples) …`);
{
  const lines: string[] = [];
  lines.push(['gene_id', ...sampleIds].join(','));
  for (const { i, g } of excerpt) {
    const row = matrix[i];
    const cells = new Array(sampleIds.length);
    for (let s = 0; s < sampleIds.length; s++) cells[s] = fmt(row[s]);
    // A slice of rows carry an unresolvable identifier, so the mapper's "N rows failed to
    // resolve" report has something true to say.
    lines.push([g.unresolved ? `${g.geneId}_PATCH` : g.geneId, ...cells].join(','));
  }
  writeFileSync(join(DATA, 'expression_demo.csv'), lines.join('\n') + '\n');
}

// ---------------------------------------------------------------- transposed CSV
// Samples as rows, genes as columns, with HGNC symbols instead of Ensembl ids, so the
// orientation detector and the gene-id-type detector both have a second case to prove
// themselves on.
console.log(`writing expression_samples_as_rows.csv (${sampleIds.length} samples × ${ORIENTATION_DEMO_GENES} genes) …`);
{
  const subset = excerpt.slice(0, ORIENTATION_DEMO_GENES);
  const lines: string[] = [];
  lines.push(['sample_id', ...subset.map((e) => e.g.symbol)].join(','));
  for (let s = 0; s < sampleIds.length; s++) {
    const cells = subset.map((e) => fmt(matrix[e.i][s]));
    lines.push([sampleIds[s], ...cells].join(','));
  }
  writeFileSync(join(DATA, 'expression_samples_as_rows.csv'), lines.join('\n') + '\n');
}

// ---------------------------------------------------------------- raw-counts CSV
// Integer-valued with a long right tail, so the unit inference has a genuinely different
// distribution to reason about, and a chance to be wrong in a way the user must confirm.
console.log('writing expression_raw_counts.csv …');
{
  const subset = excerpt.slice(0, 600);
  const lines: string[] = [];
  lines.push(['gene_id', ...sampleIds].join(','));
  for (const e of subset) {
    const row = matrix[e.i];
    const cells = new Array(sampleIds.length);
    for (let s = 0; s < sampleIds.length; s++) {
      cells[s] = Math.max(0, Math.round(Math.pow(2, row[s]) * 12)).toString;
    }
    lines.push([e.g.geneId, ...cells].join(','));
  }
  writeFileSync(join(DATA, 'expression_raw_counts.csv'), lines.join('\n') + '\n');
}

// ---------------------------------------------------------------- clinical CSV
console.log('writing clinical.csv …');
{
  const header = [
    'sample_id',
    'age_at_diagnosis',
    'sex',
    'karnofsky',
    'os_days',
    'os_event',
    'treatment_arm',
    'enrollment_date',
    'acquisition_site',
    'mgmt_methylation',
  ];
  const lines = [header.join(',')];
  cohort.samples.forEach((s, i) => {
    // deliberate missingness, spelled three different ways
    const missingToken = ['', 'NA', 'n/a'][i % 3];
    const mgmt = i % 7 === 0 ? missingToken : i % 2 === 0 ? 'Methylated' : 'unmethylated';
    lines.push(
      [
        s.sampleId,
        String(s.age),
        s.sexRaw, // inconsistent casing, 
        String(s.karnofsky),
        String(s.survivalDays),
        String(s.survivalEvent),
        s.treatmentArmRaw, // second inconsistent categorical
        s.enrollmentDateRaw, // mixed date formats, 
        s.site,
        mgmt,
      ].join(','),
    );
  });
  writeFileSync(join(DATA, 'clinical.csv'), lines.join('\n') + '\n');
}

// ---------------------------------------------------------------- near-miss ids
// TCGA-style barcodes with an extra sample-vial suffix, so the fuzzy-join assist has real
// near-misses to propose, and the UI has to refuse to apply them automatically.
console.log('writing expression_near_miss_ids.csv …');
{
  const subset = excerpt.slice(0, 120);
  const shifted = sampleIds.map((id, i) => (i % 3 === 0 ? `${id}-01A` : id));
  const lines = [['gene_id', ...shifted].join(',')];
  for (const e of subset) {
    const row = matrix[e.i];
    lines.push([e.g.geneId, ...sampleIds.map((_, s) => fmt(row[s]))].join(','));
  }
  writeFileSync(join(DATA, 'expression_near_miss_ids.csv'), lines.join('\n') + '\n');
}

// ---------------------------------------------------------------- README
writeFileSync(
  join(DATA, 'README.md'),
  `# Sample files

Generated by \`npm run generate:data\` from seed ${SYNTH_SEED}. Entirely synthetic, no
patient data of any kind. Drop any of these into the Ingest screen to exercise the real
Papaparse mapping flow.

| File | What it demonstrates |
|---|---|
| \`expression_demo.csv\` | ${EXCERPT_GENES} genes × ${sampleIds.length} samples, genes as rows, Ensembl ids. The ordinary path. A variance-filtered excerpt of the full ${N_GENES.toLocaleString()}-gene matrix. |
| \`expression_samples_as_rows.csv\` | The same data transposed, with HGNC symbols. Orientation detection and gene-id-type detection. |
| \`expression_raw_counts.csv\` | Integer counts with a long right tail. Unit inference, which the UI must state as a question, never assume. |
| \`expression_near_miss_ids.csv\` | A third of sample ids carry a \`-01A\` vial suffix. Fuzzy-join assist, which never auto-applies. |
| \`clinical.csv\` | Survival, covariates, and two deliberately messy columns: mixed date formats and inconsistent categorical casing. |

The full ${N_GENES.toLocaleString()}-gene matrix is not shipped as a file; it regenerates
deterministically in the browser from the same seed.
`,
);

// ---------------------------------------------------------------- diagnostics
console.log('\n--- fixture summary ---');
const coverage = new Map<string, number>;
for (const s of cohort.samples) for (const m of s.availableModalities) coverage.set(m, (coverage.get(m) ?? 0) + 1);
for (const [m, n] of [...coverage].sort((a, b) => b[1] - a[1])) {
  console.log(` ${m.padEnd(6)} ${String(n).padStart(4)} studies ${((n / 380) * 100).toFixed(0)}%`);
}
for (const site of SITES) {
  const n = cohort.samples.filter((s) => s.site === site.id).length;
  const noFlair = cohort.samples.filter((s) => s.site === site.id && !s.mriChannels.includes('FLAIR')).length;
  console.log(` ${site.id} n=${String(n).padStart(3)} missing FLAIR: ${noFlair}`);
}
const events = cohort.samples.filter((s) => s.survivalEvent === 1).length;
console.log(` survival: ${events} events, ${(((380 - events) / 380) * 100).toFixed(0)}% censored`);
console.log(` modules: ${HALLMARK_MODULES.length} (${HALLMARK_MODULES.filter((m) => m.latent !== 'none').length} carry planted signal)`);
console.log(` excerpt variance range: ${excerpt[0] ? varByGene[0].v.toFixed(2) : '-'} … ${varByGene[EXCERPT_GENES - 1].v.toFixed(2)}`);
console.log(` unresolvable gene ids in excerpt: ${excerpt.filter((e) => e.g.unresolved).length}`);
console.log(` mean expression: ${mean(matrix[0]).toFixed(2)} (gene 0)`);
console.log('\ndone.');
