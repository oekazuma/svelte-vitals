---
title: correctness/async-onmount-cleanup · async の onMount が返す後始末
description: onMount に渡した async のコールバックが後始末の関数を返しても、Svelte はその関数を呼びません。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

`onMount` に渡した `async` のコールバックの中で、関数を `return` している箇所を検出します。`return` に直接書いた関数のほか、コールバックの中かスクリプトの最上位で関数を入れた名前も対象です。

## なぜ重要か

Svelte は、`onMount` が返した関数をコンポーネントの破棄時に呼びます。`async` のコールバックが返すのは Promise なので、[その中の関数は Svelte から見えません](https://svelte.dev/docs/svelte/lifecycle-hooks#onMount)。片づけるはずだったリスナーやタイマー、グラフ、地図が残り、コンポーネントを表示するたびに増えていきます。

`lang="ts"` のコンポーネントでは、`svelte-check` もこの書き方を報告します。JavaScript のコンポーネントでは、`checkJs` を有効にしていない限り報告されません。

## 修正方法

コールバックを同期にして、非同期の処理はその中で始めます。

```svelte
<script>
  import { onMount } from 'svelte';

  // 次の書き方の代わりに
  // onMount(async () => {
  //   await loadSettings();
  //   window.addEventListener('keydown', onKeydown);
  //   return () => window.removeEventListener('keydown', onKeydown);
  // });
  onMount(() => {
    loadSettings();
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });
</script>
```

後始末に非同期処理の結果が必要な場合は、Promise を取っておき、解決してから片づけます。

```svelte
<script>
  import { onMount } from 'svelte';

  let canvas;

  onMount(() => {
    const chart = import('./chart.js').then(({ draw }) => draw(canvas));
    return () => chart.then((c) => c.destroy());
  });
</script>

<canvas bind:this={canvas}></canvas>
```

## 対象外

- 関数とは限らない値。たとえば、呼び出しの結果を入れた名前を返す `return unsubscribe` です。
- 空の関数。動かなくても失うものがないためです。
- `.svelte.ts` / `.svelte.js` のモジュールと、`onMount(init)` のように別の場所で宣言したコールバック。
- `$effect(async () => …)`。返した関数が無視される点は同じですが、このルールは読みません。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/async-onmount-cleanup` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/async-onmount-cleanup': 'off'
  }
};
```
