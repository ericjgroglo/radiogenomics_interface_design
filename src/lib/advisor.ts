/**
 * The Advisor, .
 *
 * Pure functions over (DatasetProfile, Goal, optional FeasibilityScan) producing ranked
 * Suggestions. Two constraints shape every rule here:
 *
 * - "a suggestion without evidence from the user's actual data" is a listed failure.
 * Every rule therefore reads numbers off the profile and puts them in `evidence`. No
 * rule may fire on a constant.
 * - the rationale is the curriculum. It is written for someone who has never heard
 * of the technique being recommended, in their own vocabulary, and it explains *why*
 * rather than only *what*. Jargon appears only where the UI can wrap it in <TermGloss>.
 */
import type {
  DatasetProfile,
  FeasibilityScan,
  Goal,
  Suggestion,
  SuggestionDismissal,
} from '@/types/domain';
import { MODALITY_REGISTRY } from '@/domain/modalities';
import { SITE_CONFOUND_THRESHOLD } from './feasibility';

/** Sarle's coefficient above this suggests two humps rather than one. */
export const BIMODAL_THRESHOLD = 5 / 9;
/** More genes than this with fewer samples than N_SMALL and per-gene testing is hopeless. */
export const WIDE_MATRIX_GENES = 15000;
export const WIDE_MATRIX_SAMPLES = 150;
/** A module needs this many samples before proposing it as a first target. */
export const MODULE_MIN_N = 60;
/** One site contributing more than this share of the data is a confounding risk. */
export const SITE_DOMINANCE = 0.5;
/** Below this in the smaller class, threshold-dependent metrics are not trustworthy. */
export const SMALL_CLASS_N = 40;

export interface AdvisorContext {
  profile: DatasetProfile;
  goal: Goal;
  /** present once the scan has run, several rules sharpen when it is */
  scan?: FeasibilityScan | null;
  /** the target the user has chosen so far, if any */
  chosenTargetId?: string | null;
  /** dismissed rules do not reappear for the same dataset */
  dismissals?: SuggestionDismissal[];
}

type Rule = (ctx: AdvisorContext) => Omit<Suggestion, 'rank'> | null;

// ---------------------------------------------------------------- rules

/** Goal is discovery, or no target chosen → run the Feasibility Scan first. */
const ruleRunFeasibilityScan: Rule = ({ profile, goal, scan, chosenTargetId }) => {
  if (scan) return null;
  if (goal !== 'discovery' && chosenTargetId) return null;

  return {
    id: 'run-feasibility-scan',
    title: 'Screen for imageable expression before committing to a target',
    kind: 'feasibility',
    rationale:
      'You have not picked something to predict yet, and picking wrong is expensive, a full training ' +
      'run takes hours, and most gene expression simply does not show up on a scan. The Feasibility Scan ' +
      'is a cheap version of the same question: it measures a few dozen fast image properties, checks ' +
      'which parts of your expression data track them, and compares every score against what randomly ' +
      'shuffled data would produce. It finishes in seconds and tells you which targets are worth the hours.',
    evidence: [
      `${profile.nSamples} samples with both imaging and expression`,
      `${profile.nGenes.toLocaleString()} genes, ${profile.moduleVariance.length} annotated modules`,
      chosenTargetId ? `Target currently set to ${chosenTargetId}` : 'No target selected yet',
    ],
    expectedPayoff: 'A ranked, defensible starting target, or an early, honest "there is nothing here".',
    patch: {},
    route: '/feasibility',
    confidence: 'high',
    explainMore:
      'The scan variance-filters your genes down to the most variable few thousand, summarises them as ' +
      'components and pathway scores, then fits a simple regularized model from image measurements to ' +
      'each candidate under cross-validation. It repeats the whole thing a couple of hundred times with ' +
      'the patient labels shuffled, which gives a baseline for how well this dataset scores by luck alone. ' +
      'A candidate is only interesting if it beats that baseline. Because nothing is trained, the whole ' +
      'procedure costs seconds rather than GPU-hours, and because the baseline comes from your data rather ' +
      'than a textbook, it accounts for your particular sample size and feature set.',
  };
};

