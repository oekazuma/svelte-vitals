---
title: performance/sequential-awaits · Sequential independent awaits
description: 互いの結果を使わない await の逐次実行は無駄です。同時に開始しましょう。
---

**重大度:** info · **カテゴリ:** performance

## チェック内容

`load` 関数（universal / server の両方）の中と、コンポーネントの `<script>` のトップレベルで、先行するどの await の結果も使っていない await を検出します。データフロー上の理由なくリクエストが直列化されている状態です。

検出は `performance/load-waterfall` と同じ保守的な直線走査です（束縛と中間定数を通じた前方 taint 伝播、コールバック引数のシャドーイングを考慮、`await parent()` は対象外）。以前の結果を反復するコールバックの中で埋めたコンテナ（`lists.forEach((l) => ids.add(l.id))`）も、その結果を引き継ぎます。作成済みの Promise を await するだけの箇所（`await somePromise`、`await store.ready`）はリクエストを開始しないため対象外です。処理を開始するとみなすのは、関数呼び出し・タグ付きテンプレート・`new`・`import()` を await する箇所だけです。結果を使わずに await しているメソッド（`await session.load()`）は、そのオブジェクトを埋める処理と読みます。後でそのオブジェクトを読む await は検出しません。import したオブジェクトの別のメソッドを呼ぶだけなら、読む扱いにはしません。`await db.a(); await db.b()` は検出します。

文からは名前で参照しているだけのコードを通じて、先行する await に依存しうる await も検出しません。同じ場所で宣言した関数、コールバック、`$derived` が該当します。たとえば `await loadUser(); await loadPosts()` では、`loadUser` が代入した `user` を `loadPosts` が読む可能性があります。`api.setToken(token)` のように、先行する結果をオブジェクトに渡す文があれば、後でそのオブジェクトを使う await も検出しません。

コンポーネントの `$derived(await …)` は検出せず、先行する await にも数えません。理由なく待っている derived には、開発時に Svelte 自身が警告を出すためです（`await_waterfall`）。自分では開始していない Promise を待つ `await untrack(() => query)` も検出しません。`await tick()` と `await settled()` は検出せず、先行する await にも数えません。

## なぜ重要か

独立した2つのリクエストを逐次 await すると、レイテンシは両者の合計になります。同時に開始すれば最も遅いリクエスト分だけで済みます。load 関数やコンポーネントでのこの直列化はページ訪問のたびに発生する純粋な無駄で、リクエストが本当に独立していれば `Promise.all` は挙動を変えずに同じデータを返します。

## 修正方法

```ts
const [a, b] = await Promise.all([fetchA(), fetchB()]);
```

## 制限事項

レイアウトなど、ページの別の場所ですでに使っている [remote query](https://svelte.dev/docs/kit/remote-functions) はキャッシュから返ります。このルールはそれを判別できず、ほかの await と同じように検出します。

このルールが依存を追うのは、1 つのファイルの中の名前を通じた範囲です。`this` を通じた依存、関数が引数のオブジェクトを埋める形、同じオブジェクトに付けた別名、結果を受け取っているメソッドがオブジェクトを埋める形（`const { error } = await auth.signIn()`）、ほかのファイルから import した関数が後続の呼び出しの読む値を変える形は追えません。

静的なデータフロー解析には副作用の順序が見えません。先行する await が後続リクエストの前提となるセットアップ（セッション、ロケール、キャッシュ準備など）を行っている場合、その逐次実行は意図的です。このルールが `info` なのはそのためです。

意図的な逐次実行は `// svelte-vitals-disable-next-line performance/sequential-awaits` で行単位に抑制するか、設定で severity を調整してください。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` / `.ts` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

```js svelte-vitals.config.js
export default {
  rules: {
    'performance/sequential-awaits': 'off'
  }
};
```
