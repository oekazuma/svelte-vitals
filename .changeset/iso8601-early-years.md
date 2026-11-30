---
'svelte-vitals': patch
---

`seo/json-ld-date-format` no longer rejects a full date in the years 0000–0099 (`0099-01-01`). The calendar check read those years as 1900–1999, so a valid date failed it, and `0000-02-29` was checked against 1900, which has no 29 February.