/** >15k genes and n<150 → variance-filter, work in module space. */
const ruleWideMatrix: Rule = ({ profile }) => {
  if (profile.nGenes <= WIDE_MATRIX_GENES) return null;
  if (profile.nSamples >= WIDE_MATRIX_SAMPLES) return null;

  const ratio = Math.round(profile.nGenes / profile.nSamples);
  return {
    id: 'variance-filter-to-modules',
    title: 'Variance-filter to the top 2,000 genes and work in module space',
    kind: 'preprocessing',
    rationale:
      `You have more genes than patients, ${ratio} times more. Testing each gene separately against ` +
      'imaging will find things that look significant purely because you looked eighteen thousand times. ' +
      'Two steps fix most of it: drop the genes whose expression barely differs between your patients, ' +
      'since a gene that reads the same in everybody cannot explain why one scan looks different; then ' +
      'group the survivors into pathway modules and score those. A module score averages out the noise ' +
      'in any single gene and is far more stable across patients.',
    evidence: [
      `${profile.nGenes.toLocaleString()} genes vs ${profile.nSamples} samples (${ratio}:1)`,
      `Top principal component explains ${(profile.topPcVarianceExplained * 100).toFixed(0)}% of expression variance`,
      `${profile.moduleVariance.length} Hallmark modules available as pre-grouped targets`,
    ],
    expectedPayoff: 'Far fewer false positives, and targets stable enough to replicate.',
    patch: {
      target: { kind: 'module_score', targetId: null, binarizationRule: null, customThreshold: null },
    },
    confidence: 'high',
    explainMore:
      'With 18,000 tests at the conventional 5% threshold you would expect roughly 900 false positives ' +
      'before any real signal is counted. Correcting for that many tests is possible, but the correction ' +
      'is so severe that only enormous effects survive, and radiogenomic effects are not enormous. ' +
      'Reducing to a few dozen module scores keeps the multiple-testing burden manageable while ' +
      'concentrating the biological signal, which is why nearly every published radiogenomics study that ' +
      'replicated worked in pathway space rather than gene space.',
  };
};

