---
title: correctness/misused-fail · フォームに届かない fail()
description: fail() は関数を止めません。return を忘れたり、throw したり、load から返したりすると、フォームには届きません。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

フォームアクションの戻り値にならない `fail()` を検出します。対象は `+page`、`+layout`、`+server` の各ファイルと、`hooks.server`、`.remote` のモジュールです。`@sveltejs/kit` の `fail` に加えて、`sveltekit-superforms` の `fail` も調べます。

検出するのは次の 3 つの使い方です。

```ts +page.server.ts
import { fail } from '@sveltejs/kit';

export const load = async ({ params }) => {
  const post = await getPost(params.slug);
  if (!post) return fail(404); // load から返している
  return { post };
};

export const actions = {
  remove: async ({ locals, request }) => {
    if (!locals.user) fail(403); // return がないので、記事はそのまま削除される
    const id = (await request.formData()).get('id');
    if (!id) throw fail(400); // throw している
    await removePost(id);
  }
};
```

## なぜ重要か

`redirect()` と `error()` は、例外を投げて関数を止めます。`fail()` は止めません。フォームアクションが返す値を作るだけです。何が起きるかは使い方によって変わります。

- `return` がないと何も起きず、下のコードがそのまま動きます。権限の確認をこう書くと、リクエストは素通りします。
- `throw` すると 500 エラーになります。入力中のフォームも、表示するはずだったメッセージも失われます。
- サーバーの `load` から返した場合も、404 のつもりが 500 エラーになります。ユニバーサル `load` でエラーになるのは開発モードだけです。

`return` 忘れと `throw` は、コンパイラも型チェックも指摘しません。

## 修正方法

アクションでは `return` を付けます。`load`、エンドポイント、フックでは、代わりに `error()` を呼びます。

```ts +page.server.ts
import { error, fail } from '@sveltejs/kit';

export const load = async ({ params }) => {
  const post = await getPost(params.slug);
  if (!post) error(404, '見つかりません');
  return { post };
};

export const actions = {
  remove: async ({ locals, request }) => {
    if (!locals.user) return fail(403);
    const id = (await request.formData()).get('id');
    if (!id) return fail(400, { missing: true });
    await removePost(id);
  }
};
```

## 制限事項

- `catch` のある `try` の中で投げた `fail()` は判定しません。`catch` が受け取って返すことがあるためです。
- 別の関数が返した `fail()` は追いません。`requireUser()` が返した `fail()` をアクションが捨てていても、検出されません。
- `load = guard(async () => …)` のように別の関数が作る `load` では、`return` した `fail()` を調べません。
- 普通の `.ts` や `.js` のモジュールは読みません。

## モードによる違い

ありません。このルールが読むのは同じソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/misused-fail` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/misused-fail': 'off'
  }
};
```
