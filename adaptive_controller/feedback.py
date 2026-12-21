"""Turn the user's reactions into one scalar reward for the learner."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np


@dataclass
class Feedback:
    """What was observed during one control step.

    rating:     explicit input from the user's remote, -1 (worse) .. +1 (better),
                or None if they pressed nothing.
    stop:       the user hit stop. Always the strongest negative signal.
    heart_rate: beats/min from an optional wearable.
    grip:       0..1 normalised pressure from an optional sensor in the sleeve.
    """

    rating: Optional[float] = None
    stop: bool = False
    heart_rate: Optional[float] = None
    grip: Optional[float] = None


class RewardModel:
    """Combine signals into a reward in [-1, 1].

    Explicit ratings dominate. Sensor signals are only weak hints, because a
    raised heart rate or tighter grip can mean discomfort as easily as
    enjoyment; the user's own button presses are the ground truth.
    """

    def __init__(self, rating_weight: float = 1.0, physio_weight: float = 0.25):
        self.rating_weight = rating_weight
        self.physio_weight = physio_weight
        self._hr_baseline: Optional[float] = None
        self._prev_hr: Optional[float] = None
        self._prev_grip: Optional[float] = None

    def __call__(self, fb: Feedback) -> float:
        if fb.stop:
            return -1.0

        reward, weight = 0.0, 0.0
        if fb.rating is not None:
            reward += self.rating_weight * float(np.clip(fb.rating, -1, 1))
            weight += self.rating_weight

        physio = self._physio_signal(fb)
        if physio is not None:
            reward += self.physio_weight * physio
            weight += self.physio_weight

        return 0.0 if weight == 0 else float(np.clip(reward / weight, -1, 1))

    def _physio_signal(self, fb: Feedback) -> Optional[float]:
        parts = []
        if fb.heart_rate is not None:
            if self._hr_baseline is None:
                self._hr_baseline = fb.heart_rate
            # Slow-moving baseline so a steady climb reads as engagement.
            self._hr_baseline = 0.98 * self._hr_baseline + 0.02 * fb.heart_rate
            if self._prev_hr is not None:
                parts.append(np.tanh((fb.heart_rate - self._prev_hr) / 5.0))
            self._prev_hr = fb.heart_rate
        if fb.grip is not None:
            if self._prev_grip is not None:
                parts.append(np.tanh((fb.grip - self._prev_grip) * 5.0))
            self._prev_grip = fb.grip
        return float(np.mean(parts)) if parts else None