/** A high-variance Hallmark module with n≥60 → propose it over any single gene. */
const ruleProposeModule: Rule = ({ profile, scan }) => {
  if (profile.nSamples < MODULE_MIN_N) return null;

  const assocById = new Map(profile.moduleSiteAssociation.map((m) => [m.moduleId, m.etaSquared]));
  const varianceById = new Map(profile.moduleVariance.map((m) => [m.moduleId, m.variance]));
  const isClean = (id: string) => (assocById.get(id) ?? 0) < SITE_CONFOUND_THRESHOLD;

  // Before the scan has run, the best available evidence is which module varies most.
  // There is nothing to explain in a module that reads the same in every patient. Once the
  // scan exists, defer to it: measured imageability beats a proxy for it. Either way,
  // skip the site-confounded modules, because recommending the trap would be the opposite
  // of teaching.
  let clean: { moduleId: string; label: string; variance: number } | undefined;
  let basis = 'variance';

  if (scan) {
    // Only annotated modules qualify. A principal component can score well and still be
    // pure batch effect, PC axes have no site association on file, so "not known to be
    // confounded" would be doing a lot of dishonest work if it counted as clean here.
    const annotated = new Set(profile.moduleSiteAssociation.map((m) => m.moduleId));
    const best = scan.candidates.find(
      (c) => c.kind === 'module' && annotated.has(c.targetId) && isClean(c.targetId) && c.fdrQ < 0.1,
    );
    if (best) {
      clean = {
        moduleId: best.targetId,
        label: best.targetLabel,
        variance: varianceById.get(best.targetId) ?? best.expressionVariance,
      };
      basis = 'scan';
    }
  }
  if (!clean) {
    const ranked = [...profile.moduleVariance].sort((a, b) => b.variance - a.variance);
    clean = ranked.find((m) => isClean(m.moduleId)) ?? ranked[0];
  }
  if (!clean) return null;
  const assoc = assocById.get(clean.moduleId) ?? 0;

  const scanEntry = scan?.candidates.find((c) => c.targetId === clean!.moduleId);
  const scanRank = scan ? scan.candidates.findIndex((c) => c.targetId === clean!.moduleId) + 1 : 0;

  return {
    id: 'propose-module-target',
    title: `Start with ${clean.label} rather than a single gene`,
    kind: 'target',
    rationale:
      'A single gene\'s expression bounces around between patients for reasons that have nothing to do ' +
      'with the tumor, sample handling, how much normal tissue got into the biopsy, sequencing depth. ' +
      'A module is a set of genes that move together because they serve one biological process, so ' +
      'averaging them cancels much of that noise while keeping the signal. This module varies more across ' +
      'your patients than any other, which means there is something for a model to explain, and it is not ' +
      'strongly tied to which hospital the patient came from.',
    evidence: [
      basis === 'scan' && scanEntry
        ? `Highest-scoring module in the feasibility scan that is not site-confounded: ${scanEntry.imageabilityScore.toFixed(2)} [${scanEntry.ci95[0].toFixed(2)}–${scanEntry.ci95[1].toFixed(2)}], q=${scanEntry.fdrQ.toFixed(3)}`
        : `${clean.label} has the highest between-patient variance of the modules that are not site-confounded (${clean.variance.toFixed(2)})`,
      `Only ${(assoc * 100).toFixed(0)}% of its variation is explained by acquisition site`,
      `n=${profile.nSamples}, above the ${MODULE_MIN_N} needed for a stable module score`,
      ...(scanRank > 0 ? [`Ranked #${scanRank} of ${scan!.candidates.length} in the feasibility scan`] : []),
    ],
    expectedPayoff: 'A target with enough signal to detect and enough stability to replicate.',
    patch: {
      target: {
        kind: 'module_score',
        targetId: clean.moduleId,
        binarizationRule: null,
        customThreshold: null,
      },
    },
    confidence: scanRank > 0 && scanRank <= 5 ? 'high' : 'medium',
    explainMore:
      'Module scoring here is the standard approach: each gene in the set is standardized across ' +
      'patients, then averaged. The result is one number per patient describing how active that process ' +
      'is relative to the rest of the cohort. Because the averaging is over dozens or hundreds of genes, ' +
      'the measurement error on the score is a small fraction of the error on any one of them. The ' +
      'trade-off is interpretive: a strong result tells you the process is visible, not which gene drives it.',
  };
};

/** One site contributes >50% → leave-site-out. */
const ruleSiteDominance: Rule = ({ profile }) => {
  const dominant = profile.sites.find((s) => s.share > SITE_DOMINANCE);
  if (!dominant) return null;

  const others = profile.sites.filter((s) => s.site !== dominant.site);
  return {
    id: 'leave-site-out-dominance',
    title: `Validate with leave-site-out, ${dominant.site} is ${(dominant.share * 100).toFixed(0)}% of your data`,
    kind: 'validation',
    rationale:
      'Scanners differ between hospitals: different manufacturers, different field strengths, different ' +
      'reconstruction settings. Those differences are visible in the images, and a model will happily use ' +
      'them. When one site dominates the dataset, ordinary cross-validation puts patients from that site ' +
      'in both halves of every split, so the model can recognize the site and recite its average outcome ' +
      'without learning anything transferable. Holding out each site in turn tests the only thing that ' +
      'matters clinically: whether this works on a scanner it has never seen.',
    evidence: [
      `${dominant.site}: ${dominant.n} of ${profile.nSamples} samples (${(dominant.share * 100).toFixed(0)}%)`,
      `Remaining sites: ${others.map((s) => `${s.site} n=${s.n}`).join(', ')}`,
      ...(profile.moduleSiteAssociation[0]
        ? [
            `${profile.moduleSiteAssociation[0].label} is ${(profile.moduleSiteAssociation[0].etaSquared * 100).toFixed(0)}% explained by site`,
          ]
        : []),
    ],
    expectedPayoff: 'A number you could quote in a paper, instead of one that evaporates elsewhere.',
    patch: { validation: { kind: 'leave_site_out', seed: 42 } },
    confidence: 'high',
    explainMore:
      'Expect the score to drop, often substantially. That drop is not the validation being pessimistic; ' +
      'it is the ordinary split having been optimistic. The gap between the two is itself the most useful ' +
      'diagnostic you can get from this dataset, a large gap says most of your apparent performance was ' +
      'site recognition. Running both and reporting both is more informative than running either alone, ' +
      'which is why the refinement bar on the results screen offers the switch as a one-click fork.',
  };
};

