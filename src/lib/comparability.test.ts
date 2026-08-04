/**
 * Covers: "all three verdicts, including same dataset *name* / different hash → incomparable".
 *
 * That last case is the one worth having a test for: a name is a label a person typed, and
 * a hash is what the data actually is. A comparison view that trusted the name would let
 * two runs on different data be ranked against each other, is exactly the failure this gate exists to prevent.
 */
import { describe, expect, it } from 'vitest';
import { compareExperiments } from './comparability';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import type { Experiment } from '@/types/domain';

function experiment(overrides: Partial<Experiment> = {}): Experiment {
  return {
    id: 'exp-a',
    name: 'Run A',
    goal: 'predict_expression',
    datasetId: 'ds-1',
    datasetHash: 'hash-aaaa',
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
    provenance: {
      datasetHash: 'hash-aaaa',
      codeVersion: 'test',
      createdBy: 'test',
      createdAt: '2026-01-01T00:00:00Z',
      lineage: [],
      recipeHash: 'r1',
    },
    telemetry: null,
    result: null,
    forkedFrom: null,
    originSuggestionId: null,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('comparability gate', () => {
  it('comparable: same dataset hash, same seed, same folds', () => {
    const report = compareExperiments([experiment(), experiment({ id: 'exp-b', name: 'Run B' })]);
    expect(report.verdict).toBe('comparable');
    expect(report.differences).toHaveLength(0);
    expect(report.remedy).toBeNull();
  });

  it('caveated: same dataset and split, different encoder', () => {
    const report = compareExperiments([
      experiment(),
      experiment({ id: 'exp-b', name: 'Run B', encoder: 'radiomics_handcrafted' }),
    ]);
    expect(report.verdict).toBe('caveated');
    expect(report.differences.map((d) => d.field)).toContain('encoder');
    expect(report.differences.every((d) => !d.fatal)).toBe(true);
  });

  it('caveated: different preprocessing', () => {
    const report = compareExperiments([
      experiment(),
      experiment({ id: 'exp-b', preprocessing: [] }),
    ]);
    expect(report.verdict).toBe('caveated');
    expect(report.differences.map((d) => d.field)).toContain('preprocessing');
  });

  it('incomparable: same dataset NAME but a different hash', () => {
    // The trap. Both runs claim dataset 'ds-1'; only the hash reveals they differ.
    const a = experiment({ datasetId: 'ds-1', datasetHash: 'hash-aaaa' });
    const b = experiment({ id: 'exp-b', datasetId: 'ds-1', datasetHash: 'hash-bbbb' });

    const report = compareExperiments([a, b]);
    expect(report.verdict).toBe('incomparable');
    expect(report.differences.find((d) => d.field === 'datasetHash')?.fatal).toBe(true);
    expect(report.explanation).toMatch(/different data/i);
    expect(report.remedy).not.toBeNull();
  });

  it('incomparable: different split seed', () => {
    const report = compareExperiments([
      experiment(),
      experiment({ id: 'exp-b', validation: { kind: 'kfold', folds: 5, seed: 7 } }),
    ]);
    expect(report.verdict).toBe('incomparable');
    expect(report.explanation).toMatch(/different random splits/i);
  });

  it('incomparable: different validation scheme', () => {
    const report = compareExperiments([
      experiment(),
      experiment({ id: 'exp-b', validation: { kind: 'leave_site_out', seed: 42 } }),
    ]);
    expect(report.verdict).toBe('incomparable');
    expect(report.explanation).toMatch(/different validation schemes/i);
  });

  it('incomparable: different targets', () => {
    const report = compareExperiments([
      experiment(),
      experiment({
        id: 'exp-b',
        target: { kind: 'module_score', targetId: 'HALLMARK_G2M_CHECKPOINT', binarizationRule: null, customThreshold: null },
      }),
    ]);
    expect(report.verdict).toBe('incomparable');
    expect(report.explanation).toMatch(/predicted different things/i);
  });

  it('offers a remedy that re-runs the later experiment on the earlier one’s terms', () => {
    const a = experiment({ createdAt: '2026-01-01T00:00:00Z', validation: { kind: 'kfold', folds: 5, seed: 42 } });
    const b = experiment({
      id: 'exp-b',
      createdAt: '2026-02-01T00:00:00Z',
      validation: { kind: 'leave_site_out', seed: 42 },
    });

    const report = compareExperiments([a, b]);
    expect(report.remedy?.targetExperimentId).toBe('exp-b');
    expect(report.remedy?.overrides.validation?.kind).toBe('kfold');
  });

  it('a single experiment is trivially comparable and offers no remedy', () => {
    const report = compareExperiments([experiment()]);
    expect(report.verdict).toBe('comparable');
    expect(report.remedy).toBeNull();
  });

  it('three-way: one fatal difference makes the whole set incomparable', () => {
    const report = compareExperiments([
      experiment(),
      experiment({ id: 'b', encoder: 'vit2d' }),
      experiment({ id: 'c', datasetHash: 'hash-cccc' }),
    ]);
    expect(report.verdict).toBe('incomparable');
    // and it lists values for all three runs, so the reader can see which one is the odd one
    expect(report.differences.find((d) => d.field === 'datasetHash')?.values).toHaveLength(3);
  });
});
