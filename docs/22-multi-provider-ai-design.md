# 22. AI接続の複数社対応 設計書

作成日: 2026-10-18 / 状態: 第1〜5段階を実装済み。Anthropic と Gemini は実機確認済み。**OpenAI / xAI / OpenRouter / カスタムURL と member 向けの文言は実機で未確認**（22.16）

## 22.1 目的と範囲

- AI設定で接続先（会社）を選び、その会社のモデル一覧をAPIで取得してプルダウンに出す。新モデルが出てもコード修正を不要にする
- 対応する接続先: Anthropic / Google Gemini / OpenAI互換（OpenAI、xAI Grok、OpenRouter、カスタムURL）
- レシート解析の結果（`normalizeReceiptResult_` に渡すJSON）は、どの会社でも同じ形式にする
- 後でOSS版（OpenPockets）へ転用する。会社ごとの処理は、他のアプリでもそのまま使える独立したまとまりにする
- Meta は直接は対象外（OpenRouter 経由で使える）

## 22.2 各社のAPI仕様（2026-10-18 確認）

「確認済み」は公式ドキュメントで確認したもの。「要実機確認」は公式ページで確認しきれなかったもので、実装時に実APIの応答で確かめてから設計書を更新する。

### Anthropic
- 出典: https://platform.claude.com/docs/en/api/models/list 、既存実装（`ReceiptService.gs`、実運用で動作確認済み）
- 認証: ヘッダー `x-api-key`、`anthropic-version: 2023-06-01`（確認済み）
- 一覧: `GET https://api.anthropic.com/v1/models`（確認済み）
  - ページング: `limit`（1〜1000、既定20）、`after_id`。応答の `has_more`、`last_id` で次ページ
  - `lifecycle` 指定なしで active と deprecated が返る
  - 各モデル: `id`、`display_name`、`created_at`（RFC 3339）、`lifecycle`、`capabilities`
  - `capabilities.image_input.supported`、`capabilities.thinking.types.adaptive.supported`、`capabilities.effort.{low,medium,high,...}.supported` がある。**画像対応・thinking・effortをAPIの値で判定できる**
  - 新しい順で返る（公式: "More recently released models are listed first"）
- 解析: `POST /v1/messages`。画像は `{type:'image', source:{type:'base64', media_type, data}}`。応答は `content[]` のtextブロック、`stop_reason`（`max_tokens` で打ち切り）、`usage`（既存実装どおり）

### Google Gemini
- 出典: https://ai.google.dev/api/models 、https://ai.google.dev/api/generate-content 、https://ai.google.dev/gemini-api/docs/image-understanding 、https://ai.google.dev/gemini-api/docs/thinking
- 認証: 公式例は `?key=` クエリと `x-goog-api-key` ヘッダーの両方がある。**キーがURLに残らないよう、ヘッダーを使う**（generateContent と models.list でヘッダーが通るかは要実機確認）
- 一覧: `GET https://generativelanguage.googleapis.com/v1beta/models`（確認済み）
  - ページング: `pageSize`（最大1000）、`pageToken` / `nextPageToken`
  - 各モデル: `name`（`models/...`）、`baseModelId`、`version`、`displayName`、`supportedGenerationMethods`、`thinking`（boolean）など
  - **画像入力を示す項目はない。作成日時の項目もない**
- 解析: `POST /v1beta/{model}:generateContent`（確認済み。Interactions API もあるが、generateContent は非推奨にはなっていない）
  - 画像は `contents[].parts[]` の `inline_data`（`mime_type`、`data`）。`systemInstruction`、`generationConfig.responseMimeType: application/json`、`maxOutputTokens` を使う（フィールド名は確認済み）
  - 応答は `candidates[0].content.parts[].text`、`finishReason`、`usageMetadata`
  - 2026-10-19 に API リファレンスの後半で確認: `finishReason` の `MAX_TOKENS`（上限到達）、`STOP`、`SAFETY` など。`Part.thought`（boolean）で思考パートを見分けられる。`usageMetadata` に `thoughtsTokenCount` などがある
  - 実装: 画像は `inlineData`（`mimeType`、`data`）。proto の JSON は camelCase と snake_case のどちらも受け付ける前提で、`generationConfig` と揃えて camelCase にした（要実機確認）
  - 実装: `generationConfig.responseMimeType: 'application/json'` で JSON だけを返させる。接続テストの「Reply exactly OK.」は JSON 以外の答えになりうるが、確かめるのは HTTP 2xx だけなので影響しない
  - 思考の深さ（thinking level）はモデルごとに使える値が違い、一覧APIからは分からない

