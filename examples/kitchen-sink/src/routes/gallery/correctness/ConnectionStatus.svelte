<script>
  import { onMount } from 'svelte';

  let online = $state(true);
  let width = $state(0);

  // correctness/missing-cleanup, both kinds: the timer's id is dropped, and the listener has no name to remove it by.
  onMount(() => {
    setInterval(async () => (online = (await fetch('/data/config.json')).ok), 30_000);
    window.addEventListener('resize', () => (width = window.innerWidth));
  });
</script>

<p>{online ? 'Online' : 'Offline'}, {width}px wide</p>
