/**
 * the composer.
 *
 * A vertical stack of steps in fixed order, collapsed by default, each with a working
 * default and a one-line summary of its effective parameters. Cross-step validation runs
 * continuously in a footer bar with inline remedies that jump to the offending step. The
 * right rail carries the Advisor above a recipe diff.
 *
 * The rule that shapes the footer: Run is never disabled without an explicit adjacent
 * reason string. `runBlockedReason` returns the reason and the disabled state as one value,
 * so it is not possible to disable the button and forget to say why.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { cx } from '@/lib/cx';
import { useWorkspace } from '@/store/workspace';
import {
  ALL_MODALITIES,
  ENCODER_LABELS,
  MODALITY_REGISTRY,
  compatibleEncoders,
  defaultPreprocessingFor,
} from '@/domain/modalities';
import {
  STEP_LABELS,
  applyPatch,
  defaultRecipe,
  diffRecipe,
  effectiveSampleSize,
  modifiedSteps,
  runBlockedReason,
  stepSummary,
  stepsForGoal,
  targetOptions,
  toDraft,
  validateRecipe,
  type RecipeIssue,
  type StepId,
} from '@/lib/recipe';
import { antimode, bimodalityCoefficient, histogram } from '@/lib/stats';
import { getModuleScores } from '@/lib/workspace-data';
import { FUSION_LABELS, GOAL_LABELS, ROI_LABELS, VALIDATION_LABELS, integer, num } from '@/lib/format';
import { RecipeStep } from '@/components/composer/RecipeStep';
import { AdvisorRail } from '@/components/advisor/AdvisorRail';
import {
  Button,
  Field,
  ModalityChip,
  Panel,
  Select,
  TermGloss,
  TextInput,
  Toggle,
} from '@/components/primitives';
import type {
  EncoderId,
  ExperimentDraft,
  Goal,
  ModalityId,
  RoiSource,
  Suggestion,
  ValidationScheme,
} from '@/types/domain';

export function Composer() {
  const navigate = useNavigate();
  const { experimentId } = useParams();
  const [params] = useSearchParams();

  const goal = useWorkspace((s) => s.goal);
  const setGoal = useWorkspace((s) => s.setGoal);
  const datasetId = useWorkspace((s) => s.activeDatasetId);
  const datasets = useWorkspace((s) => s.datasets);
  const experiments = useWorkspace((s) => s.experiments);
  const createExperiment = useWorkspace((s) => s.createExperiment);
  const runExperiment = useWorkspace((s) => s.runExperiment);

  const dataset = datasets.find((d) => d.id === datasetId);
  const parent = experimentId ? experiments.find((e) => e.id === experimentId) : undefined;

  const baseline = useMemo(() => (parent ? toDraft(parent) : defaultRecipe(datasetId, dataset?.hash ?? '', goal)),
    [parent, datasetId, dataset?.hash, goal],
  );

  const [recipe, setRecipe] = useState<ExperimentDraft>(baseline);
  const [expanded, setExpanded] = useState<Set<StepId>>(new Set);
  const [focusStep, setFocusStep] = useState<StepId | null>(null);
  const [appliedBy, setAppliedBy] = useState<Partial<Record<StepId, Suggestion>>>({});
  const [busy, setBusy] = useState(false);

  // Prefill from the feasibility scan's "Build experiment from this".
  useEffect(() => {
    const target = params.get('target');
    if (!target) return;
    setRecipe((r) => ({
      ...r,
      target: { ...r.target, kind: 'module_score', targetId: target },
    }));
    setExpanded((s) => new Set(s).add('target'));
  }, [params]);

  useEffect(() => {
    setRecipe(baseline);
  }, [baseline]);

  const update = (patch: Partial<ExperimentDraft>) => setRecipe((r) => ({ ...r, ...patch }));

  const issues = validateRecipe(recipe);
  const blockedReason = runBlockedReason(recipe);
  const modified = modifiedSteps(recipe, defaultRecipe(datasetId, dataset?.hash ?? '', recipe.goal));
  const diff = diffRecipe(recipe, baseline);
  const { n, dropped, reasons } = effectiveSampleSize(recipe);
  const steps = stepsForGoal(recipe.goal);

  const issuesByStep = (step: StepId) => {
    const own = issues.filter((i) => i.step === step);
    return { blocking: own.filter((i) => i.severity === 'blocking').length, caution: own.filter((i) => i.severity === 'caution').length };
  };

  const applySuggestion = (s: Suggestion) => {
    const next = applyPatch(recipe, s.patch);
    setRecipe({ ...next, originSuggestionId: s.id });
    // Mark whichever steps the patch touched, so provenance of the choice is visible.
    const touched: StepId[] = [];
    if (s.patch.modalities) touched.push('modalities');
    if (s.patch.preprocessing) touched.push('preprocessing');
    if (s.patch.encoder) touched.push('encoder');
    if (s.patch.fusion !== undefined) touched.push('fusion');
    if (s.patch.target) touched.push('target');
    if (s.patch.validation) touched.push('validation');
    setAppliedBy((prev) => {
      const out = { ...prev };
      for (const t of touched) out[t] = s;
      return out;
    });
    if (touched[0]) setFocusStep(touched[0]);
  };

  const run = async () => {
    setBusy(true);
    try {
      const exp = await createExperiment({
        ...recipe,
        name: recipe.name || describeRecipe(recipe),
        forkedFrom: parent?.id ?? null,
      });
      await runExperiment(exp.id);
      navigate(`/experiments/${exp.id}/run`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-rows-[1fr_auto] h-full">
      <div className="p-4 grid grid-cols-[1fr_336px] gap-4 items-start max-w-[1460px] overflow-auto">
        <div className="flex flex-col gap-2 min-w-0">
          <header className="flex items-baseline justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h1 className="text-xl text-primary">{parent ? `Fork of ${parent.name}` : 'Compose an experiment'}</h1>
              <p className="text-sec text-secondary max-w-[720px] leading-relaxed">
                Every step has a working default. Change what you have a reason to change; the rest is
                recorded exactly as it ran.
              </p>
            </div>
            <div className="flex flex-col items-end gap-0.5 shrink-0">
              <span className="text-micro uppercase tracking-wide text-tertiary">effective n</span>
              <span className={cx('num text-md', dropped > 0 ? 'text-caution' : 'text-primary')}>
                {integer(n)}
                {dropped > 0 && <span className="text-micro text-tertiary"> / {integer(n + dropped)}</span>}
              </span>
            </div>
          </header>

          {dropped > 0 && (
            <p className="text-micro text-tertiary leading-snug">
              {integer(dropped)} patients excluded, {reasons.join('; ')}.
            </p>
          )}

          <div className="flex flex-col gap-1.5 mt-1">
            {steps.map((step, i) => (
              <RecipeStep
                key={step}
                id={step}
                index={i + 1}
                label={STEP_LABELS[step]}
                summary={stepSummary(step, recipe)}
                expanded={expanded.has(step)}
                onToggle={ () =>
                  setExpanded((s) => {
                    const next = new Set(s);
                    if (next.has(step)) next.delete(step);
                    else next.add(step);
                    return next;
                  })
                }
                modified={modified.has(step)}
                setBySuggestion={appliedBy[step]?.title ?? null}
                issueCount={issuesByStep(step)}
                focused={focusStep === step}
              >
                <StepBody step={step} recipe={recipe} update={update} setGoal={setGoal} />
              </RecipeStep>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 sticky top-0">
          <AdvisorRail onApply={applySuggestion} chosenTargetId={recipe.target.targetId} />
          {diff.length > 0 && (
            <Panel title={parent ? 'Changed from parent' : 'Changed from defaults'} bodyClassName="flex flex-col gap-2">
              {diff.map((d) => (
                <div key={d.step} className="flex flex-col gap-0.5">
                  <span className="text-micro uppercase tracking-wide text-tertiary">{d.label}</span>
                  <span className="num text-micro text-tertiary line-through">{d.from}</span>
                  <span className="num text-sec text-accent">{d.to}</span>
                </div>
              ))}
            </Panel>
          )}
        </div>
      </div>

      {/* footer: continuous cross-step validation with inline remedies */}
      <FooterBar
        issues={issues}
        blockedReason={blockedReason}
        busy={busy}
        onRun={run}
        onJump={(step, patch) => {
          if (patch) setRecipe((r) => ({ ...r, ...patch }));
          setExpanded((s) => new Set(s).add(step));
          setFocusStep(step);
        }}
      />
    </div>
  );
}

