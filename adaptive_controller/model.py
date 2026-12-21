"""A small multilayer perceptron in plain NumPy, trained with Adam."""

from __future__ import annotations

import numpy as np


class MLP:
    def __init__(self, sizes, rng: np.random.Generator, lr: float = 3e-3):
        self.lr = lr
        self.params = []
        for n_in, n_out in zip(sizes[:-1], sizes[1:]):
            w = rng.normal(0, np.sqrt(2.0 / n_in), (n_in, n_out))
            self.params.append([w, np.zeros(n_out)])
        self._m = [[np.zeros_like(p) for p in layer] for layer in self.params]
        self._v = [[np.zeros_like(p) for p in layer] for layer in self.params]
        self._t = 0

    def predict(self, x: np.ndarray) -> np.ndarray:
        return self._forward(x)[-1][:, 0]

    def _forward(self, x):
        acts = [x]
        for i, (w, b) in enumerate(self.params):
            z = acts[-1] @ w + b
            acts.append(z if i == len(self.params) - 1 else np.tanh(z))
        return acts

    def train_step(self, x: np.ndarray, y: np.ndarray) -> float:
        acts = self._forward(x)
        pred = acts[-1]
        err = pred - y[:, None]
        loss = float(np.mean(err**2))
        grad = 2 * err / len(x)
        self._t += 1
        b1, b2, eps = 0.9, 0.999, 1e-8
        for i in reversed(range(len(self.params))):
            w, b = self.params[i]
            gw = acts[i].T @ grad + 1e-4 * w  # small weight decay
            gb = grad.sum(axis=0)
            if i > 0:
                grad = (grad @ w.T) * (1 - acts[i] ** 2)
            for j, g in enumerate((gw, gb)):
                self._m[i][j] = b1 * self._m[i][j] + (1 - b1) * g
                self._v[i][j] = b2 * self._v[i][j] + (1 - b2) * g * g
                mh = self._m[i][j] / (1 - b1**self._t)
                vh = self._v[i][j] / (1 - b2**self._t)
                self.params[i][j] -= self.lr * mh / (np.sqrt(vh) + eps)
        return loss

    def state(self):
        return [[p.copy() for p in layer] for layer in self.params]

    def load(self, state) -> None:
        self.params = [[np.array(p) for p in layer] for layer in state]