### OpenAI互換（OpenAI / xAI / OpenRouter / カスタム）
- 共通部分: `POST {baseUrl}/chat/completions`、認証 `Authorization: Bearer <key>`
  - 画像は content part `{type:'image_url', image_url:{url:'data:image/jpeg;base64,...'}}`（OpenAI vision ガイドと Gemini のOpenAI互換ページで確認済み）
  - 応答は `choices[0].message.content`、`finish_reason`（`length` で打ち切り）、`usage`
  - 出力トークン上限の名前（`max_completion_tokens` か `max_tokens` か）、`response_format: {type:'json_object'}` の各社対応は要実機確認。公式リファレンスのページは取得できなかった（403/404）
- 一覧: 接続先ごとに違う
  | 接続先 | baseUrl | 一覧API | 画像対応の判定 | 作成日時 | 出典 |
  |---|---|---|---|---|---|
  | OpenAI | `https://api.openai.com/v1` | `GET /models`（`id`、`created`、`owned_by`。ページングなし） | **項目なし** | `created`（Unix秒） | https://developers.openai.com/api/reference/resources/models/methods/list |
  | xAI | `https://api.x.ai/v1` | `GET /language-models`（`models[]`。`input_modalities`、`created` あり） | `input_modalities` に `image` | `created` | https://docs.x.ai/developers/rest-api-reference/inference/models |
  | OpenRouter | `https://openrouter.ai/api/v1` | `GET /models`（`data[]`。`architecture.input_modalities`、`supported_parameters`、`created`。既定はtext出力のモデルだけ） | `architecture.input_modalities` に `image` | `created` | https://openrouter.ai/docs/guides/overview/models.md |
  | カスタム | 利用者が入力 | `GET {baseUrl}/models`（OpenAI形式を想定） | **項目なし** | `created` があれば使う | — |

## 22.3 画像モデルの絞り込み（会社ごと）

| 接続先 | ルール |
|---|---|
| Anthropic | `capabilities.image_input.supported === true` かつ `lifecycle === 'active'`。`capabilities` が null なら除外 |
| Gemini | `supportedGenerationMethods` に `generateContent` を含む。さらに名前で除外: `embedding`、`aqa`、`tts`、`image`（画像生成）、`live`、`native-audio`、`robotics`、`computer-use`、`gemma` |
| OpenAI | 名前で除外: `embedding`、`whisper`、`tts`、`dall-e`、`gpt-image`、`moderation`、`davinci`、`babbage`、`audio`、`realtime`、`transcribe`、`search`、`sora`、`codex` |
| xAI | `input_modalities` に `image` |
| OpenRouter | `architecture.input_modalities` に `image` |
| カスタム | 絞り込まない（全件表示） |

- 名前で除外する方式は、新しい種類のモデルが出ると漏れることがある。そこで最後の安全装置として、**保存前の接続テストで小さなテスト画像（コード内の数百バイトのJPEG）を送る**。画像を読めないモデルはこのテストで失敗するので、保存されない（22.6）
- 除外語の一覧は会社ごとのファイルにまとめて置き、あとから追加しやすくする

## 22.4 ファイル構成と関数のまとまり

Apps Script は全ファイルが同じ名前空間なので、ファイル名と接頭辞で分ける。

```
src/AiProviders.gs           共通部分: 接続先の一覧、キーの保存・表示、キャッシュ、HTTP呼び出し、エラー変換
src/AiProviderAnthropic.gs   Anthropic 用（一覧・リクエスト組み立て・応答の読み取り）
src/AiProviderGemini.gs      Gemini 用
src/AiProviderOpenAiCompat.gs OpenAI互換 用（接続先ごとの一覧取得の違いもここ）
src/ReceiptService.gs        レシート固有: プロンプト、正規化、analyzeReceipt（会社ごとの処理は呼ぶだけ）
src/MasterService.gs         画面用API（設定の取得・保存・キー登録）
```

会社ごとのファイルは、同じ形のオブジェクトを1つだけ公開する。

```js
const AI_PROVIDER_ANTHROPIC_ = {
  id: 'anthropic',
  listRequest: function (key, options, cursor) {},  // -> { url, options }（一覧の1ページ分。cursor は前ページの next）
  parseList: function (body) {},                    // -> { models: [{ id, label, createdAt, efforts, thinking }], next }
  buildRequest: function (key, config, input) {},   // -> { url, options }（UrlFetchApp にそのまま渡す）
  parseResponse: function (body) {}                 // -> { text, truncated, stopReason, model, usage, errorType }
};
```

