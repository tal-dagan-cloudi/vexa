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

// shortcut: hard cap of 5,000 intervals, later ones dropped (keeps the callback bounded); raise it or
// merge glow flicker into longer turns if real meetings start hitting it.
export const SPEAKER_EVENTS_CAP = 5000;

export function createSpeakerEventsRecorder(opts: { selfName?: string; cap?: number } = {}): SpeakerEventsRecorder {
  const cap = opts.cap ?? SPEAKER_EVENTS_CAP;
  const closed: { name: string; start: number; end: number }[] = [];
  const open = new Map<string, number>();   // name → epoch start
  let anchor: number | undefined;

  const room = (): boolean => closed.length + open.size < cap;

  return {
    speaking(name, isEnd, tMs) {
      try {
        if (!name || name === opts.selfName || !Number.isFinite(tMs)) return;
        const start = open.get(name);
        if (!isEnd) {
          if (start === undefined && room()) open.set(name, tMs);
        } else if (start !== undefined) {
          open.delete(name);
          closed.push({ name, start, end: Math.max(start, tMs) });
        }
      } catch { /* a timeline must never disturb the meeting */ }
    },
    recordingStarted(tMs) {
      if (anchor === undefined && Number.isFinite(tMs)) anchor = tMs;
    },
    report(nowMs = Date.now()) {
      if (anchor === undefined) return undefined;
      const a = anchor;
      const all = [...closed, ...[...open].map(([name, start]) => ({ name, start, end: Math.max(start, nowMs) }))];
      const speaker_events = all
        .filter((i) => i.end > a)                       // ended before the recording began: not in it
        .map((i) => ({ name: i.name, start_ms: Math.max(0, i.start - a), end_ms: i.end - a }))
        .sort((x, y) => x.start_ms - y.start_ms);
      return { speaker_events };
    },
  };
}
