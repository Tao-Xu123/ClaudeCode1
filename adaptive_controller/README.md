# Adaptive controller

A learning controller for a feedback-driven personal device (a motorised
sleeve). It tries motion settings, watches how the user reacts, and over
sessions learns the settings that user rates best, including how their
preferences change during a session.

Pure Python and NumPy. No network access: the learned profile stays on the
device as a local file.

## How it works

```
user reactions ──► RewardModel ──► AdaptiveAgent ──► SafetyGovernor ──► motor driver
(buttons, stop,     one score       neural-network     hard limits the
 heart rate, grip)  in [-1, 1]      ensemble proposes  learner can't change
                                    the next setting
```

- **Action**: speed and depth (0–1, mapped to real units by the driver), plus a
  pattern: `steady`, `wave`, `pulse` or `build`.
- **RewardModel** (`feedback.py`): the user's +/- buttons are the main signal.
  Heart rate and grip changes count as weak hints only, since they can mean
  discomfort as easily as enjoyment. Pressing stop always scores -1.
- **AdaptiveAgent** (`agent.py`): a contextual bandit. Five small MLPs
  (`model.py`) each predict the reward of a candidate setting, given the
  context: recent reward trend, how far into the session it is, and the
  current setting. Each step it picks one network at random and takes its best
  candidate (Thompson sampling). The networks disagree where it has little
  data, which makes it explore, and agree once it has learned, which makes it
  settle. Most candidates are small tweaks to the current setting, so changes
  stay gradual.
- **SafetyGovernor** (`safety.py`): every command passes through it.
  - user-set speed and depth ceilings
  - a ramp limit on how much speed or depth can change per step
  - a stop that latches until the user deliberately resumes
  - an automatic stop at the session time limit or on motor overheating
  - easing off if the user stops giving any feedback

## Try it

```
python -m adaptive_controller.demo   # simulated user, 8 sessions
python -m pytest adaptive_controller/tests
```

`simulator.py` stands in for a person: hidden preferred depth and pattern,
a preferred speed that rises through the session, a dislike of abrupt
changes, and noisy ratings that come only some of the time. Typical demo run:

```
random settings:     mean satisfaction -0.61
learned, session 1: mean satisfaction -0.70
learned, session 4: mean satisfaction +0.24
learned, session 8: mean satisfaction +0.86
```

## Wiring it to hardware

```python
agent = AdaptiveAgent()
agent.load("profile.json")          # if one exists
governor, reward = SafetyGovernor(SafetyLimits(max_speed=0.7)), RewardModel()

while running:
    cmd = governor.filter(agent.propose())
    driver.set(cmd)                  # your motor code
    fb = read_inputs()               # -> Feedback(rating=..., stop=..., ...)
    if fb.stop:
        governor.emergency_stop()
    governor.tick(dt, got_feedback=fb.rating is not None, motor_temp_c=read_temp())
    agent.observe(cmd, reward(fb), dt)

agent.save("profile.json")
```

The stop button should also cut motor power in hardware or firmware,
independently of this software. The software stop is a second layer, not a
replacement.
