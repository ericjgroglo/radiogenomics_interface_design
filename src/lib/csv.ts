/**
 * CSV ingest logic, .
 *
 * Two rules govern this file:
 * - never silently infer expression units
 * - never auto-apply a fuzzy sample join
 *
 * So every function here *reports* an inference with its reasoning and leaves the decision
 * to the caller. `inferUnits` returns a question, not an answer; `fuzzyJoinCandidates`
 * returns proposals with `accepted: null`.
 */
import Papa from 'papaparse';
import { histogram, mean, quantile, skewness } from './stats';
import { shortHash } from './rng';
import type {
  ClinicalColumn,
  ClinicalRole,
  ClinicalTableDraft,
  ExpressionMatrixDraft,
  ExpressionNormalization,
  ExpressionUnits,
  FuzzyJoinCandidate,
  GeneIdType,
  JoinReport,
} from '@/types/domain';

// ---------------------------------------------------------------- parsing

export interface RawGrid {
  header: string[];
  rows: string[][];
}

export function parseCsvText(text: string): RawGrid {
  const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true });
  const data = parsed.data.filter((r) => Array.isArray(r) && r.length > 1);
  if (data.length === 0) return { header: [], rows: [] };
  return { header: data[0].map((h) => h.trim()), rows: data.slice(1).map((r) => r.map((c) => c.trim())) };
}

export function parseCsvFile(file: File): Promise<RawGrid> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      skipEmptyLines: true,
      complete: (res) => {
        const data = (res.data as string[][]).filter((r) => Array.isArray(r) && r.length > 1);
        if (data.length === 0) return resolve({ header: [], rows: [] });
        resolve({
          header: data[0].map((h) => String(h).trim()),
          rows: data.slice(1).map((r) => r.map((c) => String(c ?? '').trim())),
        });
      },
      error: (err) => reject(err),
    });
  });
}

// ---------------------------------------------------------------- gene id detection

const ENSEMBL = /^ENS[A-Z]*G\d{6,}/i;
const ENTREZ = /^\d{1,7}$/;
const HGNC = /^[A-Z][A-Z0-9-]{1,14}$/;
const PROBE = /^(\d{2,}(_[a-z]+)*_at|AFFX-[\w-]+|A_\d+_P\d+|ILMN_\d+)$/i;

export function detectGeneIdType(ids: string[]): { type: GeneIdType; unresolved: number } {
  const sample = ids.slice(0, 500).filter(Boolean);
  if (sample.length === 0) return { type: 'unknown', unresolved: 0 };

  const counts: Record<GeneIdType, number> = {
    ensembl: 0,
    entrez: 0,
    hgnc_symbol: 0,
    probe_id: 0,
    unknown: 0,
  };
  for (const id of sample) {
    if (ENSEMBL.test(id)) counts.ensembl++;
    else if (PROBE.test(id)) counts.probe_id++;
    else if (ENTREZ.test(id)) counts.entrez++;
    else if (HGNC.test(id)) counts.hgnc_symbol++;
    else counts.unknown++;
  }

  const best = (Object.entries(counts) as [GeneIdType, number][])
    .filter(([k]) => k !== 'unknown')
    .sort((a, b) => b[1] - a[1])[0];

  const type = best && best[1] / sample.length > 0.5 ? best[0] : 'unknown';

  // Count rows across the *whole* list that do not match the winning pattern.
  const matcher =
    type === 'ensembl' ? ENSEMBL : type === 'entrez' ? ENTREZ : type === 'probe_id' ? PROBE : HGNC;
  const unresolved = type === 'unknown' ? ids.length : ids.filter((id) => !matcher.test(id)).length;

  return { type, unresolved };
}

export const GENE_ID_LABELS: Record<GeneIdType, string> = {
  ensembl: 'Ensembl gene ID',
  entrez: 'Entrez gene ID',
  hgnc_symbol: 'HGNC symbol',
  probe_id: 'Microarray probe ID',
  unknown: 'Unrecognized',
};

// ---------------------------------------------------------------- orientation

export interface OrientationGuess {
  orientation: 'genes_x_samples' | 'samples_x_genes';
  confidence: 'high' | 'low';
  reason: string;
}

/** Ensembl, Entrez and probe ids are unambiguous; an HGNC-shaped string is not, plenty of
 * sample barcodes ("S1", "RG-A-0001") match the same pattern. */
