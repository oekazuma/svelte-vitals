---
'svelte-vitals': patch
---

`correctness/server-browser-global` and `correctness/instance-browser-global` read a browser guard in the scope that declares it. A `const live = typeof window !== 'undefined'` inside a nested block now guards the code of that block, and a parameter or local that only shares its name with a guard around it no longer hides a `window` read. A name declared in a `switch` case, such as `const document = …`, is no longer taken for the browser global in the other statements of the cases.
