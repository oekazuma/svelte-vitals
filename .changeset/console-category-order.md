---
'svelte-vitals': minor
'@svelte-vitals/core': minor
'@svelte-vitals/vite': minor
---

The console report lists the rules of each severity by category: Correctness, Accessibility, Performance, Security, Architecture, then SEO. It used to rank them by count alone, so a tag missing from every route filled the five shown rules and hid the findings about the code. The category scores follow the same order, and the closing line says how many rules were left out per category. Severities still come first, so a missing `<title>` is still listed above every warning. Scores, exit codes and the other reporters are unchanged.
