<p align="center">
  <img src="public/illustrations/readme-banner.webp" width="100%" alt="Two illustrated people stretch a glowing golden string between their hands, surrounded by colourful Memphis shapes and music notes" />
</p>

<p align="center">
  <img src="public/logo.svg" width="112" height="112" alt="Taut logo: two illustrated hands pinch the note heads of a beamed music note, pulling its glowing beam taut" />
</p>

<h1 align="center">Taut</h1>
<p align="center"><em>Pull music out of thin air.</em></p>

Taut is a string instrument you play in the air. Your webcam follows both of
your hands: pinch with both hands to pull a glowing string between them, let
go to pin it, then flick it to play. Point at or
tap an instrument (guitar, violin, harp, oud, bass or sitar) and one of seven
playing styles; the length of the string sets the note, and how hard you flick
sets the volume. No camera? Play by touch: two fingers draw a string, a swipe
plays it. It runs in the
browser on laptops, desktops and phones, with nothing to install.

**Try it:** https://karim-atx.github.io/Music-Taut/
(work in progress).

## Privacy

Everything happens on your own device. The camera video is processed inside
your browser and is never uploaded, stored or sent anywhere. Taut has no
server, no accounts, no analytics and no tracking, and it loads nothing from
other websites: the hand-tracking model is served from this site. The page's
security policy makes the browser block any connection to another server.
Recordings, when you make them, go straight to your own downloads.

## Development

Needs Node.js 22 or newer.

```sh
npm install
npm run dev        # local dev server (dev tools on)
npm test           # unit tests (Vitest)
npm run test:e2e   # end-to-end tests (Playwright, Chromium with a fake camera)
npm run build      # production build in dist/
```

Dev tools (landmark recorder and replayer, frame-rate readout) are always on in
`npm run dev`, and on any build when `?dev` is added to the address.

The project plan is in [`docs/PLAN.md`](docs/PLAN.md). Third-party licences are in
[`THIRD_PARTY.md`](THIRD_PARTY.md).

## Licence

MIT, see [`LICENSE`](LICENSE).