const UNAMBIGUOUS: GeneIdType[] = ['ensembl', 'entrez', 'probe_id'];

/** Longest common prefix across a set of labels. Sample barcodes share one; gene symbols
 * almost never do. */
export function commonPrefixLength(labels: string[]): number {
  if (labels.length < 2) return 0;
  let n = labels[0].length;
  for (const l of labels.slice(1)) {
    let i = 0;
    while (i < n && i < l.length && labels[0][i] === l[i]) i++;
    n = i;
    if (n === 0) break;
  }
  return n;
}

/**
 * Genes × samples or samples × genes?
 *
 * Three signals, in decreasing order of trustworthiness:
 *
 * 1. An axis carrying an unambiguous identifier type (Ensembl, Entrez, probe) is the gene
 * axis. Nothing else looks like those.
 * 2. Otherwise, both axes may match the HGNC-symbol shape, "S1" and "RG-A-0001" both do.
 * Sample identifiers share a long common prefix because they are minted from a scheme;
 * gene symbols do not. The axis with the longer shared prefix is the sample axis.
 * 3. Only then, shape. "More rows than columns" alone would be wrong for exactly the wide
 * matrices this product exists for, so it is the last resort and it is reported as a
 * guess rather than a conclusion.
 */
export function detectOrientation(grid: RawGrid): OrientationGuess {
  const firstColumn = grid.rows.map((r) => r[0]).filter(Boolean);
  const headerRest = grid.header.slice(1);

  const rowLabels = detectGeneIdType(firstColumn);
  const colLabels = detectGeneIdType(headerRest);

  const resolves = (t: { type: GeneIdType; unresolved: number }, n: number) =>
    t.type !== 'unknown' && t.unresolved / Math.max(1, n) < 0.3;

  const rowsLookLikeGenes = resolves(rowLabels, firstColumn.length);
  const colsLookLikeGenes = resolves(colLabels, headerRest.length);

  // 1. unambiguous identifier type wins outright
  const rowsUnambiguous = rowsLookLikeGenes && UNAMBIGUOUS.includes(rowLabels.type);
  const colsUnambiguous = colsLookLikeGenes && UNAMBIGUOUS.includes(colLabels.type);

  if (rowsUnambiguous && !colsUnambiguous) {
    return {
      orientation: 'genes_x_samples',
      confidence: 'high',
      reason: `The first column contains ${GENE_ID_LABELS[rowLabels.type].toLowerCase()}s, so rows are genes.`,
    };
  }
  if (colsUnambiguous && !rowsUnambiguous) {
    return {
      orientation: 'samples_x_genes',
      confidence: 'high',
      reason: `The header row contains ${GENE_ID_LABELS[colLabels.type].toLowerCase()}s, so columns are genes.`,
    };
  }

  // 2. both look like symbols, use the shared-prefix signature of a sample id scheme
  if (rowsLookLikeGenes && colsLookLikeGenes) {
    const rowPrefix = commonPrefixLength(firstColumn);
    const colPrefix = commonPrefixLength(headerRest);
    if (Math.abs(rowPrefix - colPrefix) >= 2) {
      const rowsAreSamples = rowPrefix > colPrefix;
      return {
        orientation: rowsAreSamples ? 'samples_x_genes' : 'genes_x_samples',
        confidence: 'high',
        reason: rowsAreSamples
          ? `The row labels share a ${rowPrefix}-character prefix, which is how sample identifiers are minted; the header looks like gene symbols.`
          : `The header labels share a ${colPrefix}-character prefix, which is how sample identifiers are minted; the first column looks like gene symbols.`,
      };
    }
    return {
      orientation: grid.rows.length >= headerRest.length ? 'genes_x_samples' : 'samples_x_genes',
      confidence: 'low',
      reason: 'Both axes look like gene symbols. Falling back on shape, please confirm.',
    };
  }

  if (rowsLookLikeGenes) {
    return {
      orientation: 'genes_x_samples',
      confidence: 'high',
      reason: `The first column contains ${GENE_ID_LABELS[rowLabels.type].toLowerCase()}s, so rows are genes.`,
    };
  }
  if (colsLookLikeGenes) {
    return {
      orientation: 'samples_x_genes',
      confidence: 'high',
      reason: `The header row contains ${GENE_ID_LABELS[colLabels.type].toLowerCase()}s, so columns are genes.`,
    };
  }

  // 3. shape, reported as the guess it is
  return {
    orientation: grid.rows.length >= headerRest.length ? 'genes_x_samples' : 'samples_x_genes',
    confidence: 'low',
    reason: `Neither axis carries recognizable gene identifiers, so this is a guess from shape (${grid.rows.length} rows × ${headerRest.length} columns). Please confirm.`,
  };
}

