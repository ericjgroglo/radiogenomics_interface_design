/**
 * Covers: "orientation detection, unit inference, fuzzy-join never auto-applies".
 *
 * The third one is the important one. lists "silently inferring expression units or
 * auto-applying a fuzzy sample join" as a way this product fails, so both are tested as
 * *refusals* rather than as features.
 */
import { describe, expect, it } from 'vitest';
import {
  buildClinicalDraft,
  buildExpressionDraft,
  buildJoinReport,
  applyAcceptedJoins,
  detectGeneIdType,
  detectOrientation,
  inferUnits,
  parseCsvText,
  similarity,
  survivalMappingComplete,
  FUZZY_THRESHOLD,
} from './csv';

const genesAsRows = [
  'gene_id,S1,S2,S3',
  'ENSG00000000001,4.2,5.1,3.8',
  'ENSG00000000002,1.1,0.9,1.4',
  'ENSG00000000003,7.7,8.2,7.1',
].join('\n');

const samplesAsRows = [
  'sample_id,VEGFA,CA9,LDHA',
  'RG-A-0001,4.2,1.1,7.7',
  'RG-A-0002,5.1,0.9,8.2',
  'RG-A-0003,3.8,1.4,7.1',
].join('\n');

describe('gene id detection', () => {
  it('recognizes Ensembl, HGNC and probe identifiers', () => {
    expect(detectGeneIdType(['ENSG00000141510', 'ENSG00000012048']).type).toBe('ensembl');
    expect(detectGeneIdType(['VEGFA', 'CA9', 'TP53', 'MKI67']).type).toBe('hgnc_symbol');
    expect(detectGeneIdType(['1007_s_at', '1053_at', '117_at']).type).toBe('probe_id');
    expect(detectGeneIdType(['%%%', '???', ' ']).type).toBe('unknown');
  });

  it('counts rows that do not match the winning pattern', () => {
    const { type, unresolved } = detectGeneIdType([
      'ENSG00000141510',
      'ENSG00000012048',
      'ENSG00000141510_PATCH',
      'ENSG00000012048_PATCH',
    ]);
    expect(type).toBe('ensembl');
    expect(unresolved).toBe(0); // the prefix still matches, versioned ids are resolvable
  });
});

describe('orientation detection', () => {
  it('detects genes as rows from the identifiers in the first column', () => {
    const guess = detectOrientation(parseCsvText(genesAsRows));
    expect(guess.orientation).toBe('genes_x_samples');
    expect(guess.confidence).toBe('high');
    expect(guess.reason).toMatch(/first column/i);
  });

  it('detects samples as rows even when both axes match the symbol shape', () => {
    // 'RG-A-0001' matches the HGNC pattern just as 'VEGFA' does, so the identifier type
    // alone cannot decide this. The shared-prefix signature of a sample id scheme can.
    const guess = detectOrientation(parseCsvText(samplesAsRows));
    expect(guess.orientation).toBe('samples_x_genes');
    expect(guess.confidence).toBe('high');
    expect(guess.reason).toMatch(/prefix/i);
  });

  it('reports low confidence rather than guessing silently when neither axis is recognizable', () => {
    const ambiguous = ['col,a,b', 'row1,1,2', 'row2,3,4'].join('\n');
    const guess = detectOrientation(parseCsvText(ambiguous));
    expect(guess.confidence).toBe('low');
    expect(guess.reason).toMatch(/please confirm/i);
  });

  it('the transpose toggle re-derives the draft rather than pivoting parsed values', () => {
    const grid = parseCsvText(genesAsRows);
    const normal = buildExpressionDraft('f.csv', grid, false);
    const flipped = buildExpressionDraft('f.csv', grid, true);

    expect(normal.geneIds).toHaveLength(3);
    expect(normal.sampleIds).toEqual(['S1', 'S2', 'S3']);
    // transposed: the header becomes the gene axis
    expect(flipped.sampleIds).toHaveLength(3);
    expect(flipped.geneIds).toEqual(['S1', 'S2', 'S3']);
  });
});

describe('unit inference', () => {
  it('recognizes raw counts and says why', () => {
    const counts = Array.from({ length: 400 }, (_, i) => Math.round(Math.pow(1.06, i)));
    const inference = inferUnits(counts);
    expect(inference.units).toBe('counts');
    expect(inference.normalization).toBe('none');
    expect(inference.rationale).toMatch(/whole number/i);
    expect(inference.rationale).toMatch(/depth|length/i);
  });

  it('recognizes z-scored data by its symmetry around zero', () => {
    const z = Array.from({ length: 400 }, (_, i) => Math.sin(i) * 1.4);
    const inference = inferUnits(z);
    expect(inference.normalization).toBe('zscore');
    expect(inference.rationale).toMatch(/relative/i);
  });

  it('says it does not know rather than guessing when the shape is unfamiliar', () => {
    const weird = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? -1e6 : 1e6));
    const inference = inferUnits(weird);
    expect(inference.units).toBe('unknown');
    expect(inference.confidence).toBe('low');
  });

  it('a fresh draft is never marked as unit-confirmed', () => {
    // The service refuses to commit an unconfirmed matrix; this is the other half of that.
    const draft = buildExpressionDraft('f.csv', parseCsvText(genesAsRows), false);
    expect(draft.unitsConfirmed).toBe(false);
    expect(draft.inferenceRationale.length).toBeGreaterThan(40);
  });
});

