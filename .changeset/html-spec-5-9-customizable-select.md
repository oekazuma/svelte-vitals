---
'svelte-vitals': patch
---

The vendored HTML spec data moves to `@markuplint/html-spec` 5.9.0, which adds the customizable `<select>`. The rules that read it decide its new conditions from the markup:

- `a11y/permitted-contents` accepts a leading `<button>` in a drop-down `<select>` (no `multiple`, and no literal `size` above 1), and `<div>`/`<noscript>` around a `<select>`'s options. A `<div>` inside `<select>`, `<optgroup>` or `<option>` takes its content from that ancestor. Where no literal ancestor shows whether a `<div>` is inside one (at the template root, or under a component or snippet boundary), the `<div>` still reports what neither it nor those elements admit (`<div><li>`), but no longer reports an `<option>` or `<optgroup>` child. An ancestor none of them admits, such as `<section>` or `<fieldset>`, rules that out. `<selectedcontent>` is now a known element and judged like any other: as a child of a `<div>`, or of a `<button>` that is not a `<select>`'s leading one, it is reported.
- `a11y/disallowed-aria-props` no longer reports an unsupported `aria-*` attribute on a `<button>` with no explicit role when its literal parent is not visible (the button sits at the template root, or directly under a component or snippet boundary): there it may be a `<select>`'s leading button, which has no role.
- `a11y/deprecated-attr` follows the data: it now also reports attributes such as `iframe[allowtransparency]` and `align` on `<div>`, `<p>` and headings, and no longer reports `col[bgcolor]`, `colgroup[bgcolor]` or `pre[wrap]`.

Findings of these rules can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for that rule has them suppressed too.
