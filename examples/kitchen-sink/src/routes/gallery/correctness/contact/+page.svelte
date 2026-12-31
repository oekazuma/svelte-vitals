<svelte:head>
  <title>Contact form with a missing action — kitchen sink</title>
  <meta
    name="description"
    content="A kitchen-sink page with two forms: one posts to an action the page has, the other to an action it does not have."
  />
  <link rel="canonical" href="https://example.com/gallery/correctness/contact" />
  <meta property="og:title" content="Contact form with a missing action — kitchen sink" />
  <meta property="og:description" content="A form that posts to an action the page does not have." />
  <meta property="og:image" content="https://example.com/og.png" />
  <meta property="og:url" content="https://example.com/gallery/correctness/contact" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
    { "@context": "https://schema.org", "@type": "WebPage", "name": "Contact form with a missing action" }
  </script>
</svelte:head>

<h1>Contact</h1>

<form method="POST" action="?/send">
  <label>Message <input name="message" /></label>
  <button>Send</button>
</form>

<!-- correctness/missing-form-action: the page has no action of this name, so submitting answers 404. -->
<form method="POST" action="?/subscribe">
  <label>Email <input name="email" type="email" /></label>
  <button>Subscribe</button>
</form>
