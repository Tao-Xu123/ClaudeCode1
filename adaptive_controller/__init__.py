"""Adaptive controller for a feedback-driven personal device.

A small neural-network ensemble learns which motion settings a user responds
to best, from their explicit ratings and optional sensor signals, while a
safety governor that the learner cannot override bounds every command.
"""

from .actions import Action, PATTERNS
from .feedback import Feedback, RewardModel
from .safety import SafetyGovernor, SafetyLimits
from .agent import AdaptiveAgent

__all__ = [
    "Action",
    "PATTERNS",
    "Feedback",
    "RewardModel",
    "SafetyGovernor",
    "SafetyLimits",
    "AdaptiveAgent",
]
