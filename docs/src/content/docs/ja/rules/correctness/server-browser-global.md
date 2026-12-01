---
title: correctness/server-browser-global · サーバー実行モジュールコードでの browser global
description: サーバーで実行されるコード（モジュールスコープ、load、action、エンドポイント、フック）で window や document、localStorage を参照すると、サーバーで失敗します。
---

**重大度:** critical · **カテゴリ:** correctness

## チェック内容

**必ずサーバーで実行されるコード**での browser 専用 global（`window`、`document`、`localStorage`、`sessionStorage`、`navigator`、`location`、`history`、`screen`、`matchMedia`、`requestAnimationFrame`、`cancelAnimationFrame`、`IntersectionObserver`、`ResizeObserver`、`MutationObserver`、`alert`、`confirm`、`prompt`）の読み取りを検出します。

- `.svelte.ts`/`.svelte.js` runes モジュールや `.svelte` の `<script module>` ブロックのモジュールスコープ（サーバーで import された瞬間にクラッシュ）
- SvelteKit のルート/フックファイル：トップレベル、`load`/action/エンドポイント handler 本体、`init` フック（import 時、リクエストごと、またはサーバー起動時にクラッシュ）

検出対象外:

- `$app/environment`（SvelteKit 3 では `$app/env`）の `browser`（エイリアス込み）や、`typeof window !== 'undefined'`、`typeof matchMedia === 'function'` のような `typeof` チェックでガードされたコード（early-return ガードを含む）。`typeof G === 'undefined' ||` の右辺では、`G` 自身だけをガード済みとみなします（`typeof localStorage === 'undefined' || localStorage.getItem('t')`）。サーバーでも `G` が定義されている場合があるためです。`G` が `window` か `document` なら右辺全体をガード済みとみなします。
- `onMount`/`$effect`/通常の関数内。モジュール評価時には実行されません。
- 裸の `typeof window`（throw しない）。
- 自分で import/宣言した名前（`const document = …`）。
- handler 内にネストしたクロージャ（典型的にはクライアント側コールバック）。
- 関数ではなく呼び出しの結果として export されたハンドラ（`export const handle = sequence(…)` など）。呼び出しに渡した関数はハンドラとして読みません。
- 自身がリテラルの `ssr = false` を export する universal な `+page.ts`/`+layout.ts`（レイアウトは、配下に SSR を再び有効にするページがない場合に限ります）。ルートがサーバーでレンダリングされない universal な `+page.ts`/`+layout.ts` の `load` 関数も対象外です（モジュールスコープは引き続き検査します。ページオプションを静的に読めないとき、SvelteKit はそのファイルをサーバーで import するためです）。ページ自身の `+page` ファイル、続いてレイアウトチェーン（`+page@`/`+layout@` によるリセットに従います）の順にたどり、最も近い `ssr` の export が `ssr = false` なら、そのルートはサーバーでレンダリングされません。`svelte.config.js` の `kit.router.type: 'hash'` か、Vite 設定の `sveltekit()` に渡すオプションの `router.type: 'hash'` を指定したアプリでは、どのルートもサーバーでレンダリングされません。`ssr = dev`（`dev` は `$app/environment` か SvelteKit 3 の `$app/env` のもの）は、本番ビルドでの値である `false` として扱います。ただし、それを export するファイルのモジュールスコープは検査します。SvelteKit がこのオプションを読むためにサーバーで import するからです。それ以外の値で export された `ssr` は、SSR を再び有効にするものとみなします。同じ階層の universal モジュール（`+page.ts`/`+layout.ts`）と server モジュールの両方が export している場合は、SvelteKit と同じく universal 側を採用します。レイアウトは配下のすべてのページがこれに当たる場合に限り、ルートレイアウトは自身が `ssr = false` を export する場合に限り対象外です。サーバー側のファイル（`+page.server.ts`、`+server.ts`、`hooks.server.ts`）と runes モジュールは、`ssr = false` を export していても検査します。SvelteKit はサーバー側のファイルを必ずサーバーで import し、その `load` と actions もサーバーで実行するからです。

## なぜ重要か

`window` や `document` をはじめ、上に挙げた global の大半は Node に存在しません。モジュールスコープの `window` 参照はファイルがサーバーで import された瞬間に例外を投げ、そのファイルを import するリクエストはすべて失敗します。`load`、action、エンドポイント、`handle` フック内なら、例外を捕捉しない限り、それを実行するリクエストのたびに失敗します。`hooks.server.ts` のトップレベルや `init` フック内なら、本番サーバーが起動しません。いずれも `ReferenceError: window is not defined` で、コンパイラは一切警告しません。

Node は `navigator` と、最近のバージョンでは `localStorage` も定義しますが、ブラウザと同じではありません。`navigator` はサーバー自身の情報を返します。`localStorage` は Node を `--localstorage-file` 付きで起動しない限り `undefined` で、付けて起動するとすべての訪問者が 1 つのストアを共有します。

## 修正方法

```ts +page.ts
export function load() {
  const stored = localStorage.getItem('filters'); // ❌ サーバーで ReferenceError

  return {};
}
```

ブラウザアクセスをクライアント側、`onMount` の中へ移します。`onMount` はサーバーでは実行されません。

```svelte +page.svelte
<script>
  import { onMount } from 'svelte';

  let stored = $state(null);
  onMount(() => {
    stored = localStorage.getItem('filters'); // ✅ onMount はサーバーでは実行されない
  });
</script>
```

または明示的にガードします。

```ts
import { browser } from '$app/environment';

const stored = browser ? localStorage.getItem('filters') : null; // ✅
```

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` / `.ts` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/server-browser-global` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/server-browser-global': 'off'
  }
};
```