- `input` は `{ system, text, image: { mimeType, base64 } or null }`。レシートのことは何も知らない
- 会社ごとのファイルは `UrlFetchApp`・`PropertiesService`・シートを直接触らない。HTTPの実行・キー・キャッシュは共通部分が持つ。これでテストしやすく、OSS版にもそのまま持っていける
- 一覧取得もページ送りのループは共通部分（`aiListModels_`）が持ち、会社ごとのファイルは1ページ分の組み立てと読み取りだけを持つ
- 共通部分の `aiGenerate_(config, input)` が、キー取得 → `buildRequest` → `UrlFetchApp.fetch` → `parseResponse` → 安全な診断ログ をまとめて行う

## 22.5 設定・キーの保存と移行

### 設定シート（settings）
| key | 例 | 説明 |
|---|---|---|
| ai_provider | anthropic | 接続先 id（anthropic / gemini / openai / xai / openrouter / custom） |
| ai_model | claude-sonnet-5-5 | モデル id |
| ai_effort | low | 思考の深さ。使わない接続先では空 |
| ai_thinking | adaptive | Anthropic の adaptive thinking を送るか。保存時に一覧の `capabilities.thinking.types.adaptive` から決める（解析時に一覧を取りに行かないため、ここに残す） |
| ai_custom_base_url | （空） | カスタム接続先のURL。キーではないのでシートに置く |

- **移行**: `ensureSchema_` で、`ai_provider` が無ければ `anthropic` を入れ、`ai_model` / `ai_effort` に今の `anthropic_model` / `anthropic_effort` の値をコピーする。`anthropic_*` の行は消さずに残す（戻せるように）
- 移行で入れる `ai_thinking` は `adaptive`（今の動作と同じ）。`ai_provider` の行が無い間は、読み取り側も `anthropic_*` の値を使う
- 初期データ（`Config.gs:47`）は、`ai_provider=anthropic`、`ai_model=claude-sonnet-5`、`ai_effort=low`、`ai_thinking=adaptive` に置き換える。保存済みの既存環境は移行処理で今の値（claude-sonnet-5-5）をそのまま使う

### APIキー（Script Properties）
| 接続先 | プロパティ名 |
|---|---|
| anthropic | `ANTHROPIC_API_KEY`（**既存の名前をそのまま使う。移行作業は不要**） |
| gemini | `GEMINI_API_KEY` |
| openai | `OPENAI_API_KEY` |
| xai | `XAI_API_KEY` |
| openrouter | `OPENROUTER_API_KEY` |
| custom | `CUSTOM_AI_API_KEY` |

- 登録は書き込み専用。画面に返すのは `{ registered: true, last4: 'abcd' }` だけで、キー本体は画面・ログ・エラー・キャッシュに出さない
- 登録・変更・削除は、今のAI設定と同じ `requireOwner_()` で、`withMasterLock_` の中で行う
- キーを登録するときに、その接続先の一覧APIを1回呼んで、キーが有効か確かめる（無効なら保存しない）
- キャッシュのキーは `ai_models_<provider>_<SHA-256(key + baseUrl) の先頭16桁>`。キー本体は保存しない。保存期間は6時間（21600秒）。CacheService の1項目100KBの上限に収まるよう、保存する項目は `id`、`label`、`createdAt`、`efforts` だけにする

## 22.6 検証

- **保存時**（`updateAiSettings`）:
  1. 接続先が対応一覧にあり、キーが登録済みであること
  2. モデルが取得した一覧に含まれること（キャッシュを使う）
  3. effort がそのモデルで使える値であること（使わない接続先では空）
  4. 実APIの接続テスト: テスト画像と「Reply exactly OK.」を送り、成功したときだけ保存する
- **解析時**（`analyzeReceipt`）: 接続先とモデル名が空でないことだけ確認する（一覧は取りに行かない）

## 22.7 思考の深さ（effort）

| 接続先 | 扱い |
|---|---|
| Anthropic | モデルの `capabilities.effort` で使える値（low/medium/high）だけを表示。`thinking.types.adaptive` が使えるモデルだけ `thinking: {type:'adaptive'}` を送る |
| Gemini | 項目を隠し、何も送らない（モデルの既定値を使う）。使える値がモデルごとに違い、一覧APIから分からないため |
| OpenAI互換 | 項目を隠し、何も送らない。どのモデルが `reasoning_effort` に対応するか一覧APIから分からないため（OpenRouter は `supported_parameters` で判定できるが、今回は揃えて隠す） |

## 22.8 出力の上限と打ち切り

