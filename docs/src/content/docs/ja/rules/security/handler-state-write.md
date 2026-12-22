---
title: security/handler-state-write · handler から import した状態への書き込み
description: load 関数や action が、import したモジュールの状態に書き込んでいます。サーバーではこの状態を全リクエストで共有します。
---

**重大度:** critical · **カテゴリ:** security

## チェック内容

サーバーで実行される handler（`load`、form action、`+server` の HTTP handler、`hooks.server` の handler、`*.remote.ts` のリモート関数。同じファイルの名前で export した handler と `sequence(…)` に渡した関数の扱いは [correctness/server-browser-global](/ja/rules/correctness/server-browser-global) と同じです）の内部から、**import した binding** への書き込みを検出します。対象はプロパティ代入（`state.user = …`）、インクリメント/`delete`、`.set(...)` / `.update(...)` 呼び出しです。

universal な `+page.ts`/`+layout.ts` の load も対象です。SSR 時はサーバーで実行されるためです。

検出しないもの:

- ルートがサーバーでレンダリングされない universal な `+page.ts`/`+layout.ts`。ページ自身の `+page` ファイル、続いてレイアウトチェーン（`+page@`/`+layout@` によるリセットに従います）の順にたどり、最も近い `ssr` の export が `ssr = false` なら、そのルートはサーバーでレンダリングされません。`svelte.config.js` の `kit.router.type: 'hash'` か、Vite 設定の `sveltekit()` に渡すオプションの `router.type: 'hash'` を指定したアプリでは、どのルートもサーバーでレンダリングされません。`ssr = dev`（`dev` は `$app/environment` か SvelteKit 3 の `$app/env` のもの）は、本番ビルドでの値である `false` として扱います。それ以外の値で export された `ssr` は、SSR を再び有効にするものとみなします。同じ階層の universal モジュール（`+page.ts`/`+layout.ts`）と server モジュールの両方が export している場合は、SvelteKit と同じく universal 側を採用します。レイアウトは配下のすべてのページがこれに当たる場合に限り、ルートレイアウトは自身が `ssr = false` を export する場合に限り対象外です。ただし、SvelteKit がサーバーで import しないレイアウトのファイル（[correctness/server-browser-global](/ja/rules/correctness/server-browser-global) を参照）は、どちらの条件も満たさなくても対象外です。その load はサーバーで実行されないため、全リクエストが共有するサーバー上の状態に書き込むことはありません。`+page.server.ts` は `ssr` の値に関わらず常にサーバーで実行されるため、server 系のファイルはこの除外の対象外です。
- 読み取り、その他のメソッド呼び出し（`logger.info(…)`）、ローカル変数への書き込み。
- ブラウザでしか実行されない書き込み。`if (!browser) return;` のような早期 return の後、`if (browser)` の中、`browser && …` の右辺にあるものです（`browser` は `$app/environment` か SvelteKit 3 の `$app/env` のもの、または `typeof window` の判定）。ブラウザでは、訪問者ごとにモジュールのコピーを持つためです。ガードのサーバー側にある書き込み（`if (!browser) user.set(…)`）は引き続き報告します。
- `$app/server` の `prerender(…)` だけに渡した関数の中の書き込み。ただし `dynamic: true` を指定した場合は検出します。SvelteKit がビルド時に実行するため、リクエスト間で共有されません。
- インストール済みパッケージからの import への `.set()`/`.update()`。
- 引数が更新関数（関数リテラル、またはモジュール内で関数に束縛した名前）でない `.update()`。ストアの `update` は更新関数を受け取りますが、データベースクライアントの `update` はテーブルやオプションを受け取ります（`prisma.post.update({ … })`、`db.update(table)`）。クライアントをどこから import していても同じです。
- サーバー専用の場所にある **永続化クライアント**への `.set()`/`.update()`。Drizzle の `db.update(...).set(...)` のような呼び出しは永続化であり、共有状態への書き込みではないためです。サーバー専用の場所は次の 3 つです。`src/lib/server`（ディレクトリエントリポイントの `import { db } from '$lib/server'` とその配下すべて）、`src/routes` と `static` の外にあるその他の `server` ディレクトリ、名前に `server` セグメントを持つファイル（`db.server.ts`）。これらは SvelteKit 3 がサーバー専用として扱う場所で、svelte-vitals は SvelteKit 2 のプロジェクトにも同じ扱いを適用します。

この除外は解決後のパスに対して働くので、alias（`$lib/server/`）経由でも相対パス（`../../lib/server/db`）経由でも同じように適用されます。`..` でプロジェクトルートの外へ抜ける specifier は、保守的にリポジトリ内の共有状態としては扱いません。