/** Two or more modalities + fusion goal → gated attention with modality dropout. */
const ruleFusionStrategy: Rule = ({ profile, goal }) => {
  if (goal !== 'fusion_survival') return null;
  const present = profile.modalityCoverage.filter((c) => c.share > 0.15);
  if (present.length < 2) return null;

  const incomplete = present.filter((c) => c.share < 0.99);
  const labels = present.map((c) => MODALITY_REGISTRY[c.modality].label);

  return {
    id: 'fusion-gated-attention',
    title: 'Use gated attention with modality dropout',
    kind: 'model',
    rationale:
      `Your patients do not all have the same scans. ${incomplete.map((c) => `${MODALITY_REGISTRY[c.modality].label} is present for ${(c.share * 100).toFixed(0)}%`).join('; ')}. ` +
      'If you simply glue the inputs together, the model needs every input for every patient, and you ' +
      'either discard most of your cohort or fill the gaps with invented values. Gated attention instead ' +
      'learns how much to trust each input for each patient, so a missing scan degrades the prediction ' +
      'rather than preventing it. Dropping inputs at random during training makes that robustness real ' +
      'instead of theoretical.',
    evidence: [
      ...present.map((c) => `${MODALITY_REGISTRY[c.modality].label}: ${c.n} samples (${(c.share * 100).toFixed(0)}%)`),
      `${profile.nWithBothModalities} samples carry two or more volumetric modalities`,
    ],
    expectedPayoff: `A model that still runs on the ${labels.length > 1 ? 'MRI-only' : 'single-modality'} patients, which is most of them.`,
    patch: {
      fusion: { strategy: 'gated_attention', modalityDropout: 0.3 },
    },
    confidence: 'medium',
    explainMore:
      'The fusion results tab reports each input type on its own alongside the combined model, so you can ' +
      'see whether fusion actually bought anything. It frequently does not: combining two weak signals ' +
      'often produces a third weak signal with a wider confidence interval. The interface will say so ' +
      'plainly when the combined interval overlaps the single-modality ones, because a fused model that ' +
      'is not clearly better is a more expensive model for no benefit.',
  };
};

/** WSI or IHC present → stain normalization is required, propose MIL. */
const ruleStainNormalization: Rule = ({ profile }) => {
  const slideModalities = profile.modalityCoverage
    .filter((c) => MODALITY_REGISTRY[c.modality].klass === 'slide' && c.n > 0)
    .map((c) => c.modality);
  if (slideModalities.length === 0) return null;

  const hasBigSlides = slideModalities.some((m) => m === 'wsi' || m === 'ihc');
  const labels = slideModalities.map((m) => MODALITY_REGISTRY[m].label).join(', ');

  return {
    id: 'stain-normalization',
    title: `Normalize stain before training on ${labels}`,
    kind: 'preprocessing',
    rationale:
      'Pathology slides are colored by hand-mixed dyes, and the exact color depends on the lab, the ' +
      'batch of reagent, how long the section sat in it, and the scanner that digitized it. Those ' +
      'differences are large and they line up with the site. Without normalization a model can score ' +
      'well by recognizing which laboratory processed the tissue, which is a real pattern, just not a ' +
      'useful one. Normalizing rescales every slide toward a common color reference first.',
    evidence: [
      ...slideModalities.map((m) => {
        const c = profile.modalityCoverage.find((x) => x.modality === m)!;
        return `${MODALITY_REGISTRY[m].label}: ${c.n} slides across ${profile.sites.length} sites`;
      }),
      `${profile.sites.length} contributing sites, each with its own staining protocol`,
    ],
    expectedPayoff: 'Performance that reflects tissue rather than laboratory.',
    patch: {
      encoder: hasBigSlides ? 'wsi_mil' : 'stain_aware_cnn',
      preprocessing: MODALITY_REGISTRY[slideModalities[0]].defaultPreprocessing,
    },
    confidence: 'high',
    explainMore:
      hasBigSlides
        ? 'A whole-slide image is billions of pixels with one label attached to the whole thing, and the ' +
          'informative tissue may occupy a small fraction of it. Multiple-instance learning handles this ' +
          'directly: the slide is treated as a bag of small tiles, the model scores each tile, and it ' +
          'learns which tiles to weight without anyone annotating them. The tiles it weights most heavily ' +
          'are visible in the attributions tab, which is usually the first place a pathologist can tell ' +
          'you whether the model is looking at something real.'
        : 'Stain-aware training augments each tile with random but plausible color shifts, so the model ' +
          'sees the same tissue under many staining conditions and cannot rely on color alone. It is ' +
          'cheaper than full normalization and complements it.',
  };
};

