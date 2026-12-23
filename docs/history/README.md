# History

Not needed for everyday work. [docs/PLAN.md](../PLAN.md) describes the app as it is now. Read this folder only to find out why something was measured, tried or dropped.

- [plan-2026-12-22.md](plan-2026-12-22.md): the full plan as it was on 22 December 2026, before history was moved out of it. It holds every round's reasoning and measurements:
  - **Gesture system:** the classifier's development (candidate features, held-out results, the PR #7 comparison, why the retrained model wasn't shipped), the hidden-finger "uncertain" hold, the decision log and the parity bugs it found, and the per-stage failure counts (Round 2).
  - **Latency and performance:**
    - Round 1.5: responsiveness, drawing between detections, every angle, re-find crops and pose seeds, why no second hand detector qualified on licence, camera blur settings;
    - the far-hands zoom;
    - fast moves;
    - Round 2: phantom hands, the ablation table, per-angle coverage, camera and speed;
    - Round 2b: the default configuration, the display audit, the side-on 3D check;
    - Round 3: QA round 1, the capability tiers' first version, QA round 2.
  - **Testing:** why the PR #7 numbers looked better than real play.
- [qa/](qa/): the two independent QA rounds of the recognition audit.
  - Round 1: `round1-vision-devices.md`, `round1-gestures-experience.md`, `round1-synthesis.md` and `round1-results.md` (before → after).
  - Round 2: `round2-vision-devices.md`, `round2-gestures-experience.md` and `round2-results.md` (what was fixed, the numbers, what was deferred).
- [KICKOFF-PROMPT.md](KICKOFF-PROMPT.md): the prompt that started the project in Phase 0.
- Measurement outputs of the scripts still in use are next to them (`scripts/*.last.txt`). The one-off audits (`scripts/qa`, ablation and others) were removed in the December 2026 cleanup; the git history has them.
