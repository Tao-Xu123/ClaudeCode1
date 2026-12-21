"""Hard limits that sit between the learner and the motor driver.

Nothing the neural network outputs reaches the hardware without passing
through SafetyGovernor.filter(). The learner cannot change these limits.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Optional

from .actions import IDLE, Action


@dataclass(frozen=True)
class SafetyLimits:
    max_speed: float = 0.85          # user-set ceiling, fraction of hardware max
    max_depth: float = 0.9
    max_speed_step: float = 0.1      # largest change allowed per control step
    max_depth_step: float = 0.1
    session_limit_s: float = 30 * 60  # automatic stop after this long
    feedback_timeout_s: float = 20.0  # no reactions for this long -> slow down
    max_motor_temp_c: float = 55.0


class SafetyGovernor:
    def __init__(self, limits: SafetyLimits = SafetyLimits()):
        self.limits = limits
        self.stopped = False
        self.stop_reason: Optional[str] = None
        self._last = IDLE
        self._elapsed = 0.0
        self._since_feedback = 0.0

    # --- events -------------------------------------------------------------
    def emergency_stop(self, reason: str = "user") -> None:
        """Latching stop. Only an explicit resume() restarts motion."""
        self.stopped = True
        self.stop_reason = reason
        self._last = IDLE

    def resume(self) -> None:
        """Call only on a deliberate user action, never automatically."""
        self.stopped = False
        self.stop_reason = None

    def tick(self, dt: float, got_feedback: bool, motor_temp_c: Optional[float] = None) -> None:
        self._elapsed += dt
        self._since_feedback = 0.0 if got_feedback else self._since_feedback + dt
        if self._elapsed >= self.limits.session_limit_s:
            self.emergency_stop("session time limit")
        if motor_temp_c is not None and motor_temp_c >= self.limits.max_motor_temp_c:
            self.emergency_stop("motor over temperature")

    # --- command filter -----------------------------------------------------
    def filter(self, proposed: Action) -> Action:
        if self.stopped:
            return IDLE
        lim = self.limits
        target = proposed.clipped()
        speed = min(target.speed, lim.max_speed)
        depth = min(target.depth, lim.max_depth)

        # No reactions for a while: the user may be unable to respond, so ease off
        # instead of continuing to explore.
        if self._since_feedback > lim.feedback_timeout_s:
            speed = min(speed, self._last.speed * 0.8)

        speed = _step_toward(self._last.speed, speed, lim.max_speed_step)
        depth = _step_toward(self._last.depth, depth, lim.max_depth_step)
        self._last = replace(target, speed=speed, depth=depth)
        return self._last


def _step_toward(current: float, target: float, max_step: float) -> float:
    delta = max(-max_step, min(max_step, target - current))
    return current + delta
