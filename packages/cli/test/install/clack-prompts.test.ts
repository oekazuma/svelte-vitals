import { describe, it, expect, vi, beforeEach } from 'vitest';

const CANCEL = Symbol('cancel');
const m = vi.hoisted(() => ({
  select: vi.fn(),
  confirm: vi.fn(),
  groupMultiselect: vi.fn()
}));
vi.mock('@clack/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@clack/prompts')>();
  return {
    ...actual,
    select: m.select,
    confirm: m.confirm,
    groupMultiselect: m.groupMultiselect,
    isCancel: (v: unknown) => v === CANCEL
  };
});

import { selectAppPrompt, clackPrompts } from '../../src/install/cli.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('selectAppPrompt', () => {
  it('passes the message through, starts on the first app, and returns the chosen one', async () => {
    m.select.mockResolvedValue('apps/api');
    expect(await selectAppPrompt(['apps/web', 'apps/api'], 'pick one')).toBe('apps/api');
    expect(m.select.mock.calls[0]![0]).toMatchObject({ message: 'pick one', initialValue: 'apps/web' });
  });
  it('returns null when cancelled', async () => {
    m.select.mockResolvedValue(CANCEL);
    expect(await selectAppPrompt(['apps/web'], 'pick')).toBeNull();
  });
});

describe('clackPrompts().selectClients', () => {
  const groups = {
    Vite: [{ id: 'vite-plugin', label: 'Plugin', hint: 'gate' }],
    Config: [{ id: 'config-file', label: 'Config', hint: 'scaffold' }]
  } as never;

  it('offers every group with value/label/hint, preselects the defaults, and requires a choice', async () => {
    m.groupMultiselect.mockResolvedValue(['config-file']);
    const res = await clackPrompts().selectClients(groups, ['vite-plugin'] as never);
    expect(res).toEqual(['config-file']);
    expect(m.groupMultiselect.mock.calls[0]![0]).toEqual({
      message: 'Which clients/targets should svelte-vitals be installed for?',
      options: {
        Vite: [{ value: 'vite-plugin', label: 'Plugin', hint: 'gate' }],
        Config: [{ value: 'config-file', label: 'Config', hint: 'scaffold' }]
      },
      initialValues: ['vite-plugin'],
      required: true
    });
  });
  it('returns null when cancelled', async () => {
    m.groupMultiselect.mockResolvedValue(CANCEL);
    expect(await clackPrompts().selectClients(groups, [])).toBeNull();
  });
});

describe('clackPrompts().selectApp', () => {
  it('asks which app the Vite/config targets should go into', async () => {
    m.select.mockResolvedValue('apps/web');
    expect(await clackPrompts().selectApp(['apps/web', 'apps/api'])).toBe('apps/web');
    expect(m.select.mock.calls[0]![0].message).toBe(
      'Multiple SvelteKit apps found — which one should the Vite/config targets go into?'
    );
  });
});

describe('clackPrompts().confirm', () => {
  it('is true when accepted, false when declined, and false when cancelled', async () => {
    m.confirm.mockResolvedValue(true);
    expect(await clackPrompts().confirm('plan')).toBe(true);
    m.confirm.mockResolvedValue(false);
    expect(await clackPrompts().confirm('plan')).toBe(false);
    m.confirm.mockResolvedValue(CANCEL);
    expect(await clackPrompts().confirm('plan')).toBe(false);
  });
});