/** Roughly bimodal target → offer binarization at the antimode. */
const ruleBimodalTarget: Rule = ({ profile, chosenTargetId }) => {
  const candidates = chosenTargetId
    ? profile.targetDistributions.filter((t) => t.targetId === chosenTargetId)
    : profile.targetDistributions;

  const bimodal = candidates
    .filter((t) => t.bimodalityCoefficient > BIMODAL_THRESHOLD)
    .sort((a, b) => b.bimodalityCoefficient - a.bimodalityCoefficient)[0];
  if (!bimodal) return null;

  return {
    id: 'binarize-bimodal-target',
    title: `${bimodal.label} splits into two groups, consider predicting which group`,
    kind: 'target',
    rationale:
      'This target\'s values fall into two separate clusters rather than spreading smoothly. When that ' +
      'happens, asking "which group is this patient in" is often both easier to learn and more useful ' +
      'clinically than predicting an exact value. The split goes at the dip between the two clusters, ' +
      'which is a property of your data rather than an arbitrary cut. Splitting a single-humped ' +
      'distribution at its median would be arbitrary, and the interface will not offer it.',
    evidence: [
      `Bimodality coefficient ${bimodal.bimodalityCoefficient.toFixed(2)} (above the ${BIMODAL_THRESHOLD.toFixed(2)} threshold)`,
      `Measured over all ${profile.nSamples} samples`,
    ],
    expectedPayoff: 'A clearer question, and metrics a clinician can act on.',
    patch: {
      target: {
        kind: 'binarized_expression',
        targetId: bimodal.targetId,
        binarizationRule: 'custom_threshold',
        customThreshold: null,
      },
    },
    confidence: 'medium',
    explainMore:
      'Binarizing throws information away, and if the two groups are not really distinct it manufactures ' +
      'a distinction that is not there. The distribution plot beside this suggestion shows the two humps ' +
      'and the proposed cut point so you can judge that yourself. If the dip is shallow, keep the target ' +
      'continuous and report correlation instead.',
  };
};

