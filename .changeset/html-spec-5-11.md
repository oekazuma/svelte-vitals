---
'svelte-vitals': patch
---

The vendored HTML spec data moves to `@markuplint/html-spec` 5.11.0, which adds proposed elements such as `<menubar>`, `<menulist>`, `<toolbar>`, `<model>` and `<geolocation>`.

- `a11y/permitted-contents` knows these elements, so it now judges them like any other: `<ul><model>` and `<p><toolbar>` are reported. A heading in an `<optgroup>`'s `<legend>` is reported too.
- `a11y/deprecated-element` no longer reports `<menuitem>`, which the menu proposal brings back.
- `a11y/accessible-name` now reports a link that holds nothing but one of the new elements without text, such as `<a href="/"><model></model></a>`.

Findings of `a11y/permitted-contents` and `a11y/accessible-name` can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
