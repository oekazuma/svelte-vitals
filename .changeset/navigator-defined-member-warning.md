---
'svelte-vitals': patch
---

`correctness/server-browser-global` now reports a read of a `navigator` member that Node defines (`hardwareConcurrency`, `language`, `languages`, `locks`, `platform`, `userAgent`) as a warning rather than critical, since it returns the value for the server instead of throwing; the message names the member and says so. Such a finding no longer fails a run at the default `--fail-on critical` and no longer caps Health as a critical finding does, and it costs a warning's weight in the score. Every other use of `navigator` (a member Node lacks, such as `clipboard`, a computed member, or an assignment to a member) and every other global, `sessionStorage` included, stays critical. Suppression keys do not change, so recorded suppressions keep matching.
