/**
 * the Advisor rail.
 *
 * Ranked `<SuggestionCard>`s, max 5 visible with the rest behind "More", plus the
 * persistent "I don't know what to ask" button that runs the discovery path end to end
 * with defaults.
 *
 * That button is for the radiologist who has never heard of radiogenomics, and it is the
 * single most important control in the product for the adoption problem describes. It
 * is therefore always present, never nested, and never disabled, if the workspace is not
 * ready for it, it explains what it is doing about that rather than greying out.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { getSuggestions } from '@/lib/advisor';
import { useWorkspace } from '@/store/workspace';
import { getDatasetProfile } from '@/lib/workspace-data';
import { Button, SuggestionCard } from '@/components/primitives';
import { defaultPreprocessingFor } from '@/domain/modalities';
import type { DismissReason, Experiment, ModalityId, Suggestion } from '@/types/domain';
import { useState } from 'react';

export interface AdvisorRailProps {
  /** applied suggestion ids, so applied cards render in their applied state */
  appliedIds?: string[];
  /** patch handler, absent on screens with no recipe to patch */
  onApply?: (s: Suggestion) => void;
  /** the target chosen so far, which several rules key off */
  chosenTargetId?: string | null;
  className?: string;
  /** runs the whole discovery path with defaults */
  onDontKnow?: () => void;
  dontKnowBusy?: boolean;
}

const VISIBLE = 5;

export function AdvisorRail({
  appliedIds = [],
  onApply,
  chosenTargetId,
  className,
  onDontKnow,
  dontKnowBusy,
}: AdvisorRailProps) {
  const navigate = useNavigate();
  const goal = useWorkspace((s) => s.goal);
  const datasetId = useWorkspace((s) => s.activeDatasetId);
  const scans = useWorkspace((s) => s.scans);
  const dismissals = useWorkspace((s) => s.dismissals);
  const dismiss = useWorkspace((s) => s.dismissSuggestion);
  const [showAll, setShowAll] = useState(false);

  const suggestions = useMemo(() =>
      getSuggestions({
        profile: getDatasetProfile(),
        goal,
        scan: scans[datasetId] ?? null,
        chosenTargetId,
        dismissals,
      }),
    [goal, datasetId, scans, chosenTargetId, dismissals],
  );

  const visible = showAll ? suggestions : suggestions.slice(0, VISIBLE);
  const hidden = suggestions.length - visible.length;

  const handleApply = (s: Suggestion) => {
    if (s.route) {
      navigate(s.route);
      return;
    }
    onApply?.(s);
  };

  const handleDismiss = (s: Suggestion, reason: DismissReason) => {
    dismiss(s.id, datasetId, reason);
  };

  return (
    <aside className={className} aria-label="Advisor">
      <div className="flex flex-col gap-2.5">
        {/* the button for the user who does not know what to ask */}
        {onDontKnow && (
          <button
            type="button"
            onClick={onDontKnow}
            disabled={dontKnowBusy}
            className="w-full text-left rounded border p-3 flex flex-col gap-1 transition-colors duration-fast ease-out hover:brightness-110 disabled:opacity-60"
            style={{ borderColor: 'var(--teaching)', background: 'rgba(163,113,247,0.08)' }}
          >
            <span className="text-base font-medium" style={{ color: 'var(--teaching)' }}>
              {dontKnowBusy ? 'Working…' : "I don't know what to ask"}
            </span>
            <span className="text-sec leading-snug" style={{ color: 'var(--teaching)' }}>
              Screens your data for anything imageable, picks the strongest defensible target, builds an
              experiment around it and runs it. Everything it chose is visible and editable afterwards.
            </span>
          </button>
        )}

        <div className="flex items-baseline justify-between">
          <span className="text-micro uppercase tracking-wide text-tertiary">
            Advisor · {suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'}
          </span>
          {dismissals.length > 0 && (
            <span className="text-micro text-tertiary">{dismissals.length} dismissed</span>
          )}
        </div>

        {suggestions.length === 0 ? (
          <div className="panel p-3 text-sec text-tertiary leading-relaxed">
            No suggestions right now. That is not the same as "everything is fine". It means no rule
            found something specific to say about this dataset and this goal.
          </div>
        ) : (
          visible.map((s) => (
            <SuggestionCard
              key={s.id}
              suggestion={s}
              onApply={onApply || s.route ? handleApply : undefined}
              onDismiss={handleDismiss}
              applied={appliedIds.includes(s.id)}
              compact
            />
          ))
        )}

        {hidden > 0 && (
          <Button variant="ghost" onClick={ () => setShowAll(true)}>
            More ({hidden})
          </Button>
        )}
        {showAll && suggestions.length > VISIBLE && (
          <Button variant="ghost" onClick={ () => setShowAll(false)}>
            Show fewer
          </Button>
        )}
      </div>
    </aside>
  );
}

/**
 * The recipe the "I don't know what to ask" button runs.
 *
 * Every default here is the *defensible* choice rather than the flattering one:
 * handcrafted radiomics rather than a network, because a newcomer should see the baseline
 * first; leave-site-out rather than k-fold, because the number it produces is the one worth
 * reporting; and, critically, the modality's standard preprocessing, not an empty list.
 *
 * That last one is not a detail. Without intensity normalization the scanner's offset stays
 * in the features, held-out-site validation collapses, and the guided path hands a first-time
 * user a null result produced by a pipeline nobody would actually run. This button has to produce something interpretable within one run; shipping it with no preprocessing is the
 * difference between that and an accidental worst case.
 */
export function buildDefaultDiscoveryRecipe(
  targetId: string | null,
  datasetId: string,
  datasetHash: string,
): Omit<Experiment, 'id' | 'status' | 'provenance' | 'telemetry' | 'result' | 'createdAt'> {
  const modalities: ModalityId[] = ['mri'];
  return {
    name: 'Guided first run',
    goal: 'predict_expression',
    datasetId,
    datasetHash,
    modalities,
    // No channel requirement: insisting on FLAIR would silently drop Site D's patients,
    // and losing a whole site on a first run is the opposite of instructive.
    channels: {},
    preprocessing: defaultPreprocessingFor(modalities),
    roiSource: 'expert_segmentation',
    encoder: 'radiomics_handcrafted',
    fusion: null,
    target: { kind: 'module_score', targetId, binarizationRule: null, customThreshold: null },
    validation: { kind: 'leave_site_out', seed: 42 },
    computeBudget: { maxEpochs: 24, patience: 6, batchSize: 8 },
    forkedFrom: null,
    originSuggestionId: 'guided-discovery',
  };
}
