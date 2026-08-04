# Radiogenomics Workbench

**An interface for testing whether what a tumour looks like relates to what its cells are doing.**

## The problem is adoption, not features

Radiogenomics draws statistical relationships between medical imaging and gene expression.
If expression variation between patients produces a consistent imaging signature, then a
non-invasive scan can stand in for a biopsy: repeatedly, across the whole lesion, rather
than one needle track.

The obstacle is not that the method is hard. It is that the two groups holding the data do
not know the method exists. Radiologists have the images. Geneticists have the expression
matrices. Neither has been given a reason to think the other half is relevant to their
question, and the literature connecting them is written for people who already believe it
is.

That produces an interface problem with two requirements usually in tension:

1. An expert who already knows the method needs to run rigorous, expandable experiments.
2. An expert who does not needs to learn it **through the act of using the tool**, never
   through a tutorial modal, which nobody reads and which teaches the interface rather than
   the method.

My resolution is a **recommendation layer that explains its own reasoning**. Every
suggestion the system makes carries a plain-language rationale. The rationale *is* the
curriculum. A radiologist who runs three experiments should come away understanding what a
variance filter is and why leave-site-out validation matters, without having been taught.

## Where the domain knowledge came from

**This is PI-directed work, not user-researched work.** The distinction matters and I would
rather state it plainly than dress it up.

The concept direction came from two principal investigators: the Spike Lab PI, and
Dr. Placantonakis in the NYU Langone neurosurgery lab. Design decisions trace to that
guidance and to the radiogenomics literature. They do not trace to interviews, contextual
inquiry, or diary studies, because none were conducted.

A reviewer will notice the difference between "PI-directed" and "user-researched", and will
trust the work less if the second is claimed. So what stands in for interviews here is a
**literature-grounded workflow audit**: a description of how a radiogenomics study is
actually run today, and which specific failure modes of that workflow each screen targets.

### How this work is done today

| Today | What goes wrong | What the interface does about it |
|---|---|---|
| Preprocessing is a personal shell script | Two runs are not comparable and nobody notices | The recipe is a structured object, and the comparison view refuses to rank runs whose recipes differ fatally |
| Target chosen before feasibility is checked | Weeks of GPU time on a signal that is not there | The Feasibility Scan runs first, in seconds, and reports what shuffled data scores |
| Results live in notebook cells | No provenance. "Which version made this figure?" | Every result carries a dataset hash, a recipe hash and a fork lineage |
| Site is a column nobody stratified on | Batch effects reported as biology | Site association is computed for every candidate and surfaced unprompted |
| Point estimates in the abstract | Overlapping intervals read as differences | No display mode exists that renders a metric without its interval |
| De-identification assumed upstream | PHI burned into pixels reaches a shared drive | A blocking gate at ingest, with the evidence shown before anyone attests |

## The decision that changed

**The Feasibility Scan did not exist in the first version of this design.**

The original flow went straight from ingest to the composer: pick a gene or a module,
configure a model, run it. That is a reasonable flow for the expert user. It assumes the
user arrives with a hypothesis.

Working through the newcomer's path made the assumption visible. A radiologist who has never
heard of radiogenomics does not have a target in mind. Asking them to choose one is asking
them to guess, and the interface then spends twenty minutes of compute confirming that their
guess was arbitrary. Worse, the first thing they learn about the field is that it is
expensive and produces nothing.

So the flow now opens with a question the user can afford to get wrong: **is anything here
imageable at all?** The scan variance-filters the genes, scores every pathway module against
fast image measurements with no training involved, and compares each score against a
permutation null built from the user's own shuffled data. It takes about a second.

That reversal is the spine of the piece, and it changed three other things downstream:

- The Advisor became **the primary surface rather than a helper rail**, because its first
  suggestion is now "screen before you commit", which is the whole opening move.
- Negative results needed a **first-class presentation**. If the scan is the entry point,
  "there is nothing here" is a common outcome and cannot be an error state.
