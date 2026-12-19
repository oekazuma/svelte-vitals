---
title: security/shared-state-import · サーバーからの共有 runes 状態の import
description: server / universal ファイルが、モジュールスコープに $state を持つ .svelte.ts を import しています。サーバープロセスでは 1 つのインスタンスを全リクエストで共有します。
---

**重大度:** warning · **カテゴリ:** security

## チェック内容

SvelteKit のルート、フック、リモート関数（`*.remote.ts`）のファイルの import のうち、解決先がリポジトリ内の `.svelte.ts`/`.svelte.js` モジュールで、そのモジュールが**モジュールスコープの `$state`**（トップレベルの `$state(...)` 宣言、または `$state` フィールドを持つクラスのモジュールスコープインスタンス）を持つものを検出します。検出には2つの形があります。

- サーバーコードがその状態を**変異させている**（handler 外での書き込み。handler 内の書き込みは `security/handler-state-write` が critical で報告します）
- import が**読み取り専用**（それでもサーバー上では、起動時の値を持ち続ける1つのインスタンスを全リクエストが共有します）。[サーバー専用の場所](/ja/rules/security/handler-state-write)にあるモジュールへの handler の `.set()`/`.update()` 呼び出しのうち、`security/handler-state-write` が除外するものは書き込みとして数えないので、その import はこちらの形で報告されます

対象は直接 import（`$lib/…` や `#lib/…` などのエイリアスと相対パス）のみで、`import type` は対象外です。こうしたモジュールをクライアント専用で使うのは慣用的な共有ストアパターンとして正当であり、検出しません。サーバーで実行されるファイルからの import だけを対象とします。

状態に触れない名前だけの import も検出しません。同じモジュールが export する純粋な関数、定数、クラスなどです。ただし、サーバーのコードがハンドラの外でその名前に書き込んでいれば検出します。コードの中に状態の名前が直接出てくるか、そのモジュールのほかのトップレベルの名前を通して状態に届く場合は、触れているものとして扱います。

検出しないもの: ルートがサーバーでレンダリングされない universal な `+page.ts`/`+layout.ts`。ページ自身の `+page` ファイル、続いてレイアウトチェーン（`+page@`/`+layout@` によるリセットに従います）の順にたどり、最も近い `ssr` の export が `ssr = false` なら、そのルートはサーバーでレンダリングされません。`svelte.config.js` の `kit.router.type: 'hash'` か、Vite 設定の `sveltekit()` に渡すオプションの `router.type: 'hash'` を指定したアプリでは、どのルートもサーバーでレンダリングされません。`ssr = dev`（`dev` は `$app/environment` か SvelteKit 3 の `$app/env` のもの）は、本番ビルドでの値である `false` として扱います。それ以外の値で export された `ssr` は、SSR を再び有効にするものとみなします。同じ階層の universal モジュール（`+page.ts`/`+layout.ts`）と server モジュールの両方が export している場合は、SvelteKit と同じく universal 側を採用します。レイアウトは配下のすべてのページがこれに当たる場合に限り、ルートレイアウトは自身が `ssr = false` を export する場合に限り対象外です。ただし、SvelteKit がサーバーで import しないレイアウトのファイル（[correctness/server-browser-global](/ja/rules/correctness/server-browser-global) を参照）は、どちらの条件も満たさなくても対象外です。SvelteKit の状態管理ドキュメント: 「SSR を使っていないなら、あるユーザーのデータが別のユーザーに漏れる心配はありません」。そのファイルの load はサーバーで実行されないため、リクエストのデータが共有サーバーインスタンスを通ることはありません。この除外は universal ファイルに限られるため、`ssr` の値に関わらず常にサーバーで実行される `+page.server.ts` は引き続き検出されます。

拡張子なしの `….svelte` という specifier は、解決時に `….svelte.ts` へ正規化されます。そのため、コンポーネント `X.svelte` を import していて、同名の `$state` を持つ `X.svelte.ts` が並存する場合、検出結果がコンポーネント側の import に誤って紐づくことがあります（まれな命名の偶然です）。

## なぜ重要か

ブラウザではユーザーごとに別々のモジュールインスタンスが作られますが、サーバーにはちょうど1つしかなく、全リクエストがそれを共有します。ユーザーごとのデータを入れれば、ユーザー同士が互いのデータを見てしまいます。入れなくても、サーバー側の読み取りは起動時の古い値のままで、現在のユーザーのブラウザが見ている値と一致しません。

## 修正方法

サーバーで実行されるコードでは共有モジュール状態に頼らず、`load` からデータを返して `page.data` か context API で渡します。

```ts +page.server.ts
import { quizState } from '$lib/quiz.svelte.js'; // ❌ サーバー上では全ユーザーで1インスタンス

export async function load({ locals }) {
  return { bookmarks: await db.bookmarksFor(locals.user) }; // ✅
}
```

モジュールが本当にクライアント専用なら、server ファイルから import しない構造に変えます。import が意図的で安全なら、その直前に `// svelte-vitals-disable-next-line security/shared-state-import` を書いてください。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` / `.ts` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line security/shared-state-import` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'security/shared-state-import': 'off'
  }
};
```