- 上限は今と同じ 16,384 トークンを、各社のパラメータ名で送る
- 打ち切りの判定: Anthropic は `stop_reason === 'max_tokens'`、Gemini は `finishReason === 'MAX_TOKENS'`、OpenAI互換は `finish_reason === 'length'`。いずれも今と同じ `AI_TRUNCATED` にする
- JSONの取り出しは今の処理（前後の ``` を外して `JSON.parse`）を共通で使う

### 第3段階（Gemini）の実機確認の項目

owner がキーを画面から登録し、次の操作で確かめる（いずれも Apps Script の実行ログに `AI diagnostic` が出る。キー・画像・本文は出ない）。

| 操作 | 確かめること |
|---|---|
| キーの登録 | `x-goog-api-key` ヘッダーで models.list が通る（ページ送り含む） |
| 一覧の表示 | 除外語で、画像を読めないモデルが消えている。残ったモデルが妥当か |
| 保存（接続テスト） | `x-goog-api-key` ヘッダーで generateContent が通る。`inlineData` の camelCase、`systemInstruction`、`responseMimeType` が受け付けられる |
| レシート解析 | 思考パートが混ざらず JSON が取り出せる。結果の形が Anthropic と同じ |

## 22.9 エラー

- HTTP の状態ごとのエラー（`receiptApiError_`）の文言で「Claude」を「AI」に変えた（第3段階）。Gemini の過負荷は 503（UNAVAILABLE）なので、529 と同じ `AI_OVERLOADED` に足した。関数は `ReceiptService.gs` に残している
- 429 と 503 は別のエラーとして扱っている。429 は `AI_RATE_LIMIT`（`ใช้ AI ครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่ภายหลัง`。回数や無料枠の上限だと分かるよう 2026-10-19 に変更）、503・529 は `AI_OVERLOADED`（`AI กำลังทำงานหนัก กรุณาลองใหม่ภายหลัง`）。2026-10-19 の Gemini での1回目の保存失敗は後者の文言だったので 503 だった。どちらだったかは実行ログの `AI diagnostic` の status でも分かる
- 診断ログは今の項目（状態、エラー種別、停止理由、モデル、usage）に接続先を足す。キー・画像・本文は出さない
- カスタムURLは `https://` だけを許す。Apps Script からは localhost に届かないので、公開URL（Cloudflare Tunnel など）が必要なことを画面の説明に書く

## 22.10 画面の変更（設定 > การตั้งค่า AI）

1. 接続先のプルダウン（Anthropic / Google Gemini / OpenAI / xAI Grok / OpenRouter / カスタム）。カスタムを選んだときだけURL入力欄を出す
2. APIキー欄: 「登録済み ••••abcd」または「未登録」と、入力欄（type=password）と登録ボタン。入力欄は登録後に空に戻す
3. モデルのプルダウン（一覧から作る）と「更新」ボタン（キャッシュを無視して取り直す）。取得に失敗したらエラーを表示し、保存済みのモデルを1つだけ選択肢に残す。保存済みがなく一覧が取れたら先頭を選ぶ
4. 思考の深さ: 使える接続先・モデルのときだけ表示し、選択肢はモデルが対応する値だけ
5. 今の「有効な設定」と「編集中の値」を分けた表示はそのまま残し、接続先の表示を足す
6. 固定の選択肢（`index.html:108`）と固定の許可リスト（`ReceiptService.gs:6`）は廃止

### 第2段階で決めた細部

- 接続先のプルダウンは、サーバーが実装済みの接続先だけを返す（`getAdminData` の `aiProviders`）。会社を足すと自動で増える
- キーの登録は `registerAiKey({provider, key})`。前後の空白を除き、空・空白入り・500文字超は `VALIDATION_ERROR`。一覧APIで有効か確かめてから保存し、失敗したら今のキーを残す。戻り値は `{id, label, registered, last4}` だけ
- 画面はキーを送ったら成功・失敗にかかわらず入力欄を空にする。キー入力欄で Enter を押すと、設定の保存ではなくキーの登録になる
- 保存済みのモデルがあればそれを選ぶ。無ければ一覧の先頭。effort は保存済みの値 → low → 一覧の先頭の順で選ぶ
- 新しいタイ語文言: `ผู้ให้บริการที่ใช้งาน`、`ผู้ให้บริการ AI`、`วาง API key ใหม่`、`บันทึก API key`、`ลงทะเบียนแล้ว ••••xxxx`、`ยังไม่ได้ลงทะเบียน`、`กรุณาวาง API key`、`กำลังตรวจสอบ API key...`、`บันทึก API key แล้ว`、`API key ไม่ถูกต้อง`、`อัปเดตรายการโมเดล`、`กำลังโหลดรายการโมเดล...`

### APIキーから接続先を判別する（2026-10-19 変更）

画面の流れを「接続先を選ぶ → キーを入れる」から「キーを入れる → 接続先を判別する」に変えた。

