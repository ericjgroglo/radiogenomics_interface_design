/**
 * Covers: "every rule fires on its trigger and stays silent otherwise; the site-confound rule
 * fires on the synthetic immune program".
 *
 * The rules are pure functions over a DatasetProfile, so most of these build a minimal
 * profile that trips exactly one trigger. The confound test uses the *real* synthetic
 * cohort, because the claim being tested is about the planted data, not about the rule's
 * arithmetic.
 */
import { describe, expect, it } from 'vitest';
import { getSuggestions, SITE_DOMINANCE, WIDE_MATRIX_GENES } from './advisor';
import { getDatasetProfile } from './workspace-data';
import { runFeasibilityScan } from './feasibility';
import type { DatasetProfile, Goal } from '@/types/domain';

function profile(overrides: Partial<DatasetProfile> = {}): DatasetProfile {
  return {
    datasetId: 'ds-test',
    nSamples: 200,
    nGenes: 12000,
    modalityCoverage: [{ modality: 'mri', n: 200, share: 1 }],
    channelGaps: [],
    sites: [
      { site: 'A', n: 70, share: 0.35 },
      { site: 'B', n: 70, share: 0.35 },
      { site: 'C', n: 60, share: 0.3 },
    ],
    moduleVariance: [{ moduleId: 'M1', label: 'Module one', variance: 0.4 }],
    moduleSiteAssociation: [{ moduleId: 'M1', label: 'Module one', etaSquared: 0.02 }],
    targetDistributions: [{ targetId: 'M1', label: 'Module one', bimodalityCoefficient: 0.2 }],
    hasSurvival: true,
    hasClinical: true,
    nWithBothModalities: 200,
    topPcVarianceExplained: 0.2,
    ...overrides,
  };
}

const fired = (p: DatasetProfile, goal: Goal = 'predict_expression', extra = {}) =>
  getSuggestions({ profile: p, goal, chosenTargetId: 'M1', ...extra }).map((s) => s.id);

describe('advisor rules', () => {
  it('proposes the feasibility scan when no target is chosen, and stays silent once one is', () => {
    expect(
      getSuggestions({ profile: profile(), goal: 'predict_expression', chosenTargetId: null }).map((s) => s.id),
    ).toContain('run-feasibility-scan');

    expect(fired(profile())).not.toContain('run-feasibility-scan');
  });

  it('always proposes the scan for the discovery goal, target or not', () => {
    expect(fired(profile(), 'discovery')).toContain('run-feasibility-scan');
  });

  it('fires the wide-matrix rule only when genes are many and samples are few', () => {
    expect(fired(profile({ nGenes: 18000, nSamples: 120 }))).toContain('variance-filter-to-modules');
    // enough samples → silent
    expect(fired(profile({ nGenes: 18000, nSamples: 400 }))).not.toContain('variance-filter-to-modules');
    // few genes → silent
    expect(fired(profile({ nGenes: WIDE_MATRIX_GENES - 1, nSamples: 120 }))).not.toContain(
      'variance-filter-to-modules',
    );
  });

  it('fires the site-dominance rule only when one site exceeds the threshold', () => {
    const dominant = profile({
      sites: [
        { site: 'A', n: 160, share: 0.8 },
        { site: 'B', n: 40, share: 0.2 },
      ],
    });
    expect(fired(dominant)).toContain('leave-site-out-dominance');
    expect(fired(profile())).not.toContain('leave-site-out-dominance');

    // exactly at the threshold is not "more than", so it stays silent
    const borderline = profile({
      sites: [
        { site: 'A', n: 100, share: SITE_DOMINANCE },
        { site: 'B', n: 100, share: SITE_DOMINANCE },
      ],
    });
    expect(fired(borderline)).not.toContain('leave-site-out-dominance');
  });

  it('fires the fusion rule only for the fusion goal with two or more modalities', () => {
    const two = profile({
      modalityCoverage: [
        { modality: 'mri', n: 200, share: 1 },
        { modality: 'ct', n: 120, share: 0.6 },
      ],
    });
    expect(fired(two, 'fusion_survival')).toContain('fusion-gated-attention');
    expect(fired(two, 'predict_expression')).not.toContain('fusion-gated-attention');
    expect(fired(profile(), 'fusion_survival')).not.toContain('fusion-gated-attention');
  });

  it('fires the stain rule only when a slide modality is present', () => {
    const withSlides = profile({
      modalityCoverage: [
        { modality: 'mri', n: 200, share: 1 },
        { modality: 'he', n: 80, share: 0.4 },
      ],
    });
    expect(fired(withSlides)).toContain('stain-normalization');
    expect(fired(profile())).not.toContain('stain-normalization');
  });

  it('fires the bimodality rule only above the threshold', () => {
    const bimodal = profile({
      targetDistributions: [{ targetId: 'M1', label: 'Module one', bimodalityCoefficient: 0.72 }],
    });
    expect(fired(bimodal)).toContain('binarize-bimodal-target');
    expect(fired(profile())).not.toContain('binarize-bimodal-target');
  });

  it('treats a universal channel gap as "not acquired" rather than a gap', () => {
    // every CT study lacks the channel. That is a study design fact, not a silent dropout
    const universal = profile({
      modalityCoverage: [{ modality: 'ct', n: 100, share: 0.5 }],
      channelGaps: [{ modality: 'ct', channel: 'arterial', missingCount: 100 }],
    });
    expect(fired(universal)).not.toContain('channel-gap');

    const partial = profile({
      modalityCoverage: [{ modality: 'mri', n: 200, share: 1 }],
      channelGaps: [{ modality: 'mri', channel: 'FLAIR', missingCount: 18 }],
    });
    expect(fired(partial)).toContain('channel-gap');
  });

  it('every fired suggestion cites evidence from the data', () => {
    // "a suggestion without evidence from the user's actual data" is a listed failure.
    const all = getSuggestions({ profile: profile({ nGenes: 18000, nSamples: 120 }), goal: 'discovery' });
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(s.evidence.length, `${s.id} fired with no evidence`).toBeGreaterThan(0);
      expect(s.rationale.length).toBeGreaterThan(80);
    }
  });

  it('does not re-propose a dismissed suggestion for the same dataset', () => {
    const p = profile({ nGenes: 18000, nSamples: 120 });
    const dismissals = [
      { suggestionId: 'variance-filter-to-modules', datasetId: p.datasetId, reason: 'already_knew' as const, at: '' },
    ];
    expect(fired(p, 'predict_expression', { dismissals })).not.toContain('variance-filter-to-modules');

    // ...but a dismissal on a different dataset does not carry over
    const otherDataset = [{ ...dismissals[0], datasetId: 'ds-other' }];
    expect(fired(p, 'predict_expression', { dismissals: otherDataset })).toContain(
      'variance-filter-to-modules',
    );
  });
});

