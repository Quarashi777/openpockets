# 06. レシートAI分類の仕様

## 6.1 方式

Claude API（Messages API）に画像を直接渡し、日付・金額・店名・カテゴリを一度に判定させる。
OCRとルールベース分類は使わない。

## 6.2 呼び出し条件

- 呼び出すのは `analyzeReceipt()` の中の1回のみ。同じ画像に対して自動リトライしない（ユーザーが再実行を押した場合のみ再呼び出し）。
- APIキーは Script Properties の `ANTHROPIC_API_KEY` から読む。コードに直接書かない。
- モデルは `settings.anthropic_model` から読む。

## 6.3 画像の前処理（フロント側）

1. `FileReader` で読み込み、`canvas` にリサイズ描画（長辺1600px上限、縦横比維持）
2. `toDataURL('image/jpeg', 0.8)` でJPEG化
3. base64部分のみをサーバーに送る

目的：API費用と転送量を抑えつつ、レシートの文字が読める解像度を保つため。

## 6.4 リクエスト

`UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', ...)`

ヘッダー：

```
x-api-key: <ANTHROPIC_API_KEY>
anthropic-version: 2023-06-01
content-type: application/json
```

ボディ：

```json
{
  "model": "<settings.anthropic_model>",
  "max_tokens": 4096,
  "system": "<システムプロンプト>",
  "messages": [
    { "role": "user", "content": [
      { "type": "image", "source": { "type": "base64", "media_type": "image/jpeg", "data": "<base64>" } },
      { "type": "text", "text": "<カテゴリ一覧と指示>" }
    ]}
  ]
}
```

## 6.5 システムプロンプト（英語・そのまま使う）

```
You extract structured data from Thai retail receipts.
Return ONLY a JSON object, no markdown fences, no explanation.
The receipt may be in Thai or English. Amounts are in Thai Baht (THB).
If a value cannot be read with confidence, use null for that field.
Never invent a value that is not visible on the receipt.
```

## 6.6 ユーザーメッセージのテキスト部（テンプレート）

`{{CATEGORIES}}` には、その事業の `active=TRUE` の収入・支出カテゴリを
`- <type> | <id> | <name_en> | <keywords>` の形で1行ずつ入れる。
`{{TODAY}}` には Asia/Bangkok の今日の日付を入れる。

```
Extract the following fields from this receipt image.

Today's date is {{TODAY}} (Asia/Bangkok).

Available categories (choose exactly one row and use its type and id):
{{CATEGORIES}}

Return JSON with exactly these keys:
{
  "type": "income or expense",
  "date": "YYYY-MM-DD or null",
  "amount": number or null,
  "vendor": "store name as printed, or null",
  "category_id": "one id from the list above",
  "confidence": number between 0 and 1
}

Rules:
- "amount" must be the final transaction total, after discounts, as a plain number without separators or currency symbols.
- "type" and "category_id" must come from the same category row.
- If the receipt shows no year, assume the current year. If the printed year looks like a Buddhist Era year (2560-2600), convert it to the Gregorian year by subtracting 543.
- If no category clearly matches, use the id ending in "_other".
- "confidence" is your overall confidence in the extracted date, amount and category together.
```

## 6.7 レスポンス処理

1. `content[0].text` を取り出す
2. 前後の空白やコードフェンスを除去してから `JSON.parse`
3. パースに失敗した場合、または `amount` が null の場合は `AI_FAILED` を返す
4. `type` が `income` / `expense` でない場合、または `category_id` が同じ `type` のリストに存在しない場合は、その事業・推定種別の `_other` カテゴリに置き換え、`confidence` を0.3に下げる。種別も決められない場合は `AI_FAILED` を返す
5. `date` が未来日の場合は今日の日付に置き換える
6. 結果はそのまま保存せず、必ず画面で確認させてから `createTransaction()` で保存する

## 6.8 失敗時の扱い

| 状況 | 動作 |
|---|---|
| HTTPエラー（4xx/5xx） | `AI_FAILED` を返す。レスポンス本文は `console.error` にのみ出力し、画面には出さない |
| タイムアウト | `AI_FAILED` を返す |
| JSONパース失敗 | `AI_FAILED` を返す |
| 金額が読めない | `AI_FAILED` を返す |

いずれの場合も、画面は手入力フォームに切り替わり、選択済みの画像は保持する。ユーザーの入力が失われないことを最優先する。

## 6.9 精度改善（フェーズ2以降）

ユーザーがAIの分類を修正した場合、`vendor` と修正後の `category_id` の組を `categories.keywords` に追記する案がある。フェーズ1では実装しない。

## 6.10 商品明細の追加出力

従来フィールドは後方互換のため維持し、`receipt_summary`と`items`を追加する。金額は小数文字列またはnullで返させ、サーバーでサタン整数へ変換する。各明細は商品名、数量、単価、値引前金額、商品値引き、商品税、税区分、カテゴリ、最終金額を持つ。

- 値引きは印字上の符号にかかわらず正の絶対値へ正規化し、1回だけ減算する。
- 最終金額が値引後なら再値引きしない。内税は再加算せず、外税だけ未反映位置で加算する。
- 読めない値はnullのまま返し、合計合わせの架空明細・値引き・税・端数を生成させない。
- 不正な商品カテゴリは同じ取引種別の`*_other`へ落とすが、金額や数量は推測しない。
- AI結果は未確定であり、確認画面で利用者が修正・確認した後だけ保存APIへ送る。
