/**
 * gmeet speaker timeline wiring: the REAL startCaptureBridge + startRecording against a fake
 * Playwright Page, with stub page bricks. Pins the hops that are all `.catch(() => {})` — the
 * gmeet-speakers onSpeaking → __vexaGmeetSpeaking, and the recording tap's onStarted →
 * __vexaRecordingStarted — so a miswire fails here instead of silently shipping `[]`.
 * Run: npx tsx src/gmeet-speaker-events-wiring.test.ts
 */
import { startCaptureBridge, startRecording } from './capture-bridge.js';
import { createSpeakerEventsRecorder } from './speaker-events.js';
import type { Invocation } from './config.js';
import type { BotPipeline } from './pipeline.js';
import type { BotRecordingSink } from './recording.js';

let failed = 0;
const check = (name: string, cond: boolean, detail = ''): void => {
  console.log(`  ${cond ? '✅' : '❌'} ${name}${cond ? '' : '  — ' + detail}`);
  if (!cond) failed++;
};

// ── Page-context stubs on globalThis (the fake page.evaluate runs in-process) ──
const g = globalThis as unknown as Record<string, any>;
let speakersOpts: { onSpeaking?: (name: string, isEnd: boolean) => void } | undefined;
let tapOpts: { onStarted?: () => void } | undefined;
g.VexaBrowserUtils = {
  createGmeetSpeakers: (o: typeof speakersOpts) => { speakersOpts = o; return { litNames: () => [], destroy() { /* */ } }; },
  createGmeetCapture: () => ({ async start() { /* */ }, stop() { /* */ } }),
  createRecordingTap: (o: typeof tapOpts) => { tapOpts = o; return { async start() { /* */ }, async stop() { /* */ } }; },
};
const page = {
  async exposeFunction(name: string, fn: unknown): Promise<void> { g[name] = fn; },
  async evaluate(fn: (arg: never) => unknown, arg?: unknown): Promise<unknown> { return fn(arg as never); },
} as never;

const pipeline = {
  async start() { /* */ }, async stop() { /* */ },
  feedAudio() { /* */ }, feedMixedAudio() { /* */ }, recordHint() { /* */ },
} as unknown as BotPipeline;
const recording = { chunk() { /* */ }, close() { /* */ } } as unknown as BotRecordingSink;
const inv = { platform: 'google_meet', botName: 'Vexa', connectionId: 'test', nativeMeetingId: 'abc' } as unknown as Invocation;

async function main(): Promise<void> {
  const rec = createSpeakerEventsRecorder({ selfName: inv.botName });
  await startCaptureBridge(page, inv, pipeline, undefined, undefined, undefined, rec);
  await startRecording(page, inv, recording, (t) => rec.recordingStarted(t));

  check('gmeet lane hands createGmeetSpeakers an onSpeaking hook', typeof speakersOpts?.onSpeaking === 'function');
  check('recording tap is given an onStarted hook', typeof tapOpts?.onStarted === 'function');

  tapOpts?.onStarted?.();
  speakersOpts?.onSpeaking?.('Alice', false);
  await new Promise((r) => setTimeout(r, 20));
  speakersOpts?.onSpeaking?.('Alice', true);
  const got = rec.report()?.speaker_events ?? [];
  check('page edges + recording start reach the Node recorder as one interval',
    got.length === 1 && got[0].name === 'Alice' && got[0].start_ms >= 0 && got[0].end_ms >= got[0].start_ms + 15,
    JSON.stringify(got));

  if (failed) { console.error(`\n❌ gmeet-speaker-events-wiring: ${failed} check(s) FAILED.`); process.exit(1); }
  console.log('\n✅ gmeet-speaker-events-wiring: onSpeaking and onStarted cross the page→Node boundary into the timeline.');
}

void main();