function FooterBar({
  issues,
  blockedReason,
  busy,
  onRun,
  onJump,
}: {
  issues: RecipeIssue[];
  blockedReason: string | null;
  busy: boolean;
  onRun: () => void;
  onJump: (step: StepId, patch?: Partial<ExperimentDraft>) => void;
}) {
  const blocking = issues.filter((i) => i.severity === 'blocking');
  const cautions = issues.filter((i) => i.severity === 'caution');

  return (
    <footer className="border-t border-subtle bg-panel px-4 py-2 flex flex-col gap-1.5 shrink-0">
      {[...blocking, ...cautions].slice(0, 3).map((issue, i) => (
        <div key={i} className="flex items-center gap-2 text-sec">
          <span
            className="num text-micro uppercase w-[58px] shrink-0"
            style={{ color: issue.severity === 'blocking' ? 'var(--negative)' : 'var(--caution)' }}
          >
            {issue.severity === 'blocking' ? 'blocked' : 'caution'}
          </span>
          <span className="text-secondary flex-1 min-w-0">{issue.message}</span>
          <button
            type="button"
            onClick={ () => onJump(issue.step, issue.remedy?.patch)}
            className="shrink-0 h-[20px] px-2 rounded border border-subtle text-micro text-secondary hover:border-strong hover:text-primary transition-colors duration-fast ease-out"
          >
            {issue.remedy ? issue.remedy.label : `Go to ${STEP_LABELS[issue.step]}`}
          </button>
        </div>
      ))}

      <div className="flex items-center gap-3">
        <Button variant="primary" disabledReason={blockedReason} onClick={onRun}>
          {busy ? 'Starting…' : 'Run'}
        </Button>
        {blockedReason ? (
          <span className="text-sec" style={{ color: 'var(--negative)' }}>
            {blockedReason}
          </span>
        ) : cautions.length > 0 ? (
          <span className="text-sec text-tertiary">
            {cautions.length} caution{cautions.length === 1 ? '' : 's'}. You can run anyway, and they will be
            recorded with the result.
          </span>
        ) : (
          <span className="text-sec text-tertiary">Ready.</span>
        )}
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------- step bodies

function StepBody({
  step,
  recipe,
  update,
  setGoal,
}: {
  step: StepId;
  recipe: ExperimentDraft;
  update: (p: Partial<ExperimentDraft>) => void;
  setGoal: (g: Goal) => void;
}) {
  switch (step) {
    case 'goal':
      return (
        <div className="flex flex-col gap-2">
          {(['predict_expression', 'fusion_survival', 'discovery'] as Goal[]).map((g) => (
            <label key={g} className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                name="goal"
                checked={recipe.goal === g}
                onChange={ () => {
                  setGoal(g);
                  update(applyPatch({ ...recipe, goal: g }, { goal: g }));
                }}
                className="mt-[3px] accent-[color:var(--accent)]"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-base text-primary">{GOAL_LABELS[g]}</span>
                <span className="text-sec text-tertiary leading-snug">{GOAL_BLURBS[g]}</span>
              </span>
            </label>
          ))}
        </div>
      );

    case 'dataset':
      return (
        <div className="flex flex-col gap-1 text-sec text-secondary">
          <span className="num">{recipe.datasetId}</span>
          <span className="num text-micro text-tertiary">hash {recipe.datasetHash}</span>
          <p className="text-micro text-tertiary leading-snug mt-1 max-w-[560px]">
            The hash, not the name, is what makes two runs comparable. Rebuilding a dataset with the same
            name produces a different hash, and the comparison view treats the two as incomparable.
          </p>
        </div>
      );

    case 'modalities':
      return <ModalitiesStep recipe={recipe} update={update} />;

    case 'preprocessing':
      return <PreprocessingStep recipe={recipe} update={update} />;

    case 'roi':
      return (
        <Field label="Region of interest" hint="Everything measured about the lesion depends on this, so who drew it is part of the result.">
          <Select<RoiSource>
            value={recipe.roiSource}
            onChange={(v) => update({ roiSource: v })}
            options={(Object.keys(ROI_LABELS) as RoiSource[]).map((v) => ({ value: v, label: ROI_LABELS[v] }))}
            className="max-w-[280px]"
          />
        </Field>
      );

    case 'encoder':
      return <EncoderStep recipe={recipe} update={update} />;

    case 'fusion':
      return <FusionStep recipe={recipe} update={update} />;

    case 'target':
      return <TargetStep recipe={recipe} update={update} />;

    case 'validation':
      return <ValidationStep recipe={recipe} update={update} />;

    case 'compute':
      return (
        <div className="flex gap-4 flex-wrap">
          <Field label="Max epochs">
            <TextInput
              type="number"
              value={recipe.computeBudget.maxEpochs}
              min={4}
              max={200}
              onChange={(e) => update({ computeBudget: { ...recipe.computeBudget, maxEpochs: Number(e.target.value) } })}
              className="w-[90px] num"
            />
          </Field>
          <Field label={<TermGloss term="early_stopping">Patience</TermGloss>} hint="Epochs of no improvement before stopping.">
            <TextInput
              type="number"
              value={recipe.computeBudget.patience}
              min={1}
              max={40}
              onChange={(e) => update({ computeBudget: { ...recipe.computeBudget, patience: Number(e.target.value) } })}
              className="w-[90px] num"
            />
          </Field>
          <Field label="Batch size">
            <TextInput
              type="number"
              value={recipe.computeBudget.batchSize}
              min={1}
              max={128}
              onChange={(e) => update({ computeBudget: { ...recipe.computeBudget, batchSize: Number(e.target.value) } })}
              className="w-[90px] num"
            />
          </Field>
        </div>
      );
  }
}

const GOAL_BLURBS: Record<Goal, string> = {
  predict_expression: 'Can I read a transcriptional state off a scan? Image in, gene or module expression out.',
  fusion_survival: 'Does combining imaging and expression beat either alone at predicting outcome?',
  discovery: 'I have both and I do not yet know what to ask. Unsupervised, start here if the field is new to you.',
};

function ModalitiesStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const toggle = (m: ModalityId) => {
    const next = recipe.modalities.includes(m)
      ? recipe.modalities.filter((x) => x !== m)
      : [...recipe.modalities, m];
    update(
      applyPatch(recipe, {
        modalities: next,
        preprocessing: defaultPreprocessingFor(next),
      }),
    );
  };

  const toggleChannel = (m: ModalityId, channel: string) => {
    const current = recipe.channels[m] ?? MODALITY_REGISTRY[m].channels;
    const next = current.includes(channel) ? current.filter((c) => c !== channel) : [...current, channel];
    update({ channels: { ...recipe.channels, [m]: next } });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {ALL_MODALITIES.map((m) => (
          <ModalityChip
            key={m}
            modality={m}
            selected={recipe.modalities.includes(m)}
            onClick={ () => toggle(m)}
          />
        ))}
      </div>

      {recipe.modalities.map((m) => (
        <div key={m} className="flex flex-col gap-1">
          <span className="text-micro uppercase tracking-wide text-tertiary">
            {MODALITY_REGISTRY[m].label} channels
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MODALITY_REGISTRY[m].channels.map((c) => {
              const on = (recipe.channels[m] ?? MODALITY_REGISTRY[m].channels).includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={ () => toggleChannel(m, c)}
                  aria-pressed={on}
                  className={cx(
                    'h-[20px] px-2 rounded border text-micro num transition-colors duration-fast ease-out',
                    on ? 'border-accent text-primary' : 'border-subtle text-tertiary hover:text-secondary',
                  )}
                >
                  {c}
                </button>
              );
            })}
          </div>
          <p className="text-micro text-tertiary leading-snug max-w-[620px]">{MODALITY_REGISTRY[m].notes}</p>
        </div>
      ))}
    </div>
  );
}

function PreprocessingStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const available = defaultPreprocessingFor(recipe.modalities);
  const activeIds = new Set(recipe.preprocessing.map((p) => p.id));

  return (
    <div className="flex flex-col gap-2">
      {available.map((step) => (
        <div key={step.id} className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={activeIds.has(step.id)}
            disabled={step.required}
            onChange={(e) =>
              update({
                preprocessing: e.target.checked
                  ? [...recipe.preprocessing, step]
                  : recipe.preprocessing.filter((p) => p.id !== step.id),
              })
            }
            className="mt-[3px] accent-[color:var(--accent)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-sec text-primary">
              {step.label}
              {step.required && <span className="text-micro text-tertiary ml-2">required for this modality</span>}
            </span>
            {step.id === 'stain_normalize_macenko' && (
              <span className="text-micro text-tertiary">
                <TermGloss term="stain_normalization" />
              </span>
            )}
            {step.id === 'zscore_intensity' && (
              <span className="text-micro text-tertiary">
                Removing this leaves the scanner’s intensity offset in the features, which makes any{' '}
                <TermGloss term="batch_effect">batch effect</TermGloss> substantially worse.
              </span>
            )}
          </span>
        </div>
      ))}
      {available.length === 0 && <span className="text-sec text-tertiary">Select a modality first.</span>}
    </div>
  );
}

function EncoderStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const valid = recipe.modalities.length ? compatibleEncoders(recipe.modalities) : [];
  const all = Object.keys(ENCODER_LABELS) as EncoderId[];

  return (
    <div className="flex flex-col gap-2">
      {all.map((e) => {
        const ok = valid.includes(e);
        return (
          <label key={e} className={cx('flex items-start gap-2', ok ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed')}>
            <input
              type="radio"
              name="encoder"
              checked={recipe.encoder === e}
              disabled={!ok}
              onChange={ () => update({ encoder: e })}
              className="mt-[3px] accent-[color:var(--accent)]"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-base text-primary">
                {ENCODER_LABELS[e].label}
                {!ok && (
                  <span className="text-micro text-tertiary ml-2">
                    cannot read {recipe.modalities.map((m) => MODALITY_REGISTRY[m].label).join(' + ')}
                  </span>
                )}
              </span>
              <span className="text-sec text-tertiary leading-snug max-w-[640px]">{ENCODER_LABELS[e].blurb}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

function FusionStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const fusion = recipe.fusion ?? { strategy: 'gated_attention' as const, modalityDropout: 0.3 };
  return (
    <div className="flex flex-col gap-3">
      <Field label="Strategy">
        <Select
          value={fusion.strategy}
          onChange={(v) => update({ fusion: { ...fusion, strategy: v } })}
          options={(Object.keys(FUSION_LABELS) as (keyof typeof FUSION_LABELS)[]).map((v) => ({
            value: v as typeof fusion.strategy,
            label: FUSION_LABELS[v],
          }))}
          className="max-w-[280px]"
        />
      </Field>
      <p className="text-sec text-tertiary leading-snug max-w-[660px]">{FUSION_BLURBS[fusion.strategy]}</p>
      <Field
        label={<TermGloss term="modality_dropout">Modality dropout</TermGloss>}
        hint="How often an input is hidden during training, so the model still works when a scan is missing at prediction time."
      >
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={0.6}
            step={0.05}
            value={fusion.modalityDropout}
            onChange={(e) => update({ fusion: { ...fusion, modalityDropout: Number(e.target.value) } })}
            className="w-[180px] accent-[color:var(--accent)]"
          />
          <span className="num text-sec text-primary">{num(fusion.modalityDropout, 2)}</span>
        </div>
      </Field>
    </div>
  );
}

const FUSION_BLURBS: Record<string, string> = {
  early_concat:
    'Glue the inputs together and fit one model. Simple, and it dilutes: the informative input gets the same regularization as the noisy one and is dragged toward it.',
  late_average:
    'Fit each input separately and average the predictions. Robust, but it cannot tell that one input deserves more weight than the other.',
  gated_attention:
    'Learn how much to trust each input, per patient. Degrades gracefully when an input is missing, which plain concatenation does not.',
  cross_attention:
    'Let each input query the other, so image features are interpreted in light of expression and vice versa. More expressive, and at this sample size usually just noisier.',
};

function TargetStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const options = targetOptions(recipe.goal);
  // Principal components are computed from the matrix rather than looked up as modules,
  // and the distribution preview only makes sense for a curated module score.
  const isModule = Boolean(recipe.target.targetId && !recipe.target.targetId.startsWith('PC'));
  const scores = isModule ? getModuleScores(recipe.target.targetId!) : null;
  const bimodality = scores ? bimodalityCoefficient(scores) : 0;
  const cut = scores ? antimode(scores) : 0;

  if (recipe.goal === 'fusion_survival') {
    return (
      <p className="text-sec text-secondary leading-relaxed max-w-[640px]">
        The target is overall survival, taken from the clinical table’s time and event columns. A{' '}
        <TermGloss term="c_index">concordance index</TermGloss> is reported rather than an accuracy, because
        patients still alive at last follow-up are <TermGloss term="censoring">censored</TermGloss> rather
        than discarded.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Field label="What to predict">
        <Select
          value={recipe.target.targetId ?? ''}
          onChange={(v) => update({ target: { ...recipe.target, targetId: v || null } })}
          options={[{ value: '', label: 'Choose a target…' }, ...options]}
          className="max-w-[340px]"
        />
      </Field>

      {scores && (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline gap-3">
            <span className="text-micro uppercase tracking-wide text-tertiary">Distribution across patients</span>
            <span className="num text-micro text-tertiary">
              <TermGloss term="bimodal">bimodality</TermGloss> {num(bimodality, 2)}
            </span>
          </div>
          <Histogram values={scores} cut={recipe.target.kind === 'binarized_expression' ? cut : null} />
          {bimodality > 5 / 9 ? (
            <p className="text-sec leading-snug" style={{ color: 'var(--teaching)' }}>
              This distribution has two separate humps. Predicting which group a patient falls into is often
              both easier to learn and more clinically useful than predicting an exact value, and the split
              can go at the dip between them rather than at an arbitrary point.
            </p>
          ) : (
            <p className="text-sec text-tertiary leading-snug">
              A single hump. Splitting this at the median would be an arbitrary cut that throws away
              information, so the workbench keeps it continuous unless you insist.
            </p>
          )}

          <Toggle
            checked={recipe.target.kind === 'binarized_expression'}
            onChange={(v) =>
              update({
                target: {
                  ...recipe.target,
                  kind: v ? 'binarized_expression' : 'module_score',
                  binarizationRule: v ? (bimodality > 5 / 9 ? 'custom_threshold' : 'median') : null,
                  customThreshold: v && bimodality > 5 / 9 ? cut : null,
                },
              })
            }
            label={
              bimodality > 5 / 9 ? (
                <>Split into high and low at the dip ({num(cut, 2)})</>
              ) : (
                <>Split into high and low at the median (not recommended for this distribution)</>
              )
            }
          />
        </div>
      )}
    </div>
  );
}

function Histogram({ values, cut }: { values: number[]; cut: number | null }) {
  const bins = histogram(values, 36);
  const max = Math.max(...bins.map((b) => b.count), 1);
  const lo = bins[0]?.x0 ?? 0;
  const hi = bins[bins.length - 1]?.x1 ?? 1;
  const cutPct = cut === null ? null : ((cut - lo) / (hi - lo)) * 100;

  return (
    <div className="relative h-[64px] flex items-end gap-[1px] max-w-[520px]">
      {bins.map((b, i) => (
        <div
          key={i}
          className="flex-1 bg-accent/60 rounded-t-sm min-h-[1px]"
          style={{ height: `${(b.count / max) * 100}%` }}
        />
      ))}
      {cutPct !== null && (
        <div
          className="absolute top-0 bottom-0 w-[1px]"
          style={{ left: `${cutPct}%`, background: 'var(--caution)' }}
          title={`Split at ${num(cut, 2)}`}
        />
      )}
    </div>
  );
}

function ValidationStep({ recipe, update }: { recipe: ExperimentDraft; update: (p: Partial<ExperimentDraft>) => void }) {
  const kinds: ValidationScheme['kind'][] = ['kfold', 'stratified_kfold', 'leave_site_out', 'holdout', 'nested_cv'];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {kinds.map((k) => (
          <label key={k} className="flex items-start gap-2 cursor-pointer">
            <input
              type="radio"
              name="validation"
              checked={recipe.validation.kind === k}
              onChange={ () => update({ validation: { ...recipe.validation, kind: k } })}
              className="mt-[3px] accent-[color:var(--accent)]"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-base text-primary">{VALIDATION_LABELS[k]}</span>
              <span className="text-sec text-tertiary leading-snug max-w-[640px]">{VALIDATION_BLURBS[k]}</span>
            </span>
          </label>
        ))}
      </div>

      <div className="flex gap-4">
        {recipe.validation.kind !== 'leave_site_out' && recipe.validation.kind !== 'holdout' && (
          <Field label="Folds">
            <TextInput
              type="number"
              min={2}
              max={20}
              value={recipe.validation.folds ?? 5}
              onChange={(e) => update({ validation: { ...recipe.validation, folds: Number(e.target.value) } })}
              className="w-[80px] num"
            />
          </Field>
        )}
        <Field label="Split seed" hint="Two runs with different seeds held out different patients, and cannot be ranked against each other.">
          <TextInput
            type="number"
            value={recipe.validation.seed}
            onChange={(e) => update({ validation: { ...recipe.validation, seed: Number(e.target.value) } })}
            className="w-[100px] num"
          />
        </Field>
      </div>
    </div>
  );
}

const VALIDATION_BLURBS: Record<string, string> = {
  kfold: 'Split patients into k groups, train k times holding one out each time. Efficient, and it will flatter a model when the target is tied to the site.',
  stratified_kfold: 'As k-fold, but each group keeps the same class balance. Worth it when one class is rare.',
  leave_site_out:
    'Hold out every contributing hospital in turn, so the model is always tested on a scanner it never trained on. Expect the score to drop; that drop is the honest part.',
  holdout: 'One split, one number. Fast, and it tells you nothing about how much that number would move under a different split.',
  nested_cv: 'Cross-validation inside cross-validation, so hyperparameter choice does not leak into the reported score. Expensive and correct.',
};

function describeRecipe(r: ExperimentDraft): string {
  const target =
    r.target.kind === 'survival'
      ? 'Survival'
      : (targetOptions().find((o) => o.value === r.target.targetId)?.label ?? 'Untargeted');
  return `${target.replace(' (Hallmark)', '').replace(/,.*$/, '')} · ${VALIDATION_LABELS[r.validation.kind]} · ${ENCODER_LABELS[r.encoder].label}`;
}