- 判別ルールは `AiProviders.gs` の `AI_KEY_PREFIXES` と `aiDetectProvider_(key)`。UrlFetchApp・シート・Properties に依存しない（OSS版に持っていける）。上から順に、先頭の文字で判定する（大文字・小文字は区別する）

| 先頭 | 接続先 |
|---|---|
| `sk-ant-` | Anthropic |
| `AIza`、`AQ.` | Google Gemini |
| `sk-or-` | OpenRouter |
| `xai-` | xAI |
| `sk-proj-`、`sk-` | OpenAI |

- `registerAiKey({key, provider?})`: 判別できたら判別結果を使い、画面で選んだ接続先は無視する。判別できないときだけ `provider` を使い、無ければ `AI_PROVIDER_UNKNOWN`（`ระบุผู้ให้บริการจาก API key ไม่ได้ กรุณาเลือกผู้ให้บริการ`）。まだ実装していない接続先は `AI_PROVIDER_UNSUPPORTED`（`ยังไม่รองรับผู้ให้บริการนี้ (OpenAI)` など）で、通信も保存もしない
- 先頭の文字だけを信用せず、判別した接続先のモデル一覧APIでキーが有効かを確かめてから保存する（今までどおり）。戻り値に `detected`（判別できたか）を足した
- 画面
  - API key 欄: 登録済みの接続先ごとに `Anthropic · ลงทะเบียนแล้ว ••••abcd` の形で並べる。1つも無ければ `ยังไม่มี API key ที่ลงทะเบียน`
  - 判別できたら `ตรวจพบว่าเป็น Google Gemini · บันทึก API key แล้ว` と出す
  - 判別できなかったときだけ「ผู้ให้บริการของ API key นี้」の選択欄を出す。最初は未選択（`กรุณาเลือก`）で、選ぶまで「บันทึก API key」は押せない（Enter で送ろうとしても `กรุณาเลือกผู้ให้บริการ` を出して送らない）。キーは入力欄から消えるので、選んでからもう一度貼り付ける
  - 「ผู้ให้บริการ AI ที่ใช้งาน」（使う接続先）は登録済みの接続先だけから選ぶ。新しいキーを登録しても、使う接続先は自動では切り替えない（まだ何も選ばれていないときだけ、その接続先を選ぶ）
  - カスタムURLは第4段階で足した（下の「第4段階」）
- キーの形式の確認（2026-10-19、各社の公式ページではなく、主にコミュニティや第三者の記事による）
  - Anthropic `sk-ant-`、OpenRouter `sk-or-v1-`、xAI `xai-`、OpenAI `sk-proj-`（ほかに `sk-svcacct-`、`sk-admin-`、`sk-None-`。どれも `sk-` で OpenAI と判定される）
  - Google Gemini: AI Studio は新しいキーを `AQ.` で始まる形式（Authentication Key）で発行するように変わってきている、という Google 担当者の回答がフォーラムにある。REST で `AQ.` のキーが 401 になるという報告もあったが、2026-10-19 に `AQ.` のキーで実機の登録・保存・レシート解析が成功したので、`AQ.` も Gemini と判定するルールを足した。判定後にモデル一覧APIで確かめる仕組みは変えない
- APIキー欄の `autocomplete` は `new-password`。`off` ではブラウザが保存済みのキーを入力欄に入れ直していた（不具合2）

### キー登録で確認に失敗したときの文言（2026-10-19）

- キーを登録するのは owner 本人なので、登録時のモデル一覧の確認が 400・401・403 で失敗したときは `AI_KEY_INVALID`（`API key ไม่ถูกต้อง กรุณาตรวจสอบ API key`）にする。それ以外（429、503 など）は今までどおりの文言
- 解析中・接続テストで 401 になったとき、キーが未登録のときは、使っている人の役割で文言を分ける（2026-10-19 決定）。サーバーの文言は owner 向けにし、`analyzeReceipt` だけ member なら `receiptMemberAiError_` で置き換える。接続テスト・一覧・比較関数は owner しか使わないので owner 向けのまま
  | 場面 | owner | member |
  |---|---|---|
  | 401（`AI_AUTH`） | `API key ของ AI ใช้ไม่ได้ กรุณาลงทะเบียน API key ใหม่ในการตั้งค่า` | `AI ใช้งานไม่ได้ชั่วคราว กรุณาแจ้งเจ้าของระบบ` |
  | キー未登録（`AI_KEY_MISSING`。今までは `AI_FAILED`） | `ยังไม่ได้ลงทะเบียน API key กรุณาลงทะเบียนในการตั้งค่า AI` | `AI ยังไม่พร้อมใช้งาน กรุณากรอกข้อมูลเองและแจ้งเจ้าของระบบ` |

