<script>
  import { onMount } from 'svelte';

  let time = $state('');

  // correctness/async-onmount-cleanup: Svelte never calls a cleanup an async callback resolves to.
  onMount(async () => {
    const { locale } = await (await fetch('/data/config.json')).json();
    const timer = setInterval(() => (time = new Date().toLocaleTimeString(locale)), 1000);
    return () => clearInterval(timer);
  });
</script>

<p>{time}</p>
