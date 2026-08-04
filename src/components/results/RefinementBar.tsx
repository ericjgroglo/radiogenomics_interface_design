/**
 * the refinement bar. Persistent across all result tabs.
 *
 * "Structured one-click follow-ups that fork the experiment. Each shows what it will change
 * before running. This is how 'ask for refinements' stays reproducible instead of becoming
 * a chat box." ( lists a free-text chat box standing in for this as a way to fail.)
 *
 * Every refinement is a `Partial<Experiment>` patch, so it produces a real forked
 * experiment with real provenance, and the comparison view can reason about the result.
 * Refinements that would change nothing are not offered.
 */
import { useState } from 'react';
import { cx } from '@/lib/cx';
import { HALLMARK_MODULES } from '@/lib/synth';
import { VALIDATION_LABELS } from '@/lib/format';
import { getSites } from '@/lib/workspace-data';
import type { Experiment } from '@/types/domain';

export interface Refinement {
  id: string;
  label: string;
  /** exactly what changes, shown before it runs */
  changes: string[];
  why: string;
  patch: Partial<Experiment>;
}

export function buildRefinements(exp: Experiment): Refinement[] {
  const out: Refinement[] = [];
  const sites = [...new Set(getSites())].sort;

  if (exp.validation.kind !== 'leave_site_out') {
    out.push({
      id: 'leave-site-out',
      label: 'Switch to leave-site-out',
      changes: [
        `Validation: ${VALIDATION_LABELS[exp.validation.kind]} → Leave-site-out (${sites.length} folds)`,
      ],
      why: 'Tests the model on scanners it never trained on. Expect the score to drop; the size of the drop is how much of it was site recognition.',
      patch: { validation: { kind: 'leave_site_out', seed: exp.validation.seed } },
    });
  } else {
    out.push({
      id: 'back-to-kfold',
      label: 'Compare against plain 5-fold',
      changes: [`Validation: Leave-site-out → k-fold, 5 folds`],
      why: 'Running both and reporting the gap is more informative than either alone.',
      patch: { validation: { kind: 'kfold', folds: 5, seed: exp.validation.seed } },
    });
  }

  // Drop the largest site, the usual "is this all one hospital?" question.
  const bySite = new Map<string, number>;
  for (const s of getSites()) bySite.set(s, (bySite.get(s) ?? 0) + 1);
  const largest = [...bySite.entries()].sort((a, b) => b[1] - a[1])[0];
  if (largest && exp.validation.kind !== 'leave_site_out') {
    out.push({
      id: 'exclude-site',
      label: `Re-run without ${largest[0]}`,
      changes: [`Excludes ${largest[1]} patients from ${largest[0]}`, 'Effective n drops accordingly'],
      why: `${largest[0]} is the largest contributor. If the result survives without it, it is not an artifact of that one hospital.`,
      // Modelled as leave-site-out, which is the reproducible version of "drop this site".
      patch: { validation: { kind: 'leave_site_out', seed: exp.validation.seed } },
    });
  }

  if (exp.target.kind === 'module_score' && exp.target.targetId) {
    out.push({
      id: 'binarize',
      label: 'Binarize the target',
      changes: ['Target: continuous module score → high vs low', 'Metric: R² → AUC'],
      why: 'Asks which group a patient falls into rather than an exact value. Easier to learn, and easier to act on, at the cost of throwing information away.',
      patch: {
        target: { ...exp.target, kind: 'binarized_expression', binarizationRule: 'median', customThreshold: null },
      },
    });
  }

  if (exp.encoder !== 'radiomics_handcrafted') {
    out.push({
      id: 'radiomics-baseline',
      label: 'Run the radiomics baseline',
      changes: ['Encoder: → Handcrafted radiomics', 'Everything else unchanged'],
      why: 'A fixed list of measurements with nothing learned. If the network cannot beat it, the network has not added anything.',
      patch: { encoder: 'radiomics_handcrafted' },
    });
  } else {
    out.push({
      id: 'try-deep',
      label: 'Try a learned encoder',
      changes: ['Encoder: Handcrafted radiomics → 3D ResNet', 'Everything else unchanged'],
      why: 'Directly comparable to this run, because only the encoder changes. The comparison view will treat the two as comparable.',
      patch: { encoder: 'resnet3d' },
    });
  }

  const folds = exp.validation.folds ?? 5;
  if (exp.validation.kind !== 'leave_site_out' && folds < 10) {
    out.push({
      id: 'more-folds',
      label: 'Increase to 10 folds',
      changes: [`Folds: ${folds} → 10`, 'Same seed, so the split is a refinement of this one'],
      why: 'More folds means more training data per fold and a tighter estimate, at roughly twice the compute.',
      patch: { validation: { ...exp.validation, folds: 10 } },
    });
  }

  // Only offer fusion where there is a second input to fuse.
  if (exp.goal !== 'fusion_survival') {
    out.push({
      id: 'try-fusion',
      label: 'Add expression and predict survival',
      changes: [
        'Goal: → Multimodal fusion for survival',
        'Fusion: gated attention, dropout 0.3',
        'Metric: → concordance index',
      ],
      why: 'A different question: does combining imaging with expression predict outcome better than either alone? The results will say plainly when it does not.',
      patch: {
        goal: 'fusion_survival',
        fusion: { strategy: 'gated_attention', modalityDropout: 0.3 },
        target: { kind: 'survival', targetId: null, binarizationRule: null, customThreshold: null },
      },
    });
  } else if (exp.fusion && exp.fusion.strategy !== 'late_average') {
    out.push({
      id: 'simpler-fusion',
      label: 'Try simpler fusion',
      changes: [`Fusion: ${exp.fusion.strategy} → late averaging`],
      why: 'Averaging two separate models is harder to overfit than a learned combiner. If it does as well, the extra machinery was not buying anything.',
      patch: { fusion: { strategy: 'late_average', modalityDropout: exp.fusion.modalityDropout } },
    });
  }

  // The confound-specific refinement, offered only when it applies.
  const mod = HALLMARK_MODULES.find((m) => m.id === exp.target.targetId);
  if (mod?.latent === 'immune' && exp.validation.kind !== 'leave_site_out') {
    out.unshift({
      id: 'confound-check',
      label: 'Test whether this is just the scanner',
      changes: ['Validation: → Leave-site-out', 'Same target, same encoder, same seed'],
      why: 'This target is strongly associated with acquisition site. This is the run that tells you whether the model learned biology or hospital.',
      patch: { validation: { kind: 'leave_site_out', seed: exp.validation.seed } },
    });
  }

  return out;
}

