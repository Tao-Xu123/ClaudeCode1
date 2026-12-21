"""Run simulated sessions and show the learner improving.

    python -m adaptive_controller.demo
"""

from __future__ import annotations

import numpy as np

from .actions import PATTERNS, Action
from .agent import AdaptiveAgent
from .feedback import RewardModel
from .safety import SafetyGovernor
from .simulator import SimulatedUser

STEPS_PER_SESSION = 200
DT = 5.0  # seconds per control step


def run_session(agent, user, policy="learned", rng=None):
    governor = SafetyGovernor()
    reward_model = RewardModel()
    agent.reset_session()
    scores = []
    for step in range(STEPS_PER_SESSION):
        progress = step / STEPS_PER_SESSION
        if policy == "learned":
            proposed = agent.propose()
        else:
            proposed = Action(rng.random(), rng.random(), rng.choice(PATTERNS))
        executed = governor.filter(proposed)
        fb, true_score = user.react(executed, progress)
        if fb.stop:
            governor.emergency_stop()
            governor.resume()  # the simulated user restarts; a real one decides
        governor.tick(DT, got_feedback=fb.rating is not None or fb.stop)
        agent.observe(executed, reward_model(fb), DT)
        scores.append(true_score)
    return float(np.mean(scores))


def main(n_sessions: int = 8, seed: int = 0) -> list[float]:
    rng = np.random.default_rng(seed)
    user = SimulatedUser(seed=seed)
    agent = AdaptiveAgent(seed=seed, session_length_s=STEPS_PER_SESSION * DT)
    baseline = run_session(agent, SimulatedUser(seed=seed), policy="random", rng=rng)
    agent = AdaptiveAgent(seed=seed, session_length_s=STEPS_PER_SESSION * DT)
    print(f"random settings:     mean satisfaction {baseline:+.2f}")
    results = []
    for i in range(n_sessions):
        user = SimulatedUser(seed=seed)
        results.append(run_session(agent, user))
        print(f"learned, session {i + 1}: mean satisfaction {results[-1]:+.2f}")
    return results


if __name__ == "__main__":
    main()
