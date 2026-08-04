"""
The plug-in point for the author's in-progress model.

This is the *entire* surface the model is allowed to touch. The design brief forbids
hardcoding it anywhere outside the `EncoderId` slot, and that constraint applies here as
much as in the frontend: nothing above this file knows what the model is, how it is
trained, or what framework it uses. `main.py` calls four methods and formats the output.

To wire in a real model, implement the four methods on a subclass of `Encoder` and return
an instance from `load_encoder`.

The stub below deliberately reports `is_loaded = False`. The service refuses to start a run
against an unloaded encoder rather than returning plausible numbers, because a backend that
invents metrics is worse than no backend. It produces results that look real and are not.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Protocol


@dataclass
class FeatureSet:
    """Whatever the encoder produced, plus enough shape information to log honestly."""

    values: Any
    shape: tuple[int, ...]
    sample_ids: list[str]


class Encoder(Protocol):
    name: str
    is_loaded: bool

    def extract(self, experiment: dict[str, Any]) -> FeatureSet:
        """Run the encoder over the studies this recipe selects."""
        ...

    def train_epoch(self, fold: int, epoch: int, features: FeatureSet) -> dict[str, Any]:
        """
        One epoch. Must return a domain `EpochRecord`:

            {"epoch", "fold", "trainLoss", "valLoss", "trainMetric", "valMetric",
             "learningRate"}

        These are the numbers the live loss chart draws, so they must be measured rather
        than shaped, the divergence annotation in the UI fires when `valLoss` genuinely
        rises for `patience` epochs.
        """
        ...

    def score_fold(self, fold: int, features: FeatureSet) -> float:
        """The held-out metric for this fold."""
        ...

    def finalize(self, features: FeatureSet) -> dict[str, Any]:
        """
        The domain `ExperimentResult`. Every `Metric` must carry a `ci95`, the frontend
        has no display mode for a point estimate without one, and a metric without one is the first way this product could mislead someone.
        """
        ...


class UnloadedEncoder:
    """
    The default. Present so the service starts and `/health` answers truthfully, and so the
    frontend's fallback path is exercised without anyone having to stub a model.
    """

    name = "user_model (not loaded)"
    is_loaded = False

    def extract(self, experiment: dict[str, Any]) -> FeatureSet:
        raise RuntimeError("No model is loaded, implement load_encoder in encoder.py")

    def train_epoch(self, fold: int, epoch: int, features: FeatureSet) -> dict[str, Any]:
        raise RuntimeError("No model is loaded")

    def score_fold(self, fold: int, features: FeatureSet) -> float:
        raise RuntimeError("No model is loaded")

    def finalize(self, features: FeatureSet) -> dict[str, Any]:
        raise RuntimeError("No model is loaded")


_INSTANCE: Encoder | None = None


def load_encoder -> Encoder:
    """
    Returns the process-wide encoder.

    Replace the body with something like:

        from my_research_code import GliomaEncoder
        return GliomaEncoder(checkpoint=os.environ["MODEL_CHECKPOINT"])

    The checkpoint path is read from the environment rather than committed, so a clone of
    this repository never carries model weights or anything derived from patient data.
    """
    global _INSTANCE
    if _INSTANCE is None:
        checkpoint = os.environ.get("MODEL_CHECKPOINT")
        if checkpoint:
            # A real implementation loads here. Left unwired on purpose: the repository
            # should not pretend to have a model it does not ship.
            pass
        _INSTANCE = UnloadedEncoder
    return _INSTANCE
