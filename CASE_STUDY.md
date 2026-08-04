# Radiogenomics Workbench

An interface for testing whether what a tumour looks like on a scan relates to what its
cells are doing transcriptionally.

## The problem

Radiogenomics draws statistical relationships between medical imaging and gene expression.
If expression variation between patients produces a consistent imaging signature, a
non-invasive scan can stand in for a biopsy: repeatedly, across the whole lesion, rather
than one needle track.

The method is not the hard part. The hard part is that the two groups holding the data do
not know it exists. Radiologists have the images. Geneticists have the expression matrices.
The literature connecting them is written for people who already believe it connects.

So the interface has two jobs that usually pull against each other. It has to let an expert
run rigorous, expandable experiments, and it has to teach the method to someone who has
never heard of it, through use rather than through a tutorial.

The mechanism is a recommendation layer that explains its own reasoning. Every suggestion
carries a plain-language rationale and cites the numbers in the user's own data that
triggered it. The rationale is the curriculum. Someone who runs three experiments should
come away knowing what a variance filter is and why leave-site-out validation matters.

## Domain input

Concept direction came from two principal investigators: the Spike Lab PI, and
Dr. Placantonakis in the NYU Langone neurosurgery lab. The rest is grounded in the
radiogenomics literature. No user interviews were conducted.

In place of interviews, I audited how a radiogenomics study actually runs today and targeted
the specific failure modes of that workflow.

| Current practice | Failure mode | Response |
|---|---|---|
| Preprocessing is a personal shell script | Two runs are not comparable and nobody notices | The recipe is a structured object; the comparison view refuses to rank runs whose recipes differ fatally |
| Target chosen before feasibility is checked | Weeks of GPU time on a signal that is not there | A feasibility scan runs first, in seconds, and reports what shuffled data scores |
| Results live in notebook cells | No provenance | Every result carries a dataset hash, a recipe hash and a fork lineage |
| Site is a column nobody stratified on | Batch effects reported as biology | Site association is computed for every candidate and surfaced unprompted |
| Point estimates in the abstract | Overlapping intervals read as differences | No display mode renders a metric without its interval |
| De-identification assumed upstream | PHI burned into pixels reaches a shared drive | A blocking gate at ingest, with the evidence shown before anyone attests |

## What changed during the design

The feasibility scan did not exist in the first version.

The original flow went straight from ingest to the composer: pick a gene or a module,
configure a model, run it. That works for an expert. It assumes the user arrives with a
hypothesis.

Working through the newcomer's path exposed the assumption. A radiologist new to the field
does not have a target in mind. Asking them to pick one is asking them to guess, and the
interface then spends twenty minutes of compute confirming the guess was arbitrary. The
first thing they learn about radiogenomics is that it is expensive and produces nothing.

The flow now opens with a question you can afford to get wrong: is anything here imageable
at all? The scan variance-filters the genes, scores every pathway module against fast image
measurements with no training involved, and compares each score against a permutation null
built from the user's own shuffled data. It takes about a second.

Three things followed from that reversal:

- The Advisor became the primary surface rather than a helper rail, since its first
  suggestion is now the opening move.
- Negative results needed a first-class presentation. If the scan is the entry point,
  "there is nothing here" is a common outcome, not an error state.
- The null distribution had to be plotted rather than summarized. A newcomer has no reason
  to trust a q-value, and every reason to trust whether a mark sits inside a grey hill or to
  the right of it.

## Design decisions

### The null distribution is a picture

The grey shape is what this dataset scores when the patient labels are shuffled, two hundred
times over. Candidates sit above it on the same axis. "Above the noise floor" becomes a
spatial fact rather than an arithmetic one.

Three details carry it:

- The null is a filled area, not bars. It reads as a region, the range of scores this data
  produces from nothing. Bars invite reading individual permutations, which mean nothing.
- Candidates that fail sit inside the grey rather than being hidden or pushed to an edge. A
  null result is as legible as a positive one.
- The threshold is labelled "noise floor", not "95th percentile of the permutation null".

### The interface flags its own best-looking result

The synthetic cohort contains a deliberate trap.

One expression module, the immune program, is associated with acquisition site rather than
with anything visible in the tumour. The image features carry a scanner signature, as real
ones do. A model can identify the hospital from the scan, recite that hospital's average
immune score, and post a strong number without learning anything about biology.