- The null distribution had to be **plotted, not summarized**. A newcomer has no reason to
  trust a q-value. They have every reason to trust their own eyes about whether a mark sits
  inside a grey hill or to the right of it.

## Four decisions worth defending

### 1. The null distribution is a picture, not a number

This is the most teaching-effective plot in the app, and building it confirmed why.

The grey shape is what this dataset scores when the patient labels are deliberately
shuffled, two hundred times over. Candidates sit above it on the same axis. "Above the noise
floor" is therefore a **spatial fact** rather than an arithmetic one, and nothing about it
needs a statistics background to read.

Three details do the work:

- The null is a filled area, not bars. It reads as a *region*, "the range of scores this
  data produces from nothing", which is the concept. Bars invite reading individual
  permutations, which mean nothing.
- Candidates that fail sit **inside** the grey, not hidden or pushed to an edge. A null
  result must be as legible as a positive one.
- The threshold is labelled "noise floor", not "95th percentile of the permutation null".

### 2. The interface accuses its own best-looking result

The synthetic cohort contains a deliberate trap, and the trap is reachable.

One expression module, the immune program, is strongly associated with **acquisition site**
rather than with anything visible in the tumour. The image features carry a scanner
signature, because real ones do. So a model can identify the hospital from the scan, recite
that hospital's average immune score, and post a strong number without having learned
anything about biology.

Under ordinary k-fold that module scores **R² = 0.27** and ranks second of eighteen
candidates. Under leave-site-out it scores **−0.31**.

Three surfaces respond to this without being asked:

- The **scan** marks it `site 52%` in the candidate table and emits a caution.
- The **Advisor** raises a card naming that module specifically, not whichever candidate
  happens to rank first. That distinction was a real bug in this build until a test caught
  it accusing the clean hypoxia signal instead.
- The **results screen** refuses to call the k-fold run a success. Its verdict reads
  *"Strong number, but this split cannot rule out the site effect"* and is styled as a
  problem, not an achievement.

Surfacing the trap and then staying quiet about it would be worse than not surfacing it at
all.

### 3. The refusal to compare is the strongest moment in the product

Put a leave-site-out number next to a k-fold number and the k-fold one wins by construction.
It is answering an easier question.

So the comparability gate runs **before any side-by-side numbers render**. When two runs
differ in dataset hash, split seed, validation scheme, target or goal, the view will not
rank them: sorting by metric is disabled, the delta is struck through, and no winner is
marked.

Two things keep that from feeling obstructive:

- **The refusal is specific.** It names the field that blocks the comparison and explains
  what that field does to the numbers, rather than saying "these cannot be compared".
- **The remedy is one click and produces a real run.** *"Re-run Guided first run with
  leave-site-out, seed 42"* forks the experiment onto the other's terms. Being told what
  would fix it and being able to do it are different experiences.

The metrics are still shown. Hiding them would be a different lie, because each number is
valid on its own terms. It is only the *difference* that means nothing.

### 4. Refinements are structured, not conversational

The obvious way to let someone ask "what if we excluded site A?" is a chat box. It is also
the wrong way, because the resulting experiment has no recipe, no hash and no lineage, and
cannot be compared to anything.

Instead the results screen carries a persistent bar of typed refinements: switch to
leave-site-out, binarize the target, run the radiomics baseline, increase to 10 folds. Each
shows exactly what it will change before it runs, then forks the experiment with real
provenance. The follow-up question stays reproducible.

## What is real, and what is mocked

The distinction matters for reading the piece honestly.

**Real:**

- The statistics. Variance filtering, PCA, cross-validated ridge regression, a 200-draw
  permutation null, Benjamini-Hochberg correction, bootstrap confidence intervals, Harrell's
  concordance index and a Mantel-Haenszel log-rank test are all implemented and computed
  from the data on screen.
- The honesty of the results. Metrics come from actually cross-validating against the
  synthetic cohort's planted structure, under the validation scheme the user chose, on the
  patients who actually have the modalities they required. Requiring PET drops the cohort
  from 380 to 63 and the interval widens accordingly, because the interval is bootstrapped
  from whoever survived the filter.
