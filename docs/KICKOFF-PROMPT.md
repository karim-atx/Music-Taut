# First message for Claude Code (Phase 0)

Paste everything below the line into Claude Code, started inside this folder.

---

This folder is the working copy for the GitHub repository https://github.com/karim-atx/Music-Taut. Read CLAUDE.md and docs/PLAN.md fully before doing anything.

Step 1 — connect this folder to the repository:
- If this folder is not a git repository yet, run `git init -b main`, add the remote `origin` pointing to https://github.com/karim-atx/Music-Taut.git, and pull `main` from it. If the pull reports unrelated histories (the repository was created with its own README or licence), merge with `--allow-unrelated-histories` and keep both sides.
- Make the first commit with the starter files (CLAUDE.md, docs/, public/) and push it to `main`. If pushing asks me to sign in to GitHub, stop and tell me exactly what to do.

Step 2 — build Phase 0 (Foundations) from the roadmap, and nothing beyond it:
- Vite + TypeScript (strict) scaffold, with base '/Music-Taut/' for GitHub Pages
- The folder layout from "Code layout" in the plan, with placeholder modules
- Vitest and Playwright set up, with one passing example test each
- GitHub Actions: run tests on every pull request; deploy to GitHub Pages on every push to main
- MediaPipe Hand Landmarker model and wasm files bundled in public/ (check the model's licence and record it in THIRD_PARTY.md)
- Dev tools: a camera preview with the hand tracking overlay from the plan (21 joints, finger and palm lines, brackets and label), a landmark recorder that saves my hand movements to JSON, a replayer that plays those JSON files back, and a debug overlay showing frame rate and detection time
- Light and dark mode set up from the plan's colour tokens, following the device setting
- README with the logo, a one-paragraph description and a privacy note

Before writing code for Step 2, show me a short plan of the files you'll create and wait for my OK. Work on a branch, open a pull request when done, and end it with a "How to test by hand" list written for a non-developer.