### 設定画面の分かりにくさの修正（2026-10-19）
- フォームを見出しで2つに分けた: `1. ลงทะเบียน API key`（キーの登録。「บันทึก API key」）と、区切り線のあとの `2. เลือก AI ที่ใช้งาน`（使う接続先・モデル。「ทดสอบและบันทึก」）
- メッセージは出した操作のすぐ下に出す（キーの結果はキー欄の下、保存の結果は保存ボタンの上）。キー欄・手動選択・カスタムURLの入力や、接続先・モデル・effort の変更、モデル一覧の更新、どちらかのボタンを押したときは、両方の古いメッセージを消す
- 不具合: `.ai-key>label{display:block}` が `hidden` より強く、判別できないときだけ出すはずの「ผู้ให้บริการของ API key นี้」が常に見えていた。`.ai-key [hidden]{display:none!important}` で直した

## 第4段階: OpenAI互換（2026-10-19 実装）

- `src/AiProviderOpenAiCompat.gs`: `aiOpenAiCompatProvider_(spec)` で4つの接続先（`AI_PROVIDER_OPENAI_`、`AI_PROVIDER_XAI_`、`AI_PROVIDER_OPENROUTER_`、`AI_PROVIDER_CUSTOM_`）を作る。違いは spec（baseUrl、一覧のパスと配列名、画像対応の項目、出力上限の名前、`response_format` を送るか）だけ
  | 接続先 | 一覧 | 画像モデルの絞り込み | 出力上限 | `response_format: json_object` |
  |---|---|---|---|---|
  | OpenAI | `GET /models` の `data` | 22.3 の除外語 | `max_completion_tokens`（新しいモデルは `max_tokens` を受け付けないため） | 送る |
  | xAI | `GET /language-models` の `models` | `input_modalities` に `image` | `max_tokens` | 送る |
  | OpenRouter | `GET /models` の `data` | `architecture.input_modalities` に `image` | `max_tokens` | 送る |
  | カスタム | `GET {URL}/models` の `data` | 絞り込まない | `max_tokens` | 送らない（対応していないサーバーがあるため。プロンプトで JSON を指示している） |
- 一覧はどれもページ送りなし。作成日時は `created`（Unix秒）で新しい順。表示名は OpenRouter だけ `name`、ほかは id
- 解析は `POST {baseUrl}/chat/completions`、`Authorization: Bearer <key>`。system メッセージにプロンプト、user メッセージに画像（`image_url` の data URL）とテキスト。応答は `choices[0].message.content`（文字列、またはテキストパートの配列）、`finish_reason === 'length'` で `AI_TRUNCATED`
- effort は送らない（22.7）
- OpenRouter の一覧は数百件あり、CacheService の1項目100KBを超えることがある。超えたときはキャッシュせず、次回また取得する（`aiListModels_` の `cache.put` を try で囲んだ）

### カスタムURL
- 画面: キー欄の下の「ใช้ URL ที่กำหนดเอง (รูปแบบเดียวกับ OpenAI)」にチェックを入れると、URL欄と警告 `API key จะถูกส่งไปยัง URL ที่กรอก`（入力したURLにAPIキーが送信されます）、説明 `ใช้ได้เฉพาะ https:// และต้องเป็น URL ที่เข้าถึงได้จากอินเทอร์เน็ต (ใช้ localhost ไม่ได้)` を出す
- 入力中に URL を確かめ、だめなら `URL ต้องขึ้นต้นด้วย https:// และต้องไม่ใช่ localhost หรือที่อยู่ IP ภายใน` を出して「บันทึก API key」を押せなくする。サーバー側（`aiCustomBaseUrl_`、純粋関数）でも同じ確認をする
  - 許可: `https://` で、ホストが公開の名前か公開IPv4。末尾の `/` は外す。ポートは可
  - 拒否: http、ユーザー名・パスワード入り、`?` `#` 入り、`localhost` と `*.localhost`、IPv6 リテラル（`[::1]` など。まとめて拒否）、`0.`、`10.`、`127.`、`169.254.`、`172.16〜31.`、`192.168.`、`100.64〜127.`（CGNAT）、数字だけのホスト（`2130706433` など）
  - 名前が内部のIPに解決される場合（DNS）は確かめられない。Apps Script は Google のサーバーから通信するので、家のネットワーク内には届かない