Under ordinary k-fold that module scores R² = 0.27 and ranks second of eighteen candidates.
Under leave-site-out it scores −0.31.

Three surfaces respond without being asked:

- The scan marks it `site 52%` in the candidate table and emits a caution.
- The Advisor raises a card naming that module specifically, not whichever candidate happens
  to rank first.
- The results screen does not call the k-fold run a success. Its verdict reads *"Strong
  number, but this split cannot rule out the site effect"* and is styled as a problem.

### The comparison view refuses to rank

Put a leave-site-out number next to a k-fold number and the k-fold one wins by construction.
It is answering an easier question.

The comparability gate runs before any side-by-side numbers render. When two runs differ in
dataset hash, split seed, validation scheme, target or goal, the view will not rank them:
sorting by metric is disabled, the delta is struck through, no winner is marked.

The refusal names the field that blocks the comparison and what that field does to the
numbers, rather than saying "these cannot be compared". The remedy is one click and produces
a real forked run: *"Re-run Guided first run with leave-site-out, seed 42"*.

Metrics are still shown. Each number is valid on its own terms. It is the difference between
them that means nothing.

### Refinements are structured, not conversational

The obvious way to let someone ask "what if we excluded site A?" is a chat box. The
resulting experiment would have no recipe, no hash and no lineage, and could not be compared
to anything.

Instead the results screen carries a persistent bar of typed refinements: switch to
leave-site-out, binarize the target, run the radiomics baseline, increase to 10 folds. Each
shows what it will change before it runs, then forks the experiment with full provenance.

## Implementation

The statistics run for real in the browser: variance filtering, PCA, cross-validated ridge
regression, a 200-draw permutation null, Benjamini-Hochberg correction, bootstrap confidence
intervals, Harrell's concordance index and a Mantel-Haenszel log-rank test.

Metrics come from cross-validating against the cohort's structure under the validation
scheme the user chose, on the patients who actually have the modalities they required.
Requiring PET drops the cohort from 380 to 63 and the interval widens accordingly, because
the interval is bootstrapped from whoever survived the filter.

No network is trained. Loss curves are simulated over 20 to 40 seconds with realistic
pacing, but the metric they converge to is the one the statistics computed, so the live view
and the results screen cannot disagree.

The cohort is 380 synthetic patients generated from a fixed seed. It carries one genuine
imaging-expression relationship, one that is really a difference between hospitals, a
prognostic lesion-morphology signal visible only on imaging, and a lot of noise. Two
diagnostic scripts assert those properties still hold after any change to the generator.

The 14-component design system is built from scratch with no component library.

## Next

The design rests on a claim I have not tested: that a domain expert with no radiogenomics
background can reach an interpretable result unaided and understand why it is interpretable.

The study: six participants, three radiologists who have never worked with expression data
and three computational biologists who have never opened a DICOM. Task is to find out
whether anything in the data is visible on the scans. Success is reaching an interpretable
result unaided in under fifteen minutes and being able to explain, unprompted, why the
leave-site-out number differs from the k-fold one.

The second criterion is the one that matters. Reaching a result is a navigation test.
Explaining the gap between the two validation schemes tests whether the teaching layer
worked, since that gap is the central idea and nothing states it outright.

## Visual system

Dark, dense, instrument-panel. Base row 28px, base type 13px, secondary 11px. Every numeral
is monospace with tabular figures so metric columns align on the decimal.

- Uncertainty is never optional. `0.82` in primary, `[0.74–0.89]` in tertiary at 11px.
  `MetricValue` has no prop that hides the interval, and when the interval is absent it says
  so rather than falling back to a bare number.
- Missing data renders explicitly, as an em dash or a hatched cell, never blank and never
  zero. The cohort's ragged modality coverage exercises these states constantly.
- Purple is reserved for the system explaining itself: rationale text, inline definitions,
  the "I don't know what to ask" button. Used for nothing else, so it becomes learnable as a
  channel.

Modality colour is always paired with a two-letter glyph, so the encoding survives colour
blindness and greyscale printing.

## Expandability

Adding a modality means adding an entry to `src/domain/modalities.ts` declaring its
channels, default preprocessing, compatible encoders, viewer mode and applicable privacy
checks. Screens read all of it from the registry.

A hardcoded `'MRI'` string in a screen is a bug. The seven registered modalities (MRI, CT,
PET, H&E, IHC, special stains, whole-slide images) differ in every one of those dimensions
and share every screen.
