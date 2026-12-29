/**
 * What a video is called: by what was played in it. "Jingle Bells on guitar", "Guitar and harp duet". Pure (tested in
 * tests/unit/recordVideo.test.ts).
 */

/** Fewer notes of a song than this were a try, not the song. */
const SONG_NOTES = 4;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Counts the notes of one recording, by song and instrument (their names as shown in the app). */
export class PlayedNotes {
  private readonly songs = new Map<string, Map<string, number>>();
  private readonly all = new Map<string, number>();

  add(instrument: string, song: string | null): void {
    count(this.all, instrument);
    if (!song) return;
    let notes = this.songs.get(song);
    if (!notes) this.songs.set(song, (notes = new Map()));
    count(notes, instrument);
  }

  /** Null when nothing was played. */
  title(): string | null {
    const song = [...this.songs].map(([name, notes]) => ({ name, notes, total: [...notes.values()].reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total)[0];
    if (song && song.total >= SONG_NOTES) return `${song.name} on ${listed(mostFirst(song.notes))}`;
    const names = mostFirst(this.all);
    if (names.length === 0) return null;
    if (names.length > 3) return 'Full band jam';
    const text = listed(names);
    return `${text[0]!.toUpperCase()}${text.slice(1)} ${['solo', 'duet', 'trio'][names.length - 1]!}`;
  }
}

function count(m: Map<string, number>, key: string): void {
  m.set(key, (m.get(key) ?? 0) + 1);
}
const mostFirst = (m: ReadonlyMap<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([name]) => name.toLowerCase());
const listed = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : names[0]!);

/** "Jingle Bells on guitar - Taut, 29 Dec 2026.mp4": only characters every phone and computer takes in a name. */
export function videoFileName(title: string | null, when: Date, extension: string): string {
  const safe = (title ?? 'My video').replace(/[^\p{L}\p{N} ,'-]/gu, '').trim();
  return `${safe} - Taut, ${when.getDate()} ${MONTHS[when.getMonth()]!} ${when.getFullYear()}.${extension}`;
}
