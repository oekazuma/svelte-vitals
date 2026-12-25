<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/wordmark-dark.svg">
    <img src="./assets/wordmark-light.svg" alt="svelte-vitals" height="56">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/oekazuma/svelte-vitals/actions/workflows/ci.yml"><img src="https://github.com/oekazuma/svelte-vitals/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://www.npmjs.com/package/svelte-vitals"><img src="https://img.shields.io/npm/v/svelte-vitals" alt="npm"></a>
  <a href="https://www.npmjs.com/package/svelte-vitals"><img src="https://img.shields.io/npm/dt/svelte-vitals.svg" alt="download"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/npm/l/svelte-vitals" alt="MIT"></a>
</p>

<p align="center"><b>Finds the Svelte worth fixing.</b><br>Static checks for runes, effects, data loading, accessibility and SEO. No browser needed.</p>
<p align="center"><sub>Correctness · Accessibility · Performance · Security · Architecture · SEO</sub></p>

```bash
npx svelte-vitals@latest
```

📖 **[Documentation](https://oekazuma.github.io/svelte-vitals/)**

> [!NOTE]
> **Still `0.x`.** Rule IDs, scoring and output formats can change in a minor release, so pin the version in CI.

## What it catches, and what it doesn't

svelte-vitals reads your SvelteKit app's source; it never runs the app. It reports patterns it can read from the code:

- Svelte 5 patterns with a simpler or safer form: `$effect` used as `$derived`, state that never changes, mutated props
- data loading that may be slower than it needs to be: an await in a `load` that doesn't use the results of the ones before it
- markup that assistive technology cannot use: unnamed controls, broken landmarks, invalid ARIA
- a route with no title, description, canonical or Open Graph tags, resolved through the layout chain

It does not tell you whether a feature works. A header count that a navigation doesn't refresh, a form that clears itself on save, or a new page that forgets one of your app's own rules can all pass. An empty report means no findings are left after your filters and suppressions, not that the app is correct. Keep your tests and your review.

## Categories

Six categories, each scored independently and rolled into a single weighted **Health** score: **Correctness**, **Accessibility**, **Performance**, **Security**, **Architecture**, **SEO**. → [Health score](https://oekazuma.github.io/svelte-vitals/guides/health-report/)

## Features

- Multiple reporters: `console`, `json`, `agent` (a Markdown remediation document an AI agent can act on directly), `sarif`, `github`, `md` (a plain Markdown report), and `html` (a self-contained, shareable report). The `agent` reporter auto-selects inside AI-agent harnesses (e.g. Claude Code); `github` auto-selects under GitHub Actions. → [Reporters](https://oekazuma.github.io/svelte-vitals/guides/reporters/)
- GitHub integration: zero-config inline PR annotations, plus SARIF upload for persistent code-scanning alerts in the Security tab; `svelte-vitals ci install` scaffolds a GitHub Actions workflow that runs the CLI on each pull request, with annotations on the diff and a job summary. → [Reporters](https://oekazuma.github.io/svelte-vitals/guides/reporters/), [CI integration](https://oekazuma.github.io/svelte-vitals/guides/ci/)
- Live dashboard: a searchable, filterable dashboard at `/__svelte-vitals/` during `vite dev`, on by default: whole-project coverage from startup, refined to real rendered values as you browse, with a copy-to-clipboard AI-agent prompt on every finding. → [Live dashboard](https://oekazuma.github.io/svelte-vitals/guides/dev-dashboard/)
- Plugin mode (`@svelte-vitals/vite`): build-time analysis of the prerendered `<head>`; library-agnostic and exact. → [Plugin mode](https://oekazuma.github.io/svelte-vitals/guides/plugin-mode/)
- Bundled docs: `svelte-vitals docs list` / `docs show <name>` print the guides from inside the CLI, so they match the installed version and need no network; `svelte-vitals explain --list` / `explain <rule-id>` do the same for the rule set. `docs list` and both forms of `explain` take `--json`; `docs show` prints the topic as Markdown. → [CLI reference](https://oekazuma.github.io/svelte-vitals/guides/cli/)
- Agent Skills: `/setup-svelte-vitals`, `/improve-svelte`, and `/svelte-vitals` slash-command skills for Claude Code, Cursor, and Codex: a first-run pass that derives the config file from what the project already declares, a project-wide, evidence-ranked improvement roadmap, and rule knowledge up front. Install with `npx skills add oekazuma/svelte-vitals` ([skills.sh](https://www.skills.sh/)). → [Agent Skills](https://oekazuma.github.io/svelte-vitals/guides/agent-skills/)

## Packages

Two packages you'll use directly, the CLI and the Vite plugin, both built on the shared `@svelte-vitals/core` rule engine. → [Choosing a package](https://oekazuma.github.io/svelte-vitals/guides/choosing-a-package/)

## Getting started

→ [Getting started](https://oekazuma.github.io/svelte-vitals/guides/getting-started/) for installation, your first run, and exit codes for CI gating.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup, commands, and the release process.

## License

[MIT](./LICENSE.md) © [Kazuma Oe](https://github.com/oekazuma)
