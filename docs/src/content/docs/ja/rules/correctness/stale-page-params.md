---
title: correctness/stale-page-params · 一度しか読まれない page.params
description: ルートのパラメータだけが変わるとき、SvelteKit はページのコンポーネントを使い回します。page.params から一度だけ計算した値は、最初のまま残ります。
---

**重大度:** info · **カテゴリ:** correctness

## チェック内容

`+page.svelte` と `+layout.svelte` のスクリプトのトップレベルで、`page.params` から一度だけ計算している値を検出します。

```svelte src/routes/items/[id]/+page.svelte
<script>
  import { page } from '$app/state';

  const id = page.params.id; // 別の商品へ移っても、最初の商品のまま
</script>

<h1>商品 {id}</h1>
```

`$app/stores` の `$page` や、`const { id } = page.params` のような分割代入も同じように調べます。

次のものは検出しません。

- コンポーネントが後から代入し直す名前と、`$state(page.params.id)` のようにルーンで宣言した名前。
- `$derived`、`$effect` や、`afterNavigate` などのナビゲーション用の関数でも読んでいるパラメータ。そこで変化に追従しているためです。`$:` は、`$app/stores` の `$page` を読む場合だけ同じように扱います。
- 子を `{#key}` の中に描画するレイアウトの下にあるページ。移動のたびにページが作り直されます。
- `/reset/[token]` のように、トークンを表す名前のパラメータ。

## なぜ重要か

`/items/1` から `/items/2` へ移るとき、SvelteKit はページのコンポーネントを使い回し、`data` と `page` だけを更新します。スクリプトは再実行されないので、`id` は `1` のままです。その結果、別の商品を表示したり、保存や削除の対象を取り違えたりします。再読み込みすると直ってしまうため気づきにくく、コンパイラの警告も出ません。

同じルートの別の商品へ移る手段がないページは、いまは正しく動きます。重大度が `info` なのはそのためです。「次へ」ボタン、サイドバー、検索ボックスなどでリンクを足すと壊れます。

## 修正方法

値を `$derived` で包みます。

```svelte src/routes/items/[id]/+page.svelte
<script>
  import { page } from '$app/state';

  const id = $derived(page.params.id);
</script>
```

レガシーモードのコンポーネントでは、`$app/stores` から `page` を読み込み、`$: id = $page.params.id` と宣言します。`$app/state` の `page` が変わっても、`$:` は再実行されません。

その値を使うリクエストは `load` へ移します。`params` が変わると SvelteKit が `load` を再実行するので、リクエストもやり直されます。

## 制限事項

- アプリの中に、別のパラメータへ移るリンクがあるかどうかは調べません。
- 判定するのはページとレイアウトだけです。`page.params` を読む共有コンポーネントも、ページに置かれたまま残る場合は同じ問題が起きます。
- レイアウトの `{#key}` は、キーの中身を問わず数えます。パラメータと一緒に変わらないキーでも、その下のページは検出しません。

## モードによる違い

ありません。このルールが読むのは同じソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/stale-page-params` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/stale-page-params': 'off'
  }
};
```
