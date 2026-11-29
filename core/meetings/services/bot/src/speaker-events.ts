/**
 * The Google Meet speaker timeline — WHO Meet showed as speaking and WHEN, carried out on the
 * terminal lifecycle.v1 event as `speaker_events` (persisted at `meeting.data.speaker_events`).
 *
 * The gmeet lane already reads the speaking glow (gmeet-speakers `onSpeaking` edges) but only uses
 * it to name audio chunks for live transcription, which a recording-only deployment
 * (`transcribeEnabled=false`) throws away. This keeps the raw edges as intervals so a consumer that
 * diarizes the recording afterwards can name its clusters by time overlap.
 *
 * Time base: ms from the recording's MediaRecorder `onstart` (≈ the recording's first sample),
 * both clocks read page-side with Date.now(). No recording start ⇒ no timeline (nothing to align to).
 */

export interface SpeakerInterval {
  name: string;
  start_ms: number;
  end_ms: number;
}

export interface SpeakerEventsRecorder {
  /** One gmeet-speakers edge: isEnd=false started speaking, isEnd=true stopped. Never throws. */
  speaking(name: string, isEnd: boolean, tMs: number): void;
  /** The recording's MediaRecorder started at tMs (epoch ms). First call wins. */
  recordingStarted(tMs: number): void;
  /** The lifecycle.v1 fragment for the terminal event, or undefined when there is no recording to
   *  align to. Intervals still open are closed at `nowMs` (teardown time). */
  report(nowMs?: number): { speaker_events: SpeakerInterval[] } | undefined;
}

// shortcut: hard cap of 5,000 intervals, later ones dropped (keeps the callback bounded); raise it if
// real meetings still hit it after the flicker merge below.
export const SPEAKER_EVENTS_CAP = 5000;
/** A same-name restart within this gap of that name's last end continues the previous interval:
 *  Meet's glow flickers between words, and without the merge the cap is spent in minutes. */
export const SPEAKER_MERGE_GAP_MS = 1000;
// Display names are chosen by guests: control/format characters (bidi overrides, zero-width, NUL)
// never reach the stored timeline.
const UNSAFE_NAME = /[\p{Cc}\p{Cf}]/u;

export function createSpeakerEventsRecorder(opts: { selfName?: string; cap?: number } = {}): SpeakerEventsRecorder {
  const cap = opts.cap ?? SPEAKER_EVENTS_CAP;
  // Every interval in arrival order; `end` is undefined while the name is still lit.
  const intervals: { name: string; start: number; end?: number }[] = [];
  const last = new Map<string, { name: string; start: number; end?: number }>();   // name → its latest interval
  let anchor: number | undefined;

  return {
    speaking(name, isEnd, tMs) {
      try {
        if (typeof name !== 'string' || !name.trim() || UNSAFE_NAME.test(name)) return;
        if (name === opts.selfName || !Number.isFinite(tMs)) return;
        const prev = last.get(name);
        if (!isEnd) {
          if (prev && prev.end === undefined) return;                                   // already lit
          if (prev && tMs - (prev.end as number) <= SPEAKER_MERGE_GAP_MS) { prev.end = undefined; return; }
          if (intervals.length >= cap) return;
          const next = { name, start: tMs };
          intervals.push(next);
          last.set(name, next);
        } else if (prev && prev.end === undefined) {
          prev.end = Math.max(prev.start, tMs);
        }
      } catch { /* a timeline must never disturb the meeting */ }
    },
    recordingStarted(tMs) {
      if (anchor === undefined && Number.isFinite(tMs)) anchor = tMs;
    },
    report(nowMs = Date.now()) {
      if (anchor === undefined) return undefined;
      const a = anchor;
      const speaker_events = intervals
        .map((i) => ({ name: i.name, start: i.start, end: i.end ?? Math.max(i.start, nowMs) }))
        .filter((i) => i.end > a)                       // ended before the recording began: not in it
        .map((i) => ({ name: i.name, start_ms: Math.max(0, i.start - a), end_ms: i.end - a }))
        .sort((x, y) => x.start_ms - y.start_ms);
      return { speaker_events };
    },
  };
}
