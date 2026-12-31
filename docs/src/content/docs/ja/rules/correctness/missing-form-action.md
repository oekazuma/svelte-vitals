---
title: correctness/missing-form-action · ページにないアクションへ送信するフォーム
description: action="?/create" のフォームは、同じディレクトリの +page.server にある create アクションへ送信します。create がなければ 404 か 405 が返ります。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

ページにないアクションを指定しているフォームを検出します。

```svelte +page.svelte
<form method="POST" action="?/create">…</form>
```

```ts +page.server.ts
export const actions = {
  add: async ({ request }) => {
    // …
  }
};
```

対象は `<form method="POST">` と、その中にある `<button>` や `<input>` の `formaction` です。指定された名前を、同じディレクトリの `+page.server` ファイルがエクスポートする `actions` と照合します。

`?/default` は、どのコンポーネントにあっても検出します。SvelteKit の予約名なので、ページに default アクションがあっても拒否されます。

次のものは検出しません。

- レイアウトやコンポーネントの中のフォーム。置かれたページへ送信するためです。`?/default` だけは検出します。
- アクションの名前が `+page.server` ファイルにすべて書かれていないページ。スプレッド、インポート、計算で決まるキーを使う場合です。
- ほかのコードが送信を引き受ける可能性があるフォーム。submit のハンドラー、アタッチメント、スプレッド、`$app/forms` の `enhance` 以外のアクションを持つものです。`enhance` のコールバックが必ず `cancel()` を呼ぶ場合や、別のファイルにある場合も含みます。
- `/login?/create` のようにパスを含む宛先と、計算で決まる名前。

## なぜ重要か

フォームを送信すると 404 が返り、ページにアクションが 1 つもなければ 405 が返ります。入力した内容は保存されません。`?/default` の場合は 500 です。

コンパイラも型チェックも、この 2 つの名前を照合しません。片方だけ名前を変えたアクションや書き忘れたアクションは、誰かがフォームを送信したときに初めて見つかります。

## 修正方法

アクションの名前をフォームの宛先に合わせるか、フォーム側の名前を直します。

```ts +page.server.ts
export const actions = {
  create: async ({ request }) => {
    const data = await request.formData();
    // …
  }
};
```

default アクションへ送信するフォームには、`action` 属性は不要です。

```svelte
<form method="POST">…</form>
```

名前付きのアクションがあるページでは、default アクションを併用できません。その場合は、すべてのアクションに名前を付けます。

## 制限事項

`<Form action="?/create" />` のようにコンポーネントへ渡す宛先は判定しません。どう使うかはコンポーネントが決めるためです。

## モードによる違い

ありません。このルールが読むのは同じソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネント単位のルールには、検出を結び付けるルートがないためです。

## 無効化

個別に抑制するには、対象行の直前に `<!-- svelte-vitals-disable-next-line correctness/missing-form-action -->` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/missing-form-action': 'off'
  }
};
```
