// Minimal PCM WAV I/O and signal helpers (MIT, zero dependencies).
// Audio is handled as Float32Array mono samples in -1..1.
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Parse a RIFF/WAVE buffer (PCM 16/24/32-bit int or 32-bit float, any
 * channel count). Channels are averaged to mono.
 * @returns {{ sampleRate: number, channels: number, bits: number, samples: Float32Array, duration: number }}
 */
export function decodeWav(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a RIFF/WAVE file");
  let off = 12;
  let fmt = null;
  let data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    // Streams written before their length is known (size 0 / 0xFFFFFFFF).
    if (id === "data" && (size === 0 || size === 0xffffffff || body + size > buf.length)) size = buf.length - body;
    if (id === "fmt ") {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
      if (fmt.format === 0xfffe && size >= 26) fmt.format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE
    } else if (id === "data") {
      data = buf.subarray(body, body + size);
      break;
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error("WAV has no fmt/data chunk");
  const { channels, bits, format, sampleRate } = fmt;
  const bytes = bits / 8;
  const frames = Math.floor(data.length / (bytes * channels));
  const out = new Float32Array(frames);
  const read =
    format === 3 && bits === 32
      ? (o) => data.readFloatLE(o)
      : bits === 16
        ? (o) => data.readInt16LE(o) / 32768
        : bits === 24
          ? (o) => data.readIntLE(o, 3) / 8388608
          : bits === 32
            ? (o) => data.readInt32LE(o) / 2147483648
            : null;
  if (!read || (format !== 1 && format !== 3)) throw new Error(`unsupported WAV format ${format}/${bits}-bit`);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += read((i * channels + c) * bytes);
    out[i] = s / channels;
  }
  return { sampleRate, channels, bits, samples: out, duration: frames / sampleRate };
}

export const readWav = (file) => decodeWav(readFileSync(file));

/** Encode mono or interleaved Float32 samples as 16-bit PCM WAV. */
export function encodeWav(samples, sampleRate, channels = 1) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

export const writeWav = (file, samples, sampleRate, channels = 1) => writeFileSync(file, encodeWav(samples, sampleRate, channels));

/** Linear-interpolation resample (good enough for speech layout and analysis). */
export function resample(samples, from, to) {
  if (from === to) return samples;
  const n = Math.round((samples.length * to) / from);
  const out = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const f = x - j;
    const a = samples[j] ?? 0;
    const b = samples[j + 1] ?? a;
    out[i] = a + (b - a) * f;
  }
  return out;
}

export const dbfs = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const fromDb = (db) => Math.pow(10, db / 20);

/** RMS per window (default 20 ms), as linear values. */
export function rmsWindows(samples, sampleRate, winSec = 0.02) {
  const win = Math.max(1, Math.round(sampleRate * winSec));
  const n = Math.ceil(samples.length / win);
  const out = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let s = 0;
    const a = w * win;
    const b = Math.min(samples.length, a + win);
    for (let i = a; i < b; i++) s += samples[i] * samples[i];
    out[w] = Math.sqrt(s / Math.max(1, b - a));
  }
  return { rms: out, win: winSec };
}

/**
 * Speech activity from 20 ms RMS windows: the threshold sits relative to the
 * line's own loud level (robust across voices/engines).
 * @returns {{ speechStart: number, speechEnd: number, silences: {start:number,end:number}[], threshold: number, peak: number }}
 *   silences are interior gaps (between speechStart and speechEnd) >= minSilence.
 */
export function analyzeSpeech(samples, sampleRate, { winSec = 0.02, minSilence = 0.12, relDb = -32, floorDb = -55 } = {}) {
  const { rms } = rmsWindows(samples, sampleRate, winSec);
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] || 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const threshold = Math.max(fromDb(floorDb), loud * fromDb(relDb));
  const voiced = Array.from(rms, (v) => v > threshold);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);
  const duration = samples.length / sampleRate;
  if (first < 0) return { speechStart: 0, speechEnd: 0, silences: [], threshold, peak, duration, voiced: false };
  const silences = [];
  let run = -1;
  for (let w = first; w <= last + 1; w++) {
    const quiet = w <= last ? !voiced[w] : false;
    if (quiet && run < 0) run = w;
    if (!quiet && run >= 0) {
      const start = run * winSec;
      const end = w * winSec;
      if (end - start >= minSilence - 1e-9) silences.push({ start: r4(start), end: r4(end) });
      run = -1;
    }
  }
  return { speechStart: r4(first * winSec), speechEnd: r4(Math.min(duration, (last + 1) * winSec)), silences, threshold, peak, duration, voiced: true };
}

const r4 = (x) => Math.round(x * 10000) / 10000;
