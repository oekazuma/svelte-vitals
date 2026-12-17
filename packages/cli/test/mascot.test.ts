import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  mascotStateFor,
  mascotFitsWidth,
  renderMascotIdleFrame,
  renderMascotAnticipating,
  renderMascotReaction,
  renderConfettiFrame,
  startMascotSpinner
} from '../src/mascot.js';
import { fakeStream } from './helpers/fake-stream.js';

describe('mascotStateFor', () => {
  it('is ecstatic at exactly 100, happy from 90 up to (not including) 100, content below 90', () => {
    expect(mascotStateFor(100)).toBe('ecstatic');
    expect(mascotStateFor(99)).toBe('happy');
    expect(mascotStateFor(90)).toBe('happy');
    expect(mascotStateFor(89)).toBe('content');
    expect(mascotStateFor(0)).toBe('content');
  });
});

describe('mascotFitsWidth', () => {
  it('fits at 80 columns (the default) and anything at or above 20', () => {
    expect(mascotFitsWidth(80)).toBe(true);
    expect(mascotFitsWidth(20)).toBe(true);
  });
  it('does not fit below 20 columns', () => {
    expect(mascotFitsWidth(19)).toBe(false);
    expect(mascotFitsWidth(1)).toBe(false);
  });
  it('treats an unknown width (undefined columns) as fitting (defaults to 80)', () => {
    expect(mascotFitsWidth(undefined)).toBe(true);
  });
});

describe('mascot rendering', () => {
  it('renders 4-line frames (a rounded-rectangle face, 12 columns wide) for idle, anticipating, and every reaction state', () => {
    expect(renderMascotIdleFrame(0).split('\n')).toHaveLength(4);
    expect(renderMascotAnticipating().split('\n')).toHaveLength(4);
    for (const state of ['ecstatic', 'happy', 'content'] as const) {
      expect(renderMascotReaction(state).split('\n')).toHaveLength(4);
    }
  });
  it('the idle frame alternates an open-eyed and a blinking face', () => {
    const open = renderMascotIdleFrame(0);
    const blink = renderMascotIdleFrame(4); // index 4 is a blink in the 24-tick cycle
    expect(open).not.toBe(blink);
  });
  it('every frame uses a single fixed color, never a second accent color', () => {
    // Unlike the earlier pixel-art fox design (which had a separate blush accent
    // color for happy/ecstatic), this minimal design has exactly one color: every
    // rendered frame should contain exactly one distinct truecolor foreground code.
    for (const block of [
      renderMascotIdleFrame(0),
      renderMascotIdleFrame(4),
      renderMascotIdleFrame(12),
      renderMascotIdleFrame(23),
      renderMascotAnticipating(),
      renderMascotReaction('content'),
      renderMascotReaction('happy'),
      renderMascotReaction('ecstatic')
    ]) {
      // oxlint-disable-next-line no-control-regex -- \x1b matches the ANSI escape prefix, intentional
      const colorCodes = block.match(/\x1b\[38;2;\d+;\d+;\d+m/g) ?? [];
      expect(new Set(colorCodes)).toEqual(new Set(['\x1b[38;2;255;62;0m']));
    }
  });
  it('confetti wraps the given mascot block with a particle row above and below', () => {
    const mascotBlock = renderMascotReaction('ecstatic');
    const frame = renderConfettiFrame(0, mascotBlock);
    const lines = frame.split('\n');
    expect(lines).toHaveLength(6); // 1 confetti row + 4 mascot lines + 1 confetti row
    expect(lines[0]).not.toBe(''); // top confetti row has content
    expect(lines[lines.length - 1]).not.toBe('');
  });
});

describe('startMascotSpinner', () => {
  it('writes nothing when disabled and returns a working stop()', () => {
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: false, stream });
    spin.stop();
    expect(writes).toEqual([]);
  });
  it('writes a frame immediately when enabled, containing the status text', () => {
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream });
    expect(writes.length).toBeGreaterThan(0);
    expect(writes[0]).toContain('Analyzing…');
    spin.stop();
  });
  it('clears the block on stop (no leftover mascot art)', () => {
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream });
    spin.stop();
    const last = writes[writes.length - 1]!;
    expect(last).not.toContain('Analyzing…');
  });
  it('mascot: false renders a plain one-line spinner with the status text', () => {
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream, mascot: false });
    expect(writes.length).toBeGreaterThan(0);
    expect(writes[0]).toContain('Analyzing…');
    expect(writes[0]).not.toContain('\n\n'); // no mascot block, single line
    spin.stop();
  });
});

const fg = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;
const ORANGE = fg(255, 62, 0);
const RESET = '\x1b[0m';
const face = (lines: string[]) => lines.map((l) => `${ORANGE}${l}${RESET}`).join('\n');
const TOP = '╭──────────╮';
const BOTTOM = '╰──────────╯';
const erase = (rows: number) => `\x1b[2K${'\x1b[1A\x1b[2K'.repeat(rows)}\x1b[G`;

