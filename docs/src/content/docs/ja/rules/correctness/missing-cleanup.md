---
title: correctness/missing-cleanup · 止める手段のないタイマーとリスナー
description: タイマーや window・document のリスナーは、コンポーネントが消えても動き続け、表示するたびに増えていきます。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

コンポーネントが自分で始めたのに、そのコンポーネントからは止められないタイマーとリスナーを検出します。

- 戻り値を受け取っていない `setInterval(…)`。`clearInterval` に渡す id が残りません。
- `window` や `document` など、ページそのものに属するオブジェクトの `addEventListener` に、関数を直接書いたもの。`removeEventListener` には同じ関数を渡す必要があり、同じ内容をもう一度書いた関数では外れません。
- `addEventListener` に、コンポーネントで `function` か `const` を使って宣言した関数を渡し、コンポーネントのどこでも `removeEventListener` を呼んでいないもの。

読むのは、スクリプトの最上位、`onMount` と `$effect` のコールバック、そこから直接呼んでいるコンポーネント内の関数です。

## なぜ重要か

クライアント側でページを移動するとコンポーネントは破棄されますが、タイマーやページのリスナーは残ります。消えたコンポーネントを相手に動き続け、同じページに戻るとさらに 1 つ増えます。その結果、同じリクエストが 2 回、3 回と送られるようになります。

スクリプトの最上位で始めたタイマーは、サーバーがコンポーネントを描画するときにも始まります。サーバー側でも止める処理がないため、描画のたびに 1 つずつサーバーのプロセスに残ります。

## 修正方法

id を取っておき、タイマーを止める関数を返します。

```svelte
<script>
  import { onMount } from 'svelte';

  let { refresh } = $props();

  // 次の書き方の代わりに
  // onMount(() => {
  //   setInterval(refresh, 5000);
  // });
  onMount(() => {
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  });
</script>
```

`window`、`document`、`body` のイベントには、[`<svelte:window>`](https://svelte.dev/docs/svelte/svelte-window)、`<svelte:document>`、`<svelte:body>` を使います。リスナーはコンポーネントと一緒に Svelte が外します。

```svelte
<script>
  let width = $state(0);
</script>

<svelte:window onresize={() => (width = window.innerWidth)} />
```

それ以外のオブジェクトでは、関数に名前を付けて、両方の呼び出しに同じものを渡します。

```svelte
<script>
  import { onMount } from 'svelte';

  let { onlost } = $props();

  onMount(() => {
    const lost = () => onlost();
    navigator.mediaDevices.addEventListener('devicechange', lost);
    return () => navigator.mediaDevices.removeEventListener('devicechange', lost);
  });
</script>
```

## 対象外

- ルートレイアウトと、ルートレイアウトだけが使うコンポーネント。ページを開いている間は消えないためです。このルールがたどるのは、`.svelte` ファイルを直接読み込む `import` だけです。そのため、`index.ts` などを経由してだけ使うコンポーネントは検出します。ルートレイアウトが直接読み込むコンポーネントは、ページが `index.ts` などを経由して使っていても対象外です。
- `once: true` や `signal` を付けたリスナーと、オプションを呼び出しの中に書いていないリスナー。
- ページでほぼ 1 回しか起きないイベント。`load`、`DOMContentLoaded`、`beforeinstallprompt`、`appinstalled`、`controllerchange` です。
- 要素に付けたリスナー。要素と一緒に消えます。
- イベントハンドラーの中で始めたタイマーやリスナーと、id を取っておいたまま止めていないタイマー。
- `setTimeout`、`requestAnimationFrame`、各種の Observer、ソケット。
- `.svelte.ts` / `.svelte.js` のモジュール。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/missing-cleanup` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/missing-cleanup': 'off'
  }
};
```
