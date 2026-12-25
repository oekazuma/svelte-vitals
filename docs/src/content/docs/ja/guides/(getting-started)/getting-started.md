---
title: はじめに
description: svelte-vitals をインストールして、数秒で最初のヘルスチェックを実行しましょう。
sidebar:
  order: 1
---

## svelte-vitals とは？

svelte-vitals は、SvelteKit 向けの静的検査ツールです。ソースコードを読み、Correctness、Accessibility、Performance、Security、Architecture、SEO の6カテゴリについて、ルールに当てはまった箇所をルートごととサイト全体で報告します。

CLI はソースコードだけで完結します。レイアウトチェーンをたどりながら `<svelte:head>` ブロックを解析して各ルートの実効 `<head>` を解決し、コンポーネント本体を読むルールもそのまま実行します。`src/app.html` 自身の `<head>` も対象です。`src/hooks.server.ts` の `handle` が `transformPageChunk` でそこにあるコメント全体（`<!--seo-head-->`）を置き換える場合は、そのブロックが持ちうる title・description・canonical・`og:*`・`twitter:card`・robots のタグが、ソースでは決まらない値で全ルートにあるものとみなします。ページ自身の `load` が常にリダイレクトするか SvelteKit の `error()` を投げる場合（`+page.ts` または `+page.server.ts` の `load` のどの経路も `redirect()` か `error()` に到達する場合。`if`/`else` の両方の分岐、`catch` がリダイレクトまたは再 throw する `try`、リダイレクトを返すガード（`if (!user) return redirect(…)`）、常にそうなる同じファイル内の関数の呼び出しもたどります。ルートの階層のどのモジュールも `prerender` を export していなければ、`$app/environment` か SvelteKit 3 の `$app/env` の `building` への `if (building)` は、毎回のリクエストと同じく通らないものとして読みます。import したファクトリで作る `load`（`export const load = createRedirect(…)`）は、ファクトリが返す関数が常にそうなる場合に対象になります。最初の終了が、アプリ自身のモジュールがリテラル `false` として export するフラグ（`FLAG` かオブジェクトリテラルの `FLAGS.member`）への `if (!FLAG)` である場合も含みます）、そのページ自体は描画されないため、ルート単位の検査は対象外です。ページや上位レイアウトのコンポーネントのスクリプトが描画のたびに例外を投げる場合（トップレベルの `throw` や `redirect()`・`error()` の呼び出し）も同様です。ルート直下以外のレイアウトの `load` が常にそうなる場合、その配下のページも描画されないため、同じく対象外です。`src/hooks.server.ts` の `handle` が `resolve` を呼ぶ前に毎回応答するルートも同じく対象外です（`event.url.pathname` だけを `=== '/x'` か `.startsWith('/x')` で調べ、本体が return か throw する `if`）。ただし、アプリが `kit.paths.base` を設定している場合や `src/hooks.ts` を持つ場合は除きます。`src/hooks.ts` の `reroute` が、そのルートを別のパスで描画することがあるためです。コンポーネントのルールは、これらのファイルも読みます。実行中のサイトもブラウザも必要ありません。プリレンダリングされたページについては、[Vite プラグイン](/ja/guides/plugin-mode)が同じルールを「実際にビルドされた HTML」に対して実行します。動的な値が残らないぶん、こちらのほうが正確です。

## 見つけられないこと

svelte-vitals はアプリを動かしません。次のような不具合は、指摘が出ないまま通ることがあります。

- レイアウトの `load` が再実行されず、ヘッダーの件数が古いまま残る
- 保存すると、フォームの欄が空になる
- 新しいページが、誰に何を見せてよいかといったアプリ独自の決まりを守っていない

指摘が 0 件でも、絞り込みや抑制のあとに残った指摘がないというだけです。変更が正しいという意味ではありません。AI エージェントに使わせるときも、見直しをやめる理由にはしないでください。

## 前提条件

Node.js 24.16 以降が必要です。

## インストール

一度だけ実行する場合はインストール不要です。

```bash
npx svelte-vitals@latest
```

開発依存として追加する場合：

```bash
npm install --save-dev svelte-vitals
# または
pnpm add -D svelte-vitals
```

## 最初の実行

任意の SvelteKit プロジェクトのルートで実行してください。

```bash
npx svelte-vitals@latest --verbose
```

サブディレクトリを指定する場合：

```bash
npx svelte-vitals@latest ./apps/web --verbose
```

出力例（`--verbose` を付けると、件数だけでなく、パスした各項目を個別に表示します）。

```text
Svelte Vitals  ·  static mode

Health: 79/100
SEO Score: 79/100   (route avg 96 · capped at 79: critical present)

Critical (1)
────────────────────────
✗ seo/title-presence  Missing <title>
            /none
            src/routes/none/+page.svelte

Passed (3)
────────────────────────
✓ seo/title-presence  <title>  /blog
✓ seo/title-presence  <title>  ↯ dynamic  /dynamic
✓ seo/title-presence  <title>  /static

↯ = set dynamically (verified at runtime).
```

`↯` マーカーは、値が動的に設定されていること（例:`<title>{data.title}</title>`）を示します。動的なタイトルはパス扱いで、svelte-vitals が指摘するのは本当に欠けているか空のメタデータだけです。`--verbose` を付けない場合、`Passed` セクションは件数のみ（`Passed (3)`）に折りたたまれ、この脚注も表示されません（画面上に説明対象の `↯` マーカーが無いためです）。

## 終了コード

| コード | 意味                                                                                   |
| ------ | -------------------------------------------------------------------------------------- |
| `0`    | 失敗する検出結果なし                                                                   |
| `1`    | クリティカルな検出結果が存在する（または `--fail-on` / `--min-health` の閾値に達した） |
| `2`    | 実行エラー（SvelteKit プロジェクトでない、または内部エラー）                           |

これらのコードは安定しており、CI ゲートとして使用できます。

## 次のステップ

- どのパッケージを使えばいいか迷ったら、CLI、Vite プラグイン、Agent Skills を比較した [パッケージの選び方](/ja/guides/choosing-a-package) を参照してください。
- すべてのフラグについては [CLI リファレンス](/ja/guides/cli) を参照してください。
- `vite build` と連携するには [プラグインモード](/ja/guides/plugin-mode) を使用してください。
- AI エージェントにルールを教え、自ら分析させるには [Agent Skills](/ja/guides/agent-skills) を使用してください。`npx skills add oekazuma/svelte-vitals` で Claude Code / Codex / Cursor 向けに一発でインストールできます。
