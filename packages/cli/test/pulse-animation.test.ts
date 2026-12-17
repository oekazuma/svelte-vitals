import { describe, it, expect, vi, afterEach } from 'vitest';
import { scoreAnimationEnabled, playScoreAnimation } from '../src/pulse-animation.js';
import { noColorPalette, ansiPalette } from '../src/color.js';
import { renderMascotAnticipating, renderMascotReaction } from '../src/mascot.js';
import { REACTION_MESSAGES } from '../src/speech-bubble.js';
import { fakeStream } from './helpers/fake-stream.js';
import { release, settle, sleeps } from './helpers/controlled-sleep.js';

vi.mock('node:timers/promises', async () => ({
  setTimeout: (await import('./helpers/controlled-sleep.js')).controlledSleep
}));

describe('scoreAnimationEnabled', () => {
  const base = {
    reporter: 'console' as const,
    stdoutIsTTY: true,
    env: {} as NodeJS.ProcessEnv
  };
  it('is on for a console reporter on an interactive stdout', () => {
    expect(scoreAnimationEnabled(base)).toBe(true);
  });
  it('is off when stdout is not a TTY', () => {
    expect(scoreAnimationEnabled({ ...base, stdoutIsTTY: false })).toBe(false);
  });
  it('is off for a non-console reporter', () => {
    expect(scoreAnimationEnabled({ ...base, reporter: 'json' })).toBe(false);
  });
  it('is off with --no-color / NO_COLOR', () => {
    expect(scoreAnimationEnabled({ ...base, noColorFlag: true })).toBe(false);
    expect(scoreAnimationEnabled({ ...base, env: { NO_COLOR: '1' } })).toBe(false);
  });
  it('is off with --no-animation', () => {
    expect(scoreAnimationEnabled({ ...base, noAnimationFlag: true })).toBe(false);
  });
  it('is off in a detected agent env, even when console is requested explicitly', () => {
    expect(scoreAnimationEnabled({ ...base, env: { SVELTE_VITALS_AGENT: '1' } })).toBe(false);
  });
  it('is off in CI, even on an allocated TTY', () => {
    expect(scoreAnimationEnabled({ ...base, env: { CI: 'true' } })).toBe(false);
  });
  it('stays off for a non-console reporter or a non-TTY stdout even when FORCE_COLOR asks for color', () => {
    const env = { FORCE_COLOR: '1' } as NodeJS.ProcessEnv;
    expect(scoreAnimationEnabled({ ...base, env })).toBe(true);
    expect(scoreAnimationEnabled({ ...base, env, reporter: 'json' })).toBe(false);
    expect(scoreAnimationEnabled({ ...base, env, stdoutIsTTY: false })).toBe(false);
  });
});

