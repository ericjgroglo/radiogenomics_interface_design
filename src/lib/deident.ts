/**
 * De-identification gate, .
 *
 * "Nothing enters the workspace until it clears. This is a hard gate and the UI should
 * feel like one." The gate is enforced here rather than in a screen, so there is no code
 * path that adds a failing study to a dataset. A privacy check the user can click past is not a gate.
 */
import { MODALITY_REGISTRY } from '@/domain/modalities';
import type {
  Attestation,
  DeidentCheck,
  DeidentCheckId,
  DeidentReport,
  DeidentStatus,
  ImagingStudy,
  ModalityId,
} from '@/types/domain';
import type { StagedFileFixture } from './synth';

export const CHECK_LABELS: Record<DeidentCheckId, string> = {
  header_phi: 'Header PHI',
  private_tags: 'Vendor private tags',
  burned_in_text: 'Burned-in pixel text',
  slide_label_strip: 'Slide label image',
  face_removal: 'Facial reconstruction risk',
  date_shift: 'Date shifting',
  id_mapping: 'Identifier mapping',
};

export const CHECK_DESCRIPTIONS: Record<DeidentCheckId, string> = {
  header_phi:
    'Scans the file header for the patient’s name, medical record number, accession number, institution and referring physician.',
  private_tags:
    'Flags manufacturer-specific header blocks, which are not standardized and routinely carry identifiers no de-identification tool knows to strip.',
  burned_in_text:
    'Looks for text rendered into the pixels themselves. Header scrubbing does not touch it, so it survives most de-identification pipelines.',
  slide_label_strip:
    'Whole-slide files embed a photograph of the physical slide label. It very often shows a handwritten patient name.',
  face_removal:
    'A head CT or MRI can be volume-rendered back into a recognizable face. Defacing or skull-stripping is required before sharing.',
  date_shift:
    'Confirms dates are removed or shifted by a consistent offset. An inconsistent shift can leak the true date by triangulation.',
  id_mapping:
    'Confirms the identifiers are study-local and that no crosswalk back to hospital identifiers has been uploaded alongside them.',
};

/** Which basis the person clearing a study is attesting under. */
export const ATTESTATION_BASES: { value: Attestation['basis']; label: string; detail: string }[] = [
  {
    value: 'irb_protocol',
    label: 'IRB protocol',
    detail: 'An approved protocol covers this data. Enter the protocol number.',
  },
  {
    value: 'safe_harbor',
    label: 'HIPAA Safe Harbor',
    detail: 'All eighteen identifier categories have been removed, including dates more precise than a year.',
  },
  {
    value: 'expert_determination',
    label: 'Expert Determination',
    detail: 'A qualified statistician has certified that re-identification risk is very small.',
  },
];

/**
 * Runs the checks appropriate to the modality. In the mock, "running" means consulting the
 * fixture, but the *set* of checks comes from the modality registry, so adding a modality
 * adds its checks without touching this function.
 */
export function runChecks(fixture: StagedFileFixture, evidenceUrls: Record<string, string>): DeidentReport {
  const applicable = MODALITY_REGISTRY[fixture.modality].deidentChecks;
  const problems = new Map(fixture.problems.map((p) => [p.check, p]));

  const checks: DeidentCheck[] = applicable.map((id) => {
    const problem = problems.get(id);
    if (!problem) {
      return {
        id,
        label: CHECK_LABELS[id],
        result: 'pass',
        detail: passDetail(id, fixture.modality),
        evidence: [],
      };
    }
    return {
      id,
      label: CHECK_LABELS[id],
      result: problem.severity === 'fail' ? 'fail' : 'manual_review',
      detail:
        problem.severity === 'fail'
          ? 'Identifiable information was found. This file cannot be added to a dataset until it is removed and re-uploaded.'
          : 'This needs a human decision. Review the evidence below before accepting or rejecting.',
      evidence: problem.evidence,
      evidenceImageUrls: problem.evidenceImage ? [evidenceUrls[problem.evidenceImage]].filter(Boolean) : [],
    };
  });

  return {
    studyId: fixture.sampleId,
    status: statusFromChecks(checks),
    checks,
    clearedBy: null,
    clearedAt: null,
  };
}