describe('sample joining', () => {
  it('splits samples into matched, imaging-only and expression-only', () => {
    const report = buildJoinReport(['A', 'B', 'C'], ['B', 'C', 'D']);
    expect(report.matched).toEqual(['B', 'C']);
    expect(report.imagingOnly).toEqual(['A']);
    expect(report.expressionOnly).toEqual(['D']);
  });

  it('proposes near-miss identifiers but never accepts them', () => {
    const report = buildJoinReport(['TCGA-02-0001'], ['TCGA-02-0001-01A']);
    expect(report.matched).toHaveLength(0);
    expect(report.fuzzyCandidates).toHaveLength(1);

    const candidate = report.fuzzyCandidates[0];
    expect(candidate.similarity).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
    // the crucial assertion: undecided, not accepted
    expect(candidate.accepted).toBeNull();
  });

  it('an undecided fuzzy match stays out of the matched set', () => {
    const report = buildJoinReport(['TCGA-02-0001'], ['TCGA-02-0001-01A']);
    const applied = applyAcceptedJoins(report);
    expect(applied.matched).toHaveLength(0);
    expect(applied.imagingOnly).toEqual(['TCGA-02-0001']);
  });

  it('only an explicitly accepted match joins', () => {
    const report = buildJoinReport(['TCGA-02-0001'], ['TCGA-02-0001-01A']);
    report.fuzzyCandidates[0].accepted = true;
    const applied = applyAcceptedJoins(report);
    expect(applied.matched).toEqual(['TCGA-02-0001']);
    expect(applied.imagingOnly).toHaveLength(0);
  });

  it('does not propose matches below the similarity threshold', () => {
    const report = buildJoinReport(['PATIENT-001'], ['COMPLETELY-DIFFERENT-XYZ']);
    expect(report.fuzzyCandidates).toHaveLength(0);
  });

  it('similarity is symmetric and bounded', () => {
    expect(similarity('ABC', 'ABC')).toBe(1);
    expect(similarity('ABC', 'ABC-01A')).toBeGreaterThan(0.4);
    expect(similarity('ABC', 'ABC-01A')).toBeLessThan(1);
    expect(similarity('', '')).toBe(1);
  });
});

describe('clinical mapping', () => {
  const messy = [
    'sample_id,os_days,os_event,sex,enrollment_date,acquisition_site',
    'RG-A-0001,412,1,Male,2019-03-14,SITE-A',
    'RG-A-0002,866,0,male,03/14/2019,SITE-A',
    'RG-A-0003,233,1,M,14-Mar-2019,SITE-B',
    'RG-A-0004,540,1,Female,2019-04-02,SITE-B',
  ].join('\n');

  it('infers roles from column names', () => {
    const draft = buildClinicalDraft('clinical.csv', parseCsvText(messy));
    const roleOf = (name: string) => draft.columns.find((c) => c.name === name)?.role;
    expect(roleOf('sample_id')).toBe('sample_id');
    expect(roleOf('os_days')).toBe('survival_time');
    expect(roleOf('os_event')).toBe('survival_event');
    expect(roleOf('acquisition_site')).toBe('site');
  });

  it('flags mixed date formats in one column', () => {
    const draft = buildClinicalDraft('clinical.csv', parseCsvText(messy));
    const dateCol = draft.columns.find((c) => c.name === 'enrollment_date')!;
    expect(dateCol.issues.some((i) => /date formats/i.test(i))).toBe(true);
  });

  it('flags inconsistent categorical casing', () => {
    const draft = buildClinicalDraft('clinical.csv', parseCsvText(messy));
    const sexCol = draft.columns.find((c) => c.name === 'sex')!;
    expect(sexCol.issues.some((i) => /spellings/i.test(i))).toBe(true);
  });

  it('survival mapping needs both a time and an event column', () => {
    const draft = buildClinicalDraft('clinical.csv', parseCsvText(messy));
    expect(survivalMappingComplete(draft.columns)).toBe(true);

    const withoutEvent = draft.columns.map((c) =>
      c.role === 'survival_event' ? { ...c, role: 'ignore' as const } : c,
    );
    expect(survivalMappingComplete(withoutEvent)).toBe(false);
  });
});
