---
'svelte-vitals': patch
---

Small fixes to `install`, `docs` and the reading of `src/app.html`:

- Tag names in `src/app.html` are read in any case. A JSON-LD block written as `<SCRIPT>…</SCRIPT>`, or closed with `</script >`, no longer makes the CLI ignore everything else in the shell's `<head>`, such as its title and description.
- `install` now goes by where a name is imported from. When `svelteVitals`, `svelteVitalsHandle` or a `sequence` it has to add is already imported from another module, it prints lines to add by hand that use other names, instead of generating a call to that import or saying "already configured". An import of ours under another name (`svelteVitals as vitals`) is recognised, so the plugin is not added a second time, and a type-only import of ours is left as it is, with a value import added beside it.
- `install` asks you to restart your agent only when it wrote the Cursor rules, and calls them rules.
- On Windows, installing `@svelte-vitals/vite` through `install` no longer prints Node's `DEP0190` deprecation warning.
- `svelte-vitals docs docs bogus` prints the list of subcommands instead of `Command not found: bogus`, and `docs docs list` is no longer accepted as `docs list`.
- The warning for `--route` with several `--rules` that read no route now speaks of those rules in the plural.
