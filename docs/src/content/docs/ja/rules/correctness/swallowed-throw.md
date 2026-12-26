---
title: correctness/swallowed-throw · catch に飲まれる redirect() と error()
description: redirect() と error() は例外を投げて動くので、外側の catch が受け取ると、リダイレクトもステータスも失われます。
---

**重大度:** warning · **カテゴリ:** correctness

## チェック内容

`@sveltejs/kit` の `redirect()` や `error()` を `try` の中で呼び、その `catch` が受け取った値を渡し直していない箇所を検出します。対象は `+page`、`+layout`、`+server` の各ファイルと、`hooks.server`、`.remote` のモジュールです。

値をログに出すだけの `catch`、`message` を読むだけの `catch`、自作のクラスかどうかを `instanceof` で調べるだけの `catch` は、渡し直していないものとして扱います。`error(500)` のように別のものを投げる場合も同じです。

## なぜ重要か

`redirect()` と `error()` は例外を投げて関数を止め、SvelteKit はその例外を見て動きます。外側に `catch` があると先に受け取られ、SvelteKit には届きません。[SvelteKit のドキュメント](https://svelte.dev/docs/kit/load#Redirects)も、この理由から `redirect()` を `try` の中で呼ばないように注意しています。何が起きるかは `catch` の中身によって変わります。

- ログインを確かめるリダイレクトが効かず、ログインしていない人にもページが読み込まれる
- アクションがデータを保存したあと、最後のリダイレクトが `catch` に入り、失敗として返る
- 404 や 403 が 500 に変わる

型チェックでは見つからず、正常系だけのテストでも気づきにくい不具合です。

## 修正方法

呼び出しを `try` の外へ移し、失敗しうる処理だけを `try` に残します。

```ts
export const actions = {
  default: async ({ request }) => {
    const data = await request.formData();

    // try の最後で redirect() を呼ぶ代わりに
    try {
      await save(data);
    } catch (e) {
      console.error(e);
      return fail(500, { message: '保存できませんでした' });
    }
    redirect(303, '/done');
  }
};
```

`try` の中に残す必要がある場合は、`catch` の先頭で投げ直します。

```ts
import { error, isHttpError, isRedirect } from '@sveltejs/kit';

export const load = async ({ params }) => {
  try {
    const post = await getPost(params.slug);
    if (!post) error(404, '見つかりません');
    return { post };
  } catch (e) {
    if (isHttpError(e) || isRedirect(e)) throw e;
    error(500, '記事を読み込めませんでした');
  }
};
```

## 対象外

- 受け取った値を渡し直している可能性がある `catch`。投げ直すほか、`isRedirect` や `isHttpError` で調べる書き方、`status`・`location`・`body` を読む書き方、変数に入れる書き方を含みます。`return toResponse(e)` のように、このルールが中身を読まない関数へ渡す場合も同じで、自作のログ関数もここに入ります。
- 必ず同じ結果になる `catch`。同じ場所へのリダイレクトや、同じステータスのエラーです。どちらも `'/login'` や `404` のような定数で書いてあるときに限ります。
- ステータスを 500 以上の数値で書いた `error()`。処理の失敗を知らせるもので、`catch` はほかの失敗も同じように扱うためです。
- `try` の中で呼ぶ `requireUser()` のような、内部でリダイレクトする関数。上に挙げた以外のファイルも読みません。
- `try` の中で宣言した関数。`try` を抜けたあとに動くことがあるためです。

## モードによる違い

ありません。このルールが読むのは同じソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/swallowed-throw` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/swallowed-throw': 'off'
  }
};
```
