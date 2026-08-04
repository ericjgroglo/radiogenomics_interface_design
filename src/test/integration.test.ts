/**
 * The integration test:
 *
 * "ingest → feasibility scan → apply top candidate → run → fork with leave-site-out →
 * compare, asserting the comparison refuses to declare a winner across different
 * validation schemes"
 *
 * This walks the service layer rather than the screens, because the claims being tested are
 * claims about the product's behaviour, not about its markup. If this test passes, the
 * narrative the whole piece is built around actually holds end to end: the scan finds the
 * confound, the confound scores well under k-fold, it collapses under leave-site-out, and
 * the comparison view refuses to rank the two against each other.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { MockWorkbenchService } from '@/services/MockWorkbenchService';
import { compareExperiments } from '@/lib/comparability';
import { getSuggestions } from '@/lib/advisor';
import { DEMO_DATASET_ID, getDatasetProfile } from '@/lib/workspace-data';
import { defaultRecipe } from '@/lib/recipe';
import { runChecks, validateClearance } from '@/lib/deident';
import { privacyFixtures } from '@/lib/synth';
import type { Experiment, FeasibilityScan } from '@/types/domain';

const service = new MockWorkbenchService;

/** Runs an experiment to completion, driving the telemetry timer to its end. */
async function runToCompletion(id: string): Promise<Experiment> {
  await service.runExperiment(id);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`run ${id} did not finish in time`)), 90_000);
    const off = service.subscribeToRun(id, async (t) => {
      if (t.phase !== 'done') return;
      clearTimeout(timeout);
      off();
      const exp = await service.getExperiment(id);
      if (!exp) return reject(new Error('experiment vanished'));
      resolve(exp);
    });
  });
}

