---
title: performance/sequential-awaits · Sequential independent awaits
description: 互いの結果を使わない await の逐次実行は無駄です。同時に開始しましょう。
---

**重大度:** info · **カテゴリ:** performance

## チェック内容

`load` 関数（universal / server の両方）の中と、コンポーネントの `<script>` のトップレベルで、先行するどの await の結果も使っていない await を検出します。データフロー上の理由なくリクエストが直列化されている状態です。

検出は `performance/load-waterfall` と同じ保守的な直線走査です（束縛と中間定数を通じた前方 taint 伝播、コールバック引数のシャドーイングを考慮、`await parent()` は対象外）。以前の結果を反復するコールバックの中で埋めたコンテナ（`lists.forEach((l) => ids.add(l.id))`）も、その結果を引き継ぎます。作成済みの Promise を await するだけの箇所（`await somePromise`、`await store.ready`）はリクエストを開始しないため対象外です。処理を開始するとみなすのは、関数呼び出し・タグ付きテンプレート・`new`・`import()` を await する箇所だけです。load 内で作ったオブジェクトのメソッドを、結果を使わずに await している場合（`const auth = getAuth(); await auth.initialize()`）は、そのオブジェクトを埋める処理と読みます。後でそのオブジェクトを読む await は、それに依存するものとして扱います。同じ場所で宣言した関数を呼ぶ await も、その関数が以前の結果や、先に await した関数が代入した変数を読むなら、依存するものとして扱います（`await loadUser(); await loadPosts()` で、`loadPosts` が `user` を読む場合）。

コンポーネントでは `$derived(await …)` を対象外にします。`Promise.all` に移せないうえ、その逐次実行には Svelte 自身が警告を出すためです（`await_waterfall`）。すでに動いている query を読むだけの `await untrack(() => query)` も対象外です。

## なぜ重要か

独立した2つのリクエストを逐次 await すると、レイテンシは両者の合計になります。同時に開始すれば最も遅いリクエスト分だけで済みます。load 関数やコンポーネントでのこの直列化はページ訪問のたびに発生する純粋な無駄で、リクエストが本当に独立していれば `Promise.all` は挙動を変えずに同じデータを返します。

## 修正方法

```ts
const [a, b] = await Promise.all([fetchA(), fetchB()]);
```

## 制限事項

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
