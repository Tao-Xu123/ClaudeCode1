"""Motion commands the device can execute."""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

PATTERNS = ("steady", "wave", "pulse", "build")


@dataclass(frozen=True)
class Action:
    """One motion setting.

    speed and depth are normalised to [0, 1]; the hardware driver maps them to
    real units (strokes/min, mm). pattern modulates speed over time.
    """

    speed: float
    depth: float
    pattern: str = "steady"

    def __post_init__(self) -> None:
        if self.pattern not in PATTERNS:
            raise ValueError(f"unknown pattern {self.pattern!r}")

    def clipped(self) -> "Action":
        return replace(
            self,
            speed=float(np.clip(self.speed, 0.0, 1.0)),
            depth=float(np.clip(self.depth, 0.0, 1.0)),
        )

    def to_vector(self) -> np.ndarray:
        onehot = np.zeros(len(PATTERNS))
        onehot[PATTERNS.index(self.pattern)] = 1.0
        return np.concatenate([[self.speed, self.depth], onehot])

    @staticmethod
    def vector_size() -> int:
        return 2 + len(PATTERNS)


IDLE = Action(speed=0.0, depth=0.0, pattern="steady")