describe('playScoreAnimation', () => {
  it('writes multiple frames ending on the final score', async () => {
    const { writes, stream } = fakeStream();
    await playScoreAnimation({ score: 82, palette: noColorPalette, stream, frameDelayMs: 0 });
    expect(writes.length).toBeGreaterThan(1);
    expect(writes[writes.length - 1]).toContain('82/100');
  });

  it('colors the final Health score using scoreColor thresholds', async () => {
    const { writes, stream } = fakeStream();
    await playScoreAnimation({ score: 95, palette: ansiPalette, stream, frameDelayMs: 0 });
    expect(writes[writes.length - 1]).toContain(ansiPalette.green('95/100')); // green, score >= 90
  });

  it('shows the mascot reaction matching the final state on the last frame', async () => {
    const { writes, stream } = fakeStream();
    await playScoreAnimation({ score: 95, palette: ansiPalette, stream, frameDelayMs: 0 }); // happy
    const allWrites = writes.join('');
    // withSpeechBubble appends the bubble to each row, so every face row survives verbatim.
    for (const row of renderMascotReaction('happy').split('\n')) expect(allWrites).toContain(row);
  });

  it('plays a confetti bonus after a perfect 100, but not for any other score', async () => {
    const perfect = fakeStream();
    await playScoreAnimation({
      score: 100,
      palette: ansiPalette,
      stream: perfect.stream,
      frameDelayMs: 0
    });
    // Confetti frames add particle rows around the mascot; look for the deterministic
    // particle glyph set that only confetti frames introduce.
    expect(perfect.writes.some((w) => w.includes('*') || w.includes('·'))).toBe(true);

    const high = fakeStream();
    await playScoreAnimation({
      score: 99,
      palette: ansiPalette,
      stream: high.stream,
      frameDelayMs: 0
    });
    expect(high.writes.some((w) => w.includes('*') || w.includes('·'))).toBe(false);
  });

  it('omits the mascot entirely on a narrow terminal, still completing the wave/score reveal', async () => {
    const { writes, stream } = fakeStream({ columns: 19 }); // below MIN_MASCOT_COLUMNS — mascot omitted
    await playScoreAnimation({ score: 82, palette: noColorPalette, stream, frameDelayMs: 0 });
    expect(writes[writes.length - 1]).toContain('82/100');
    expect(writes.join('')).not.toContain('╭'); // no mascot face art anywhere (the wave's own color isn't a reliable signal — it's colored too now)
  });

  it('colors the pulse wave dim orange while counting', async () => {
    const { writes, stream } = fakeStream({ columns: 19 }); // below MIN_MASCOT_COLUMNS — isolates the wave's own color from the mascot's
    await playScoreAnimation({ score: 82, palette: ansiPalette, stream, frameDelayMs: 0 });
    const allWrites = writes.join('');
    expect(allWrites).toContain('\x1b[38;2;153;37;0m'); // dim orange, seen during at least one counting frame
  });

  it('shows no wave line once the score settles, including during the confetti bonus', async () => {
    const { writes, stream } = fakeStream();
    // No columns override: defaults to a width wide enough for mascotFitsWidth to pass
    // (unlike the narrow-terminal tests above), so score: 100 actually reaches the
    // confetti loop — `showMascot && state === 'ecstatic'` — instead of being skipped.
    await playScoreAnimation({ score: 100, palette: ansiPalette, stream, frameDelayMs: 0 });
    const allWrites = writes.join('');
    // Confirm the confetti loop actually ran before trusting the "no wave" assertion below —
    // otherwise a future regression in the showMascot/state==='ecstatic' gate could silently
    // stop exercising the confetti loop and this test would keep passing for the wrong reason.
    expect(allWrites).toMatch(/[*·+]/); // confetti-only glyphs (CONFETTI_CHARS, mascot.ts)
    const last = writes[writes.length - 1]!;
    expect(last).toContain('100/100');
    // '╱'/'╲' only ever appear in WAVE_FRAMES — unlike a bare '─' (also used by the
    // mascot's own box border), their absence unambiguously means no wave line.
    expect(last).not.toMatch(/[╱╲]/);
    // The settled frame of the count-up loop itself, before any confetti frame.
    expect(writes.find((w) => w.includes('100/100'))).not.toMatch(/[╱╲]/);
  });

  it('shows a reaction speech bubble matching the final state, on a wide enough terminal', async () => {
    const { writes, stream } = fakeStream();
    await playScoreAnimation({ score: 95, palette: ansiPalette, stream, frameDelayMs: 0 }); // happy
    const allWrites = writes.join('');
    expect(REACTION_MESSAGES.happy.some((m) => allWrites.includes(m))).toBe(true);
  });

  it('omits the speech bubble (but keeps the mascot) when the terminal fits the mascot but not the bubble', async () => {
    const { writes, stream } = fakeStream({ columns: 45 }); // >= 20 (mascot) but < 55 (bubble)
    await playScoreAnimation({ score: 95, palette: ansiPalette, stream, frameDelayMs: 0 });
    const allWrites = writes.join('');
    expect(allWrites).toContain('\x1b[38;2;255;62;0m'); // mascot still present
    for (const pool of Object.values(REACTION_MESSAGES)) {
      for (const m of pool) expect(allWrites).not.toContain(m);
    }
  });
});

const erase = (rows: number) => `\x1b[2K${'\x1b[1A\x1b[2K'.repeat(rows)}\x1b[G`;

