import { describe, it, expect } from 'vitest';
import { codemodHooksServer } from '../../src/install/codemod-hooks.js';

describe('codemodHooksServer', () => {
  it('file does not exist → created, with a fresh sequence(handle)', () => {
    const result = codemodHooksServer(undefined);
    expect(result.status).toBe('created');
    expect(result.content).toContain("import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';");
    expect(result.content).toMatch(/export const handle = sequence\(svelteVitalsHandle\(\)\)/);
  });

  it('existing sequence(...) call → added, appended as the last argument', () => {
    const src = `
import { sequence } from '@sveltejs/kit/hooks';
import { authHandle } from '$lib/auth';

export const handle = sequence(authHandle);
`;
    const result = codemodHooksServer(src);
    expect(result.status).toBe('added');
    expect(result.content).toContain("import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';");
    expect(result.content).toMatch(/sequence\(authHandle, svelteVitalsHandle\(\)\)/);
  });

  it('svelteVitalsHandle already in the sequence → exists, no content', () => {
    const src = `
import { sequence } from '@sveltejs/kit/hooks';
import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';
export const handle = sequence(authHandle, svelteVitalsHandle());
`;
    const result = codemodHooksServer(src);
    expect(result.status).toBe('exists');
    expect(result.content).toBeUndefined();
  });

  it('bare (non-sequence) handle export → updated, wrapped in sequence(...)', () => {
    const src = `export const handle = async ({ event, resolve }) => resolve(event);`;
    const result = codemodHooksServer(src);
    expect(result.status).toBe('updated');
    expect(result.content).toContain("import { sequence } from '@sveltejs/kit/hooks';");
    expect(result.content).toContain("import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';");
    expect(result.content).toMatch(
      /export const handle = sequence\(async \(\{ event, resolve \}\) => resolve\(event\), svelteVitalsHandle\(\)\)/
    );
  });

  it('file exists but has no handle export → added, a fresh handle appended', () => {
    const src = `export function handleError() {}`;
    const result = codemodHooksServer(src);
    expect(result.status).toBe('added');
    expect(result.content).toContain('export function handleError() {}');
    expect(result.content).toMatch(/export const handle = sequence\(svelteVitalsHandle\(\)\)/);
  });

  it('a shape magicast cannot parse → manual, no throw', () => {
    const src = `export const handle = (() => async (e) => e.resolve())();`;
    expect(() => codemodHooksServer(src)).not.toThrow();
    expect(codemodHooksServer(src).status).toBe('manual');
  });

  const SEQ_IMPORT = "import { sequence } from '@sveltejs/kit/hooks';";
  const HANDLE_IMPORT = "import { svelteVitalsHandle } from '@svelte-vitals/vite/hooks';";

  it('creates the exact fresh hooks file', () => {
    expect(codemodHooksServer(undefined)).toEqual({
      status: 'created',
      content: `${HANDLE_IMPORT}\n${SEQ_IMPORT}\n\nexport const handle = sequence(svelteVitalsHandle());\n`
    });
  });

  it('adds both imports and a single-quoted handle when the file has no handle export', () => {
    const src = 'export function handleError({ error }) {\n\tconsole.error(error);\n}';
    expect(codemodHooksServer(src).content).toBe(
      `${SEQ_IMPORT}\n${HANDLE_IMPORT}\n${src}\nexport const handle = sequence(svelteVitalsHandle());`
    );
  });

  it('writes the imports without semicolons when the file has none', () => {
    const src = 'export const handle = async ({ event, resolve }) => {\n\treturn resolve(event)\n}\n';
    expect(codemodHooksServer(src).content).toBe(
      `${SEQ_IMPORT.slice(0, -1)}\n${HANDLE_IMPORT.slice(0, -1)}\nexport const handle = sequence(async ({ event, resolve }) => {\n\treturn resolve(event)\n}, svelteVitalsHandle())`
    );
  });

  it('does not repeat imports the file already has when it adds a handle', () => {
    const src = `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const x = 1;\n`;
    expect(codemodHooksServer(src).content).toBe(
      `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const x = 1;\nexport const handle = sequence(svelteVitalsHandle());`
    );
  });

  it('keeps an existing sequence import and adds only the missing handle import', () => {
    const src = `${SEQ_IMPORT}\nexport const handle = sequence(a());\n`;
    expect(codemodHooksServer(src).content).toBe(
      `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const handle = sequence(a(), svelteVitalsHandle());`
    );
  });

  it('does not repeat the handle import when sequence(...) just lacks the call', () => {
    const src = `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const handle = sequence(a());\n`;
    const result = codemodHooksServer(src);
    expect(result.status).toBe('added');
    expect(result.content).toBe(
      `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const handle = sequence(a(), svelteVitalsHandle());`
    );
  });

  it('wraps a call to some other function instead of appending to its arguments', () => {
    const src = "import { other } from 'o';\nexport const handle = other(x);\n";
    expect(codemodHooksServer(src)).toEqual({
      status: 'updated',
      content: `import { other } from 'o';\n${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const handle = sequence(other(x), svelteVitalsHandle());`
    });
  });

  it('adds the call when sequence(...) only mentions svelteVitalsHandle without calling it', () => {
    const src = `${SEQ_IMPORT}\nexport const handle = sequence(a, svelteVitalsHandle);\n`;
    expect(codemodHooksServer(src).status).toBe('added');
    expect(codemodHooksServer(`${SEQ_IMPORT}\nexport const handle = sequence(other(), a);\n`).status).toBe('added');
  });

  it('wraps a bare handle with single-quoted imports', () => {
    expect(codemodHooksServer('export const handle = async ({ event, resolve }) => resolve(event);').content).toBe(
      `${SEQ_IMPORT}\n${HANDLE_IMPORT}\nexport const handle = sequence(async ({ event, resolve }) => resolve(event), svelteVitalsHandle());`
    );
  });

  it('lets a syntax error in the file propagate instead of calling it a manual edit', () => {
    expect(() => codemodHooksServer('export const handle = ;')).toThrow(SyntaxError);
  });

  it('shows the exact hand-edit snippet for a handle shape it cannot rewrite', () => {
    expect(codemodHooksServer('export const handle = (() => async (e) => e.resolve())();')).toEqual({
      status: 'manual',
      snippet: `${HANDLE_IMPORT}\n${SEQ_IMPORT}\n// wrap your existing \`handle\` in sequence(yourHandle, svelteVitalsHandle())`
    });
  });

  it.each([
    ['sequence, no handle', "import { sequence } from 'my-lib';\nexport function handleError() {}\n"],
    ['sequence, bare handle', "import { sequence } from 'my-lib';\nexport const handle = a;\n"],
    ['sequence, a default import', "import sequence from '@sveltejs/kit/hooks';\nexport const handle = a;\n"],
    ['svelteVitalsHandle, no handle', "import { svelteVitalsHandle } from 'my-fork';\nexport const x = 1;\n"],
    [
      'svelteVitalsHandle, in a sequence(...) file',
      `import { svelteVitalsHandle } from 'my-fork';\n${SEQ_IMPORT}\nexport const handle = sequence(a());\n`
    ],
    [
      'svelteVitalsHandle, called',
      `import { svelteVitalsHandle } from 'my-fork';\n${SEQ_IMPORT}\nexport const handle = sequence(svelteVitalsHandle());\n`
    ]
  ])('asks for a hand edit under other names when another import already has the name: %s', (_name, src) => {
    expect(codemodHooksServer(src)).toEqual({
      status: 'manual',
      snippet: `import { svelteVitalsHandle as vitalsHandle } from '@svelte-vitals/vite/hooks';
import { sequence as kitSequence } from '@sveltejs/kit/hooks';
// this file already uses the name \`sequence\` or \`svelteVitalsHandle\`, hence the other names
// wrap your existing \`handle\` in kitSequence(yourHandle, vitalsHandle())`
    });
  });

  it('reports a file edited by hand under other names as done', () => {
    const src = `import { sequence } from 'my-lib';
import { svelteVitalsHandle as vitalsHandle } from '@svelte-vitals/vite/hooks';
import { sequence as kitSequence } from '@sveltejs/kit/hooks';
export const handle = kitSequence(a(), vitalsHandle());
`;
    expect(codemodHooksServer(src)).toEqual({ status: 'exists' });
  });

  it('appends to a sequence(...) the file already calls, wherever that comes from', () => {
    const seq = "import { sequence } from './my-seq';";
    expect(codemodHooksServer(`${seq}\nexport const handle = sequence(a());\n`)).toEqual({
      status: 'added',
      content: `${seq}\n${HANDLE_IMPORT}\nexport const handle = sequence(a(), svelteVitalsHandle());`
    });
  });

  it('does not call a type-only import', () => {
    const src = `import { type sequence as Seq } from '@sveltejs/kit/hooks';\nimport type { svelteVitalsHandle as V } from '@svelte-vitals/vite/hooks';\n`;
    expect(codemodHooksServer(`${src}export const handle = a;\n`).content).toBe(
      `import { type sequence as Seq, sequence } from '@sveltejs/kit/hooks';
import type { svelteVitalsHandle as V } from '@svelte-vitals/vite/hooks';
${HANDLE_IMPORT}
export const handle = sequence(a, svelteVitalsHandle());`
    );
  });

  it('finds the hook and sequence under any of the names the file gives them', () => {
    const src = `import { sequence as s, sequence as seq } from '@sveltejs/kit/hooks';\nimport { svelteVitalsHandle as v, svelteVitalsHandle as w } from '@svelte-vitals/vite/hooks';\nexport const handle = seq(a(), w());\n`;
    expect(codemodHooksServer(src)).toEqual({ status: 'exists' });
  });

  it('uses the names an import gives them', () => {
    const src = `import { sequence as seq } from '@sveltejs/kit/hooks';\nimport { svelteVitalsHandle as v } from '@svelte-vitals/vite/hooks';\n`;
    expect(codemodHooksServer(`${src}export const handle = seq(a());\n`).content).toContain('handle = seq(a(), v());');
    expect(codemodHooksServer(`${src}export const handle = a;\n`).content).toContain('handle = seq(a, v());');
    expect(codemodHooksServer(`${src}export const x = 1;\n`).content).toContain('handle = seq(v());');
  });

  it('writes a single-quoted import with spaced braces into a sequence(...) file that has no string literals', () => {
    expect(codemodHooksServer('export const handle = sequence(a());').content).toBe(
      `${HANDLE_IMPORT}\nexport const handle = sequence(a(), svelteVitalsHandle());`
    );
  });
});
