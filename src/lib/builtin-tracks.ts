// Original instrumental loops made in code: no audio files, no licences, works offline.
import type { Track } from "@/lib/music";

const RATE = 22050;
const BARS = 24;

interface Song {
  id: string;
  title: string;
  bpm: number;
  chords: number[][]; // MIDI notes, one chord per bar
  pattern: number[]; // arpeggio order, eight notes per bar (-1 = rest)
  drums: number; // 0 none, 1 soft, 2 driving
}

const SONGS: Song[] = [
  { id: "builtin-highway", title: "Highway Sunrise", bpm: 100, drums: 2, pattern: [0, 1, 2, 1, 3, 2, 1, 2], chords: [[60, 64, 67, 72], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]] },
  { id: "builtin-night", title: "Night Drive", bpm: 88, drums: 1, pattern: [0, -1, 2, 1, 3, -1, 2, 1], chords: [[57, 60, 64, 69], [53, 57, 60, 65], [60, 64, 67, 72], [55, 59, 62, 67]] },
  { id: "builtin-rain", title: "Monsoon Road", bpm: 72, drums: 0, pattern: [0, 2, 3, 2, 1, 2, 3, -1], chords: [[62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71], [57, 60, 64, 67]] },
  { id: "builtin-city", title: "City Lights", bpm: 112, drums: 2, pattern: [3, 2, 0, 2, 3, 1, 2, -1], chords: [[52, 55, 59, 64], [60, 64, 67, 72], [55, 59, 62, 67], [62, 66, 69, 74]] },
];

const seconds = (s: Song) => (BARS * 4 * 60) / s.bpm;

export const BUILTIN_TRACKS: Track[] = SONGS.map((s) => ({ id: s.id, title: s.title, artist: "Car Sense Originals", duration: seconds(s), size: 0, addedAt: 0 }));

export const isBuiltin = (id: string) => id.startsWith("builtin-");

const freq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const cache = new Map<string, Blob>();

export function renderTrack(id: string): Blob | undefined {
  const song = SONGS.find((s) => s.id === id);
  if (!song) return undefined;
  const cached = cache.get(id);
  if (cached) return cached;

  const beat = 60 / song.bpm;
  const out = new Float32Array(Math.floor(seconds(song) * RATE));
  const add = (start: number, length: number, fn: (t: number) => number) => {
    const from = Math.floor(start * RATE);
    const n = Math.min(Math.floor(length * RATE), out.length - from);
    for (let i = 0; i < n; i++) out[from + i]! += fn(i / RATE);
  };
  const tone = (start: number, length: number, note: number, volume: number, attack: number, decay: number) => {
    const w = 2 * Math.PI * freq(note);
    add(start, length, (t) => {
      const env = Math.min(1, t / attack) * Math.min(1, (length - t) / 0.05) * Math.exp(-t * decay);
      return (Math.sin(w * t) + 0.25 * Math.sin(2 * w * t)) * env * volume;
    });
  };

  let noise = 1;
  const hiss = () => ((noise = (noise * 16807) % 2147483647) / 2147483647) * 2 - 1;

  for (let bar = 0; bar < BARS; bar++) {
    const start = bar * 4 * beat;
    const chord = song.chords[bar % song.chords.length]!;
    chord.forEach((note) => tone(start, 4 * beat, note, 0.045, 0.4, 0.1)); // pad
    for (let b = 0; b < 4; b += 2) tone(start + b * beat, 2 * beat, chord[0]! - 12, 0.2, 0.02, 0.9); // bass
    if (bar >= 2) {
      song.pattern.forEach((step, i) => {
        if (step >= 0) tone(start + (i * beat) / 2, beat * 0.9, chord[step]! + 12, 0.11, 0.008, 4);
      });
    }
    if (song.drums && bar >= 4 && bar < BARS - 2) {
      for (let b = 0; b < 4; b++) {
        if (b % 2 === 0) add(start + b * beat, 0.18, (t) => Math.sin(2 * Math.PI * (50 * t + 2.2 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 18) * 0.35);
        else if (song.drums === 2) add(start + b * beat, 0.14, (t) => hiss() * Math.exp(-t * 30) * 0.12);
        add(start + (b + 0.5) * beat, 0.05, (t) => hiss() * Math.exp(-t * 90) * 0.06);
      }
    }
  }

  // fade in and out, then write a 16-bit mono WAV
  const fade = RATE * 2;
  const view = new DataView(new ArrayBuffer(44 + out.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + out.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, out.length * 2, true);
  for (let i = 0; i < out.length; i++) {
    const gain = Math.min(1, i / fade, (out.length - i) / fade);
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i]! * gain)) * 32767, true);
  }
  const blob = new Blob([view.buffer], { type: "audio/wav" });
  cache.set(id, blob);
  return blob;
}
