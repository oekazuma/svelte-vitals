import { describe, it, expect, vi, afterEach } from 'vitest';
import { terminalSafe } from '@svelte-vitals/core/internal';
import { createFrameWriter } from '../src/frame-writer.js';
import { playScoreAnimation } from '../src/pulse-animation.js';
import { GREETING_MESSAGES, REACTION_MESSAGES, playMascotGreeting } from '../src/speech-bubble.js';
import { renderMascotIdleFrame, startMascotSpinner } from '../src/mascot.js';
import { ansiPalette } from '../src/color.js';
import { fakeStream } from './helpers/fake-stream.js';

const erase = (rows: number) => `\x1b[2K${'\x1b[1A\x1b[2K'.repeat(rows)}\x1b[G`;

describe('createFrameWriter', () => {
  it('erases as many rows as the previous frame occupied, wrapped lines included', () => {
    const { writes, stream } = fakeStream({ columns: 19 });
    const render = createFrameWriter(stream);
    const wave = `${'─'.repeat(24)}\nHealth: 10/100`; // 24 columns wrap to 2 rows at 19, plus 1
    const settled = 'Health: 10/100';

    render(wave);
    render(settled);
    render.clear();
    render.clear();

    expect(writes).toEqual([`${wave}\n`, `${erase(3)}${settled}\n`, erase(1)]);
  });

  it('skips a frame identical to the last one unless the width changed', () => {
    const { writes, stream } = fakeStream({ columns: 19 });
    const render = createFrameWriter(stream);
    const wave = `${'─'.repeat(24)}\nHealth: 10/100`;

    render(wave);
    render(wave);
    stream.columns = 80;
    render(wave);
    render.clear();
    render(wave);

    expect(writes).toEqual([`${wave}\n`, `${erase(3)}${wave}\n`, erase(2), `${wave}\n`]);
  });

  it.each(['clear', 'done'] as const)('draws any first frame after %s(), an empty one too', (end) => {
    const { writes, stream } = fakeStream();
    const render = createFrameWriter(stream);

    render('a');
    render[end]();
    writes.length = 0;
    render('');

    expect(writes).toEqual(['\n']);
  });

  it('ignores ANSI sequences when measuring a line', () => {
    const { writes, stream } = fakeStream({ columns: 10 });
    const render = createFrameWriter(stream);

    render(`\x1b[38;2;255;62;0m${'x'.repeat(10)}\x1b[0m`);
    render.clear();

    expect(writes[1]).toBe(erase(1));
  });

  it('drops leading lines when the frame would not fit the terminal height', () => {
    const { writes, stream } = fakeStream({ rows: 4 });
    const render = createFrameWriter(stream);

    render('one\ntwo\nthree\nfour\nfive');
    render.clear();

    expect(writes).toEqual(['three\nfour\nfive\n', erase(3)]);
  });

  it('draws nothing when even the last line overflows the viewport, and repaints once it fits', () => {
    const { writes, stream } = fakeStream({ columns: 10, rows: 2 });
    const render = createFrameWriter(stream);

    render('Health: 82/100'); // 14 code points: 2 rows at 10 columns, 1 row available
    stream.rows = 5;
    render('Health: 82/100');

    expect(writes).toEqual(['Health: 82/100\n']);
  });

  it('erases the previous frame when the next one cannot fit the viewport', async () => {
    const { writes, stream } = fakeStream({ columns: 10, rows: 5 });
    const render = createFrameWriter(stream);

    render('Health: 82/100');
    stream.rows = 2;
    render('Health: 82/100');
    stream.rows = 5;
    render('Health: 82/100');

    expect(writes).toEqual(['Health: 82/100\n', erase(2), 'Health: 82/100\n']);
  });

  it('hides the cursor and brackets each TTY write in synchronized output until done()', () => {
    const { writes, stream } = fakeStream({ isTTY: true });
    const render = createFrameWriter(stream);

    render('a');
    render.done();

    expect(writes).toEqual(['\x1b[?25l', '\x1b[?2026ha\n\x1b[?2026l', '\x1b[?25h']);
  });

  it('forgets the frame on done() without erasing it', () => {
    const { writes, stream } = fakeStream();
    const render = createFrameWriter(stream);

    render('a');
    render.done();
    render('b');

    expect(writes).toEqual(['a\n', 'b\n']);
  });

  // The row count assumes every glyph is 1 column wide, so the frames may only use the glyph
  // families listed here; anything new (CJK, emoji, fullwidth) needs a width decision first.
  it('every authored frame and message is 1-column glyphs only', async () => {
    vi.useFakeTimers();
    const { writes, stream } = fakeStream();
    try {
      for (const score of [82, 95, 100]) {
        await playScoreAnimation({ score, palette: ansiPalette, stream, frameDelayMs: 0 });
      }
      await playMascotGreeting({ enabled: true, stream, holdMs: 0 });
      const plain = startMascotSpinner('Analyzing…', { enabled: true, stream, mascot: false });
      vi.advanceTimersByTime(80 * 10);
      plain.stop();
    } finally {
      vi.useRealTimers();
    }
    for (let i = 0; i < 24; i++) writes.push(renderMascotIdleFrame(i));
    const text = terminalSafe([...writes, ...GREETING_MESSAGES, ...Object.values(REACTION_MESSAGES).flat()].join('\n'));

    expect(text).toMatch(/^[\x20-\x7e\n·…─-╿●◡⠀-⣿]*$/u);
  });
});

