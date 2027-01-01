<script lang="ts">
  import { page } from '$app/state';

  // correctness/stale-page-params: the link below changes only the parameter, so this keeps the first item.
  const id = page.params.id;
</script>

<svelte:head>
  <title>Item {page.params.id} on a page that keeps its first item — kitchen sink</title>
  <meta
    name="description"
    content="Item {page.params
      .id} on a kitchen-sink page that reads its route parameter once and links to another item."
  />
  <link rel="canonical" href="https://example.com/gallery/correctness/items/{page.params.id}" />
  <meta property="og:title" content="Item page that keeps its first item — kitchen sink" />
  <meta property="og:description" content="A page that reads its route parameter once." />
  <meta property="og:image" content="https://example.com/og.png" />
  <meta property="og:url" content="https://example.com/gallery/correctness/items/{page.params.id}" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
    { "@context": "https://schema.org", "@type": "WebPage", "name": "Item page that keeps its first item" }
  </script>
</svelte:head>

<h1>Item {id}</h1>

{#if page.params.id === '1'}
  <a href="/gallery/correctness/items/2">Go to item 2</a>
{:else}
  <a href="/gallery/correctness/items/1">Go to item 1</a>
{/if}
