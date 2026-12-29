<script lang="ts">
  import { page as appPage } from '$app/state';

  let { children } = $props();
  const home = $derived(appPage.url.pathname === '/');
</script>

{#if home}
  <h1>Page alias</h1>
{/if}
{@render children()}
