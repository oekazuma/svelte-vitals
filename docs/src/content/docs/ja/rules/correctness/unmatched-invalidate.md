---
title: correctness/unmatched-invalidate · どの load も依存していないキーの invalidate()
description: invalidate('app:items') は、depends('app:items') を呼んだ load を再実行します。該当する load がなければ何も再実行されず、ページには古いデータが残ります。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

`$app/navigation` の `invalidate()` に渡したキーに、アプリのどの `load` も依存していない箇所を検出します。

```svelte +page.svelte
<button onclick={() => invalidate('app:item')}>更新</button>
```

```ts +page.server.ts
export const load = async ({ depends }) => {
  depends('app:items');
  return { items: await listItems() };
};
```

キーは、アプリの `+page` と `+layout` のファイルにあるすべての `depends()` と照合します。一致するものがなければ、アプリのほかの `.ts` と `.js` ファイルからも同じキーを探します。`load` がそこに書かれている場合や、`load` がヘルパーにキーを渡す場合があるためです。

対象は `app:items` のような独自のキーだけです。一部が計算で決まるキーは、残りの部分で比べます。たとえば ``invalidate(`app:item-${id}`)`` は `depends('app:item-3')` と一致します。

次のものは検出しません。

- `invalidate('/api/items')` のようなパスや http の URL と、関数を渡す呼び出し。SvelteKit はこれらを、`load` が取得したアドレスと照合します。
- `depends(KEY)` のようにキーを変数で渡す `depends()` があるアプリや、解析できないルートファイルがあるアプリのキー。探しているキーがそこにある可能性が残るためです。

## なぜ重要か

キーに依存する `load` がなければ、`invalidate()` は何も再実行しません。エラーも警告も出ないため、ボタンは動いているように見えますが、ページには変更前のデータが残ります。

コンパイラも型チェックも、この 2 つのキーを照合しません。片方だけ名前を変えたキーは、一覧が古いままだと誰かが気づくまで見つかりません。

## 修正方法

両方の呼び出しで同じキーを使います。

```svelte +page.svelte
<button onclick={() => invalidate('app:items')}>更新</button>
```

そのキーを宣言している `load` がまだなければ、再実行したい `load` で `depends()` を呼びます。

```ts +page.server.ts
export const load = async ({ depends }) => {
  depends('app:items');
  return { items: await listItems() };
};
```

## 制限事項

- 普通の `.ts` や `.js` ファイルにある `invalidate()` は判定しません。判定するのは、コンポーネントと `.svelte.ts` / `.svelte.js` ファイルです。
- 別のルートの `load` だけが依存しているキーは、一致したものとして扱います。その `load` が使われていないページでは、実際には何も再実行されません。
- パッケージが提供する `load` は、アプリのどこにも書かれていないキーに依存していることがあります。そのキーを `invalidate()` に渡すと検出されます。

## モードによる違い

ありません。このルールが読むのは同じソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネント単位のルールには、検出を結び付けるルートがないためです。

## 無効化

個別に抑制するには、対象行の直前に `<!-- svelte-vitals-disable-next-line correctness/unmatched-invalidate -->` を置きます。スクリプトの中では `// svelte-vitals-disable-next-line correctness/unmatched-invalidate` と書きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/unmatched-invalidate': 'off'
  }
};
```
