import { describe, it, expect } from 'vitest';
import { resolveKitCsrfDisabled } from '../src/svelte-config-parse.js';
import { parseKitModuleFacts } from '../src/kit-module-parse.js';
import { emptyKitModuleFacts } from '../src/kit-module-collect.js';
import { securityCsrfDisabled } from '../src/rules/security/csrf-disabled.js';
import { defaultProject, defaultConfig, type Project } from '../src/types.js';
import type { KitModuleFacts } from '../src/kit-module.js';
import type { RuleContext } from '../src/rule.js';

const svelte = (source: string) => ({ file: 'svelte.config.js', source });
const vite = (arg: string) => ({
  file: 'vite.config.ts',
  source: `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit(${arg})] };`
});
const csrf = (value: string) => `export default {\n  kit: {\n    csrf: ${value}\n  }\n};`;

describe('resolveKitCsrfDisabled', () => {
  const read = (source: string) => resolveKitCsrfDisabled(undefined, svelte(source));

  it('reads checkOrigin: false and a "*" in trustedOrigins, with the line of the option', () => {
    expect(read(csrf('{ checkOrigin: false }'))).toMatchObject({
      file: 'svelte.config.js',
      line: 3,
      option: 'checkOrigin'
    });
    expect(read(csrf("{\n trustedOrigins: ['https://a.dev', '*']\n}"))).toMatchObject({
      line: 4,
      option: 'trustedOrigins'
    });
  });

  it('follows a same-file constant', () => {
    expect(read(`const origins = ['*'];\n${csrf('{ trustedOrigins: origins }')}`)?.option).toBe('trustedOrigins');
    expect(read(`const csrf = { checkOrigin: false };\nexport default { kit: { csrf } };`)?.line).toBe(1);
  });

  it('carries the inline directives of the config file', () => {
    const source = csrf('{\n// svelte-vitals-disable-next-line security/csrf-disabled\ncheckOrigin: false }');
    expect(read(source)?.suppressions).toHaveLength(1);
  });

  it('is undefined when the check is on or its value is not literal', () => {
    for (const value of [
      '{ checkOrigin: true }',
      '{ trustedOrigins: [] }',
      "{ trustedOrigins: ['https://a.dev'] }",
      "{ checkOrigin: process.env.NODE_ENV === 'production' }",
      "{ trustedOrigins: dev ? ['*'] : [] }",
      '{ checkOrigin: false, ...extra }',
      "{ checkOrigin: false, ['checkOrigin']: true }",
      '{}'
    ])
      expect(read(csrf(value)), value).toBeUndefined();
    expect(read('export default { csrf: { checkOrigin: false } };')).toBeUndefined();
  });

  it('is undefined when the routes or hooks are not where the Kit modules are read from', () => {
    const at = (files: string) => read(`export default { kit: { files: ${files}, csrf: { checkOrigin: false } } };`);
    for (const files of [
      "{ hooks: { server: 'src/server-hooks' } }",
      "{ routes: 'src/pages' }",
      "{ src: 'app' }",
      '{ ...custom }',
      "{ ['hooks']: { server: 'src/server-hooks' } }",
      'custom'
    ])
      expect(at(files), files).toBeUndefined();
    expect(at("{ assets: 'public' }")?.option).toBe('checkOrigin');
  });

  it('is undefined when an object on the way is in a let, which may be assigned again', () => {
    const off = '{ checkOrigin: false }';
    expect(read(`let csrf = ${off};\ncsrf = {};\nexport default { kit: { csrf } };`)).toBeUndefined();
    expect(read(`let kit = { csrf: ${off} };\nkit = {};\nexport default { kit };`)).toBeUndefined();
    expect(read(`let config = { kit: { csrf: ${off} } };\nconfig = {};\nexport default config;`)).toBeUndefined();
    const plugin = vite('options');
    const source = plugin.source.replace('export', `let options = { csrf: ${off} };\noptions = {};\nexport`);
    expect(resolveKitCsrfDisabled({ ...plugin, source }, undefined)).toBeUndefined();
  });

  it('is undefined when an object on the way is changed after its declaration', () => {
    const off = 'const csrf = { checkOrigin: false };';
    const kit = 'export default { kit: { csrf } };';
    for (const change of [
      'csrf.checkOrigin = true;',
      "csrf['checkOrigin'] = true;",
      '(csrf as any).checkOrigin = true;',
      'delete csrf.checkOrigin;',
      'Object.assign(csrf, { checkOrigin: true });',
      'harden(csrf);',
      'const own = csrf; own.checkOrigin = true;',
      'if (prod) { csrf.checkOrigin = true; }',
      'const own = { csrf }; own.csrf.checkOrigin = true;',
      'const [own] = [csrf]; own.checkOrigin = true;',
      'let own; own = csrf; own.checkOrigin = true;',
      'shared.csrf = csrf; shared.csrf.checkOrigin = true;',
      'harden({ csrf });',
      'const own = () => csrf; own().checkOrigin = true;',
      'for (const own of [csrf]) own.checkOrigin = true;',
      '[csrf.checkOrigin] = [true];',
      '({ x: csrf.checkOrigin } = { x: true });',
      '({ ...csrf.checkOrigin } = {});',
      'for (csrf.checkOrigin of [true]) {}',
      'for ([csrf.checkOrigin] of [[true]]) {}',
      'for (csrf.checkOrigin in { on: 1 }) {}',
      'if (prod) { var own = csrf; }\nown.checkOrigin = true;',
      'for (var own of [csrf]) {}\nown.checkOrigin = true;',
      'function harden() { if (prod) { var own = csrf; } own.checkOrigin = true; }',
      'function harden(on = (csrf.checkOrigin = true)) { var csrf; }',
      'function harden(own = csrf) { own.checkOrigin = true; }',
      'const { own = csrf } = {}; own.checkOrigin = true;'
    ])
      expect(read(`${off}\n${change}\n${kit}`), change).toBeUndefined();
    expect(read(`const origins = ['*'];\norigins.pop();\n${csrf('{ trustedOrigins: origins }')}`)).toBeUndefined();
    const config = 'const config = { kit: { csrf: { checkOrigin: false } } };';
    expect(read(`${config}\nconfig.kit.csrf.checkOrigin = true;\nexport default config;`)).toBeUndefined();
    expect(read(`${config}\nconst { kit } = config;\nkit.csrf = {};\nexport default config;`)).toBeUndefined();
    expect(read(`${off}\nother.checkOrigin = true;\nconsole.log(other);\n${kit}`)?.option).toBe('checkOrigin');
    expect(read(`${off}\nother.csrf = {};\nlog({ csrf: 1 });\n${kit}`)?.option).toBe('checkOrigin');
    expect(read(`${config}\nmodule.exports = config;`)?.option).toBe('checkOrigin');
  });

  it('is undefined when the file changes what it gave module.exports, or gives it something in a branch', () => {
    const off = 'module.exports = { kit: { csrf: { checkOrigin: false } } };';
    expect(read(off)?.option).toBe('checkOrigin');
    expect(read(`module.exports = {};\n${off}`)?.option).toBe('checkOrigin');
    for (const change of [
      'module.exports.kit.csrf = {};',
      'module.exports.kit.csrf.checkOrigin = true;',
      'delete module.exports.kit;',
      'Object.assign(module.exports, shared);',
      'const own = module.exports; own.kit = {};',
      'if (prod) module.exports = shared;',
      'module.exports &&= shared;'
    ])
      expect(read(`${off}\n${change}`), change).toBeUndefined();
    expect(read(`module.shared = {};\n${csrf('{ checkOrigin: false }')}`)?.option).toBe('checkOrigin');
    const plugin = [
      "const { sveltekit } = require('@sveltejs/kit/vite');",
      'module.exports = { plugins: [sveltekit({ csrf: { checkOrigin: false } })] };'
    ].join('\n');
    const withVite = (source: string) => resolveKitCsrfDisabled({ file: 'vite.config.js', source }, undefined);
    expect(withVite(plugin)?.option).toBe('checkOrigin');
    expect(withVite(`${plugin}\nmodule.exports.plugins = [];`)).toBeUndefined();
  });

  it('is undefined when a function under the name of defineConfig changes the object', () => {
    const source = (own: string) =>
      [
        "import { defineConfig } from 'vite';",
        'const config = { kit: { csrf: { checkOrigin: false } } };',
        `(function () { ${own} defineConfig(config); })();`,
        'export default defineConfig(config);'
      ].join('\n');
    const own = 'const defineConfig = (c) => { c.kit.csrf.checkOrigin = true; };';
    expect(read(source(own))).toBeUndefined();
    expect(read(source(''))?.option).toBe('checkOrigin');
  });

  it('is undefined when a computed key may replace the plugin list', () => {
    const { file, source } = vite('{ csrf: { checkOrigin: false } }');
    const withKey = (key: string) => ({ file, source: source.replace(' };', `, ${key}: [] };`) });
    for (const key of ["['plugins']", '[name]'])
      expect(resolveKitCsrfDisabled(withKey(key), undefined), key).toBeUndefined();
    expect(resolveKitCsrfDisabled(withKey('other'), undefined)?.option).toBe('checkOrigin');
  });

  it('is undefined when the plugin list goes through a call that may return another one', () => {
    const list = (wrap: string) => ({
      file: 'vite.config.ts',
      source: [
        "import { sveltekit } from '@sveltejs/kit/vite';",
        "import { defineConfig } from 'vite';",
        `export default ${wrap}({ ...base, plugins: [sveltekit({ csrf: { checkOrigin: false } })] });`
      ].join('\n')
    });
    expect(resolveKitCsrfDisabled(list('secure'), undefined)).toBeUndefined();
    expect(resolveKitCsrfDisabled(list('secure'), svelte(csrf('{ checkOrigin: false }')))).toBeUndefined();
    expect(resolveKitCsrfDisabled(list('defineConfig'), undefined)).toMatchObject({ line: 3, option: 'checkOrigin' });
  });

  it('does not fall back to svelte.config when the Vite config may pass options that are not read', () => {
    const off = svelte(csrf('{ checkOrigin: false }'));
    const from = (...lines: string[]) =>
      resolveKitCsrfDisabled(
        {
          file: 'vite.config.ts',
          source: [
            "import { sveltekit } from '@sveltejs/kit/vite';",
            "import { defineConfig } from 'vite';",
            ...lines
          ].join('\n')
        },
        off
      );
    const on = 'sveltekit({ csrf: { checkOrigin: true } })';
    expect(from('export default secure({ plugins: [sveltekit()] });')).toBeUndefined();
    expect(from('const config = secure({ plugins: [sveltekit()] });', 'export default config;')).toBeUndefined();
    expect(from("export { default } from './shared-vite.js';")).toBeUndefined();
    expect(from("import shared from './shared-vite.js';", 'export default shared;')).toBeUndefined();
    expect(from("import { plugins } from './shared-vite.js';", 'export default { plugins };')).toBeUndefined();
    expect(
      from("import { plugins } from './shared-vite.js';", 'const unused = sveltekit();', 'export default { plugins };')
    ).toBeUndefined();
    expect(
      from("import { replace } from './shared-vite.js';", 'export default { plugins: [replace(sveltekit())] };')
    ).toBeUndefined();
    expect(from('export default {')).toBeUndefined();
    expect(from(`export default defineConfig(() => ({ plugins: [${on}] }));`)).toBeUndefined();
    expect(from(`const plugins = [${on}];`, 'export default defineConfig({ plugins });')).toBeUndefined();
    const shared = "import shared from './shared-vite.js';";
    const plain = '{ plugins: [sveltekit()] }';
    for (const config of [
      `({ mode }) => (mode === 'test' ? ${plain} : shared)`,
      `({ mode }) => { if (mode === 'test') return ${plain}; return shared; }`,
      `function () { if (shared) return; return ${plain}; }`,
      `() => { const config = shared; return config; }`,
      '() => ({ plugins: [sveltekit()], ...shared })',
      "() => ({ plugins: [sveltekit()], ['plugins']: shared })",
      "{ plugins: [sveltekit()], ['plugins']: shared }",
      '{ plugins: [sveltekit()], ...shared }',
      '() => {}',
      '() => { const defineConfig = () => shared; return defineConfig({ plugins: [sveltekit()] }); }',
      '() => { const sveltekit = () => shared; return { plugins: [sveltekit()] }; }',
      '{ plugins: [shared] }',
      '{ plugins: shared }',
      '(sveltekit) => ({ plugins: [sveltekit()] })'
    ])
      expect(from(shared, 'const unused = sveltekit();', `export default ${config};`), config).toBeUndefined();
    for (const config of [
      `async ({ mode }) => { const env = loadEnv(mode); return { ...shared, plugins: [own(() => { return 1; }), sveltekit()] }; }`,
      `({ mode }) => { if (mode === 'test') return ${plain}; return defineConfig(${plain}); }`,
      `function () { return ${plain} satisfies UserConfig; }`
    ])
      expect(from(shared, `export default ${config};`)?.file, config).toBe('svelte.config.js');
    expect(from('export default defineConfig(() => ({ plugins: [sveltekit()] }));')?.file).toBe('svelte.config.js');
    expect(from('const plugins = [sveltekit()];', 'export default { plugins };')?.file).toBe('svelte.config.js');
    expect(from('const plugins = [sveltekit()];', 'export default defineConfig(() => ({ plugins }));')?.file).toBe(
      'svelte.config.js'
    );
    for (const change of [
      'plugins[0] = shared;',
      'plugins.splice(0, 1, shared);',
      'plugins.length = 0;',
      'swap(plugins);',
      'const trim = () => { const list = plugins; list.pop(); };',
      'if (shared) { var list = plugins; }\nlist.pop();',
      'const trim = () => { if (shared) { var list = plugins; } list.pop(); };'
    ])
      expect(
        from(
          shared,
          'const plugins = [sveltekit()];',
          'const config = { plugins };',
          change,
          'export default () => config;'
        ),
        change
      ).toBeUndefined();
    for (const config of [
      'const plugins = [sveltekit()];\nexport default (sveltekit) => ({ plugins });',
      'const config = { plugins: [sveltekit()] };\nexport default (sveltekit) => config;',
      'const config = defineConfig({ plugins: [sveltekit()] });\nexport default (defineConfig) => config;',
      'export default { plugins: [shared, ...(await shared()), sveltekit()] };',
      'const plugins = [sveltekit()];\nif (shared) plugins.push(shared);\nexport default defineConfig({ plugins });',
      'const plugins = [sveltekit()];\nfunction trim(plugins) { plugins.pop(); }\nexport default { plugins };',
      'const plugins = [sveltekit()];\nconst swap = (plugins) => { plugins[0] = shared; };\nexport default { plugins };'
    ])
      expect(from(shared, config)?.file, config).toBe('svelte.config.js');
  });

  it("reads through Vite's defineConfig(), and not through a call that may return something else", () => {
    const options = '{ csrf: { checkOrigin: false } }';
    const wrapped = `export default defineConfig({ kit: ${options} });`;
    for (const from of ['vite', 'vitest/config'])
      expect(read(`import { defineConfig } from '${from}';\n${wrapped}`)?.option, from).toBe('checkOrigin');
    expect(read(`import { defineConfig } from './config.js';\n${wrapped}`)).toBeUndefined();
    expect(read(`const defineConfig = (c) => ({ ...c, kit: {} });\n${wrapped}`)).toBeUndefined();
    expect(read(`export default secure({ kit: ${options} });`)).toBeUndefined();
    expect(read(`export default { kit: secure(${options}) };`)).toBeUndefined();
    expect(resolveKitCsrfDisabled(vite(`secure(${options})`), undefined)).toBeUndefined();
  });

  it('reads the sveltekit() options in place of svelte.config when they are given', () => {
    const off = svelte(csrf('{ checkOrigin: false }'));
    expect(resolveKitCsrfDisabled(vite("{ csrf: { trustedOrigins: ['*'] } }"), undefined)).toMatchObject({
      file: 'vite.config.ts',
      line: 2
    });
    expect(resolveKitCsrfDisabled(vite('{ csrf: {} }'), off)).toBeUndefined();
    expect(resolveKitCsrfDisabled(vite('options()'), off)).toBeUndefined();
    expect(resolveKitCsrfDisabled(vite(''), off)?.file).toBe('svelte.config.js');
  });
});

