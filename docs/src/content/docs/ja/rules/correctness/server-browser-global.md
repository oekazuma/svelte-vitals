---
title: correctness/server-browser-global · サーバー実行モジュールコードでの browser global
description: サーバーで実行されるコード（モジュールスコープ、load、action、エンドポイント、フック）で window や document、localStorage を参照すると、サーバーで失敗するか、ブラウザと異なる動きをします。
---

**重大度:** critical（`navigator` のメンバーの読み取りの一部は warning。後述） · **カテゴリ:** correctness

## チェック内容

**必ずサーバーで実行されるコード**での browser 専用 global（`window`、`document`、`localStorage`、`sessionStorage`、`navigator`、`location`、`history`、`screen`、`matchMedia`、`requestAnimationFrame`、`cancelAnimationFrame`、`IntersectionObserver`、`ResizeObserver`、`MutationObserver`、`alert`、`confirm`、`prompt`）の読み取りを検出します。

- `.svelte.ts`/`.svelte.js` runes モジュールや `.svelte` の `<script module>` ブロックのモジュールスコープ（サーバーで import された瞬間に実行）
- SvelteKit のルート/フックファイル：トップレベル、`load`/action/エンドポイント handler 本体、`init` フック（import 時、リクエストごと、またはサーバー起動時に実行）。同じファイルのトップレベルで定義した名前で export した handler、`actions` オブジェクト、`init` フック（`export const GET = handler`）と、その名前で渡した action（`{ default: save }`）も対象です。import した名前は辿りません。

検出対象外:

- `$app/environment`（SvelteKit 3 では `$app/env`）の `browser`（エイリアス込み）や、`typeof window !== 'undefined'`、`typeof matchMedia === 'function'` のような `typeof` チェックでガードされたコード（early-return ガードを含む）。ただし `navigator` と `sessionStorage` への `typeof` チェックはガードとみなしません。Node は `navigator` を（バージョン 25 からは `sessionStorage` も）定義しているので、ガードした先のコードもサーバーで実行されるためです。それ以外の `G` について、`typeof G === 'undefined' ||` の右辺では `G` 自身だけをガード済みとみなします（`typeof localStorage === 'undefined' || localStorage.getItem('t')`）。サーバーでも `G` が定義されている場合があるためです。`G` が `window` か `document` なら右辺全体をガード済みとみなします。
- `onMount`/`$effect`/通常の関数内。モジュール評価時には実行されません。
- 裸の `typeof window`（throw しない）。
- 自分で import/宣言した名前（`const document = …`）。コンポーネントのテンプレートのトップレベルで宣言した snippet（`{#snippet history()}`）も含みます。ただし `<script module>` から読む場合は、`<script>` の import 以外もストアも読まない snippet に限ります。コンパイラがモジュールスコープへ移すのはこの種類だけです。
- handler 内にネストしたクロージャ（典型的にはクライアント側コールバック）。
- 関数ではなく呼び出しの結果として export されたハンドラ。呼び出しに渡した関数はハンドラとして読みません。例外は、`@sveltejs/kit/hooks` の `sequence` を使う `export const handle = sequence(…)` です。呼び出しの中に書いた関数と、同じファイルのトップレベルで宣言した関数は、入れ子の `sequence(…)` に渡したものも含めてハンドラとして読みます。import した関数や、別の呼び出しが返す関数は読みません。`$app/server` の `query`・`command`・`form`・`prerender` に渡した関数もハンドラとして読みます。
- SvelteKit（2.21 以降）がサーバーで import しない universal な `+page.ts`/`+layout.ts`。SvelteKit は、そのファイルと同じ階層の server ファイル、続いて上にあるレイアウトの順に、ページオプションをソースから読みます。最も近い `ssr` の export が `false` なら、レイアウト配下のページが SSR を再び有効にしていても import しません。ただし、そこまでのファイルが export する `ssr`、`csr`、`prerender`、`trailingSlash`、`config`、`entries` が、すべてリテラルそのものである場合に限ります。`ssr = dev`、`ssr = false as const`、オブジェクトの `config` などがあると、その階層の universal ファイルと、より近い `ssr` の export がない配下の universal ファイルをサーバーで import するため、モジュールスコープを検査します。
- 上記以外で、ルートがサーバーでレンダリングされない universal な `+page.ts`/`+layout.ts` の `load` 関数（モジュールスコープは引き続き検査します）。ページ自身の `+page` ファイル、続いてレイアウトチェーン（`+page@`/`+layout@` によるリセットに従います）の順にたどり、最も近い `ssr` の export が `ssr = false` なら、そのルートはサーバーでレンダリングされません。`svelte.config.js` の `kit.router.type: 'hash'` か、Vite 設定の `sveltekit()` に渡すオプションの `router.type: 'hash'` を指定したアプリでは、どのルートもサーバーでレンダリングされません。`ssr = dev`（`dev` は `$app/environment` か SvelteKit 3 の `$app/env` のもの）は、本番ビルドでの値である `false` として扱います。それ以外の値で export された `ssr` は、SSR を再び有効にするものとみなします。同じ階層の universal モジュール（`+page.ts`/`+layout.ts`）と server モジュールの両方が export している場合は、SvelteKit と同じく universal 側を採用します。レイアウトは配下のすべてのページがこれに当たる場合に限り、ルートレイアウトは自身が `ssr = false` を export する場合に限り対象外です。

