# Radiogenomics Workbench

A modality-agnostic interface for discovering and testing relationships between **imaging
phenotype** and **gene expression**.

**[Try it live](https://ericjgroglo.github.io/radiogenomics_interface_design/)**

The design argument is in [CASE_STUDY.md](CASE_STUDY.md). This file covers how to run it.

```bash
npm install
npm run dev          # http://localhost:5173
```

Nothing else is required. The 380-patient cohort, the 18,000-gene expression matrix and all
of the statistics are generated in the browser from a fixed seed.

> Requires Node 20 or later. Verified on Node 24.

State lives in browser memory, so a reload clears any experiments you have run. Everything
computes client-side; there is no server.

## What to look at first

If you have five minutes, take the guided path. It is the one built for someone who has
never heard of radiogenomics.

1. Open **Feasibility** and press **"I don't know what to ask"** (the purple button). It
   screens the data, picks a defensible target, builds an experiment and runs it.
2. Read the **null distribution plot** it produces on the way. The grey hill is what this
   dataset scores from deliberately shuffled labels. Everything to the right of the dashed
   line beat 95% of those attempts.
3. Note the Advisor card warning that a high-ranking candidate is mostly a fact about
   hospitals rather than about tumours.
4. On the results screen, use the refinement **"Compare against plain 5-fold"**, then add
   both runs to a comparison.
5. The comparison view will refuse to rank them, and tell you exactly why.

That last screen is the one the whole piece is built around.

Also worth a look: **/kitchen-sink** shows all fourteen components of the design system in
every state, including the ones a screen rarely reaches during development and always
reaches in front of a user.

## Layout

```
src/
  domain/          modality registry, glossary
  types/           the domain contract everything types against
  lib/             synthetic data, statistics, advisor rules, comparability, results oracle
  services/        WorkbenchService interface plus mock and HTTP implementations
  components/
    primitives/    the 14-component design system, built from scratch
    ingest/ advisor/ composer/ feasibility/ results/
  routes/          one file per screen
scripts/           data and image generation, plus the diagnostics that keep them honest
backend/           FastAPI service for the user_model encoder
public/data/       generated CSVs you can upload
public/img/        generated phantoms, Grad-CAM overlays, PHI evidence crops
```

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm test` | 76 tests covering advisor rules, comparability, the privacy gate, CSV mapping, MetricValue, and a full-arc integration test |
| `npm run generate` | Regenerates the CSV fixtures and all image assets |
| `npx tsx scripts/verify-signals.ts` | Confirms the planted statistical structure still behaves |
| `npx tsx scripts/verify-oracle.ts` | Confirms results stay honest across recipes |

The two `verify-*` scripts are worth knowing about. They assert things like *"the immune
module must look strong under k-fold and collapse under leave-site-out"*. If a change to the
data generator quietly breaks the narrative the interface is built to teach, they fail.

## The synthetic cohort

Real patient data cannot ship, so 380 patients are generated deterministically from seed
`20260803` across four sites of uneven size (160 / 110 / 70 / 40).

Coverage is deliberately ragged. All have MRI, 62% CT, 28% PET, 45% H&E, 20% IHC, and Site D
is missing FLAIR for about 40% of its patients. Those gaps exist so the Advisor and the
integrity warnings have something true to find, and so the interface is exercised in the
incomplete-data states that are the normal case rather than the edge case.

Three structures are planted in it:

| Program | Behaviour | Why it is there |
|---|---|---|
| **Hypoxia** | Genuinely correlated with image texture at a modest effect size. Survives leave-site-out. | The true positive the Feasibility Scan should find |
| **Immune** | Correlated with **site**, not with imaging. Scores well under k-fold, collapses under leave-site-out. | The trap. A user who runs plain k-fold gets a flattering, wrong result, and that trap needs to be reachable |
| **Proliferation** | Drives survival, weakly visible through lesion shape | Gives the survival and fusion surfaces something real |

Everything else is noise, so the permutation null is honest.

There is also a fourth latent, lesion **morphology**, which is visible on imaging, absent
from the expression matrix, and independently prognostic. Without it, fusion would be a
fraud: imaging and expression would be two proxies for the same program, an optimal combiner
would put zero weight on the weaker one, and "fusion helps" could only be produced by
fudging a number.

Privacy fixtures ship too: three studies with text burned into the pixels, two with
identifiers in the header, one whole-slide file with an un-stripped label photograph. The
burned-in text is really in the pixels, because the review UI has to show the operator the
crop before they attest to anything.

## Generated files you can upload

`public/data/` holds real CSVs for the ingest flow. Each one exercises a different part of
the parser.

| File | Demonstrates |
|---|---|
| `expression_demo.csv` | The ordinary path. 2,400 genes by 380 samples, Ensembl IDs |
| `expression_samples_as_rows.csv` | Orientation detection when both axes look like gene symbols |
| `expression_raw_counts.csv` | Unit inference, stated as a question rather than assumed |
| `expression_near_miss_ids.csv` | Fuzzy join assist, which never auto-applies |
| `clinical.csv` | Two deliberately messy columns: three date formats in one field, six spellings of two categories |

## Notes

- **No network is trained.** Loss curves are simulated over 20 to 40 seconds with realistic
  pacing, but the metric they converge to is computed by real cross-validation against the
  cohort's planted structure, so the live view and the results screen cannot disagree.
- **The statistics are real.** Variance filtering, PCA, cross-validated ridge, a 200-draw
  permutation null, Benjamini-Hochberg correction, bootstrap intervals, Harrell's c-index
  and a log-rank test are implemented and run on the data you are looking at.
- **State is in memory.** Reloading the page clears experiments; the mock service has no
  persistence layer. Navigate within the app rather than reloading.
- **"UMAP (approx.)"** is a seeded force layout on a k-NN graph, not the UMAP algorithm. It
  preserves neighbourhoods well enough to make site clustering visible, and shipping a UMAP
  dependency for a mock would be more than the demonstration is worth. It is labelled
  approximate wherever it appears.
- **Image assets** are procedurally generated with a small pure-JS PNG encoder rather than
  node-canvas, so a clone needs no native build step.

## Real backend

`backend/` is a FastAPI service that serves runs whose encoder is `user_model`, streaming
telemetry in the same shape the mock emits. Everything else stays on the mock, which is the
honest shape of a partial integration.

```bash
cd backend && pip install -r requirements.txt && uvicorn main:app --port 8000
VITE_USE_REAL_BACKEND=true npm run dev
```

Out of the box no model is loaded, and the service refuses to start a run rather than
returning plausible numbers. See [backend/README.md](backend/README.md).
