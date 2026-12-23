---
title: security/csrf-disabled · CSRF 対策の無効化
description: SvelteKit の設定で別サイトからのフォーム送信の検査を切っているため、どのサイトのフォームからでもアプリへ送信できます。
---

**重大度:** warning · **カテゴリ:** security

## チェック内容

別サイトからのフォーム送信の検査を切っている SvelteKit の設定を検出します。対象は次の2つの書き方です。

```js svelte.config.js
export default {
  kit: {
    csrf: {
      checkOrigin: false, // ❌ SvelteKit 2（SvelteKit 3 では削除）
      trustedOrigins: ['*'] // ❌ 同じ意味。どちらの版でも有効
    }
  }
};
```

設定は SvelteKit 2 と同じ順で読みます。`vite.config.*` の `sveltekit()` にオプションを渡していればそれを、渡していなければ `svelte.config.*` を読みます。SvelteKit 3 が読むのは前者だけなので、`csrf` は `sveltekit({ … })` の中に書きます。

検出しないもの:

- フォーム送信を受け取らないアプリ。フォームの `actions` を持つページも、`POST`・`PUT`・`PATCH`・`DELETE`・`fallback` をエクスポートする `+server` ファイルもない場合です。リモート関数の `form` は数えません。
- リクエストを自分で検査しているアプリ。`src/hooks.server.*` が `Origin`・`Referer`・`Sec-Fetch-Site` ヘッダーを読んでいるか、CSRF または origin を名前に含むものをインポートするか名前に使っている場合です。その検査の内容は判定しないため、CORS ヘッダーを付けるためだけに `Origin` を読む場合も検出しません。
- 設定を[ソースから読む](#モードによる違い)場合の、リテラルで書かれていない値。たとえば `checkOrigin: process.env.NODE_ENV === 'production'` です。
- 設定をソースから読む場合の、書かれたとおりの値になるとは限らない設定。宣言の後で変更されるオブジェクト（`csrf.checkOrigin = true`）と、Vite の `defineConfig` 以外の関数を通した設定です。
- `kit.files` でルートや hooks の場所を変えているアプリ。

## なぜ重要か

ブラウザでは、どのページからでも、どのサイトへでもフォームを送信できます。このとき訪問者の Cookie が一緒に送られることがあります。SvelteKit は、送信の `Origin` がアプリ自身のものでも `csrf.trustedOrigins` に載っているものでもなければ、403 を返します。この検査がないと、別のサイトのページが、訪問者のブラウザからアプリの action やエンドポイントを呼び出せます。

残る守りは Cookie の `SameSite` 属性だけです。SvelteKit の `cookies.set` は `Lax` を使うため、別サイトからの送信の多くには Cookie が付きません。ただし、`SameSite=None` の Cookie、Cookie を必要としない action（サインインなど）、信頼できないサブドメインが同じドメインにあるアプリは守れません。サブドメインどうしは同じサイトとして扱われるためです。

## 修正方法

設定を削除してください。403（「Cross-site POST form submissions are forbidden」）を避けるために入れた設定であれば、原因のほうを直します。

- **アプリがプロキシの後ろで動いている場合。** アプリが自分の origin を別のものと取り違えています。公開している origin を伝えてください。`adapter-node` では環境変数 `ORIGIN`、SvelteKit 3 では `paths.origin` です。
- **別のサイトがアプリへフォームを送信する場合**（決済ページやサインインの提供元など）。その origin を載せます。

```js svelte.config.js
export default {
  kit: {
    csrf: {
      trustedOrigins: ['https://checkout.example.com']
    }
  }
};
```

- **サーバーや機器がアプリへフォームを送信する場合**（webhook など）。`Origin` を送らないため、載せることができません。SvelteKit は JSON の送信を検査しないので、可能なら JSON で送ってもらいます。できなければ設定で検査を切り、そのパスだけを除いた検査を `src/hooks.server` に書きます。

```ts src/hooks.server.ts
import { error, type Handle } from '@sveltejs/kit';

export const handle: Handle = async ({ event, resolve }) => {
  const { request, url } = event;
  const safe = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  if (!safe && url.pathname !== '/webhook' && request.headers.get('origin') !== url.origin) {
    error(403, 'Cross-site request');
  }
  return resolve(event);
};
```

SvelteKit 3 では、`Handle` 型を `@sveltejs/kit/hooks` から import してください。

この検査は Content-Type を問わないため、SvelteKit の検査より厳しくなります。ほかのサーバーが JSON で呼ぶパスも除いてください。`paths.origin` を設定している場合は、`url.origin` の代わりにその origin と比べます。

## モードによる違い

CLI とライブダッシュボードの静的な基準値は、設定ファイルをソースから読みます。Vite の設定は、プロジェクトの最初の `vite.config.*` を読みます。

Vite プラグインのビルド時の検査は、SvelteKit がそのビルドで実際に使っているオプションで判定します（SvelteKit 2.62 以降）。そのため、計算した値や関数を通した値も、実際の結果で判定します。ソースでは無効でも、そのビルドで有効になっていれば報告しません。検出の位置は、ソースにリテラルで書かれていればその行です。そうでなければ設定ファイルだけを示し、書かれうるファイルが 2 つあるときはファイルも示しません。それより古い SvelteKit では、ビルド時の検査もソースを読みます。`--config <file>` を付けていれば、そのファイルを読みます。

## 無効化

オプションの直前の行に `// svelte-vitals-disable-next-line security/csrf-disabled` を書くか、ルールを無効にします。

```js svelte-vitals.config.js
export default {
  rules: {
    'security/csrf-disabled': 'off'
  }
};
```