// ---------------------------------------------------------------- units

export interface UnitInference {
  units: ExpressionUnits;
  normalization: ExpressionNormalization;
  /** stated as a question the user confirms, forbids a silent assumption */
  rationale: string;
  confidence: 'high' | 'medium' | 'low';
}

export function inferUnits(values: number[]): UnitInference {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) {
    return {
      units: 'unknown',
      normalization: 'unknown',
      rationale: 'No numeric values could be read from this file.',
      confidence: 'low',
    };
  }

  const sorted = [...finite].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const m = mean(finite);
  const med = quantile(sorted, 0.5);
  const p99 = quantile(sorted, 0.99);
  const skew = skewness(finite);
  const allIntegers = finite.every((v) => Number.isInteger(v));
  const hasNegatives = min < 0;

  if (allIntegers && min >= 0 && skew > 2 && max > 1000) {
    return {
      units: 'counts',
      normalization: 'none',
      rationale:
        `Every value is a whole number, none are negative, and the distribution has a long right tail ` +
        `(median ${med.toFixed(0)}, 99th percentile ${p99.toFixed(0)}, max ${max.toFixed(0)}). That is what raw ` +
        `sequencing counts look like. If these are counts they have not been adjusted for sequencing depth or ` +
        `gene length, which changes what every downstream comparison means.`,
      confidence: 'high',
    };
  }

  if (hasNegatives && Math.abs(m) < 0.35 && max < 12 && min > -12) {
    return {
      units: 'log2_tpm',
      normalization: 'zscore',
      rationale:
        `Values are roughly symmetric around zero (mean ${m.toFixed(2)}, range ${min.toFixed(1)} to ${max.toFixed(1)}) ` +
        `and include negatives. That is the shape of data that has already been standardized per gene. If so, ` +
        `these are relative values, a "high" reading means high compared to this cohort, not high in absolute terms.`,
      confidence: 'medium',
    };
  }

  if (min >= 0 && max < 30 && skew < 2.5) {
    return {
      units: 'log2_tpm',
      normalization: 'log2',
      rationale:
        `Values are non-negative and compressed into a narrow range (${min.toFixed(1)} to ${max.toFixed(1)}, ` +
        `median ${med.toFixed(2)}), with no extreme tail. That usually means a log transform has already been ` +
        `applied. Applying a second one would flatten real differences.`,
      confidence: 'medium',
    };
  }

  if (min >= 0 && skew > 3) {
    return {
      units: 'tpm',
      normalization: 'none',
      rationale:
        `Values are non-negative with a very long right tail (median ${med.toFixed(1)} but max ${max.toFixed(0)}), ` +
        `and are not whole numbers. That is characteristic of depth-normalized abundance such as TPM or FPKM ` +
        `before log transformation. Most downstream steps expect a log transform first.`,
      confidence: 'medium',
    };
  }

  return {
    units: 'unknown',
    normalization: 'unknown',
    rationale:
      `The distribution does not match a familiar convention (range ${min.toFixed(2)} to ${max.toFixed(2)}, ` +
      `median ${med.toFixed(2)}, skew ${skew.toFixed(2)}). Please tell the workbench what these values are, ` +
      `getting this wrong silently rescales every result downstream.`,
    confidence: 'low',
  };
}

// ---------------------------------------------------------------- expression draft