function passDetail(id: DeidentCheckId, modality: ModalityId): string {
  switch (id) {
    case 'header_phi':
      return 'No name, record number, accession number, institution or referring physician found in the header.';
    case 'private_tags':
      return 'No vendor private header blocks are present.';
    case 'burned_in_text':
      return 'No text regions detected in the pixel data.';
    case 'slide_label_strip':
      return 'No associated label or macro image is embedded in this file.';
    case 'face_removal':
      return MODALITY_REGISTRY[modality].klass === 'volumetric'
        ? 'The volume does not cover face-bearing anatomy, or has already been defaced.'
        : 'Not applicable to this modality.';
    case 'date_shift':
      return 'All dates are shifted by a consistent offset and internally consistent.';
    case 'id_mapping':
      return 'Identifiers are study-local. No crosswalk file was uploaded.';
    default:
      return 'Passed.';
  }
}

export function statusFromChecks(checks: DeidentCheck[]): DeidentStatus {
  if (checks.some((c) => c.result === 'fail')) return 'failed';
  if (checks.some((c) => c.result === 'manual_review')) return 'quarantined';
  return 'pending';
}

/**
 * The gate itself. A study may enter a dataset only if every check passed or was explicitly
 * reviewed and the report carries an attestation.
 */
export function canEnterDataset(report: DeidentReport): boolean {
  return report.status === 'cleared' && report.clearedBy !== null;
}

export interface ClearanceProblem {
  reason: string;
  blockingCheckIds: DeidentCheckId[];
}

/**
 * Validates an attestation against a report. Returns null when clearance is allowed.
 *
 * Three ways to be refused, all of them non-negotiable:
 * - a hard failure is present (fix the file, not the paperwork)
 * - a check needing review was not reviewed
 * - the basis requires a reference number and none was given
 */
export function validateClearance(
  report: DeidentReport,
  attestation: Attestation,
): ClearanceProblem | null {
  const hardFails = report.checks.filter((c) => c.result === 'fail');
  if (hardFails.length > 0) {
    return {
      reason:
        'This file still contains identifiable information. It cannot be cleared by attestation, the ' +
        'identifiers have to be removed from the file and it has to be re-uploaded.',
      blockingCheckIds: hardFails.map((c) => c.id),
    };
  }

  const needsReview = report.checks.filter((c) => c.result === 'manual_review');
  const reviewed = new Set(attestation.reviewedCheckIds);
  const unreviewed = needsReview.filter((c) => !reviewed.has(c.id));
  if (unreviewed.length > 0) {
    return {
      reason: `${unreviewed.length} check${unreviewed.length === 1 ? '' : 's'} still need${unreviewed.length === 1 ? 's' : ''} review. Open the evidence for each one before attesting.`,
      blockingCheckIds: unreviewed.map((c) => c.id),
    };
  }

  if (!attestation.personName.trim()) {
    return { reason: 'Clearance has to be attributed to a named person.', blockingCheckIds: [] };
  }

  if (attestation.basis === 'irb_protocol' && !attestation.reference?.trim()) {
    return { reason: 'Enter the IRB protocol number this clearance is made under.', blockingCheckIds: [] };
  }

  return null;
}

export function applyClearance(report: DeidentReport, attestation: Attestation): DeidentReport {
  return {
    ...report,
    status: 'cleared',
    clearedBy: attestation.personName,
    clearedAt: attestation.attestedAt,
    checks: report.checks.map((c) =>
      c.result === 'manual_review'
        ? { ...c, detail: `${c.detail} Reviewed and accepted by ${attestation.personName}.` }
        : c,
    ),
  };
}

/** Counts for the persistent workspace banner. */
export interface PrivacyCounts {
  cleared: number;
  quarantined: number;
  pending: number;
  failed: number;
}

export function countStatuses(reports: DeidentReport[], clearedStudies: ImagingStudy[]): PrivacyCounts {
  const counts: PrivacyCounts = { cleared: clearedStudies.length, quarantined: 0, pending: 0, failed: 0 };
  for (const r of reports) {
    if (r.status === 'cleared') counts.cleared++;
    else if (r.status === 'quarantined') counts.quarantined++;
    else if (r.status === 'failed') counts.failed++;
    else counts.pending++;
  }
  return counts;
}
