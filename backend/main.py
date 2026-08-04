"""
Phase 6, the optional real-backend slice.

A FastAPI service that serves *one* recipe path: the one where `encoder == "user_model"`.
Everything else in the workbench stays on the mock. That is deliberate. A partial
integration is the honest shape of this work. The model exists, the rest of the pipeline
does not yet, and the frontend is built so that partiality is invisible to every screen.

The contract is narrow on purpose:

    POST /runs start a run from an Experiment
    GET /runs/{id}/stream server-sent TrainingTelemetry frames, same shape as the mock
    POST /runs/{id}/cancel stop it
    GET /runs/{id}/result the ExperimentResult once phase == "done"
    GET /health is a model loaded, and which one

To plug in a model, implement `Encoder` in encoder.py and return it from `load_encoder`.
Nothing else in this file or in the frontend needs to change, forbids the author's
model appearing anywhere outside the `EncoderId` slot, and this is the whole of its
footprint on the server side too.

Run:
    pip install -r requirements.txt
    uvicorn main:app --reload --port 8000

Then start the frontend with:
    VITE_USE_REAL_BACKEND=true VITE_BACKEND_URL=http://localhost:8000 npm run dev
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from encoder import Encoder, load_encoder

app = FastAPI(title="Radiogenomics Workbench, user_model backend", version="0.1.0")

# The frontend runs on a different origin in development.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------- wire types
# Mirrors src/types/domain.ts. Only the fields this service actually reads are declared;
# the frontend sends the whole Experiment and the extras are ignored rather than rejected,
# so adding a field to the domain model does not break the backend.


class ValidationScheme(BaseModel):
    kind: Literal["kfold", "stratified_kfold", "leave_site_out", "holdout", "nested_cv"]
    folds: int | None = None
    seed: int = 42
    stratifyBy: str | None = None


class TargetSpec(BaseModel):
    kind: Literal[
        "continuous_expression", "binarized_expression", "module_score", "survival"
    ]
    targetId: str | None = None
    binarizationRule: str | None = None
    customThreshold: float | None = None


class ComputeBudget(BaseModel):
    maxEpochs: int = 40
    patience: int = 6
    batchSize: int = 8


class Experiment(BaseModel):
    id: str
    name: str = ""
    goal: str
    datasetId: str
    datasetHash: str
    modalities: list[str]
    channels: dict[str, list[str]] = Field(default_factory=dict)
    preprocessing: list[dict[str, Any]] = Field(default_factory=list)
    roiSource: str = "expert_segmentation"
    encoder: str
    fusion: dict[str, Any] | None = None
    target: TargetSpec
    validation: ValidationScheme
    computeBudget: ComputeBudget = Field(default_factory=ComputeBudget)

    model_config = {"extra": "ignore"}


class RunRequest(BaseModel):
    experiment: Experiment


# ---------------------------------------------------------------- run state


@dataclass
class Run:
    id: str
    experiment: Experiment
    telemetry: dict[str, Any]
    result: dict[str, Any] | None = None
    cancelled: bool = False
    subscribers: list[asyncio.Queue] = field(default_factory=list)
    task: asyncio.Task | None = None


RUNS: dict[str, Run] = {}


def empty_telemetry(total_folds: int, total_epochs: int) -> dict[str, Any]:
    return {
        "phase": "preprocessing",
        "phaseProgress": 0.0,
        "overallProgress": 0.0,
        "currentFold": 0,
        "totalFolds": total_folds,
        "currentEpoch": 0,
        "totalEpochs": total_epochs,
        "etaSeconds": None,
        "epochs": [],
        "liveMetrics": [],
        "log": [],
        "earlyStopTriggered": False,
        "completedFolds": [],
        "divergenceEpoch": None,
    }


def log(run: Run, severity: str, message: str) -> None:
    run.telemetry["log"] = (
        run.telemetry["log"]
        + [{"t": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "severity": severity, "message": message}]
    )[-400:]


async def publish(run: Run) -> None:
    frame = json.loads(json.dumps(run.telemetry))
    for q in list(run.subscribers):
        await q.put(frame)


# ---------------------------------------------------------------- the run loop


async def execute(run: Run, encoder: Encoder) -> None:
    """
    Drives one run, emitting telemetry in exactly the shape the live training view expects.

    The metric reported per fold comes from the encoder. This service does not invent
    numbers. If the encoder cannot fit a fold it must raise, and the run fails visibly
    rather than reporting a value nobody computed.
    """
    exp = run.experiment
    folds = exp.validation.folds or (4 if exp.validation.kind == "leave_site_out" else 5)
    epochs = exp.computeBudget.maxEpochs

    try:
        # ---- preprocessing ----
        run.telemetry["phase"] = "preprocessing"
        log(run, "info", f"Experiment {exp.id} · encoder {exp.encoder}")
        log(run, "info", f"Dataset {exp.datasetHash}")
        for step in exp.preprocessing[:6]:
            if run.cancelled:
                return
            log(run, "info", f" {step.get('label', step.get('id'))}")
            run.telemetry["phaseProgress"] = min(1.0, run.telemetry["phaseProgress"] + 0.2)
            await publish(run)
            await asyncio.sleep(0.2)

        # ---- feature extraction ----
        run.telemetry["phase"] = "feature_extraction"
        run.telemetry["phaseProgress"] = 0.0
        log(run, "info", "— feature extraction —")
        await publish(run)

        features = await asyncio.to_thread(encoder.extract, exp.model_dump)
        log(run, "info", f" {encoder.name} produced {features.shape} features")
        run.telemetry["phaseProgress"] = 1.0
        await publish(run)

        # ---- training ----
        run.telemetry["phase"] = "training"
        for fold in range(1, folds + 1):
            if run.cancelled:
                return
            run.telemetry["currentFold"] = fold
            run.telemetry["divergenceEpoch"] = None
            log(run, "info", f"Fold {fold}/{folds}")

            best_val = float("inf")
            since_improved = 0

            for epoch in range(1, epochs + 1):
                if run.cancelled:
                    return

                record = await asyncio.to_thread(encoder.train_epoch, fold, epoch, features)
                run.telemetry["epochs"] = run.telemetry["epochs"] + [record]
                run.telemetry["currentEpoch"] = epoch
                run.telemetry["phaseProgress"] = epoch / epochs
                run.telemetry["overallProgress"] = (
                    0.2 + 0.6 * ((fold - 1) * epochs + epoch) / (folds * epochs)
                )

                if record["valLoss"] < best_val - 1e-6:
                    best_val = record["valLoss"]
                    since_improved = 0
                else:
                    since_improved += 1

                # Early stopping fires because validation loss actually rose, not on a
                # schedule, the live view's plain-language annotation depends on that.
                if since_improved >= exp.computeBudget.patience:
                    run.telemetry["divergenceEpoch"] = epoch
                    run.telemetry["earlyStopTriggered"] = True
                    log(
                        run,
                        "warn",
                        f"Validation loss has risen for {exp.computeBudget.patience} epochs, "
                        "the model is starting to memorize the training patients.",
                    )
                    await publish(run)
                    break

                await publish(run)
                await asyncio.sleep(0.05)

            fold_metric = await asyncio.to_thread(encoder.score_fold, fold, features)
            run.telemetry["completedFolds"] = run.telemetry["completedFolds"] + [
                {"fold": fold, "metric": fold_metric, "heldOutLabel": f"fold {fold}"}
            ]
            run.telemetry["phase"] = "validating"
            log(run, "info", f"Fold {fold} complete · {fold_metric:.3f}")
            await publish(run)
            run.telemetry["phase"] = "training"

        # ---- final ----
        run.telemetry["phase"] = "testing"
        await publish(run)

        run.result = await asyncio.to_thread(encoder.finalize, features)
        run.telemetry["phase"] = "done"
        run.telemetry["overallProgress"] = 1.0
        run.telemetry["etaSeconds"] = 0
        run.telemetry["liveMetrics"] = run.result.get("metrics", [])
        log(run, "info", "Run complete")
        await publish(run)

    except Exception as exc: # noqa: BLE001, a failed run must surface, not vanish
        log(run, "error", f"Run failed: {exc}")
        run.telemetry["phase"] = "done"
        run.result = None
        await publish(run)
        raise


# ---------------------------------------------------------------- routes


@app.get("/health")
async def health -> dict[str, Any]:
    encoder = load_encoder
    return {
        "ok": True,
        "encoder": encoder.name,
        "loaded": encoder.is_loaded,
        "servesEncoderId": "user_model",
        "activeRuns": sum(1 for r in RUNS.values if r.telemetry["phase"] != "done"),
    }


@app.post("/runs")
async def start_run(request: RunRequest) -> dict[str, str]:
    exp = request.experiment

    # the author's model lives in the EncoderId slot and nowhere else. This service
    # refuses anything it is not the backend for, rather than quietly handling it.
    if exp.encoder != "user_model":
        raise HTTPException(
            status_code=400,
            detail=(
                f"This backend serves encoder 'user_model' only; received '{exp.encoder}'. "
                "The frontend should have routed this run to the mock service."
            ),
        )

    encoder = load_encoder
    if not encoder.is_loaded:
        raise HTTPException(
            status_code=503,
            detail=(
                "No model is loaded. Implement load_encoder in encoder.py to return a "
                "trained model; the workbench will not report metrics from a stub."
            ),
        )

    folds = exp.validation.folds or (4 if exp.validation.kind == "leave_site_out" else 5)
    run = Run(
        id=exp.id or str(uuid.uuid4),
        experiment=exp,
        telemetry=empty_telemetry(folds, exp.computeBudget.maxEpochs),
    )
    RUNS[run.id] = run
    run.task = asyncio.create_task(execute(run, encoder))
    return {"runId": run.id}


@app.get("/runs/{run_id}/stream")
async def stream(run_id: str) -> StreamingResponse:
    run = RUNS.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"No run {run_id}")

    queue: asyncio.Queue = asyncio.Queue
    run.subscribers.append(queue)

    async def events -> AsyncIterator[str]:
        try:
            # Send the current frame immediately so a late subscriber is not blank.
            yield f"data: {json.dumps(run.telemetry)}\n\n"
            while True:
                frame = await queue.get
                yield f"data: {json.dumps(frame)}\n\n"
                if frame.get("phase") == "done":
                    break
        finally:
            if queue in run.subscribers:
                run.subscribers.remove(queue)

    return StreamingResponse(
        events,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/runs/{run_id}/cancel")
async def cancel(run_id: str) -> dict[str, bool]:
    run = RUNS.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"No run {run_id}")
    # Cancel is immediate: the flag is checked at every await point in the loop.
    run.cancelled = True
    if run.task:
        run.task.cancel
    run.telemetry["phase"] = "done"
    await publish(run)
    return {"cancelled": True}


@app.get("/runs/{run_id}/result")
async def result(run_id: str) -> dict[str, Any]:
    run = RUNS.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"No run {run_id}")
    if run.result is None:
        raise HTTPException(status_code=409, detail="Run has not produced a result yet")
    return run.result