/** n < 40 in the smaller class → CIs only, no threshold-dependent metrics. */
const ruleSmallClass: Rule = ({ profile, goal }) => {
  if (goal === 'discovery') return null;
  // Worst-case smaller class under a median split of the smallest site-stratified group.
  const smallestSite = [...profile.sites].sort((a, b) => a.n - b.n)[0];
  const smallerClass = Math.floor(profile.nSamples / 2);
  if (smallerClass >= SMALL_CLASS_N && (!smallestSite || smallestSite.n >= SMALL_CLASS_N)) return null;

  return {
    id: 'small-class-caution',
    title: 'Report intervals only. This dataset is too small for threshold-dependent metrics',
    kind: 'caution',
    rationale:
      'Accuracy, sensitivity and specificity all depend on where you put the decision threshold, and ' +
      'with few patients in the smaller group each one moves those numbers by several percentage points. ' +
      'A reported accuracy of 78% might really be anywhere from 60% to 90%, and quoting the single ' +
      'number invites everyone to believe the wrong one. Ranking metrics with explicit intervals are ' +
      'honest about what this sample size can support.',
    evidence: [
      `n=${profile.nSamples} total`,
      smallestSite ? `Smallest site has only ${smallestSite.n} samples` : '',
      `A balanced split leaves roughly ${smallerClass} per class`,
    ].filter(Boolean),
    expectedPayoff: 'Conclusions that survive contact with a second dataset.',
    patch: {},
    confidence: 'high',
    explainMore:
      'Every metric in this interface is rendered with a 95% interval for exactly this reason, and there ' +
      'is no display mode that hides them. When two experiments are compared and their intervals overlap, ' +
      'the comparison view refuses to declare a winner. That is not the interface being timid, with ' +
      'overlapping intervals there genuinely is no evidence of a difference.',
  };
};

/** A channel is missing for a meaningful share of one site's studies. */
const ruleChannelGap: Rule = ({ profile }) => {
  // A channel *nobody* has was not acquired for this cohort. That is a study design fact,
  // not a gap, and flagging it would bury the real one. Only partial gaps matter, because
  // only they silently shrink the analysable set.
  const partial = profile.channelGaps.filter((g) => {
    const coverage = profile.modalityCoverage.find((c) => c.modality === g.modality);
    const total = coverage?.n ?? profile.nSamples;
    return g.missingCount >= 5 && g.missingCount < total;
  });
  const gap = [...partial].sort((a, b) => b.missingCount - a.missingCount)[0];
  if (!gap) return null;

  const coverage = profile.modalityCoverage.find((c) => c.modality === gap.modality);
  const total = coverage?.n ?? profile.nSamples;

  return {
    id: 'channel-gap',
    title: `${gap.channel} is missing from ${gap.missingCount} ${MODALITY_REGISTRY[gap.modality].label} studies`,
    kind: 'caution',
    rationale:
      'Requiring this channel silently drops those patients from the analysis, and they are unlikely to ' +
      'be a random sample, missing sequences cluster by site and by how sick the patient was. Either ' +
      'exclude the channel and keep everyone, or keep the channel and state plainly which patients you ' +
      'lost and why. What you should not do is let the count quietly shrink between the cohort table and ' +
      'the results.',
    evidence: [
      `${gap.missingCount} of ${total} ${MODALITY_REGISTRY[gap.modality].label} studies lack ${gap.channel}`,
      `Sites: ${profile.sites.map((s) => `${s.site} n=${s.n}`).join(', ')}`,
    ],
    expectedPayoff: 'No unexplained gap between your cohort size and your results.',
    patch: {},
    confidence: 'high',
    explainMore:
      'The composer shows the effective sample size for the current recipe and updates it as you change ' +
      'channel requirements, so the cost of insisting on a channel is visible before you run rather than ' +
      'discovered afterwards. Missingness that correlates with the outcome is one of the classic ways a ' +
      'retrospective imaging study reaches a conclusion its data cannot support.',
  };
};

/** The scan found nothing above the null → say so and propose real next steps. */
const ruleNullFeasibility: Rule = ({ scan, profile }) => {
  if (!scan) return null;
  const blocking = scan.warnings.find((w) => w.id === 'no-candidate-above-null');
  if (!blocking) return null;

  return {
    id: 'feasibility-null-result',
    title: 'Nothing in this dataset cleared the noise floor',
    kind: 'caution',
    rationale:
      'The scan compared every candidate against scores produced by deliberately shuffled data, and none ' +
      'of them beat it. This is a result, not a failure to configure something. Training a larger model ' +
      'on the same inputs will not recover a signal that the inputs do not carry. It will only take ' +
      'longer to reach the same conclusion, with more opportunities to fool yourself along the way.',
    evidence: [
      `${scan.candidates.length} candidates tested against ${scan.nullDistribution.length} permutations`,
      `Best score ${scan.candidates[0]?.imageabilityScore.toFixed(3) ?? '—'}, q=${scan.candidates[0]?.fdrQ.toFixed(3) ?? '—'}`,
      `n=${profile.nSamples}`,
    ],
    expectedPayoff: 'Weeks of GPU time not spent on an absent signal.',
    patch: {},
    confidence: 'high',
    explainMore:
      'Three things are worth trying, in rough order of cost. First, more samples: the scan reports the ' +
      'number needed for 80% power per candidate, and if that number is within reach the effect may be ' +
      'real but under-detected. Second, a different modality, bulk expression averaged over a whole ' +
      'lesion may simply not correspond to anything the current scan type resolves. Third, spatial rather ' +
      'than bulk expression: if the transcriptional variation is regional, averaging it across the lesion ' +
      'destroys exactly the structure that imaging could have seen.',
  };
};

