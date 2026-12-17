import { afterEach, describe, expect, it, vi } from 'vitest';

const agentProfile = vi.hoisted(() => ({ isAgent: false }));
vi.mock('gunshi/agent', () => ({ getAgentProfile: () => agentProfile }));

import { isAgentEnv, isAutoDetectedAgent, isAutoDetectedGithub, isCiEnv } from '../src/reporter-resolve.js';

afterEach(() => {
  agentProfile.isAgent = false;
  vi.unstubAllEnvs();
});

describe('isAgentEnv with a detected agent harness', () => {
  it('trusts the harness detection only for the real process environment', () => {
    vi.stubEnv('SVELTE_VITALS_AGENT', '');
    agentProfile.isAgent = true;
    expect(isAgentEnv(process.env)).toBe(true);
    expect(isAgentEnv({})).toBe(false);
  });

  it('is false for the real environment when no harness is detected', () => {
    vi.stubEnv('SVELTE_VITALS_AGENT', '');
    expect(isAgentEnv(process.env)).toBe(false);
  });
});

describe('isCiEnv', () => {
  it.each([['true'], ['1']])('is true for CI=%s', (value) => {
    expect(isCiEnv({ CI: value })).toBe(true);
  });
  it.each([[''], ['0'], ['false']])('is false for CI=%j', (value) => {
    expect(isCiEnv({ CI: value })).toBe(false);
  });
});

describe('auto-detection flags', () => {
  it('does not count a reporter named in SVELTE_VITALS_REPORTER as auto-detected', () => {
    expect(isAutoDetectedAgent(undefined, { SVELTE_VITALS_REPORTER: 'agent' })).toBe(false);
    expect(isAutoDetectedGithub(undefined, { SVELTE_VITALS_REPORTER: 'github' })).toBe(false);
  });

  it('counts the agent opt-in as an auto-detected agent but not as a github one', () => {
    expect(isAutoDetectedAgent(undefined, { SVELTE_VITALS_AGENT: '1' })).toBe(true);
    expect(isAutoDetectedGithub(undefined, { SVELTE_VITALS_AGENT: '1' })).toBe(false);
  });

  it('does not count a github run as an auto-detected agent', () => {
    expect(isAutoDetectedAgent(undefined, { GITHUB_ACTIONS: 'true' })).toBe(false);
    expect(isAutoDetectedGithub(undefined, { GITHUB_ACTIONS: 'true' })).toBe(true);
  });
});

describe('an explicitly requested reporter', () => {
  it('is never reported as auto-detected, even in an agent or GitHub Actions environment', () => {
    expect(isAutoDetectedAgent('agent', { SVELTE_VITALS_AGENT: '1' })).toBe(false);
    expect(isAutoDetectedGithub('github', { GITHUB_ACTIONS: 'true' })).toBe(false);
  });
});
