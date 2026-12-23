---
title: correctness/effect-browser-guard · $effect 内のブラウザ判定
description: $effect はサーバーでは動かないので、その中のブラウザ判定には効果がありません。
---

**重大度:** info · **カテゴリ:** correctness

## チェック内容

コンポーネントのインスタンススクリプトで、`$effect` / `$effect.pre` の中にあり、ブラウザかどうかを調べている `if` を検出します。対象になる条件は次の 2 つです。

- `$app/environment`（SvelteKit 3 では `$app/env`）の `browser`（エイリアス込み）
- `typeof window === 'undefined'` のように、`typeof window` か `typeof document` を型名と比べる式

早期 return（`if (!browser) return;`）、本体を囲む形（`if (browser) { … }`）、入れ子のブロックやコールバックの中の `if`、ほかの条件と組み合わせた判定（`if (!browser || !el) return;`）のいずれも対象です。サーバー用の分岐にコードがある場合は、そのコードが動かないこともメッセージで伝えます。

## なぜ重要か

Svelte の公式ガイドは、[effect の中身を `if (browser) {…}` で囲まないこと](https://svelte.dev/docs/svelte/best-practices)を勧めています。effect はサーバーでは動かないためです。判定があっても実行時の負担はありませんが、読む条件が 1 つ増え、周りのコードがサーバーでも動くように見えてしまいます。effect の中にサーバー用のコードを書いても動かないので、そのコードで用意するつもりだった値は、サーバーが返す HTML に入りません。

## 修正方法

判定を外します。ほかの条件と組み合わせている場合は、ブラウザ判定の部分だけを外します。

```svelte
<script>
  let { theme } = $props();

  // 次の書き方の代わりに
  // $effect(() => {
  //   if (!browser) return;
  //   localStorage.setItem('theme', theme);
  // });
  $effect(() => {
    localStorage.setItem('theme', theme);
  });
</script>
```

サーバーが返す HTML に値を入れたい場合は、`$derived` などを使い、effect の外で計算します。

```svelte
<script>
  let { description } = $props();

  // effect 内の `if (browser)` の `else` で代入する代わりに
  const summary = $derived(description.slice(0, 200));
</script>

<p>{summary}</p>
```

判定を外すと、その effect が [correctness/effect-as-onmount](/ja/rules/correctness/effect-as-onmount) や [correctness/effect-as-derived](/ja/rules/correctness/effect-as-derived) で検出されることがあります。判定に隠れていた effect の中身が、読み取れるようになるためです。

## 対象外

- `.svelte.ts` / `.svelte.js` のモジュール。単体テストが effect を Node で動かすことがあり、そこでは判定に意味があります。
- `onMount` と `onDestroy`。`onMount` もサーバーでは動きませんが、このルールは effect だけを見ます。`onDestroy` はサーバーでも動きます。
- `typeof localStorage`、`typeof sessionStorage`、`typeof navigator`。その機能があるかどうかを調べる式だからです。`typeof window.IntersectionObserver` のようなメンバーも同じです。
- `if` 以外の判定（`browser && save()`、`browser ? a : b`）、真偽値と比べる判定（`browser === true`）、いったん変数に入れた判定（`const canSave = browser && …`）。
- effect の外で宣言した関数。effect からしか呼ばれない場合も含みます。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/effect-browser-guard` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/effect-browser-guard': 'off'
  }
};
```