export function buildExpressionDraft(filename: string, grid: RawGrid, transposed: boolean): ExpressionMatrixDraft {
  const guess = detectOrientation(grid);
  const effectiveOrientation =
    transposed ? (guess.orientation === 'genes_x_samples' ? 'samples_x_genes' : 'genes_x_samples') : guess.orientation;

  let geneIds: string[];
  let sampleIds: string[];
  let values: number[][]; // genes × samples

  const numeric = (s: string) => {
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  };

  if (effectiveOrientation === 'genes_x_samples') {
    geneIds = grid.rows.map((r) => r[0]);
    sampleIds = grid.header.slice(1);
    values = grid.rows.map((r) => r.slice(1).map(numeric));
  } else {
    sampleIds = grid.rows.map((r) => r[0]);
    geneIds = grid.header.slice(1);
    values = geneIds.map((_, g) => grid.rows.map((r) => numeric(r[g + 1])));
  }

  const flat: number[] = [];
  const stride = Math.max(1, Math.floor((values.length * (values[0]?.length ?? 1)) / 40000));
  let counter = 0;
  for (const row of values) {
    for (const v of row) {
      if (counter++ % stride === 0 && Number.isFinite(v)) flat.push(v);
    }
  }

  const inference = inferUnits(flat);
  const idType = detectGeneIdType(geneIds);

  const bins = histogram(flat, 40);
  const librarySizes = sampleIds.map((id, s) => {
    let total = 0;
    for (const row of values) {
      const v = row[s];
      if (Number.isFinite(v)) total += inference.units === 'counts' ? v : Math.pow(2, v);
    }
    return { sampleId: id, total };
  });

  return {
    filename,
    rawHeader: grid.header,
    rawPreview: grid.rows.slice(0, 5).map((r) => r.slice(0, 6)),
    detectedOrientation: guess.orientation,
    transposed,
    geneIdType: idType.type,
    unresolvedGeneCount: idType.unresolved,
    inferredUnits: inference.units,
    inferredNormalization: inference.normalization,
    inferenceRationale: inference.rationale,
    unitsConfirmed: false,
    geneIds,
    sampleIds,
    values,
    valueHistogram: bins.map((b) => ({ bin: b.x0, count: b.count })),
    librarySizes,
    hash: shortHash(`${filename}:${geneIds.length}:${sampleIds.length}:${flat.slice(0, 50).join(',')}`),
  };
}

// ---------------------------------------------------------------- clinical

const DATE_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'YYYY-MM-DD', re: /^\d{4}-\d{2}-\d{2}$/ },
  { name: 'MM/DD/YYYY', re: /^\d{2}\/\d{2}\/\d{4}$/ },
  { name: 'DD-Mon-YYYY', re: /^\d{2}-[A-Za-z]{3}-\d{4}$/ },
];

const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'null', 'nan', '.', '-', 'none', 'unknown']);

export function isMissing(value: string): boolean {
  return MISSING_TOKENS.has(value.trim().toLowerCase());
}

function inferRole(name: string, kind: ClinicalColumn['kind']): ClinicalRole {
  const n = name.toLowerCase();
  if (/(^|_)(sample|case|patient|subject)(_)?(id|barcode)?$/.test(n) || n === 'id') return 'sample_id';
  if (/(os|pfs|dfs|survival|followup|follow_up).*(day|month|time|year)|^time$/.test(n)) return 'survival_time';
  if (/(event|status|death|deceased|censor)/.test(n)) return 'survival_event';
  if (/(site|institution|center|centre|hospital|scanner|batch)/.test(n)) return 'site';
  if (/(date|enrol|diagnos.*date)/.test(n)) return 'ignore';
  return kind === 'numeric' || kind === 'categorical' || kind === 'boolean' ? 'covariate' : 'ignore';
}

export function buildClinicalDraft(filename: string, grid: RawGrid): ClinicalTableDraft {
  const rows = grid.rows.map((r) => {
    const o: Record<string, string> = {};
    grid.header.forEach((h, i) => {
      o[h] = r[i] ?? '';
    });
    return o;
  });

  const columns: ClinicalColumn[] = grid.header.map((name) => {
    const raw = rows.map((r) => r[name] ?? '');
    const present = raw.filter((v) => !isMissing(v));
    const missingRate = raw.length === 0 ? 0 : 1 - present.length / raw.length;

    const numericCount = present.filter((v) => Number.isFinite(Number(v))).length;
    const distinct = new Set(present.map((v) => v.toLowerCase()));

    let kind: ClinicalColumn['kind'];
    if (numericCount / Math.max(1, present.length) > 0.9) {
      kind = distinct.size <= 2 ? 'boolean' : 'numeric';
    } else {
      kind = 'categorical';
    }

    const issues: string[] = [];

    // Mixed date formats, The generated fixture plants exactly this.
    const matchedFormats = DATE_PATTERNS.filter((p) => present.some((v) => p.re.test(v)));
    if (matchedFormats.length > 1) {
      issues.push(
        `${matchedFormats.length} date formats in one column (${matchedFormats.map((f) => f.name).join(', ')}). These will not sort or subtract correctly until they are reconciled.`,
      );
    }

    // Inconsistent casing, the same category spelled several ways.
    if (kind === 'categorical') {
      const exact = new Set(present);
      if (exact.size > distinct.size) {
        issues.push(
          `${exact.size} distinct spellings collapse to ${distinct.size} once case is ignored. Left as-is, these will be treated as separate categories.`,
        );
      }
      if (distinct.size > 20 && distinct.size / Math.max(1, present.length) > 0.5) {
        issues.push('Nearly every row has a different value. This looks like a free-text or identifier column.');
      }
    }

    if (missingRate > 0.2) {
      issues.push(`${(missingRate * 100).toFixed(0)}% of rows are missing a value.`);
    }

    return {
      name,
      role: inferRole(name, kind),
      kind,
      missingRate,
      sampleValues: raw.slice(0, 5),
      issues,
    };
  });

  return {
    filename,
    columns,
    rows,
    hash: shortHash(`${filename}:${grid.header.join(',')}:${rows.length}`),
  };
}