describe('the site-confound rule on the real synthetic cohort', () => {
  it('fires on the planted immune program and names it rather than the top-ranked target', () => {
    const real = getDatasetProfile();
    const { scan } = runFeasibilityScan(real.datasetId);

    const suggestions = getSuggestions({ profile: real, goal: 'discovery', scan });
    const confound = suggestions.find((s) => s.id === 'scan-top-candidate-confounded');

    expect(confound, 'the confound rule should fire on this cohort').toBeDefined();

    // It must accuse an actually-confounded module, not merely whatever ranked first.
    const accused = real.moduleSiteAssociation.find((m) => confound!.title.startsWith(m.label));
    expect(accused, `title "${confound!.title}" does not name a known module`).toBeDefined();
    expect(accused!.etaSquared).toBeGreaterThan(0.25);
  });

  it('recommends a target that is NOT the confounded one', () => {
    const real = getDatasetProfile();
    const { scan } = runFeasibilityScan(real.datasetId);
    const suggestions = getSuggestions({ profile: real, goal: 'discovery', scan });

    const targetRule = suggestions.find((s) => s.id === 'propose-module-target');
    expect(targetRule).toBeDefined();

    const proposed = targetRule!.patch.target?.targetId;
    expect(proposed).toBeTruthy();
    const assoc = real.moduleSiteAssociation.find((m) => m.moduleId === proposed);
    expect(assoc, 'the proposed target should be an annotated module').toBeDefined();
    expect(assoc!.etaSquared, 'must not recommend the site-confounded module').toBeLessThan(0.25);
  });

  it('the confounded modules really are the ones associated with site', () => {
    const real = getDatasetProfile();
    const confounded = real.moduleSiteAssociation.filter((m) => m.etaSquared > 0.25);
    expect(confounded.length).toBeGreaterThan(0);
    // Hypoxia is the planted true positive and must not be among them.
    expect(confounded.map((m) => m.moduleId)).not.toContain('HALLMARK_HYPOXIA');
  });
});