describe('the full arc', () => {
  let scan: FeasibilityScan;
  let kfoldRun: Experiment;
  let leaveSiteOutRun: Experiment;

  beforeAll(async () => {
    // ---- ingest: the privacy gate blocks what it should ----
    const reports = await service.uploadImages([]);
    expect(reports.length).toBeGreaterThan(0);

    const failing = reports.filter((r) => r.status === 'failed');
    expect(failing.length, 'the fixture batch must contain blocked files').toBeGreaterThan(0);

    await expect(
      service.clearStudy(failing[0].studyId, {
        personName: 'A. Reviewer',
        basis: 'safe_harbor',
        reference: null,
        reviewedCheckIds: failing[0].checks.map((c) => c.id),
        attestedAt: new Date().toISOString(),
      }),
    ).rejects.toThrow(/cannot be cleared by attestation/i);

    // ---- feasibility scan ----
    scan = await service.runFeasibilityScan(DEMO_DATASET_ID);
  }, 120_000);

  it('the scan produces candidates measured against a real permutation null', () => {
    expect(scan.candidates.length).toBeGreaterThan(5);
    expect(scan.nullDistribution.length).toBe(200);
    expect(scan.nGenesRetained).toBe(2000);

    // every candidate carries an interval and a corrected q-value
    for (const c of scan.candidates) {
      expect(Number.isFinite(c.ci95[0]) && Number.isFinite(c.ci95[1])).toBe(true);
      expect(c.fdrQ).toBeGreaterThanOrEqual(0);
      expect(c.fdrQ).toBeLessThanOrEqual(1);
    }
  });

  it('the scan warns that a high-ranking candidate is site-confounded', () => {
    const warning = scan.warnings.find((w) => w.id === 'site-confounded-candidate');
    expect(warning, 'the planted confound should be surfaced').toBeDefined();
    expect(warning!.severity).toBe('caution');
    expect(warning!.remedy).toBeDefined();
  });

  it('the advisor escalates the confound and recommends a different target', () => {
    const profile = getDatasetProfile();
    const suggestions = getSuggestions({ profile, goal: 'discovery', scan });
    expect(suggestions.map((s) => s.id)).toContain('scan-top-candidate-confounded');

    const proposed = suggestions.find((s) => s.id === 'propose-module-target')?.patch.target?.targetId;
    const assoc = profile.moduleSiteAssociation.find((m) => m.moduleId === proposed);
    expect(assoc!.etaSquared).toBeLessThan(0.25);
  });

  it(
    'applying the confounded candidate under k-fold produces a flattering, suspect result',
    async () => {
      const profile = getDatasetProfile();
      // The trap: take the highest-scoring candidate that IS site-confounded.
      const confounded = scan.candidates.find(
        (c) => (profile.moduleSiteAssociation.find((m) => m.moduleId === c.targetId)?.etaSquared ?? 0) > 0.25,
      );
      expect(confounded, 'the cohort must contain a reachable trap').toBeDefined();

      const base = defaultRecipe(DEMO_DATASET_ID, 'demo-hash', 'predict_expression');
      const draft = await service.createExperiment({
        ...base,
        name: 'Confounded target · k-fold',
        target: { kind: 'module_score', targetId: confounded!.targetId, binarizationRule: null, customThreshold: null },
        validation: { kind: 'kfold', folds: 5, seed: 42 },
        computeBudget: { maxEpochs: 8, patience: 4, batchSize: 8 },
      });

      kfoldRun = await runToCompletion(draft.id);

      expect(kfoldRun.status).toBe('complete');
      expect(kfoldRun.result).not.toBeNull();

      const metric = kfoldRun.result!.metrics[0];
      expect(metric.ci95[0], 'the trap should look like a real result').toBeGreaterThan(metric.nullValue ?? 0);

      // ...and the interface must not celebrate it
      expect(kfoldRun.result!.verdict.kind).toBe('suspect');
      expect(kfoldRun.result!.verdict.headline).toMatch(/cannot rule out the site effect/i);
    },
    120_000,
  );

  it(
    'forking to leave-site-out destroys it',
    async () => {
      const forked = await service.forkExperiment(kfoldRun.id, {
        name: 'Confounded target · leave-site-out',
        validation: { kind: 'leave_site_out', seed: 42 },
      });
      leaveSiteOutRun = await runToCompletion(forked.id);

      const before = kfoldRun.result!.metrics[0].value;
      const after = leaveSiteOutRun.result!.metrics[0].value;

      expect(after).toBeLessThan(before);
      expect(before - after, 'the collapse should be unmistakable').toBeGreaterThan(0.3);
      expect(leaveSiteOutRun.result!.verdict.kind).toBe('null');

      // provenance records where it came from
      expect(leaveSiteOutRun.forkedFrom).toBe(kfoldRun.id);
      expect(leaveSiteOutRun.provenance.lineage).toContain(kfoldRun.id);
    },
    120_000,
  );

  it('the comparison refuses to declare a winner across different validation schemes', () => {
    const report = compareExperiments([kfoldRun, leaveSiteOutRun]);

    expect(report.verdict).toBe('incomparable');

    const fatal = report.differences.filter((d) => d.fatal);
    expect(fatal.map((d) => d.field)).toContain('validation.kind');
    expect(report.explanation).toMatch(/cannot be ranked/i);
    expect(report.explanation).toMatch(/different validation schemes/i);

    // and it offers a way out rather than only a refusal
    expect(report.remedy).not.toBeNull();
    expect(report.remedy!.overrides.validation).toBeDefined();
  });

  it('two runs differing only in encoder remain comparable', () => {
    const a = kfoldRun;
    const b: Experiment = { ...kfoldRun, id: 'exp-other', encoder: 'resnet3d' };
    const report = compareExperiments([a, b]);
    expect(report.verdict).toBe('caveated');
    expect(report.differences.every((d) => !d.fatal)).toBe(true);
  });

  it('every metric produced anywhere in this arc carries a usable interval', () => {
    // Asserted over real service output.
    for (const exp of [kfoldRun, leaveSiteOutRun]) {
      for (const m of exp.result!.metrics) {
        expect(Number.isFinite(m.ci95[0]), `${exp.name}/${m.name} lower bound`).toBe(true);
        expect(Number.isFinite(m.ci95[1]), `${exp.name}/${m.name} upper bound`).toBe(true);
        expect(m.ci95[0]).toBeLessThanOrEqual(m.ci95[1]);
      }
      for (const g of exp.result!.geneRankings) {
        expect(Number.isFinite(g.ci95[0]) && Number.isFinite(g.ci95[1])).toBe(true);
      }
    }
  });

  it('a QC flag written from the attributions tab lands on the experiment', async () => {
    const sampleId = kfoldRun.result!.attributions[0]?.sampleId;
    expect(sampleId).toBeTruthy();

    await service.addQcFlag(kfoldRun.id, sampleId, {
      sampleId,
      reason: 'attention_on_artifact',
      note: 'heatmap sits on the skull rim',
      flaggedBy: 'test reviewer',
    });

    const updated = await service.getExperiment(kfoldRun.id);
    const flagged = updated!.result!.attributions.find((a) => a.sampleId === sampleId);
    expect(flagged!.qcFlags).toHaveLength(1);
    expect(flagged!.qcFlags[0].reason).toBe('attention_on_artifact');
    expect(flagged!.qcFlags[0].flaggedAt).toBeTruthy();
  });
});

describe('the service refuses what says it must', () => {
  it('will not commit an expression matrix whose units were only guessed at', async () => {
    const svc = new MockWorkbenchService;
    const draft = {
      filename: 'x.csv',
      rawHeader: [],
      rawPreview: [],
      detectedOrientation: 'genes_x_samples' as const,
      transposed: false,
      geneIdType: 'ensembl' as const,
      unresolvedGeneCount: 0,
      inferredUnits: 'log2_tpm' as const,
      inferredNormalization: 'log2' as const,
      inferenceRationale: '',
      unitsConfirmed: false,
      geneIds: ['G1'],
      sampleIds: ['S1'],
      values: [[1]],
      valueHistogram: [],
      librarySizes: [],
      hash: 'h',
    };
    await expect(svc.commitExpressionMatrix(draft)).rejects.toThrow(/not been confirmed/i);
    await expect(svc.commitExpressionMatrix({ ...draft, unitsConfirmed: true })).resolves.toBeDefined();
  });

  it('a failing de-identification report can never be cleared', () => {
    const failing = privacyFixtures().find((f) => f.problems.some((p) => p.severity === 'fail'))!;
    const report = runChecks(failing, {});
    const problem = validateClearance(report, {
      personName: 'Someone',
      basis: 'expert_determination',
      reference: null,
      reviewedCheckIds: report.checks.map((c) => c.id),
      attestedAt: new Date().toISOString(),
    });
    expect(problem).not.toBeNull();
  });
});
