# 06. レシートAI分類の仕様

## 6.1 方式

設定で選んだAI接続先（Anthropic / Google Gemini / OpenAI互換）の画像対応モデルに画像を直接渡し、日付・金額・店名・カテゴリを一度に判定させる。
OCRとルールベース分類は使わない。接続先ごとのリクエスト形式・モデル一覧・画像モデルの絞り込みは `22-multi-provider-ai-design.md`（22.2〜22.4、第4段階）を参照。プロンプト（6.5、6.6）と結果の正規化（6.7）はどの接続先でも同じ。

## 6.2 呼び出し条件

- 呼び出すのは `analyzeReceipt()` の中の1回のみ。同じ画像に対して自動リトライしない（ユーザーが再実行を押した場合のみ再呼び出し）。
- APIキーは接続先ごとの Script Properties（`ANTHROPIC_API_KEY`、`GEMINI_API_KEY` など）から読む。コードやシートに書かない。キーは設定画面から登録する。
- 接続先・モデル・思考の深さは `settings` の `ai_provider`、`ai_model`、`ai_effort`、`ai_thinking` から読む（`ai_provider` の行が無い古いシートは `anthropic_model` / `anthropic_effort`）。
- 解析時は接続先とモデルが空でないことだけ確かめ、モデル一覧は取りに行かない。

## 6.3 画像の前処理（フロント側）

1. `FileReader` で読み込み、`canvas` にリサイズ描画（長辺1600px上限、縦横比維持）
2. `toDataURL('image/jpeg', 0.8)` でJPEG化
3. base64部分のみをサーバーに送る

目的：API費用と転送量を抑えつつ、レシートの文字が読める解像度を保つため。

## 6.4 リクエスト