除外の条件は場所だけではありません。svelte-vitals は対象モジュールを読み、export がインメモリコンテナで**ない**場合にのみ除外します。`new Map`/`Set`/`WeakMap`/`WeakSet`、オブジェクト・配列リテラル、`svelte/store` の `writable(…)` のいずれかで初期化された export は、メモリ上に置かれたストア（リクエストごとに上書きされる単一の共有インスタンス）なので、サーバー専用の場所でも検出します。プロパティがすべて関数（モジュール内の関数や関数リテラル。`export const data = { get, set }`）のオブジェクトリテラルはデータを持たないので、ストアとは見なしません。その `.set()` は自身のメソッドの呼び出しです。ただし spread で組み立てたオブジェクトリテラル（`{ ...models, ...handlers }`）は例外です。たいていはデータベースクライアントや import したモジュールをまとめたファサードなので、自身のプロパティのどれかがコンテナである場合（`{ ...defaults, hits: new Map() }`）に限りストアとみなします。

```ts src/lib/server/store.ts
export const db = new Map(); // handler から db.set(...) すると検出
export const client = drizzle(url); // コンテナリテラルではないので除外
```

コンテナだと断定できないものはすべて除外のままなので、実クライアントのラッパー、他のライブラリのストア（データベースを包んでいることがあります）、re-export、読めないモジュールが誤検知になることはありません。その代わり見落としがあります。ローカルのファクトリやクラスで作ったストア、関数だけのオブジェクトがクロージャで抱える状態、間接的に export したストア（`export { x }` や re-export）は、サーバー専用の場所では検出しません。読み込むのは handler が実際に書き込んでいるモジュールだけです。

サーバー専用の場所の外では、既定の扱いが逆になります。handler からリポジトリ内の import への `.set()`/`.update()` は、対象モジュールがその binding をクライアントだと示さない限り検出します。クライアントとみなすのは次の 2 つです。1 つはクラスの `new` で初期化した export で、クラスはインストール済みパッケージのもの（名前で import したものと、`new Redis.Cluster(…)` のようにパッケージの import からたどったもの）か、そのモジュールで宣言され何も継承せず `Map`/`Set`/`WeakMap`/`WeakSet` のフィールドも持たないものに限ります（`export const kv = new KvService()`）。もう 1 つはインストール済みパッケージの関数の呼び出しで初期化した export です（`drizzle(url)` や `createClient(…)`）。パッケージかどうかは、アプリの SvelteKit の alias を先に解決してから判断します。名前が `svelte` で始まるパッケージ（`svelte/store` など）や名前に `store` を含むパッケージのストア生成関数はクライアントではないので、`export const user = writable(null)` は引き続き検出します。

## なぜ重要か

SvelteKit の状態管理ドキュメントが「NEVER DO THIS」と明記するパターンです。サーバーは、全ユーザーが共有する長寿命の1プロセスです。あるリクエスト中に書き込まれたモジュール状態は、次のリクエストが来てもそこに残っています。そこにリクエストごと・ユーザーごとのデータが入っていれば、あるユーザーのデータが別のユーザーに漏れる可能性があります。開発中はユーザーが1人なので完璧に動き、本番で静かに壊れます。

ただし、検出されたすべての書き込みがリークとは限りません。IP やURL、キャッシュキーのような個人に紐づかない値をキーにしたレートリミッターやメモ化キャッシュは、無害な形です。ユーザー間でデータを共有すること自体が設計上の目的であり、それは問題ありません。同じ呼び出し形からどちらも生まれるため、この検出は書き込みそのものに対して機械的に発火します。どちらに該当するかはレビューして確認してください。

## 修正方法

保存せず、データを返します。

```ts +page.ts
import { user } from '$lib/user';

export async function load({ fetch }) {
  const response = await fetch('/api/user');
  user.set(await response.json()); // ❌ サーバー上では全リクエストで共有される

  return { user: await response.json() }; // ✅ リクエストごとの page data
}
```

ユーザー別のデータは cookies/`locals` とデータベースに置き、load したデータは `page.data` か context API でコンポーネントに渡します。書き込みが本当に、個人に紐づかないデータをキーにしたレートリミッターやメモ化キャッシュなら、その直前に `// svelte-vitals-disable-next-line security/handler-state-write` を書いてください。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` / `.ts` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line security/handler-state-write` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'security/handler-state-write': 'off'
  }
};
```