describe('playScoreAnimation frames', () => {
  it('counts the score up under a dim orange wave and settles on a bare Health line', async () => {
    const { writes, stream } = fakeStream({ columns: 19 }); // too narrow for the mascot; the 24-column wave wraps to 2 rows
    await playScoreAnimation({ score: 82, palette: ansiPalette, stream, frameDelayMs: 0 });

    const wave = (art: string, score: number) =>
      `\x1b[38;2;153;37;0m${art}\x1b[0m\nHealth: ${ansiPalette.dim(`${score}/100`)}\n`;
    expect(writes).toEqual([
      wave('────────────╱╲──────────', 0),
      erase(3) + wave('──────────╱╲──╱╲────────', 16),
      erase(3) + wave('────────╱╲──────╱╲──────', 33),
      erase(3) + wave('──────╱╲──────────╲─────', 49),
      erase(3) + wave('────╱──────────────╲────', 66),
      `${erase(3)}Health: ${ansiPalette.yellow('82/100')}\n`
    ]);
  });

  it('stacks the neutral mascot above the count-up and swaps in the reaction pose on the final frame', async () => {
    const { writes, stream } = fakeStream({ columns: 45 }); // fits the mascot but not the speech bubble
    await playScoreAnimation({ score: 82, palette: noColorPalette, stream, frameDelayMs: 0 });

    const waves = [
      '────────────╱╲──────────',
      '──────────╱╲──╱╲────────',
      '────────╱╲──────╱╲──────',
      '──────╱╲──────────╲─────',
      '────╱──────────────╲────'
    ];
    const scores = [0, 16, 33, 49, 66];
    const counting = waves.map(
      (art, i) => `${renderMascotAnticipating()}\n\x1b[38;2;153;37;0m${art}\x1b[0m\nHealth: ${scores[i]}/100\n`
    );
    expect(writes).toEqual([
      counting[0],
      ...counting.slice(1).map((frame) => erase(6) + frame),
      `${erase(6)}${renderMascotReaction('content')}\nHealth: 82/100\n`
    ]);
  });

  it('finishes with a perfect score as 6 count frames plus 4 confetti frames', async () => {
    const { writes, stream } = fakeStream();
    await playScoreAnimation({ score: 100, palette: ansiPalette, stream, frameDelayMs: 0 });
    expect(writes).toHaveLength(10);
  });

  it('restores the cursor after the animation on a TTY', async () => {
    const { writes, stream } = fakeStream({ isTTY: true });
    await playScoreAnimation({ score: 82, palette: ansiPalette, stream, frameDelayMs: 0 });
    expect(writes[0]).toBe('\x1b[?25l');
    expect(writes.at(-1)).toBe('\x1b[?25h');
  });

  describe('real pacing', () => {
    afterEach(() => {
      sleeps.controlled = false;
      sleeps.pending.length = 0;
    });

    it('waits 200ms after each of five count frames, then holds 500ms before finishing', async () => {
      sleeps.controlled = true;
      const { writes, stream } = fakeStream({ columns: 19 });
      let done = false;
      const played = playScoreAnimation({ score: 82, palette: noColorPalette, stream }).then(() => {
        done = true;
      });

      expect(await settle()).toEqual([200]);
      expect(writes).toHaveLength(1);
      for (let frame = 2; frame <= 5; frame++) {
        expect(await release()).toEqual([200]);
        expect(writes).toHaveLength(frame);
      }
      expect(await release()).toEqual([500]);
      expect(writes).toHaveLength(6);
      expect(done).toBe(false);
      expect(await release()).toEqual([]);
      await played;
      expect(done).toBe(true);
    });

    it('waits 220ms between confetti frames and not after the last one', async () => {
      sleeps.controlled = true;
      const { writes, stream } = fakeStream();
      let done = false;
      const played = playScoreAnimation({ score: 100, palette: noColorPalette, stream }).then(() => {
        done = true;
      });

      await settle();
      for (let i = 0; i < 5; i++) await release(); // five count-frame sleeps
      expect(await settle()).toEqual([500]);
      expect(writes).toHaveLength(6);
      for (let frame = 7; frame <= 9; frame++) {
        const waiting = await release();
        expect(waiting).toEqual([220]);
        expect(writes).toHaveLength(frame);
      }
      expect(await release()).toEqual([]);
      expect(writes).toHaveLength(10);
      await played;
      expect(done).toBe(true);
    });
  });
});
