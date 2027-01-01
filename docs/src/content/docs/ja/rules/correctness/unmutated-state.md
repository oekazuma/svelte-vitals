---
title: correctness/unmutated-state · 変更されない $state
description: 一度も変更しない $state は、const（または $state.raw）で十分です。
---

**重大度:** info · **カテゴリ:** correctness

## チェック内容

コンポーネント内のどこでも書き込まれず、外部にも渡らない `let x = $state(...)` を検出します。スクリプトの宣言と `{let …}`／`{const …}` タグの宣言の両方が対象です。再代入も、変更（`x.a = …`、`x.push()`、その全体か一部を受けたローカル経由の `const rows = x; rows.push(r)`、`const row = x[i]; row.done = true`、`for (const row of x) row.done = true`）も、バインド（`bind:value={x}`）も、関数やコンポーネントへの受け渡しもないものです。getter（`get x() { return x; }`）で外へ渡す場合も、値がプリミティブでなければ検出しません。その全体か一部を受けたローカルを渡す、バインドする、外へ渡す場合も、state を渡したものとして扱います（`const rows = x; save(rows)`、`<List {rows} />`）。タグで宣言した state は、入れ子のブロックのタグがその一部を受けることがある場合（`{#if open}{const rows = x}…{/if}`）も検出しません。そのローカルの行き先は追わないためです。初期値がリテラルのプリミティブ（`0`、`''`、`null`）か省略されている state でのメソッド呼び出しは、その値を変更できないので変更に数えません。`let n = $state(0); n.toFixed(2)` や、何もバインドしない要素参照の `let el = $state<HTMLElement>(); el.focus()` がこれに当たります。それ以外の state でのメソッド呼び出しは、変更として扱います。ただし `includes`、`has`、`split`、`trim`、`toString`、`getTime` のように、読むだけで state の一部を返さないメソッドは変更に数えません。`find`、`filter`、`at`、`get` は返した要素を通じて state を書き換えられるので、変更として扱います。

`use:`／`transition:`／`animate:` ディレクティブに渡した state も検出しません。受け取った側が参照を保持し、静的解析には見えない形で変更しうるためです。関数が `return` で返す state も、同じ理由で検出しません。オブジェクトや配列の値に入れた state（`setContext('form', { lang })`、`const payload = { ids }`）も、初期値か型引数からオブジェクトを持つと分かる場合は検出しません。たとえば `$state({})`、`$state([])`、`$state(new Date())`、`$state(saved ?? {})`、`$state<string[]>(…)`、`$state<Record<string, string>>(…)` のような組み込みのオブジェクト型です。アプリ独自の型名はプリミティブの別名でありうるので、判断に使いません。数えるのは state そのものか、その全体を受けたローカル（`const ids = list`）だけで、`{ count: state.count }` は state ではなくプロパティを入れているので当たりません。スプレッド（`[...list, x]`）は state をコピーするので、これには当たりません。プリミティブを持つかもしれない state も、オブジェクトに入るのはその値のコピーなので、これには当たりません。

## なぜ重要か

変更されない `$state` は、使わないリアクティビティ（deep proxy と依存追跡）のコストを払っています。`const` の方が明確で軽量です。値をまるごと差し替えるだけ（プロパティは変更しない）なら `$state.raw` が適します。

## 修正方法

```svelte
<script>
  // let title = $state('Dashboard'); の代わりに
  const title = 'Dashboard';

  // まるごと差し替えるが deep mutate しないなら $state.raw:
  let data = $state.raw(initial);
  data = nextValue;
</script>
```

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` / `.ts` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネントスコープのルールには、検出を紐づけるルートが無いためです。

## 無効化

個別に抑制するには、対象行の直前に、`<script>` 内なら `// svelte-vitals-disable-next-line correctness/unmutated-state` を、マークアップ内なら `<!-- svelte-vitals-disable-next-line correctness/unmutated-state -->` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/unmutated-state': 'off'
  }
};
```
