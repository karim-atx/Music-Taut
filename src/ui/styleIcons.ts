/** Small line icons for the seven playing styles: each shows how the string looks and sounds. */
import type { StyleId } from '../model/styles';

const PATHS: Record<StyleId, string> = {
  single: '<path d="M3 12H21"/>',
  harmonic: '<path d="M2 12Q7 3 12 12T22 12"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  arpeggio: '<path d="M3 18H9M9 12H15M15 6H21"/>',
  tremolo: '<path d="M2 12L5 7L8 17L11 7L14 17L17 7L20 17L22 12"/>',
  double: '<path d="M3 9H21M3 15H21"/>',
  chord: '<path d="M3 12L21 5M3 12H21M3 12L21 19"/>',
  drone: '<path d="M5 12H19" stroke-width="5"/><path d="M4 5Q12 2 20 5M4 19Q12 22 20 19"/>',
};

export function styleIcon(id: StyleId): string {
  return `<svg class="line-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[id]}</svg>`;
}
