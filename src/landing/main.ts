/** Landing page (served at /). The app itself is at /play/. */
import '../styles/fonts.css';
import '../ui/theme';
import { startChoir } from './choir';
import { startJourney } from './journey';
import { PICKER, startStage } from './stage';
import { onSound, pluck, setMuted, soundState, woken } from './sound';

// Old links and developer addresses opened the app at this address.
const params = new URLSearchParams(location.search);
if (['dev', 'config', 'tier', 'res', 'detectfps', 'hands', 'delegate', 'mech', 'zoom', 'predict'].some((k) => params.has(k))) {
  location.replace(`${import.meta.env.BASE_URL}play/${location.search}`);
}

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const stage = startStage(calm);
const choir = startChoir(document.getElementById('choir')!, calm);
startJourney(stage, choir, calm);

const picker = document.getElementById('picker')!;
picker.innerHTML = PICKER.map((i, n) => `<button type="button" role="radio" data-instrument="${i.id}" aria-checked="${n === 0}" tabindex="${n ? -1 : 0}">${i.name}</button>`).join('');
const chips = [...picker.children] as HTMLButtonElement[];
function choose(n: number, focus = false): void {
  chips.forEach((c, k) => {
    c.setAttribute('aria-checked', String(k === n));
    c.tabIndex = k === n ? 0 : -1;
  });
  if (focus) chips[n]!.focus();
  stage.select(PICKER[n]!.id);
}
chips.forEach((c, n) => {
  c.addEventListener('click', () => choose(n));
  c.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    choose((n + d + chips.length) % chips.length, true);
  });
});

// Browsers keep the page silent until the first click or tap anywhere, so the button never claims "on" before that.
const sound = document.getElementById('sound')!;
onSound((state) => {
  sound.dataset.sound = state;
  sound.setAttribute('aria-pressed', String(state === 'on'));
  sound.textContent = { waiting: 'Turn sound on', on: 'Sound on', off: 'Sound off' }[state];
});
sound.addEventListener('click', () => {
  const on = woken() || soundState() === 'off';
  setMuted(!on);
  if (on) pluck({ instrument: 'guitar', midi: 60, strength: 0.5 });
});

// The three moves, as sounds: a pop, a slide down, a pluck.
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-move]')) {
  const move = b.dataset.move!;
  b.setAttribute('aria-label', `Hear a ${move}`);
  b.addEventListener('click', () => {
    if (move === 'pinch') pluck({ instrument: 'harp', midi: 84, strength: 0.5, tick: true });
    else if (move === 'stretch') [76, 72, 69, 67, 64, 60].forEach((midi, i) => pluck({ instrument: 'harp', midi, strength: 0.35, delay: i * 0.09 }));
    else pluck({ instrument: 'guitar', midi: 52, strength: 0.9 });
    b.classList.remove('hit');
    void b.offsetWidth;
    b.classList.add('hit');
  });
}

// `npm run dev` serves this page at /landing/ and the app at the root.
if (import.meta.env.DEV) for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-play]')) a.href = import.meta.env.BASE_URL;