サーバー側のファイル（`+page.server.ts`、`+server.ts`、`hooks.server.ts`、`*.remote.ts`）と runes モジュールは、`ssr = false` を export していても検査します。SvelteKit はサーバー側のファイルを必ずサーバーで import し、その `load` と actions もサーバーで実行するからです。

## なぜ重要か

`window` や `document` をはじめ、上に挙げた global の大半は Node に存在しないため、読み取ると `ReferenceError: window is not defined` を投げます。コンパイラはこれを一切警告しません。例外を捕捉しない限り、次のように失敗します。

- `+page.ts`、`+layout.ts`、`+page.server.ts`、`+layout.server.ts`、`+server.ts`（`.js` も同様）のモジュールスコープでの読み取りは、ほとんどの場合 `vite build` を失敗させます。ビルドが export を読むために、これらのファイルを import するからです。
- runes モジュールや `<script module>` ブロックのモジュールスコープでの読み取りは、それを使うコンポーネントをレンダリングするリクエストをすべて失敗させます。そのページをプリレンダリングする場合は、ビルドも失敗します。上に挙げたファイルや `hooks.server.ts` が import している場合は、そのファイルのモジュールスコープでの読み取りと同じように失敗します。
- `load`、action、エンドポイント、`handle` フック内での読み取りは、それを実行するリクエストをすべて失敗させます。
- `hooks.server.ts` のトップレベルや `init` フック内での読み取りは、本番サーバーの起動を止めます。ページをプリレンダリングするアプリでは、ビルドも失敗します。

Node は `navigator` と、最近のバージョンでは `localStorage` と `sessionStorage` も定義しますが、ブラウザと同じではありません。`navigator` はサーバー自身の情報を返し、`sessionStorage` はプロセス（worker スレッドではスレッド）ごとに 1 つのメモリ上のストアなので、訪問者どうしで共有されます。`localStorage` は Node を `--localstorage-file` 付きで起動しない限り使えず、そのときの失敗の仕方は Node のバージョンによって異なります。付けて起動すると、すべての訪問者が 1 つのストアを共有します。

Node 24 が定義する `navigator` のメンバー（`hardwareConcurrency`、`language`、`languages`、`locks`、`platform`、`userAgent`）の読み取りは例外を投げません。返るのは訪問者の値ではなく、サーバーの値です。それ以外のメンバー（`onLine`、`share`、`serviceWorker` など）の読み取りも例外を投げません。Node ではそのメンバーが `undefined` です。どちらも、その値を読んだ場所で使い切る場合は warning として報告します。

- 比較する（`navigator.language === 'en'`、`navigator.onLine === false`）、`!` で否定する（`!navigator.onLine`）、条件に使う（`if (navigator.share)`、`while`、`for`、三項演算子の条件、`switch`）
- `language`、`platform`、`userAgent` を、`includes`、`startsWith`、`endsWith`、`indexOf`、`lastIndexOf` で真偽値か数値にする（`navigator.userAgent.includes('Mac')` など）。その前に `toLowerCase`、`toUpperCase`、`trim`、`slice`、`substring` を通してもかまいません

こうした読み取りでも、コードが誤った分岐に進むことはあるため、報告からは外しません。Node にないメンバーを読むコードは、サーバーでは常に値がない場合の分岐に進みます。たとえば `!navigator.onLine` は、サーバーでレンダリングするたびにオフラインと判定されます。その分岐で例外を投げる場合（`if (!navigator.serviceWorker) throw new Error('unsupported')`）は、サーバーでレンダリングするたびに例外になりますが、報告は warning のままです。

値を変数に入れる、返す、別の場所へ渡す場合は critical のままです。サーバーの値で例外になるコードに届くことがあるためです。たとえば `navigator.userAgent.match(/Chrome\/(\d+)/)[1]` は、Node では `match` が `null` を返すので例外になります。`const ua = navigator.userAgent` のあとで `ua.match(/Chrome\/(\d+)/)[1]` と書いても同じです。`const ua = navigator.userAgent` を `includes` にしか使わない場合のように、例外にならないものも critical のままです。Node にないメンバーをさらに参照する場合や呼び出す場合も、Node では `TypeError` になるので critical のままです（`navigator.clipboard.writeText('x')`、`navigator.vendor.includes('Apple')`）。`?.` を通す場合（`navigator.clipboard?.writeText('x')`）は例外になりませんが、これも critical のままです。計算プロパティでのアクセス、`navigator` の分割代入、書き込み先のメンバー（`navigator.userAgent = 'x'` はモジュールでは例外になります）も critical のままです。

## 修正方法

```ts +page.ts
export function load() {
  const stored = localStorage.getItem('filters'); // ❌ サーバーで失敗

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