- The CSV pipeline. Papaparse, orientation detection, gene-ID typing, unit inference and
  fuzzy join matching all run on real files.
- The component library, built from scratch with no component dependency.

**Mocked:**

- Training. No network is trained. The loss curves are simulated with realistic pacing over
  20 to 40 seconds, but the metric they converge to is the one the statistics computed, so
  the live view and the results screen cannot disagree.
- The cohort. 380 synthetic patients, generated deterministically from a fixed seed. No
  patient data of any kind is involved.
- Encoders. Different encoders extract different amounts of real signal *and* different
  amounts of the scanner batch effect, which is a real and under-appreciated property of
  deep models. But nothing is learned.

One deliberate choice inside the mock: **my own model does not win.** `user_model` sits
inside the same confidence interval as an off-the-shelf 3D ResNet. That is the honest thing
for a portfolio piece to show about its author's in-progress work, and it puts the
comparison view's overlapping-interval refusal on the one result I would most like to claim.

## The research I have not done, and what would falsify this

The design rests on a claim that has not been tested: **that a domain expert with no
radiogenomics background can reach an interpretable result unaided, and understand why it is
interpretable.**

The test I would run:

> **Participants.** Six people. Three radiologists who have never worked with expression
> data, three computational biologists who have never opened a DICOM.
>
> **Task.** Given the workspace and no instruction beyond "find out whether anything in this
> data is visible on the scans", reach a result they can explain.
>
> **Success criterion.** Reaches an interpretable result unaided in under 15 minutes, and
> can articulate, unprompted, why the leave-site-out number differs from the k-fold one.
>
> **The second criterion is the real one.** Reaching a result is a navigation test. Being
> able to explain the gap between the two validation schemes is the test of whether the
> teaching layer worked, because that gap is the single most important idea in the product
> and nothing ever explains it in a modal.

What would falsify the design:

- If participants apply Advisor suggestions without reading the rationale, the teaching
  layer is decoration and the purple explanation channel is a wasted affordance.
- If the null distribution plot needs verbal explanation to be read, it has failed at its one
  job, and a simpler ranked table with a q-value column would be more honest about what it
  is.
- If the comparability refusal reads as an error rather than as help, the specificity is not
  carrying the weight I have assumed it does, and the gate should probably move earlier into
  the composer, as a warning at fork time.

What I would want to measure that this build cannot tell me: whether the honest presentation
of negative results actually changes behaviour, or whether users route around it. The
interface can refuse to declare a winner. It cannot stop someone screenshotting the k-fold
number for a grant application.

## Notes on the visual system

Dark, dense, instrument-panel. Base row 28px, base type 13px, secondary 11px. Every numeral
is monospace with tabular figures so metric columns align on the decimal.

Three rules did most of the work:

- **Uncertainty is never optional.** `0.82` in primary, `[0.74–0.89]` in tertiary at 11px,
  always. `MetricValue` has no prop that hides the interval, and when the interval is absent
  or non-finite it says so explicitly rather than falling back to a bare number.
- **Missing data renders explicitly**, as an em dash or a hatched cell, never blank and never
  zero. The synthetic cohort has deliberately ragged modality coverage so these states are
  exercised constantly rather than being edge cases.
- **Purple is reserved for the system explaining itself.** Rationale text, inline
  definitions, the "I don't know what to ask" button. It is used for nothing else, so it
  becomes learnable as a channel: purple means an explanation is available.

Modality colour is always paired with a two-letter glyph, so the encoding survives colour
blindness and greyscale printing.

## Expandability

Adding a modality means adding an entry to `src/domain/modalities.ts`. That entry declares
its channels, default preprocessing, compatible encoders, viewer mode (slice scroll, single,
or tile mosaic) and applicable privacy checks. Screens read all of it from the registry.

If a screen contains the string `'MRI'`, that is a bug. The seven registered modalities
(MRI, CT, PET, H&E, IHC, special stains and whole-slide images) differ in every one of those
dimensions and share every screen.