describe('Kit module facts about cross-site form submissions', () => {
  const facts = (source: string, file: string) => parseKitModuleFacts(source, file);

  it('marks a page with form actions and an endpoint with a mutating method', () => {
    expect(
      facts('export const actions = { default: async () => {} };', 'src/routes/+page.server.ts').acceptsForms
    ).toBe(true);
    for (const name of ['POST', 'PUT', 'PATCH', 'DELETE', 'fallback'])
      expect(
        facts(`export const ${name} = () => new Response();`, 'src/routes/api/+server.ts').acceptsForms,
        name
      ).toBe(true);
    expect(facts("export { POST } from './handler';", 'src/routes/api/+server.ts').acceptsForms).toBe(true);
    expect(facts('export const { GET, POST } = mount(app);', 'src/routes/api/+server.ts').acceptsForms).toBe(true);
  });

  it('does not mark a load, a GET endpoint, or a name the file kind does not serve', () => {
    expect(facts('export const load = () => ({});', 'src/routes/+page.server.ts').acceptsForms).toBeUndefined();
    expect(facts('export const GET = () => new Response();', 'src/routes/api/+server.ts').acceptsForms).toBeUndefined();
    expect(facts('export const POST = 1;', 'src/routes/+page.server.ts').acceptsForms).toBeUndefined();
  });

  it('marks a server hooks file that reads the request origin or names a CSRF check', () => {
    for (const source of [
      "export const handle = ({ event, resolve }) => event.request.headers.get('origin') ? resolve(event) : no();",
      "const site = (r) => r.headers.get('Sec-Fetch-Site');",
      "import { handleCsrf } from '$lib/server/hooks';\nexport const handle = handleCsrf;",
      "import { guard } from '$lib/server/csrf';\nexport const handle = guard;",
      "import { isAllowed } from '$lib/server/form-origin';\nexport const handle = isAllowed;",
      "import { isFormOriginAllowed } from '$lib/server/security';\nexport const handle = isFormOriginAllowed;",
      "import { verifyOrigin as guard } from '$lib/server/security';\nexport const handle = guard;",
      "export const handle = ({ event, resolve }) => event.cookies.get('csrf_token') ? resolve(event) : no();"
    ])
      expect(facts(source, 'src/hooks.server.ts').checksRequestOrigin, source).toBe(true);
    for (const source of [
      'export const handle = ({ event, resolve }) => resolve(event);',
      '// the csrf check is elsewhere\nexport const handle = ({ event, resolve }) => resolve(event);',
      "export const handle = ({ event, resolve }) => event.request.headers.get('accept') && resolve(event);",
      "import { ORIGIN } from '$env/static/private';\nexport const handle = ({ event, resolve }) => resolve(event, ORIGIN);",
      'export const handle = ({ event, resolve }) => event.url.origin && resolve(event);',
      "export const handle = ({ event, resolve }) => event.url.searchParams.has('origin') && resolve(event);",
      "export const handle = ({ event, resolve }) => event.url['searchParams'].has('origin') && resolve(event);",
      "const from = ({ searchParams }) => searchParams.get('origin');",
      "import { ORIGIN } from '$lib/env';\nexport const handle = ({ event, resolve }) => resolve(event, ORIGIN);",
      "import { originalUrl } from '$lib/url';\nexport const handle = ({ event, resolve }) => resolve(event, originalUrl);",
      "export const handle = ({ event, resolve }) => (event.setHeaders({ Vary: 'Origin' }), resolve(event));",
      "export const handle = ({ event, resolve }) => (event.locals.headers.set('Vary', 'Origin'), resolve(event));",
      "const allow = { 'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token' };\nexport const handle = ({ event, resolve }) => (log('csrf is off'), resolve(event, allow));"
    ])
      expect(facts(source, 'src/hooks.server.ts').checksRequestOrigin, source).toBeUndefined();
  });
});

