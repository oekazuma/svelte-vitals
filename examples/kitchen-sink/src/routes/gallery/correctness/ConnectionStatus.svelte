<script>
  import { onMount } from 'svelte';
  import { unread } from './unread';

  let online = $state(true);
  let width = $state(0);
  let count = $state(0);

  // correctness/missing-cleanup, all three kinds: the timer's id and the store's unsubscribe are dropped, and the
  // listener has no name to remove it by.
  onMount(() => {
    setInterval(async () => (online = (await fetch('/data/config.json')).ok), 30_000);
    window.addEventListener('resize', () => (width = window.innerWidth));
    unread.subscribe((n) => (count = n));
  });
</script>

<p>{online ? 'Online' : 'Offline'}, {width}px wide, {count} unread</p>