以下は Anthropic の場合の例。Gemini と OpenAI互換の形式は `22-multi-provider-ai-design.md` を参照。出力の上限はどの接続先も 16,384 トークンで、上限に達して打ち切られたら `AI_TRUNCATED`。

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
  "model": "<settings.ai_model>",
  "max_tokens": 16384,
  "system": "<システムプロンプト>",
  "messages": [
    { "role": "user", "content": [
      { "type": "image", "source": { "type": "base64", "media_type": "image/jpeg", "data": "<base64>" } },
      { "type": "text", "text": "<カテゴリ一覧と指示>" }
    ]}
  ]
}
```

## 6.5 システムプロンプト（英語・そのまま使う。`Thai Baht (THB)` の部分は設定の通貨名とコードを入れる。既定は下のとおり）

```
You extract structured data from Thai retail receipts.
Return ONLY a JSON object, no markdown fences, no explanation.
The receipt may be in Thai or English. Amounts are in Thai Baht (THB).
If a value cannot be read with confidence, use null for that field.
Never invent a value that is not visible on the receipt.
```

## 6.6 ユーザーメッセージのテキスト部（テンプレート）

`{{CATEGORIES}}` には、その簿帳の `active=TRUE` の収入・支出カテゴリを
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
4. `type` が `income` / `expense` でない場合、または `category_id` が同じ `type` のリストに存在しない場合は、その簿帳・推定種別の `_other` カテゴリに置き換え、`confidence` を0.3に下げる。種別も決められない場合は `AI_FAILED` を返す
5. `date` が未来日の場合は今日の日付に置き換える
6. 結果はそのまま保存せず、必ず画面で確認させてから `createTransaction()` で保存する

## 6.8 失敗時の扱い

| 状況 | 動作 |
|---|---|
| HTTPエラー（下の表の状態） | 状態ごとのエラーを返す。それ以外の状態は `AI_FAILED` |
| タイムアウト | `AI_FAILED` を返す |
| JSONパース失敗 | `AI_FAILED` を返す |
| 金額が読めない | `AI_FAILED` を返す |

いずれの場合も、画面は手入力フォームに切り替わり、選択済みの画像は保持する。ユーザーの入力が失われないことを最優先する。

診断ログ（`AI diagnostic`）には接続先・状態・エラー種別・停止理由・モデル・usage だけを出す。キー・画像・応答の本文は出さない。

| HTTP状態 | code | 文言 |
|---|---|---|
| 400 | AI_REQUEST | `คำขอวิเคราะห์ไม่ถูกต้อง กรุณาลองใหม่` |
| 401 | AI_AUTH | owner: `API key ของ AI ใช้ไม่ได้ กรุณาลงทะเบียน API key ใหม่ในการตั้งค่า` / member: `AI ใช้งานไม่ได้ชั่วคราว กรุณาแจ้งเจ้าของระบบ` |
| 403 | AI_FORBIDDEN | `ไม่มีสิทธิ์ใช้ AI รุ่นที่ตั้งค่าไว้` |
| 404 | AI_NOT_FOUND | `ไม่พบ AI รุ่นที่ตั้งค่าไว้` |
| 429 | AI_RATE_LIMIT | `ใช้ AI ครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่ภายหลัง` |
| 503、529 | AI_OVERLOADED | `AI กำลังทำงานหนัก กรุณาลองใหม่ภายหลัง` |
| キー未登録 | AI_KEY_MISSING | owner: `ยังไม่ได้ลงทะเบียน API key กรุณาลงทะเบียนในการตั้งค่า AI` / member: `AI ยังไม่พร้อมใช้งาน กรุณากรอกข้อมูลเองและแจ้งเจ้าของระบบ` |

- 文言はサーバーで owner 向けに作り、`analyzeReceipt` だけ利用者が member なら置き換える。接続テスト・キー登録・モデル一覧は owner しか使わない
- キー登録のときに確認が 400・401・403 で失敗したら `AI_KEY_INVALID`（`API key ไม่ถูกต้อง กรุณาตรวจสอบ API key`）
- 詳細と経緯は `22-multi-provider-ai-design.md` 22.9 と「キー登録で確認に失敗したときの文言」

レシート画像の保存（解析のあと、保存時）の失敗は、`RECEIPT_STORAGE_QUOTA`（保存した本人の Google Drive の容量がいっぱい）と `RECEIPT_STORAGE_ACCESS`（それ以外。フォルダにアクセスできない等）に分ける。見分け方は `05-apps-script-api.md` の「レシート画像の保存」。

## 6.9 精度改善（フェーズ2以降）

ユーザーがAIの分類を修正した場合、`vendor` と修正後の `category_id` の組を `categories.keywords` に追記する案がある。フェーズ1では実装しない。

## 6.10 商品明細の追加出力

従来フィールドは後方互換のため維持し、`receipt_summary`と`items`を追加する。金額は小数文字列またはnullで返させ、サーバーでサタン整数へ変換する。各明細は商品名、数量、単価、値引前金額、商品値引き、商品税、税区分、カテゴリ、最終金額を持つ。

- 値引きは印字上の符号にかかわらず正の絶対値へ正規化し、1回だけ減算する。
- 最終金額が値引後なら再値引きしない。内税は再加算せず、外税だけ未反映位置で加算する。
- 読めない値はnullのまま返し、合計合わせの架空明細・値引き・税・端数を生成させない。
- 税額は記載がある場合のみ抽出し、なければnullを返す。税率（7% VATなど）から計算しない。
- 税は表示のみ。フォームに税込/税別・税額の入力欄と「支払い状況」の選択は出さない（記録時点で支払い済みのため常に`confirmed`）。税額があるときだけ「ภาษี (ตามใบเสร็จ)」と一覧の「ภาษีในใบเสร็จ」に表示する。AIの税区分が`unknown`のときは、税額0なら`none`、それ以外は`inclusive`として扱い、支払合計に加算しない。
- 不正な商品カテゴリは同じ取引種別の`*_other`へ落とすが、金額や数量は推測しない。
- AI結果は未確定であり、確認画面で利用者が修正・確認した後だけ保存APIへ送る。
