/**
 * Covers: "a study with any `fail` check cannot be added to a dataset".
 *
 * The gate is enforced in the library rather than in the screen, so these tests are the
 * real guarantee: there is no code path through `validateClearance` that lets a failing
 * study through, whatever a component does.
 */
import { describe, expect, it } from 'vitest';
import {
  applyClearance,
  canEnterDataset,
  countStatuses,
  runChecks,
  statusFromChecks,
  validateClearance,
} from './deident';
import { privacyFixtures } from './synth';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import type { Attestation } from '@/types/domain';

const fixtures = privacyFixtures();
const evidenceUrls = { burned_in_1: '/img/evidence/burned_in_1.png' };

const attestation = (overrides: Partial<Attestation> = {}): Attestation => ({
  personName: 'A. Reviewer',
  basis: 'irb_protocol',
  reference: 'i21-00417',
  reviewedCheckIds: [],
  attestedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe('the privacy gate', () => {
  it('runs exactly the checks the modality registry declares', () => {
    for (const fixture of fixtures) {
      const report = runChecks(fixture, evidenceUrls);
      const expected = MODALITY_REGISTRY[fixture.modality].deidentChecks;
      expect(report.checks.map((c) => c.id).sort).toEqual([...expected].sort);
    }
  });

  it('a study with any failing check cannot enter a dataset', () => {
    const failing = fixtures.filter((f) => f.problems.some((p) => p.severity === 'fail'));
    expect(failing.length).toBeGreaterThan(0);

    for (const fixture of failing) {
      const report = runChecks(fixture, evidenceUrls);
      expect(report.status).toBe('failed');
      expect(canEnterDataset(report)).toBe(false);

      // ...and no attestation clears it, however complete
      const problem = validateClearance(
        report,
        attestation({ reviewedCheckIds: report.checks.map((c) => c.id) }),
      );
      expect(problem).not.toBeNull();
      expect(problem!.reason).toMatch(/cannot be cleared by attestation/i);
      expect(problem!.blockingCheckIds.length).toBeGreaterThan(0);
    }
  });

  it('refuses clearance when a reviewable check was not reviewed', () => {
    const needsReview = fixtures.find(
      (f) => f.problems.length > 0 && f.problems.every((p) => p.severity === 'manual_review'),
    );
    expect(needsReview).toBeDefined();

    const report = runChecks(needsReview!, evidenceUrls);
    expect(report.status).toBe('quarantined');

    const unreviewed = validateClearance(report, attestation());
    expect(unreviewed).not.toBeNull();
    expect(unreviewed!.reason).toMatch(/need.*review/i);

    const reviewed = validateClearance(
      report,
      attestation({ reviewedCheckIds: report.checks.filter((c) => c.result === 'manual_review').map((c) => c.id) }),
    );
    expect(reviewed).toBeNull();
  });

  it('requires a named person', () => {
    const clean = fixtures.find((f) => f.problems.length === 0)!;
    const report = runChecks(clean, evidenceUrls);
    const problem = validateClearance(report, attestation({ personName: ' ' }));
    expect(problem?.reason).toMatch(/named person/i);
  });

  it('requires a protocol number when the basis is an IRB protocol', () => {
    const clean = fixtures.find((f) => f.problems.length === 0)!;
    const report = runChecks(clean, evidenceUrls);
    expect(validateClearance(report, attestation({ reference: '' }))?.reason).toMatch(/protocol number/i);
    // Safe Harbor needs no reference
    expect(validateClearance(report, attestation({ basis: 'safe_harbor', reference: null }))).toBeNull();
  });

  it('clearing records who cleared it and when, and only then may it enter a dataset', () => {
    const clean = fixtures.find((f) => f.problems.length === 0)!;
    const report = runChecks(clean, evidenceUrls);
    expect(canEnterDataset(report)).toBe(false);

    const cleared = applyClearance(report, attestation());
    expect(cleared.status).toBe('cleared');
    expect(cleared.clearedBy).toBe('A. Reviewer');
    expect(cleared.clearedAt).toBeTruthy();
    expect(canEnterDataset(cleared)).toBe(true);
  });

  it('every failing or reviewable check carries evidence to show the reviewer', () => {
    // never ask someone to attest to something the interface didn't show them.
    for (const fixture of fixtures) {
      const report = runChecks(fixture, evidenceUrls);
      for (const check of report.checks) {
        if (check.result === 'fail' || check.result === 'manual_review') {
          expect(check.evidence.length, `${fixture.fileName}/${check.id} has no evidence`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('the fixture batch contains the privacy cases', () => {
    const burned = fixtures.filter((f) => f.problems.some((p) => p.check === 'burned_in_text'));
    const headers = fixtures.filter((f) => f.problems.some((p) => p.check === 'header_phi'));
    const labels = fixtures.filter((f) => f.problems.some((p) => p.check === 'slide_label_strip'));

    expect(burned).toHaveLength(3);
    expect(headers).toHaveLength(2);
    expect(labels).toHaveLength(1);
  });

  it('status derives from the worst check present', () => {
    expect(statusFromChecks([{ id: 'header_phi', label: '', result: 'pass', detail: '', evidence: [] }])).toBe('pending');
    expect(
      statusFromChecks([
        { id: 'header_phi', label: '', result: 'pass', detail: '', evidence: [] },
        { id: 'date_shift', label: '', result: 'manual_review', detail: '', evidence: ['x'] },
      ]),
    ).toBe('quarantined');
    expect(
      statusFromChecks([
        { id: 'date_shift', label: '', result: 'manual_review', detail: '', evidence: ['x'] },
        { id: 'header_phi', label: '', result: 'fail', detail: '', evidence: ['x'] },
      ]),
    ).toBe('failed');
  });

  it('counts statuses for the workspace banner', () => {
    const reports = fixtures.map((f) => runChecks(f, evidenceUrls));
    const counts = countStatuses(reports, []);
    expect(counts.failed).toBe(5);
    expect(counts.quarantined).toBe(2);
    expect(counts.cleared + counts.pending + counts.failed + counts.quarantined).toBe(fixtures.length);
  });
});