describe('createFrameWriter process hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The hook state is module-level, so each case loads a fresh copy of the module.
  async function fresh() {
    vi.resetModules();
    const registered: Array<[string, () => void]> = [];
    vi.spyOn(process, 'once').mockImplementation(((event: string, fn: () => void) => {
      registered.push([event, fn]);
      return process;
    }) as never);
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    const { createFrameWriter: create } = await import('../src/frame-writer.js');
    return { create, registered, kill };
  }

  it('registers one exit hook and one hook per terminating signal, once for the process', async () => {
    const { create, registered } = await fresh();
    const { stream } = fakeStream({ isTTY: true });
    const render = create(stream);

    render('a');
    render.done();
    render('b');
    render.done();

    expect(registered.map(([event]) => event).sort()).toEqual(['SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGTERM', 'exit']);
  });

  it('registers nothing for a stream that is not a TTY', async () => {
    const { create, registered } = await fresh();
    create(fakeStream().stream)('a');
    expect(registered).toEqual([]);
  });

  it('restores the cursor on process exit', async () => {
    const { create, registered } = await fresh();
    const { writes, stream } = fakeStream({ isTTY: true });
    create(stream)('a');

    registered.find(([event]) => event === 'exit')![1]();

    expect(writes.at(-1)).toBe('\x1b[?25h');
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGQUIT', 'SIGHUP'])(
    'restores the cursor and re-raises %s when nothing else handles it',
    async (signal) => {
      const { create, registered, kill } = await fresh();
      const { writes, stream } = fakeStream({ isTTY: true });
      create(stream)('a');
      vi.spyOn(process, 'listenerCount').mockReturnValue(0);

      registered.find(([event]) => event === signal)![1]();

      expect(writes.at(-1)).toBe('\x1b[?25h');
      expect(kill).toHaveBeenCalledExactlyOnceWith(process.pid, signal);
    }
  );

  it('restores the cursor but leaves the signal to another handler when one exists', async () => {
    const { create, registered, kill } = await fresh();
    const { writes, stream } = fakeStream({ isTTY: true });
    create(stream)('a');
    vi.spyOn(process, 'listenerCount').mockReturnValue(1);

    registered.find(([event]) => event === 'SIGINT')![1]();

    expect(writes.at(-1)).toBe('\x1b[?25h');
    expect(kill).not.toHaveBeenCalled();
  });
});
