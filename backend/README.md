# Phase 6, the `user_model` backend

A FastAPI service that serves exactly one recipe path: runs whose `encoder` is
`user_model`. Everything else in the workbench stays on the in-browser mock.

That split is the point. A partial integration is the honest shape of this work, the model
exists, the surrounding pipeline does not yet, and the frontend is built so the partiality
is invisible to every screen. `HttpWorkbenchService` routes on `encoder === 'user_model'`
and delegates everything else to the mock; no screen, reducer or type knows this service
exists.

## Running it

```bash
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Then start the frontend against it:

```bash
VITE_USE_REAL_BACKEND=true VITE_BACKEND_URL=http://localhost:8000 npm run dev
```

`GET /health` reports whether a model is actually loaded. Out of the box it is not, and the
service **refuses to start a run** rather than returning plausible numbers, a backend that
invents metrics is worse than no backend, because its output looks real.

## Plugging in a model

Implement the four methods of `Encoder` in `encoder.py` and return an instance from
`load_encoder`. That file is the entire surface the model is allowed to touch.

| Method | Returns | Notes |
|---|---|---|
| `extract` | `FeatureSet` | Runs the encoder over the studies the recipe selects |
| `train_epoch` | `EpochRecord` | Drives the live loss chart, measured, not shaped |
| `score_fold` | `float` | Held-out metric for one fold |
| `finalize` | `ExperimentResult` | Every `Metric` **must** carry `ci95` |

Two constraints apply on this side of the wire too:

- **every metric carries a confidence interval.** The frontend has no display mode for
  a bare point estimate. A `Metric` without `ci95` will render as "no interval, not enough
  data", which is the correct thing for it to say about output that omitted one.
- **cancel is immediate.** The run loop checks `run.cancelled` at every await point.

Model weights are loaded from `MODEL_CHECKPOINT` in the environment and are never committed,
so a clone of this repository carries nothing derived from patient data.

## Endpoints

```
POST /runs start a run from an Experiment
GET /runs/{id}/stream server-sent TrainingTelemetry frames
POST /runs/{id}/cancel stop it
GET /runs/{id}/result the ExperimentResult once phase == "done"
GET /health is a model loaded, and which one
```

The telemetry frames are the same shape `MockWorkbenchService` emits, which is why the live
training view needs no branch for the real backend.
