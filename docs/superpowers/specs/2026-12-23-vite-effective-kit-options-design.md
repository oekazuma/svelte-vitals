# Vite plugin: read the SvelteKit options the build runs with

## Intent

`vite build` runs with one set of SvelteKit options, already evaluated. The build pass still reads
four facts from the config files' source (`paths.base`, the hash router, the aliases, the CSRF check),
so it cannot read a computed value, a value built by a function, or options passed to an inline
`sveltekit({ … })`, and where the source leaves a value open it has to guess or stay quiet.

Since 2.62.0, SvelteKit's `vite-plugin-sveltekit-setup` plugin carries the validated options in
`api.options`, on SvelteKit 2 (under `kit`) and SvelteKit 3 (at the top level), whether they came from
`svelte.config` or from the plugin call. SvelteKit reads its own options back from there
(`load_config_from_vite`, `extract_svelte_config`).

## Measured

The 660 pinned corpus apps, read with the current source reader:

| What the source reader cannot tell                          | Apps |
| ----------------------------------------------------------- | ---- |
| the value of a computed `paths.base` (reported without one) | 64   |
| the target of at least one alias                            | 8    |
| whether the CSRF check is on, where the environment decides | 3    |
| a hash router                                               | 0    |

Three apps pass options to `sveltekit()`. 253 declare SvelteKit 2.62 or later, and one declares
SvelteKit 3, where the options can only be written in the Vite config.

Most of the 64 take the base from an environment variable that is empty in a plain local build
(`process.env.BASE_PATH ?? ''`).

## Goals

- `configResolved` finds the setup plugin and keeps its `api.options`. The four facts come from there
  when it is present and has the expected shape, each on its own.
- **`paths.base`**: a non-empty value is the base, with its value known. An empty value means no
  base, except where the source reader finds a base it cannot evaluate: that finding stays, without a
  value. The rule exists for links that only break once the app is deployed under its base, and a
  build without the variable set must not hide them.
- **Hash router**: `router.type === 'hash'`.
- **Aliases**: every `alias` entry in declaration order, resolved as SvelteKit resolves it (against
  the Vite root) and stored relative to the analyzed root, plus `files.lib` where SvelteKit still has
  one. `package.json` `imports` and workspace packages are added as today.
- **CSRF check**: off when `csrf.checkOrigin` is `false` or `csrf.trustedOrigins` contains `'*'`.
  Nothing when `files` moves the source, the routes or the hooks, as today.
- **Where a CSRF finding points**: the file and line the source reader finds, so recorded
  suppressions and inline directives keep matching. When it finds none, the file alone where only
  one can hold the option (the Vite config on SvelteKit 3 or without a `svelte.config`), otherwise no
  location, and the message says the value was resolved from the build, as `performance/minify-disabled`
  does.
- Without `api.options` (SvelteKit before 2.62) or with an unexpected shape, the source reader
  answers, as today.

## Non-goals

- The CLI and the dev dashboard. They run without a build and keep reading source.
- `resolve.alias` of the Vite config, and custom `files.routes` or `files.hooks`: no collector reads
  those today.
- The prerender directory, already derived from the resolved `build.outDir` on every version.

## Approaches

1. **The build's options decide, the source fills in (chosen).** One reader of values per run, and the
   source reader stays for the line number, older SvelteKit versions, and a base that is empty in
   this build only.
2. **The source decides, the build's options fill gaps.** Smaller change in output, but the source
   reader does not tell "not set" from "cannot tell", so each of the four would need that added, and a
   wrong reading would still win over the right value.
3. **Vite's resolved `resolve.alias` and `define`.** Works before 2.62 too, but the CSRF option is not
   there and the `__SVELTEKIT_…__` names are internal and have changed between versions.

## Consequences

- The build report can differ from the CLI report on the same project where the source cannot be
  read. The build's answer is the one that ships.
- A finding can disappear from the build report: a CSRF check that is off in the source but on in
  this build, or a link that already carries the base now that its value is known.

## Verification

- Unit tests with a stand-in setup plugin: both shapes, a missing or malformed one, each fact, a base
  empty in this build, and each kind of location.
- One end-to-end check on `examples/kitchen-sink` (SvelteKit 2) and one on `examples/sveltekit-3`,
  using an alias the source reader cannot read, so a SvelteKit release that drops `api.options` fails
  a test instead of silently falling back.
- A corpus run, expected to show no difference: the CLI is not meant to change.
- The rule pages of `security/csrf-disabled` and `correctness/base-path-navigation` say what the
  plugin reads, in English and Japanese. One changeset.