describe('mascot faces', () => {
  it('draws each pose exactly, one orange-wrapped line per row', () => {
    expect(renderMascotAnticipating()).toBe(face([TOP, '│  ●    ●  │', '│    ──    │', BOTTOM]));
    expect(renderMascotReaction('content')).toBe(face([TOP, '│  ●    ●  │', '│    ◡◡    │', BOTTOM]));
    expect(renderMascotReaction('happy')).toBe(face([TOP, '│  ●    ●  │', '│   ╰──╯   │', BOTTOM]));
    expect(renderMascotReaction('ecstatic')).toBe(face([TOP, '│  ^    ^  │', '│   ╰──╯   │', BOTTOM]));
  });

  it('idles open-eyed, blinks on tick 4, winks with both eyes on tick 12 and with one on tick 23', () => {
    expect(renderMascotIdleFrame(0)).toBe(face([TOP, '│  ●    ●  │', '│    ──    │', BOTTOM]));
    expect(renderMascotIdleFrame(4)).toBe(face([TOP, '│  ─    ─  │', '│    ──    │', BOTTOM]));
    expect(renderMascotIdleFrame(12)).toBe(face([TOP, '│  >    <  │', '│    ──    │', BOTTOM]));
    expect(renderMascotIdleFrame(23)).toBe(face([TOP, '│  ●    <  │', '│    ──    │', BOTTOM]));
  });

  it('repeats the idle cycle every 24 ticks', () => {
    expect(renderMascotIdleFrame(24 + 4)).toBe(renderMascotIdleFrame(4));
    expect(renderMascotIdleFrame(48 + 23)).toBe(renderMascotIdleFrame(23));
  });
});

describe('renderConfettiFrame', () => {
  const pink = fg(255, 145, 175);
  const gold = fg(255, 214, 0);
  const white = fg(255, 255, 255);
  const p = (color: string, glyph: string) => `${color}${glyph}${RESET}`;

  it('places a coloured glyph on every fifth column of a 24-column row, offset by the frame', () => {
    const block = renderMascotReaction('ecstatic');
    const row0 = [p(ORANGE, '*'), p(pink, '.'), p(gold, '·'), p(white, '+'), p(ORANGE, '*')]
      .map((cell, i) => (i === 0 ? cell : `    ${cell}`))
      .join('')
      .concat('   ');
    const row2 = `   ${p(pink, '.')}    ${p(gold, '·')}    ${p(white, '+')}    ${p(ORANGE, '*')}    ${p(pink, '.')}`;
    expect(renderConfettiFrame(0, block)).toBe([row0, block, row2].join('\n'));
  });

  it('shifts the pattern with the offset and stays inside 24 columns', () => {
    const rows = renderConfettiFrame(1, 'x').split('\n');
    // columns 4, 9, 14, 19 carry glyphs; column 24 would be outside the row
    expect(rows[0]).toBe(`    ${p(pink, '.')}    ${p(gold, '·')}    ${p(white, '+')}    ${p(ORANGE, '*')}    `);
    // offset 3: columns 2, 7, 12, 17, 22
    expect(rows[2]).toBe(
      `  ${p(pink, '.')}    ${p(gold, '·')}    ${p(white, '+')}    ${p(ORANGE, '*')}    ${p(pink, '.')} `
    );
  });
});

describe('startMascotSpinner animation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the mascot by default and swaps in the blink frame after 640ms', () => {
    vi.useFakeTimers();
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream });
    expect(writes).toEqual([`${renderMascotIdleFrame(0)}\nAnalyzing…\n`]);

    vi.advanceTimersByTime(639);
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(writes).toEqual([
      `${renderMascotIdleFrame(0)}\nAnalyzing…\n`,
      `${erase(5)}${renderMascotIdleFrame(4)}\nAnalyzing…\n`
    ]);
    spin.stop();
  });

  it('cycles the plain braille spinner every 80ms and wraps after ten frames', () => {
    vi.useFakeTimers();
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream, mascot: false });
    vi.advanceTimersByTime(79);
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(80 * 10 - 79);
    const glyphs = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏', '⠋'];
    expect(writes).toEqual(glyphs.map((g, i) => `${i === 0 ? '' : erase(1)}${g} Analyzing…\n`));
    spin.stop();
  });

  it('stops animating once stopped and erases its frame', () => {
    vi.useFakeTimers();
    const { writes, stream } = fakeStream();
    const spin = startMascotSpinner('Analyzing…', { enabled: true, stream, mascot: false });
    spin.stop();
    expect(writes).toEqual(['⠋ Analyzing…\n', erase(1)]);
    vi.advanceTimersByTime(1000);
    expect(writes).toHaveLength(2);
  });

  it('does not keep the process alive for its timer', () => {
    const unref = vi.fn();
    vi.spyOn(globalThis, 'setInterval').mockReturnValue({ unref } as never);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
    startMascotSpinner('Analyzing…', { enabled: true, stream: fakeStream().stream }).stop();
    expect(unref).toHaveBeenCalledOnce();
  });

  it('tolerates a timer handle without unref', () => {
    vi.spyOn(globalThis, 'setInterval').mockReturnValue(7 as never);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
    expect(() => startMascotSpinner('Analyzing…', { enabled: true, stream: fakeStream().stream }).stop()).not.toThrow();
  });
});