- カスタムを選んだときは、キーの先頭が `sk-` でも判別せずカスタムとして登録する（プロキシのキーが OpenAI 形式のことがあるため）。手動で選ぶ欄（判別できないキー用）にはカスタムを出さない
- `registerAiKey({key, provider:'custom', baseUrl})` → URL を確かめる → `{URL}/models` でキーを確かめる → キーを `CUSTOM_AI_API_KEY` に、URL を設定シートの `ai_custom_base_url` に保存（行が無ければ足す）。戻り値に `baseUrl`
- 設定シートの URL は、一覧・保存・解析のたびにもう一度確かめる。手で書き換えて内部のアドレスにしても、通信せずに `CONFIG_ERROR`
- 画面の登録済み一覧では `URL ที่กำหนดเอง (https://…) · ลงทะเบียนแล้ว ••••xxxx` と URL も出す。`getAdminData` の `aiSettings` に `baseUrl` を足した

### 比較用の関数 `compareReceiptModels`
- 同じレシート画像を複数の接続先・モデルで解析し、結果を並べて返す。シートには書かない。owner だけ
- 使い方（Apps Script エディタから実行）
  1. 比べたいレシートの画像の Drive ファイル ID を調べる（取引の `receipt_file_id`、または Drive の URL の `/d/` と `/view` の間）
  2. プロジェクトの設定 > スクリプト プロパティに `AI_COMPARE_CONFIG` を作り、次の形の JSON を入れる（6件まで）
     `{"fileId":"<ファイルID>","businessId":"household","targets":[{"provider":"anthropic","model":"claude-haiku-5-5","effort":"low"},{"provider":"anthropic","model":"claude-sonnet-5-5","effort":"low"},{"provider":"gemini","model":"gemini-3.8-flash","effort":""}]}`
  3. エディタで `compareReceiptModels` を選んで実行する。実行ログに1件ずつ `Receipt comparison {...}` が出る
- 1件ごとに: 接続先、モデル、effort、成否（失敗ならエラーの code）、店名、日付、金額、カテゴリ、確信度、品目（名前・数量・金額・カテゴリ）、かかった秒数。キーと画像はログに出さない。レシートの内容（店名・品目）はログに出る
- モデルとeffortは保存時と同じ確認（一覧にあるか、effort が使える値か）をする。1件が失敗しても残りは続ける
- Apps Script の実行時間の上限（6分）があるので、件数は6件までにした

### 第4段階の実機確認の項目

| 項目 | 確かめること |
|---|---|
| OpenAI | `GET /models` が通り、除外語のあとに残るモデルが妥当か。`max_completion_tokens` と `response_format` が受け付けられるか。テスト画像で接続テストが通るか |
| xAI | `GET /language-models` の応答の形（`models`、`input_modalities`、`created`）。`max_tokens` と `response_format` |
| OpenRouter | `architecture.input_modalities` での絞り込み。一覧が大きいときにキャッシュに入らなくても動くか。`max_tokens` と `response_format` が経由先のモデルで受け付けられるか |
| カスタム | 利用者が使うサーバーがあれば。`/models` の形、`response_format` なしで JSON が返るか |

## 22.11 既存の仕様書で変更が必要な箇所（2026-10-19 第5段階で更新済み）

| 文書 | 変更 |
|---|---|
| 01-requirements.md | 「Claude API」の記述を「選んだAI接続先」に（該当箇所を実装時に確認） |
| 02-architecture.md | 外部APIの図・説明に各社を追加 |
| 03-data-model.md | settings の `ai_*` キー追加、`anthropic_*` は移行元として残す旨。`transactions.ai_model` の説明 |
| 04-screens.md | AI設定画面の変更（22.10） |
| 05-apps-script-api.md | 新しいAPI（`getAiSettings`、`listAiModels`、`registerAiKey`、`updateAiSettings`）と、`updateAnthropicSettings` の扱い |
| 06-receipt-ai.md | 方式を「選んだ接続先」に変え、各社のリクエスト形式は本書を参照する形に |
| 08-setup-guide.md | キーは画面から登録できること。`ANTHROPIC_API_KEY` は今まで通り使えること |

## 22.12 OSS版に転用できる部分と、自分用の環境に依存する部分

| 区分 | 中身 |
|---|---|
| そのまま転用できる | `AiProviderAnthropic.gs`、`AiProviderGemini.gs`、`AiProviderOpenAiCompat.gs`（UrlFetchApp・シートに触らない純粋な組み立てと読み取り） |
| 少し手直しで転用できる | `AiProviders.gs`（Script Properties・CacheService を使う。Apps Script なら同じ。権限確認 `requireOwner_` は差し替え口にする） |
| 自分用に依存する | `ReceiptService.gs` のプロンプト（タイのレシート・Shopee の項目・カテゴリ）、タイ語の文言、settings シートの形、事業・カテゴリのマスタ |

## 22.13 懸念点

