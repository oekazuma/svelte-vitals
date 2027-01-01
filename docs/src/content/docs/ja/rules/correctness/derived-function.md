---
title: correctness/derived-function · $derived に渡した関数
description: '$derived は式を受け取るので、$derived(() => …) は計算結果ではなく関数を保存します。関数を渡すのは $derived.by です。'
---

**重大度:** warning（すべて呼び出して読む場合は info。後述） · **カテゴリ:** correctness

## チェック内容

`$derived` に関数を渡し、その関数が計算する値をコンポーネントが使っている箇所を検出します。

```svelte
<script>
  let name = $state('');
  const valid = $derived(() => name.length > 0);
</script>

<button disabled={!valid}>保存</button>
```

`$derived` は式を受け取るので、`valid` は関数そのものになります。重大度は、名前の読み方で決まります。

- 呼び出さずに読むと **warning** です。関数は常に真と判定され、文字にすると自身のソースが表示され、要素も持ちません。`{#if valid}`、`{total}`、`{#each items}` はどれも誤動作します。
- `{total()}` のように、すべて呼び出して読んでいれば **info** です。値は正しいものの `$derived` は働いておらず、読むたびに関数が動きます。

検出は宣言ごとに 1 件で、宣言の行に付きます。warning のメッセージは、呼び出さずに読んでいる最初の行も示します。

次のものは検出しません。

- 引数を取る関数、async 関数、ジェネレーター、何も返さない関数、別の関数を返す関数
- 自分の外にある変数を書き換える関数
- イベントハンドラー、コンポーネントの prop、カスタム要素のプロパティ、アクション、ほかの関数へ渡すだけの名前。受け取る側が関数を求めている可能性があります。
- `onclick={() => refresh()}` のように、呼び出すだけで結果を使わない名前
- あとで代入し直している名前

## なぜ重要か

コンパイラは警告を出しません。上の例では `!valid` が常に `false` なので、ボタンは無効になりません。コードは正しく見えるため、効かない検証や空のままの一覧として、あとから気づくことになります。

呼び出して読む書き方では、画面に正しい値が出るので間違いに気づけません。重い絞り込みや並べ替えも、読む回数だけ、更新のたびに実行されます。`$derived` を使えば 1 回で済むはずの計算です。

## 修正方法

関数を `$derived.by` に渡し、名前は呼び出さずに読みます。

```svelte
<script>
  let name = $state('');
  const valid = $derived.by(() => name.length > 0);
</script>

<button disabled={!valid}>保存</button>
```

式 1 つで書けるなら関数は不要で、`$derived(name.length > 0)` と書けます。

`$derived.deep` も式を受け取ります。関数を渡すときは、Svelte 5.64 以降の `$derived.deep.by` を使います。

`$derived.by` は、読んだ state が変わるまで結果を保持します。`Date.now()` や `document.title` のように時計やページを読む関数では、最初の値がそのまま残ります。呼び出すたびに計算し直したい場合は、`$derived` を外して普通の関数にします。

## 制限事項

読むのは、コンポーネントの `<script>` のトップレベルだけです。クラスや `.svelte.ts` モジュールの中の `$derived` は、読んでいる箇所が別のファイルにあるため判定しません。

## モードによる違い

ありません。このルールが読むのは同じ `.svelte` のソースファイルなので、CLI、Vite プラグインのビルド、ライブダッシュボードの静的ベースラインのいずれでも結果は同一で、レンダリング済み HTML の解析で再評価されることもありません。`--route` で実行範囲を絞ると、このルールは動きません。コンポーネント単位のルールには、検出を結び付けるルートがないためです。

## 無効化

個別に抑制するには、対象行の直前に `// svelte-vitals-disable-next-line correctness/derived-function` を置きます。ルールごと無効化するには、次のように設定します。

```js svelte-vitals.config.js
export default {
  rules: {
    'correctness/derived-function': 'off'
  }
};
```