/**
 * A highly-ranked candidate is site-confounded, escalate it as its own card.
 *
 * Careful here: the confounded candidate is not necessarily the top-ranked one. Reporting
 * whichever target happens to sit at #1 as "the confound" would put a false accusation
 * against a clean signal, which is a worse failure than staying silent.
 */
const ruleScanConfound: Rule = ({ scan, profile }) => {
  if (!scan) return null;
  const w = scan.warnings.find((x) => x.id === 'site-confounded-candidate');
  if (!w) return null;

  const assocById = new Map(profile.moduleSiteAssociation.map((m) => [m.moduleId, m]));
  const rankOf = (id: string) => scan.candidates.findIndex((c) => c.targetId === id) + 1;

  const offender = scan.candidates.find(
    (c) => (assocById.get(c.targetId)?.etaSquared ?? 0) > SITE_CONFOUND_THRESHOLD && c.fdrQ < 0.1,
  );
  if (!offender) return null;
  const assoc = assocById.get(offender.targetId)!;
  const rank = rankOf(offender.targetId);

  const alsoConfounded = scan.candidates.filter(
    (c) =>
      c.targetId !== offender.targetId &&
      (assocById.get(c.targetId)?.etaSquared ?? 0) > SITE_CONFOUND_THRESHOLD &&
      c.fdrQ < 0.1,
  );

  return {
    id: 'scan-top-candidate-confounded',
    title: `${assoc.label} ranks #${rank}, but it is mostly a fact about hospitals`,
    kind: 'caution',
    rationale:
      `${(assoc.etaSquared * 100).toFixed(0)}% of this target's variation between patients is explained ` +
      'by which site they came from. The scan used ordinary cross-validation, which mixes sites across ' +
      'the training and test halves, so a model that learns to recognize the scanner gets this target ' +
      'almost for free. Run it under leave-site-out and watch what happens; the difference between the ' +
      'two numbers is the part that was site recognition rather than biology.',
    evidence: [
      `${assoc.label} ranked #${rank} of ${scan.candidates.length} with score ${offender.imageabilityScore.toFixed(3)} [${offender.ci95[0].toFixed(2)}–${offender.ci95[1].toFixed(2)}]`,
      `η² with acquisition site = ${assoc.etaSquared.toFixed(2)}`,
      ...(alsoConfounded.length > 0
        ? [`${alsoConfounded.length} other high-scoring candidate${alsoConfounded.length === 1 ? ' is' : 's are'} confounded the same way`]
        : []),
      `Sites: ${profile.sites.map((s) => `${s.site} n=${s.n}`).join(', ')}`,
    ],
    expectedPayoff: 'Avoiding a result that would not survive review.',
    patch: {
      target: { kind: 'module_score', targetId: assoc.moduleId, binarizationRule: null, customThreshold: null },
      validation: { kind: 'leave_site_out', seed: 42 },
    },
    confidence: 'high',
    explainMore:
      'This is the most common way a radiogenomics result fails to replicate, and it is difficult to see ' +
      'from the inside because the model is genuinely predicting the target, just through a route that ' +
      'does not exist at a new hospital. The embedding tab makes it visible directly: colour the learned ' +
      'image features by site, and if the sites form separate clusters, the model has access to site ' +
      'identity whether or not you gave it to them.',
  };
};

