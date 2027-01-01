<script lang="ts">
  import { invalidate } from '$app/navigation';

  let { data } = $props();
</script>

<svelte:head>
  <title>Refresh button with an unknown key — kitchen sink</title>
  <meta
    name="description"
    content="A kitchen-sink page with two refresh buttons: one invalidates the key its load depends on, the other a key no load has."
  />
  <link rel="canonical" href="https://example.com/gallery/correctness/refresh" />
  <meta property="og:title" content="Refresh button with an unknown key — kitchen sink" />
  <meta property="og:description" content="A button that invalidates a key no load depends on." />
  <meta property="og:image" content="https://example.com/og.png" />
  <meta property="og:url" content="https://example.com/gallery/correctness/refresh" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
    { "@context": "https://schema.org", "@type": "WebPage", "name": "Refresh button with an unknown key" }
  </script>
</svelte:head>

<h1>Refresh</h1>

<p>Checked at {data.checkedAt}</p>

<button onclick={() => invalidate('app:clock')}>Refresh</button>

<!-- correctness/unmatched-invalidate: the load depends on app:clock, so this click reruns nothing. -->
<button onclick={() => invalidate('app:time')}>Refresh with the wrong key</button>