/** Survival needs a time *and* an event column, blocks until both are mapped. */
export function survivalMappingComplete(columns: ClinicalColumn[]): boolean {
  return (
    columns.some((c) => c.role === 'survival_time') && columns.some((c) => c.role === 'survival_event')
  );
}

// ---------------------------------------------------------------- joining

/** Levenshtein-ish similarity, adequate for barcode near-misses. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const s = a.toUpperCase();
  const t = b.toUpperCase();
  if (s.startsWith(t) || t.startsWith(s)) {
    const shorter = Math.min(s.length, t.length);
    const ratio = shorter / Math.max(s.length, t.length);
    // One identifier being the other plus a suffix is the classic vial/aliquot case
    // (TCGA-02-0001 vs TCGA-02-0001-01A). The plain length ratio scores that 0.75, below
    // any sensible threshold, so a substantial shared prefix is weighted as the strong
    // evidence it is. A one-character prefix gets no such credit.
    return shorter >= 6 ? 0.8 + 0.2 * ratio : ratio;
  }
  const m = s.length;
  const n = t.length;
  if (m === 0 || n === 0) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i, ...new Array(n).fill(0)];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

export const FUZZY_THRESHOLD = 0.8;

/**
 * Builds the join report. Fuzzy candidates come back with `accepted: null` and the UI must
 * confirm each one individually, lists auto-applying a fuzzy join as a way to fail.
 */
export function buildJoinReport(imagingSampleIds: string[], expressionSampleIds: string[]): JoinReport {
  const imaging = new Set(imagingSampleIds);
  const expression = new Set(expressionSampleIds);

  const matched = imagingSampleIds.filter((id) => expression.has(id));
  const imagingOnly = imagingSampleIds.filter((id) => !expression.has(id));
  const expressionOnly = expressionSampleIds.filter((id) => !imaging.has(id));

  const fuzzyCandidates: FuzzyJoinCandidate[] = [];
  for (const imgId of imagingOnly) {
    let best: { id: string; score: number } | null = null;
    for (const exprId of expressionOnly) {
      const score = similarity(imgId, exprId);
      if (score >= FUZZY_THRESHOLD && (!best || score > best.score)) best = { id: exprId, score };
    }
    if (best) {
      fuzzyCandidates.push({
        imagingSampleId: imgId,
        expressionSampleId: best.id,
        similarity: best.score,
        accepted: null,
      });
    }
  }

  return { matched, imagingOnly, expressionOnly, fuzzyCandidates };
}

export function applyAcceptedJoins(report: JoinReport): JoinReport {
  const accepted = report.fuzzyCandidates.filter((c) => c.accepted === true);
  const acceptedImaging = new Set(accepted.map((c) => c.imagingSampleId));
  const acceptedExpression = new Set(accepted.map((c) => c.expressionSampleId));

  return {
    matched: [...report.matched, ...accepted.map((c) => c.imagingSampleId)],
    imagingOnly: report.imagingOnly.filter((id) => !acceptedImaging.has(id)),
    expressionOnly: report.expressionOnly.filter((id) => !acceptedExpression.has(id)),
    fuzzyCandidates: report.fuzzyCandidates,
  };
}
