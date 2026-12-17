import { describe, it, expect } from 'vitest';
import { INSTALL_TARGETS, targetById } from '../../src/install/targets.js';

describe('install targets', () => {
  it('the SKILL.md targets stay retired — skills are distributed via `npx skills add`, not the installer', () => {
    expect(targetById('claude-skill')).toBeUndefined();
    expect(targetById('claude-skill-improve')).toBeUndefined();
  });

  it('describes every target for the wizard, with the fixed file paths of the ones that have them', () => {
    expect(INSTALL_TARGETS.map((t) => [t.id, t.kind, t.label, t.relPaths])).toEqual([
      ['vite-plugin', 'vite', 'Vite plugin (build gate)', []],
      ['vite-hooks', 'vite', 'Live dashboard accuracy', []],
      ['cursor-rules', 'agent', 'Cursor rules', ['.cursor/rules/svelte-vitals.mdc']],
      ['config-file', 'config', 'Config file', []],
      ['ci-workflow', 'ci', 'GitHub Actions CI', ['.github/workflows/svelte-vitals.yml']]
    ]);
    for (const t of INSTALL_TARGETS) expect(t.hint.trim().length).toBeGreaterThan(10);
  });
});
