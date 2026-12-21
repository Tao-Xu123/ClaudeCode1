"""A simulated user with hidden preferences, for testing without hardware.

The preferred speed rises as the session goes on, the preferred depth and
pattern are fixed per user, and abrupt changes are disliked. Ratings are
noisy and only sometimes given, like real button presses.
"""

from __future__ import annotations

import numpy as np

from .actions import PATTERNS, Action
from .feedback import Feedback


class SimulatedUser:
    def __init__(self, seed: int | None = None, rating_prob: float = 0.7):
        self.rng = np.random.default_rng(seed)
        self.start_speed = self.rng.uniform(0.2, 0.4)
        self.end_speed = self.rng.uniform(0.6, 0.8)
        self.pref_depth = self.rng.uniform(0.3, 0.8)
        self.pref_pattern = self.rng.choice(PATTERNS)
        self.rating_prob = rating_prob
        self._prev: Action | None = None

    def want_speed(self, progress: float) -> float:
        return self.start_speed + (self.end_speed - self.start_speed) * progress

    def true_score(self, a: Action, progress: float) -> float:
        want_speed = self.want_speed(progress)
        s = np.exp(-((a.speed - want_speed) ** 2) / 0.05)
        s *= np.exp(-((a.depth - self.pref_depth) ** 2) / 0.08)
        s *= 1.0 if a.pattern == self.pref_pattern else 0.6
        if self._prev is not None:
            jump = abs(a.speed - self._prev.speed) + abs(a.depth - self._prev.depth)
            s -= 0.5 * jump
        return float(np.clip(2 * s - 1, -1, 1))

    def react(self, a: Action, progress: float) -> tuple[Feedback, float]:
        prev = self._prev
        score = self.true_score(a, progress)
        self._prev = a
        # Stops come from discomfort: far too intense, or an abrupt change.
        too_intense = a.speed > self.want_speed(progress) + 0.35
        abrupt = prev is not None and abs(a.speed - prev.speed) > 0.3
        rating = None
        if self.rng.random() < self.rating_prob:
            rating = float(np.clip(score + self.rng.normal(0, 0.2), -1, 1))
        return Feedback(rating=rating, stop=bool(too_intense or abrupt)), score