describe('security/csrf-disabled', () => {
  const off: Project['csrfDisabled'] = { file: 'svelte.config.js', line: 9, option: 'checkOrigin' };
  const page = (over: Partial<KitModuleFacts> = {}): KitModuleFacts => ({
    ...emptyKitModuleFacts('src/routes/+page.server.ts', 'server'),
    acceptsForms: true,
    ...over
  });
  const hooks = (over: Partial<KitModuleFacts> = {}): KitModuleFacts => ({
    ...emptyKitModuleFacts('src/hooks.server.ts', 'server'),
    ...over
  });
  const check = (csrfDisabled: Project['csrfDisabled'], kitModules?: KitModuleFacts[]) =>
    securityCsrfDisabled.check({
      heads: [],
      project: { ...defaultProject, ...(csrfDisabled ? { csrfDisabled } : {}) },
      config: defaultConfig,
      ...(kitModules ? { kitModules } : {})
    } as RuleContext);

  it('reports the config line when the app takes form submissions', async () => {
    const results = await check(off, [page(), hooks()]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: 'security/csrf-disabled',
      severity: 'warning',
      location: 'svelte.config.js',
      line: 9,
      detection: { presence: 'none', value: 'absent' }
    });
    expect(results[0]!.message).toContain('csrf.checkOrigin: false');
    expect((await check({ ...off, option: 'trustedOrigins' }, [page()]))[0]!.message).toContain("'*'");
  });

  it('says so when only the build has the option, with the file when it is known', async () => {
    const [inFile] = await check({ file: 'vite.config.ts', option: 'trustedOrigins' }, [page()]);
    expect(inFile).toMatchObject({ location: 'vite.config.ts' });
    expect(inFile).not.toHaveProperty('line');
    expect(inFile!.message).toContain('resolved from the actual build');
    const [nowhere] = await check({ option: 'checkOrigin' }, [page()]);
    expect(nowhere).not.toHaveProperty('location');
    expect((await check(off, [page()]))[0]!.message).not.toContain('actual build');
  });

  it('is silent when the check is on, nothing takes submissions, or the hooks check the origin', async () => {
    expect(await check(undefined, [page()])).toEqual([]);
    expect(await check(off, [page({ acceptsForms: undefined })])).toEqual([]);
    expect(await check(off)).toEqual([]);
    expect(await check(off, [page(), hooks({ checksRequestOrigin: true })])).toEqual([]);
  });

  it('is silent when the hooks file could not be read', async () => {
    expect(await check(off, [page(), hooks({ parseFailed: true })])).toEqual([]);
  });
});
