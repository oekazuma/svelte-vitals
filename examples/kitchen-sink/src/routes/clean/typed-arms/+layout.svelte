<script lang="ts">
  import { page } from '$app/state';

  let { children } = $props();
  const home = $derived(page.url.pathname === '/') as boolean;
  const gallery = $derived(page.url.pathname === '/clean') satisfies boolean;
</script>

{#if home}
  <h1>Typed arms</h1>
{/if}
{#if gallery}
  <h1>Clean gallery</h1>
{/if}
{@render children()}