/** Encoder should match the modality class, never let a 3D net be pointed at slides. */
const ruleEncoderFit: Rule = ({ profile, goal }) => {
  if (goal === 'discovery') return null;
  const volumetric = profile.modalityCoverage.filter(
    (c) => MODALITY_REGISTRY[c.modality].klass === 'volumetric' && c.share > 0.5,
  );
  if (volumetric.length === 0) return null;
  if (profile.nSamples > 400) return null;

  return {
    id: 'baseline-before-deep',
    title: 'Run handcrafted radiomics as a baseline before training a network',
    kind: 'model',
    rationale:
      `With ${profile.nSamples} patients, a deep network has far more parameters than you have examples, ` +
      'and it will fit them, to noise, if that is what is available. A fixed list of shape, brightness ' +
      'and texture measurements has no parameters to overfit and takes seconds to run. If the network ' +
      'cannot beat it, the network has not learned anything the measurements did not already capture, ' +
      'and you have saved yourself from reporting an expensive tie as a success.',
    evidence: [
      `n=${profile.nSamples}, below the ~400 where deep encoders typically start to pay`,
      ...volumetric.map((c) => `${MODALITY_REGISTRY[c.modality].label} available for ${(c.share * 100).toFixed(0)}% of samples`),
    ],
    expectedPayoff: 'A defensible floor, and a fast answer about whether depth is worth it.',
    patch: { encoder: 'radiomics_handcrafted' },
    confidence: 'medium',
    explainMore:
      'Handcrafted radiomics features are the standard baseline in this literature, and a surprising ' +
      'number of published deep-learning results do not clearly beat them once confidence intervals are ' +
      'shown. Running the baseline first also gives you a comparable experiment to fork from: the ' +
      'comparison view will treat two runs on the same dataset, seed and folds as directly comparable, ' +
      'so the only difference between them is the thing you actually want to test.',
  };
};

// ---------------------------------------------------------------- engine

const RULES: Rule[] = [
  ruleRunFeasibilityScan,
  ruleNullFeasibility,
  ruleScanConfound,
  ruleSiteDominance,
  ruleWideMatrix,
  ruleProposeModule,
  ruleFusionStrategy,
  ruleStainNormalization,
  ruleBimodalTarget,
  ruleChannelGap,
  ruleSmallClass,
  ruleEncoderFit,
];

/** Ranking: cautions that change conclusions first, then things that unblock progress. */
const KIND_PRIORITY: Record<Suggestion['kind'], number> = {
  caution: 0,
  feasibility: 1,
  validation: 2,
  target: 3,
  preprocessing: 4,
  model: 5,
};

const CONFIDENCE_PRIORITY: Record<Suggestion['confidence'], number> = {
  high: 0,
  medium: 1,
  exploratory: 2,
};

export function getSuggestions(ctx: AdvisorContext): Suggestion[] {
  const dismissed = new Set((ctx.dismissals ?? []).filter((d) => d.datasetId === ctx.profile.datasetId).map((d) => d.suggestionId));

  const fired = RULES.map((rule) => rule(ctx))
    .filter((s): s is Omit<Suggestion, 'rank'> => s !== null)
    .filter((s) => !dismissed.has(s.id));

  fired.sort((a, b) => {
    const byKind = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
    if (byKind !== 0) return byKind;
    return CONFIDENCE_PRIORITY[a.confidence] - CONFIDENCE_PRIORITY[b.confidence];
  });

  return fired.map((s, i) => ({ ...s, rank: i + 1 }));
}

export const DISMISS_REASONS: { value: import('@/types/domain').DismissReason; label: string }[] = [
  { value: 'already_knew', label: 'I already knew this' },
  { value: 'not_relevant', label: "Doesn't apply to my question" },
  { value: 'disagree_with_reasoning', label: 'I disagree with the reasoning' },
  { value: 'too_expensive', label: 'Too expensive to act on' },
  { value: 'will_do_later', label: 'Later, not now' },
];