1. **結果の質は会社・モデルで変わる**: 同じ形式のJSONは返せるが、読み取りの正確さは保証できない。今のプロンプトは Claude で調整してきたもの
2. **費用**: 接続テストに画像を含めると、保存のたびに少し費用がかかる（数百バイトの画像なので小さい）
3. **カスタムURLにキーを送る**: 入力したURLにキーが送られる。owner だけが設定でき、https だけを許すが、URLを間違えると他人のサーバーにキーが渡る
   - 登録はキーを Script Properties に保存してから URL を設定シートに書く。シートへの書き込みだけが失敗すると、新しいキーと前の URL の組み合わせになる。前の URL も owner が登録したものなので危険は小さいと判断し、コードは今のままにした（2026-10-19 判断）
4. **要実機確認の項目**（22.2）が実装中に違っていたら、その都度報告して設計書を直す
5. **監査列**: `transactions.ai_model` にはモデル id だけが入り、接続先は残らない（OpenRouter の id には会社名が入る）
6. **既存APIの名前**: `updateAnthropicSettings` / `testAnthropicSettings` を残すか、新しい名前に置き換えるか
7. **ファイル数が増える**（4ファイル追加）。`clasp push` の対象が増えるだけで、動作には影響しない

## 22.14 決定事項（2026-10-18）

1. effort: Gemini と OpenAI互換では隠し、何も送らない
2. 接続テストに小さなテスト画像（64x32、「OK」の文字）を含める
3. 除外語は 22.3 のとおり
4. 監査列 `ai_model` は新しい記録だけ `<接続先>:<モデル>`（例 `anthropic:claude-sonnet-5-5`）。既存の行は変えない。この列を読む処理（表示・集計）は現時点で無い
5. `updateAnthropicSettings` / `testAnthropicSettings` は `updateAiSettings` / `listAiModels` に置き換え、古い名前が残っていないことをテストで確認する
6. Anthropic は active のモデルだけ表示
7. 5段階でコミット。第1段階の後に clasp push して、開発者が開発用URLで今の動作を確認してから第2段階へ
- 追加: カスタムURLは https のみ、警告文を表示、localhost / 127.0.0.1 / プライベートIP は入力時にエラー
- 追加: 同じレシートを複数の接続先・モデルで解析して並べる手動実行用の比較関数（シートに書かない。ログか戻り値）

## 22.15 当初の確認事項（回答済み）

1. **effort の扱い（22.7）**: Gemini と OpenAI互換では隠す、でよいか
2. **画像付きの接続テスト（22.3、22.6）**: 保存時の接続テストに小さなテスト画像を含めてよいか
3. **名前で除外するルール（22.3）**: Gemini と OpenAI の除外語の一覧はこれでよいか
4. **監査列（22.13 の5）**: `ai_model` は今のままモデル id だけでよいか。それとも `openai:gpt-...` のように接続先を付けるか（列は増やさない）
5. **既存APIの名前（22.13 の6）**: `updateAnthropicSettings` / `testAnthropicSettings` を新しい名前（`updateAiSettings` など）に置き換えて消してよいか
6. **Anthropic の deprecated モデル（22.3）**: active だけを出すでよいか（今の設定が deprecated になった場合は、22.10 の「保存済みを1つ残す」で使い続けられる）
7. **進め方**: 次の段階に分けて、段階ごとにコミットしてよいか
   1. 共通部分とAnthropic（今の動作を新しい構成に載せ替える。移行処理を含む）
   2. 画面（接続先・キー登録・一覧・更新ボタン）
   3. Gemini
   4. OpenAI互換（OpenAI / xAI / OpenRouter / カスタム）
   5. 仕様書の更新

## 22.16 実機で未確認の項目（2026-10-19 時点）

次の項目は自動テストだけで確かめていて、**実機ではまだ確認していない**。確認したらこの表を更新する。

| 項目 | 状態 | 確かめること |
|---|---|---|
| OpenAI | **未確認**（キー準備中） | 第4段階の実機確認の項目のとおり |
| xAI | **未確認**（キー準備中） | 同上 |
| OpenRouter | **未確認**（キー準備中） | 同上 |
| カスタムURL | **未確認**（使うサーバーが決まってから） | 同上。画面の入力チェック（https 以外・localhost で登録できない）だけは 2026-10-19 に実機で確認済み |
| member 向けの文言（401、キー未登録） | **未確認**（自動テストのみ） | member のアカウントでの表示。実際のキーを壊すと業務に影響するので、確かめる場合はテスト用の環境で行う |
| `compareReceiptModels` | **未確認** | エディタからの実行、ログの内容、シートが変わらないこと |
