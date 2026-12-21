"""Online learner that picks motion settings and improves from feedback.

It is a contextual bandit. An ensemble of small neural networks predicts the
reward of a candidate setting in the current context. Each step it samples
one ensemble member (Thompson sampling), scores a set of candidates, and
proposes the best one. Disagreement between members drives exploration;
agreement lets it settle on what works.
"""

from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from typing import Optional

import numpy as np

from .actions import IDLE, PATTERNS, Action
from .model import MLP

CONTEXT_SIZE = 4  # reward trend, session progress, last speed, last depth


class AdaptiveAgent:
    def __init__(
        self,
        n_models: int = 5,
        hidden: int = 32,
        n_candidates: int = 48,
        buffer_size: int = 5000,
        batch_size: int = 32,
        session_length_s: float = 20 * 60,
        seed: Optional[int] = None,
    ):
        self.rng = np.random.default_rng(seed)
        in_size = CONTEXT_SIZE + Action.vector_size()
        self.models = [MLP([in_size, hidden, hidden, 1], self.rng) for _ in range(n_models)]
        self.n_candidates = n_candidates
        self.batch_size = batch_size
        self.session_length_s = session_length_s
        self.buffer: deque = deque(maxlen=buffer_size)
        self.reset_session()

    # --- session state ------------------------------------------------------
    def reset_session(self) -> None:
        self.reward_trend = 0.0
        self.elapsed = 0.0
        self.last_action = IDLE
        self._pending: Optional[np.ndarray] = None

    def context(self) -> np.ndarray:
        progress = min(self.elapsed / self.session_length_s, 1.0)
        return np.array([self.reward_trend, progress, self.last_action.speed, self.last_action.depth])

    # --- acting -------------------------------------------------------------
    def propose(self) -> Action:
        """Suggest the next setting. Pass it through SafetyGovernor before use."""
        candidates = self._candidates()
        ctx = self.context()
        x = np.array([np.concatenate([ctx, c.to_vector()]) for c in candidates])
        model = self.models[self.rng.integers(len(self.models))]
        return candidates[int(np.argmax(model.predict(x)))]

    def _candidates(self) -> list[Action]:
        out = [self.last_action]
        n_local = self.n_candidates * 2 // 3
        for _ in range(n_local):  # small tweaks around what is happening now
            out.append(
                Action(
                    self.last_action.speed + self.rng.normal(0, 0.08),
                    self.last_action.depth + self.rng.normal(0, 0.08),
                    self.last_action.pattern if self.rng.random() < 0.8 else self.rng.choice(PATTERNS),
                ).clipped()
            )
        while len(out) < self.n_candidates:  # occasional wider jumps
            out.append(Action(self.rng.random(), self.rng.random(), self.rng.choice(PATTERNS)))
        return out

    # --- learning -----------------------------------------------------------
    def observe(self, executed: Action, reward: float, dt: float) -> None:
        """Record the setting that actually ran (after safety) and its reward."""
        x = np.concatenate([self.context(), executed.to_vector()])
        self.buffer.append((x, float(reward)))
        self.reward_trend = 0.8 * self.reward_trend + 0.2 * reward
        self.elapsed += dt
        self.last_action = executed
        self._train()

    def _train(self) -> None:
        if len(self.buffer) < self.batch_size:
            return
        n = len(self.buffer)
        for model in self.models:
            # Each member sees its own random sample, which keeps them diverse.
            idx = self.rng.integers(0, n, self.batch_size)
            xs = np.array([self.buffer[i][0] for i in idx])
            ys = np.array([self.buffer[i][1] for i in idx])
            model.train_step(xs, ys)

    # --- persistence (local only; this data is private) ---------------------
    def save(self, path: str | Path) -> None:
        data = {
            "models": [[[p.tolist() for p in layer] for layer in m.state()] for m in self.models],
            "buffer": [(x.tolist(), y) for x, y in self.buffer],
        }
        Path(path).write_text(json.dumps(data))

    def load(self, path: str | Path) -> None:
        data = json.loads(Path(path).read_text())
        for m, state in zip(self.models, data["models"]):
            m.load(state)
        self.buffer.clear()
        self.buffer.extend((np.array(x), y) for x, y in data["buffer"])
