/**
 * The gmeet speaker timeline: glow edges → recording-relative intervals on the terminal event.
 * OFFLINE, no browser. Run: npx tsx src/speaker-events.test.ts
 */
import { createSpeakerEventsRecorder, SPEAKER_EVENTS_CAP } from './speaker-events.js';

let failed = 0;
const check = (name: string, cond: boolean, detail = ''): void => {
  console.log(`  ${cond ? '✅' : '❌'} ${name}${cond ? '' : '  — ' + detail}`);
  if (!cond) failed++;
};

const T0 = 1_700_000_000_000;   // recording onstart, epoch ms

// ── 1) edges become intervals relative to the recording start ──
{
  const r = createSpeakerEventsRecorder({ selfName: 'Vexa' });
  r.recordingStarted(T0);
  r.speaking('Alice', false, T0 + 1000);
  r.speaking('Bob', false, T0 + 1500);
  r.speaking('Alice', true, T0 + 3000);
  r.speaking('Alice', false, T0 + 5000);
  r.speaking('Alice', true, T0 + 6000);
  r.speaking('Bob', true, T0 + 7000);
  const got = r.report(T0 + 10_000)?.speaker_events;
  const want = [
    { name: 'Alice', start_ms: 1000, end_ms: 3000 },
    { name: 'Bob', start_ms: 1500, end_ms: 7000 },
    { name: 'Alice', start_ms: 5000, end_ms: 6000 },
  ];
  check('one entry per continuous interval, ms from recording start, sorted by start',
    JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
}

// ── 2) open at teardown → closed at teardown; self excluded; pre-recording speech clamped ──
{
  const r = createSpeakerEventsRecorder({ selfName: 'Vexa' });
  r.speaking('Carol', false, T0 - 2000);   // lit before the recorder started
  r.speaking('Dave', false, T0 - 3000);
  r.speaking('Dave', true, T0 - 1000);     // wholly before the recording: not in it
  r.recordingStarted(T0);
  r.recordingStarted(T0 + 999);            // first call wins
  r.speaking('Vexa', false, T0 + 100);     // the bot itself
  r.speaking('Erin', false, T0 + 4000);    // still speaking at teardown
  r.speaking('Carol', true, T0 + 500);
  const got = r.report(T0 + 9000)?.speaker_events;
  const want = [
    { name: 'Carol', start_ms: 0, end_ms: 500 },
    { name: 'Erin', start_ms: 4000, end_ms: 9000 },
  ];
  check('open interval closed at teardown, bot name excluded, pre-recording clamped/dropped',
    JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
}

// ── 3) no recording ⇒ nothing to align to ⇒ no field; empty meeting ⇒ [] ──
{
  const r = createSpeakerEventsRecorder();
  r.speaking('Alice', false, T0);
  check('no recording start → report() is undefined (field omitted)', r.report(T0 + 1) === undefined);
  const quiet = createSpeakerEventsRecorder();
  quiet.recordingStarted(T0);
  check('recording but nobody lit → empty array', JSON.stringify(quiet.report(T0 + 1)) === '{"speaker_events":[]}');
}

// ── 4) capped, and garbage never throws ──
{
  const r = createSpeakerEventsRecorder({ cap: 3 });
  r.recordingStarted(T0);
  for (let i = 0; i < 10; i++) { r.speaking('A', false, T0 + i * 5000); r.speaking('A', true, T0 + i * 5000 + 5); }
  r.speaking('', false, T0);
  r.speaking('B', false, NaN);
  r.speaking('C', true, T0);               // stop without start
  const got = r.report(T0 + 1000)?.speaker_events ?? [];
  check('capped at the configured count (earliest kept)', got.length === 3 && got[0].start_ms === 0, JSON.stringify(got));
  check('default cap is 5,000', SPEAKER_EVENTS_CAP === 5000);
}

// ── 5) glow flicker: a same-name restart within 1 s of its last end continues that interval ──
{
  const r = createSpeakerEventsRecorder({ cap: 2 });
  r.recordingStarted(T0);
  r.speaking('Alice', false, T0 + 1000);
  r.speaking('Alice', true, T0 + 2000);
  r.speaking('Bob', false, T0 + 2100);     // another name between Alice's flickers
  r.speaking('Alice', false, T0 + 2900);   // 900 ms gap → merged
  r.speaking('Alice', true, T0 + 4000);
  r.speaking('Alice', false, T0 + 5000);   // exactly 1,000 ms → merged
  r.speaking('Alice', true, T0 + 6000);
  r.speaking('Bob', true, T0 + 6500);
  r.speaking('Alice', false, T0 + 7001);   // 1,001 ms → a new interval, but the cap (2) is spent
  const got = r.report(T0 + 9000)?.speaker_events;
  const want = [
    { name: 'Alice', start_ms: 1000, end_ms: 6000 },
    { name: 'Bob', start_ms: 2100, end_ms: 6500 },
  ];
  check('flicker merges into one interval and does not spend the cap; a >1 s gap opens a new one',
    JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
}

// ── 6) guest-chosen names: blank or control/format characters are dropped ──
{
  const r = createSpeakerEventsRecorder();
  r.recordingStarted(T0);
  for (const bad of ['   ', 'Eve\u202Egnp.exe', 'Mal\u200Blory', 'Nul\u0000l', 'Tab\tbed']) {
    r.speaking(bad, false, T0 + 10);
    r.speaking(bad, true, T0 + 20);
  }
  r.speaking('Zoë Ñúñez 李', false, T0 + 30);
  r.speaking('Zoë Ñúñez 李', true, T0 + 40);
  const got = r.report(T0 + 100)?.speaker_events ?? [];
  check('blank / control / format-char names dropped, ordinary unicode kept',
    got.length === 1 && got[0].name === 'Zoë Ñúñez 李', JSON.stringify(got));
}

if (failed) { console.error(`\n❌ speaker-events: ${failed} check(s) FAILED.`); process.exit(1); }
console.log('\n✅ speaker-events: gmeet glow edges become recording-relative {name,start_ms,end_ms} intervals, capped, self-excluded, closed at teardown.');