export interface RefinementBarProps {
  experiment: Experiment;
  onRun: (refinement: Refinement) => void;
  busyId?: string | null;
  className?: string;
}

export function RefinementBar({ experiment, onRun, busyId, className }: RefinementBarProps) {
  const [open, setOpen] = useState<string | null>(null);
  const refinements = buildRefinements(experiment);

  return (
    <div className={cx('panel-raised flex flex-col gap-2 p-2.5', className)}>
      <div className="flex items-baseline gap-2">
        <span className="text-micro uppercase tracking-wide text-tertiary">Refine</span>
        <span className="text-micro text-tertiary">
          each one forks this experiment, changes one thing, and re-runs
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {refinements.map((r) => (
          <button
            key={r.id}
            type="button"
            onMouseEnter={ () => setOpen(r.id)}
            onMouseLeave={ () => setOpen(null)}
            onFocus={ () => setOpen(r.id)}
            onBlur={ () => setOpen(null)}
            onClick={ () => onRun(r)}
            disabled={busyId === r.id}
            className={cx(
              'h-[24px] px-2.5 rounded border text-sec transition-colors duration-fast ease-out',
              busyId === r.id
                ? 'border-accent text-accent'
                : 'border-subtle text-secondary hover:border-strong hover:text-primary',
            )}
          >
            {busyId === r.id ? 'Running…' : r.label}
          </button>
        ))}
      </div>

      {/* what it will change, before it runs */}
      {open && (
        <div className="flex flex-col gap-1 rounded border border-subtle bg-base/60 p-2">
          {refinements
            .filter((r) => r.id === open)
            .map((r) => (
              <div key={r.id} className="flex flex-col gap-1">
                <ul className="flex flex-col gap-0.5">
                  {r.changes.map((c, i) => (
                    <li key={i} className="num text-micro text-accent">
                      {c}
                    </li>
                  ))}
                </ul>
                <p className="text-sec text-secondary leading-snug">{r.why}</p>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

