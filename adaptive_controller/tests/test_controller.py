import io
from contextlib import redirect_stdout

import numpy as np

from adaptive_controller import Action, AdaptiveAgent, Feedback, RewardModel, SafetyGovernor, SafetyLimits
from adaptive_controller import demo


def test_learner_improves_over_sessions():
    with redirect_stdout(io.StringIO()):
        results = demo.main(n_sessions=8, seed=0)
    assert np.mean(results[-2:]) > np.mean(results[:2]) + 0.5


def test_governor_caps_speed_and_ramps():
    g = SafetyGovernor(SafetyLimits(max_speed=0.5, max_speed_step=0.1))
    out = [g.filter(Action(1.0, 1.0)).speed for _ in range(10)]
    assert out[0] <= 0.1 + 1e-9
    assert max(out) <= 0.5 + 1e-9
    assert all(b - a <= 0.1 + 1e-9 for a, b in zip(out, out[1:]))


def test_stop_latches_until_explicit_resume():
    g = SafetyGovernor()
    g.filter(Action(0.1, 0.1))
    g.emergency_stop()
    for _ in range(5):
        assert g.filter(Action(0.8, 0.8)).speed == 0.0
    g.resume()
    assert g.filter(Action(0.8, 0.8)).speed > 0.0


def test_session_limit_and_overheat_stop():
    g = SafetyGovernor(SafetyLimits(session_limit_s=10))
    g.tick(11, got_feedback=True)
    assert g.stopped and g.stop_reason == "session time limit"
    g = SafetyGovernor()
    g.tick(1, got_feedback=True, motor_temp_c=60)
    assert g.stopped and "temperature" in g.stop_reason


def test_no_feedback_eases_off():
    g = SafetyGovernor(SafetyLimits(feedback_timeout_s=5))
    for _ in range(5):
        g.filter(Action(0.5, 0.5))
    before = g.filter(Action(0.5, 0.5)).speed
    g.tick(6, got_feedback=False)
    assert g.filter(Action(0.5, 0.5)).speed < before


def test_reward_stop_is_strongest_negative():
    rm = RewardModel()
    assert rm(Feedback(stop=True, rating=1.0)) == -1.0
    assert rm(Feedback(rating=0.5)) == 0.5
    assert rm(Feedback()) == 0.0


def test_save_and_load_roundtrip(tmp_path):
    a = AdaptiveAgent(seed=1)
    for _ in range(40):
        a.observe(a.propose(), 0.3, 5.0)
    path = tmp_path / "profile.json"
    a.save(path)
    b = AdaptiveAgent(seed=2)
    b.load(path)
    x = np.zeros((1, 4 + Action.vector_size()))
    assert np.allclose(a.models[0].predict(x), b.models[0].predict(x))
