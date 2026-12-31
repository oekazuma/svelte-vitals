<script lang="ts">
  import { browser } from '$app/environment';
  import AsyncClock from './AsyncClock.svelte';
  import ConnectionStatus from './ConnectionStatus.svelte';
  import PropMutator from './PropMutator.svelte';
  import StaleDerivedCard from './StaleDerivedCard.svelte';

  // correctness/each-key + correctness/each-index-key: two shapes of the same list.
  let listItems = $state(['Alpha', 'Beta', 'Gamma']);

  // correctness/effect-as-derived: only assigns a $state, should be $derived instead.
  let total = $state(0);
  $effect(() => {
    total = listItems.length;
  });

  // correctness/effect-as-onmount: reads no reactive value, belongs in onMount.
  $effect(() => {
    document.title = 'Correctness gallery';
  });

  // correctness/effect-browser-guard: an effect never runs on the server, so the check does nothing.
  $effect(() => {
    if (browser) document.body.dataset.total = `${total}`;
  });

  // correctness/unmutated-state: never reassigned, mutated, bound, or passed on.
  let untouchedState = $state('never changes');

  // correctness/nonreactive-builtin-state: a plain Set, mutated in a handler.
  let tags = $state(new Set(['a', 'b']));
  function addTag(tag: string) {
    tags.add(tag);
  }

  // correctness/derived-function: {first} prints the source of the function, {last()} is right but runs at every read.
  const first = $derived(() => listItems[0]);
  const last = $derived(() => listItems[listItems.length - 1]);

  // correctness/checkable-bind-value
  let subscribed = $state(false);

  // correctness/prop-mutation, passed to PropMutator.svelte
  let user = $state({ name: 'Ada' });
</script>

<h1>Correctness defects</h1>

<ul>
  {#each listItems as item}
    <li>{item}</li>
  {/each}
</ul>

<ol>
  {#each listItems as item, i (i)}
    <li>{item}</li>
  {/each}
</ol>

<p>Total: {total}</p>
<p>{untouchedState}</p>
<p>From {first} to {last()}</p>

<button onclick={() => addTag('c')}>Add tag</button>
<p>{[...tags].join(', ')}</p>

<label>
  <input type="checkbox" bind:value={subscribed} />
  Subscribe
</label>

<!-- correctness/autoplay-muted: audible autoplay is blocked, so this never starts playing. -->
<video autoplay src="/hero.mp4"></video>

<!-- correctness/pattern-quantifier: the first renders [0-9]6, the second keeps its quantifier. -->
<label>Code <input name="code" pattern="[0-9]{6}" title="6 digits" /></label>
<label>Postcode <input name="postcode" pattern={'[0-9]{5}'} title="5 digits" /></label>

<PropMutator {user} />
<AsyncClock />
<ConnectionStatus />
<StaleDerivedCard type="danger" />
