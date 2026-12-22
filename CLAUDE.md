# Taut — notes for Claude Code

Taut is a browser app: the webcam tracks both hands, pinching with both hands draws a glowing string, and flicking the string plays it like a string instrument. It runs on laptops, desktops and phones, with no backend. The landing page is at `/` and the app at `/play/`.

## The plan

`docs/PLAN.md` describes how the app works now, what is still to be built, and the decisions behind both. **Read only the sections the task needs:**

| Task touches | Read |
| --- | --- |
| colours, fonts, logo, illustrations | Concept and brand |
| landing page, URLs, deploy, CSP | Site and hosting |
| workers, folders, the frame pipeline | Tech stack and architecture |
| detection, phantom hands, hand identity, palm/back, several people, hints, camera, tiers | Hand tracking |
| pointing, pinches, the picker, the string lifecycle, plucking, tools | Gesture system |
| instruments, playing styles | Instruments and playing styles |
| pitch, synthesis, voices | Sound design |
| string drawing, the overlay, effects | Visuals and vibration |
| control placement, messages | UI layout (and Phones and tablets) |
| speed, the latency readout | Latency and performance |
| recording | Recording |
| tests, recordings, browser support | Testing and quality checks |
| what to build next, product decisions | Roadmap and decisions |

- When the plan and a guess disagree, the plan wins. When the plan and the code disagree, say so; don't guess.
- If the plan is unclear or seems wrong, ask.
- Update the sections you change in the same pull request.
- `docs/history/` holds past rounds, measurements and QA reviews. Read it only to find out why something was tried or dropped.

## Hard limits

- **No backend, no analytics, no third-party requests at runtime; camera video never leaves the device.** That is the product's privacy promise. The Content-Security-Policy in `vite.config.ts` enforces it, so keep it.
- **MediaPipe model and wasm files are bundled in `public/`, never loaded from a CDN.** A CDN would be a third-party request.
- **`vite.config.ts` keeps `base: '/Music-Taut/'`.** GitHub Pages serves the site from that path; without it nothing loads.
- **`src/gestures` and `src/model` stay pure: no DOM, camera, canvas or audio.** They must be testable without hardware. `tests/unit/pureLogic.test.ts` fails otherwise.
- **Every gesture or sound change comes with tests using `tests/fixtures/` recordings or `OfflineAudioContext`.** You can't see a camera or hear sound, so recordings and offline audio are the only checks.
- **Guided play recordings are never used for training or tuning.** They are the held-out measure of recognition.
- **Use the exact colours, fonts and string layers from the plan.** The brand depends on them.
- **Accessibility:** buttons are real `<button>`s with labels; respect `prefers-reduced-motion`; no full-screen flashes. Players with motion sensitivity or epilepsy use it too.
- **Never commit secrets.** The project needs none.

## Working rules

- Test what you changed once, then run the full suite once at the end. Check more only for risky changes or bugs that are hard to reproduce.
- Don't benchmark or compare versions unless I ask.
- Stay within the task. List other ideas at the end.
- Make small, reversible decisions yourself. Ask me about product choices.
- One roadmap phase per pull request; never start the next phase unasked.
- Never merge pull requests. I do that.
- Every pushed branch gets a Cloudflare test link: `https://<branch>.taut-dki.pages.dev/` (app at `/play/`, dev tools with `?dev=1`). Give it to me when there is something to try by hand.
- Say clearly what still needs a human check (camera, sound, real devices).
- End every pull request with a short "How to test by hand" list, written for a non-developer.
- End every task with a **"Summary for Claude chat"**, in plain language and under 300 words:
  - the PR link and CI status;
  - what changed for the player;
  - test results;
  - what you couldn't check;
  - questions for me;
  - what's next.
