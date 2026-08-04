/**
 * Glossary, . One file so a term means the same thing everywhere in the product.
 *
 * House style: exactly two sentences. The first says what it is in the reader's own
 * vocabulary; the second says why it matters *here*. No sentence may contain another
 * un-glossed jargon term.
 */

export interface GlossEntry {
  term: string;
  definition: string;
  /** who is most likely to need this, used only to sanity-check coverage, not rendered */
  audience: 'radiologist' | 'geneticist' | 'both';
}

export const GLOSSARY: Record<string, GlossEntry> = {
  variance_filter: {
    term: 'variance filter',
    definition:
      'Keeping only the genes whose expression actually differs between patients, and discarding the ones that read about the same in everybody. A gene that never varies cannot explain why one scan looks different from another, so testing it only adds noise to the multiple-testing burden.',
    audience: 'radiologist',
  },
  fdr: {
    term: 'FDR',
    definition:
      'The false discovery rate: of all the findings you call significant, the share you should expect to be wrong. When you test 18,000 genes, an ordinary p-value of 0.05 will hand you roughly 900 false hits, so results are reported as FDR-corrected q-values instead.',
    audience: 'radiologist',
  },
  q_value: {
    term: 'q-value',
    definition:
      'A p-value that has been adjusted for how many tests were run. A q of 0.05 means about 5% of the findings at or above that rank are expected to be false, rather than 5% of individual tests.',
    audience: 'radiologist',
  },
  leave_site_out: {
    term: 'leave-site-out',
    definition:
      'A validation split where every hospital that contributed data is held out in turn, so the model is always tested on a scanner it never trained on. It is the difference between "this works" and "this works here", and it is the split most radiogenomics papers should have used.',
    audience: 'both',
  },
  kfold: {
    term: 'k-fold',
    definition:
      'Splitting patients into k equal groups and training k times, each time holding one group out for testing. It uses the data efficiently but will flatter a model when the thing being predicted is tied to the site, because every fold then contains a piece of every site.',
    audience: 'both',
  },
  gradcam: {
    term: 'Grad-CAM',
    definition:
      'A heatmap showing which parts of an image most changed the model’s prediction. It tells you where the model looked, which is not the same as telling you the model was right.',
    audience: 'geneticist',
  },
  integrated_gradients: {
    term: 'integrated gradients',
    definition:
      'An attribution method that measures how the prediction changes as an image is faded in from a blank baseline. It gives finer-grained maps than Grad-CAM at the cost of being noisier on a single case.',
    audience: 'geneticist',
  },
  mil: {
    term: 'MIL',
    definition:
      'Multiple-instance learning: the model receives a bag of thousands of small tiles cut from one slide, with only a single label attached to the whole bag. It learns which tiles carry the signal without anyone having to annotate them individually.',
    audience: 'geneticist',
  },
  stain_normalization: {
    term: 'stain normalization',
    definition:
      'Rescaling the colors of a pathology slide so that slides stained in different labs look comparable. Without it a model can score well by recognizing which laboratory processed the tissue rather than anything about the tumor.',
    audience: 'geneticist',
  },
  confidence_interval: {
    term: '95% CI',
    definition:
      'The range of values consistent with your data, given how many patients you have. Two results whose intervals overlap have not been shown to differ, however far apart their headline numbers look.',
    audience: 'both',
  },
  permutation_null: {
    term: 'permutation null',
    definition:
      'The scores you get after deliberately shuffling which patient goes with which scan, repeated many times. It shows how strong an association this dataset produces from nothing at all, which is the only fair yardstick for the real one.',
    audience: 'both',
  },
  auc: {
    term: 'AUC',
    definition:
      'The probability that the model scores a randomly chosen positive case above a randomly chosen negative one. 0.5 is a coin flip and 1.0 is perfect, so an AUC whose interval includes 0.5 has not demonstrated anything.',
    audience: 'geneticist',
  },
  c_index: {
    term: 'concordance index',
    definition:
      'The survival equivalent of AUC: how often the patient the model called higher-risk actually died first, among pairs where that can be judged. 0.5 is chance.',
    audience: 'geneticist',
  },
  hallmark_module: {
    term: 'Hallmark module',
    definition:
      'A curated set of genes that tend to move together because they serve one biological process, such as hypoxia or proliferation. Scoring the set as a group is far more stable across patients than tracking any single gene in it.',
    audience: 'radiologist',
  },
  radiomics: {
    term: 'radiomics',
    definition:
      'A fixed list of measurements computed from an image, shape, brightness statistics, and texture. Nothing is learned, which makes it a strict baseline that any trained network ought to beat before it is believed.',
    audience: 'geneticist',
  },
  batch_effect: {
    term: 'batch effect',
    definition:
      'A systematic difference between data produced at different sites, scanners or runs that has nothing to do with the patients. It is the single most common reason a radiogenomics result fails to reproduce elsewhere.',
    audience: 'both',
  },
  bimodal: {
    term: 'bimodal',
    definition:
      'A distribution with two separate humps rather than one, suggesting the samples fall into two groups. When expression is bimodal, splitting at the dip between the humps is defensible; splitting a single-humped distribution at its median is an arbitrary cut.',
    audience: 'radiologist',
  },
  pca: {
    term: 'PCA',
    definition:
      'A way of summarizing thousands of genes as a handful of axes that capture the largest patterns of variation between patients. The first axis is often the strongest biological signal in the dataset, and sometimes it is the strongest technical one.',
    audience: 'radiologist',
  },
  umap: {
    term: 'UMAP',
    definition:
      'A layout that places similar samples near each other in two dimensions so clusters become visible. Distances between far-apart clusters are not meaningful, so read it for grouping, not geometry.',
    audience: 'radiologist',
  },
  tpm: {
    term: 'TPM',
    definition:
      'Transcripts per million: expression counts adjusted for gene length and sequencing depth so samples can be compared. It is one of several conventions, and mistaking one for another silently rescales every downstream result.',
    audience: 'radiologist',
  },
  modality_dropout: {
    term: 'modality dropout',
    definition:
      'Randomly hiding one input type during training so the model must still work when it is missing. It matters because real patients frequently arrive with the MRI but not the PET.',
    audience: 'both',
  },
  early_stopping: {
    term: 'early stopping',
    definition:
      'Halting training once performance on held-out data stops improving. It is the standard guard against a model that keeps getting better on the data it has already seen while getting worse on everything else.',
    audience: 'geneticist',
  },
  overfitting: {
    term: 'overfitting',
    definition:
      'When a model memorizes the specific patients it trained on instead of learning a pattern that generalizes. You see it as training performance climbing while held-out performance stalls or falls.',
    audience: 'both',
  },
  segmentation: {
    term: 'segmentation',
    definition:
      'An outline marking which voxels belong to the tumor, drawn by a radiologist or produced by an algorithm. Everything measured about the lesion depends on it, so who drew it is part of the result.',
    audience: 'geneticist',
  },
  deidentification: {
    term: 'de-identification',
    definition:
      'Removing the information that could identify a patient, not just names in the file header, but text burned into the pixels, the slide label photograph, and a face reconstructable from a head scan. It is checked per file, because one missed field compromises the whole dataset.',
    audience: 'geneticist',
  },
  safe_harbor: {
    term: 'Safe Harbor',
    definition:
      'A HIPAA method of de-identification that removes eighteen specified categories of identifier, including all dates more precise than a year. The alternative, Expert Determination, has a qualified statistician certify that re-identification risk is very small.',
    audience: 'both',
  },
  power: {
    term: 'statistical power',
    definition:
      'The chance your study would detect an effect of a given size if it is really there. Reporting the sample size needed for 80% power turns "we found nothing" into a number you can plan against.',
    audience: 'both',
  },
  censoring: {
    term: 'censoring',
    definition:
      'A patient who was still alive when the study stopped following them, so their survival time is known only to be at least that long. Survival methods use these patients rather than discarding them.',
    audience: 'radiologist',
  },
  kaplan_meier: {
    term: 'Kaplan–Meier',
    definition:
      'A step curve showing the fraction of patients still surviving over time, adjusted for those lost to follow-up. Two curves separating is suggestive; the log-rank test is what says whether the separation is more than chance.',
    audience: 'radiologist',
  },
  calibration: {
    term: 'calibration',
    definition:
      'Whether predicted probabilities match observed rates, of the cases called 70% likely, about 70% should be positive. A model can rank cases correctly and still be badly calibrated, which matters the moment a number is used to make a decision.',
    audience: 'both',
  },
  cross_attention: {
    term: 'cross-attention',
    definition:
      'A fusion mechanism that lets each input type query the other, so image features can be interpreted in light of expression and vice versa. It is more expressive than concatenating the two, and needs more data to fit.',
    audience: 'both',
  },
  gated_attention: {
    term: 'gated attention',
    definition:
      'A fusion mechanism that learns how much to trust each input type per patient and weights them accordingly. It degrades gracefully when one input is missing, which plain concatenation does not.',
    audience: 'both',
  },
  effect_size: {
    term: 'effect size',
    definition:
      'How large an association is, in units you can reason about, as distinct from how confident you are that it is not zero. A large study can make a trivial effect statistically significant, so the size is the part that decides whether it is useful.',
    audience: 'both',
  },
  imageability: {
    term: 'imageability score',
    definition:
      'How much of a gene or module’s variation between patients can be predicted from quick image measurements. It is a cheap screen, not a result, a high score says a full experiment is worth running.',
    audience: 'both',
  },
};

export type GlossTerm = keyof typeof GLOSSARY;

export function gloss(key: string): GlossEntry | null {
  return GLOSSARY[key] ?? null;
}
