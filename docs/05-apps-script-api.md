# 05. サーバー関数（API）仕様

フロントからは `google.script.run.withSuccessHandler(...).関数名(引数)` で呼ぶ。
全関数は成功時に下記の共通形で返す。例外は投げず、必ずこの形で返すこと。

```js
{ ok: true, data: <結果> }
{ ok: false, error: { code: 'VALIDATION_ERROR', message: 'ข้อความภาษาไทย' } }
```

エラーコード：`UNAUTHORIZED` / `VALIDATION_ERROR` / `NOT_FOUND` / `CONFLICT` / `AI_FAILED` / `INTERNAL_ERROR`。AI関係はほかに `CONFIG_ERROR`、`AI_REQUEST`、`AI_AUTH`、`AI_FORBIDDEN`、`AI_NOT_FOUND`、`AI_RATE_LIMIT`、`AI_OVERLOADED`、`AI_TRUNCATED`、`AI_KEY_MISSING`、`AI_KEY_INVALID`、`AI_PROVIDER_UNKNOWN`、`AI_PROVIDER_UNSUPPORTED`（`06-receipt-ai.md` 6.8）。レシート画像の保存は `RECEIPT_STORAGE_ACCESS`（フォルダにアクセスできない等）と `RECEIPT_STORAGE_QUOTA`（保存した本人の Google Drive の容量がいっぱい。2026-10 追加）
`message` はそのまま画面に出すため必ずタイ語で返す。

## 5.1 getBootstrap()

初回ロード時に1回だけ呼ぶ。

```js
data = {
  user: { email, displayName, role },
  businesses: [{ id, nameTh, nameEn, sortOrder }],
  businessOrder: [id],
  categories: [{ id, businessId, type, nameTh, sortOrder }],
  settings: { ... },            // settings シートの全行（key を camelCase にしたもの）
  general: { weekStart, timezone, currency, currencyFormat: { symbol, decimals, name, unit } }  // 検証済みの値。既定は monday、Asia/Bangkok、THB
}
```

`businesses` には実在する有効な簿帳だけを返す。フロントが先頭に `{ id: 'ALL', nameTh: 'ทั้งหมด' }` を仮想タブとして追加する。

`businessOrder` はアーカイブ済みを含む全簿帳のIDを、シートの行順（作成順）で返す。簿帳ごとのグラフ色の割り当てに使い、アーカイブしても他の簿帳の色が変わらないようにする。

`users` に登録がない、または `active=FALSE` の場合は `{ ok:false, error:{ code:'UNAUTHORIZED', ... } }`。

## 5.2 getDashboard(params)

```js
params = { businessId: string|'ALL', range: 'day'|'week'|'month', anchorDate: 'YYYY-MM-DD' }
```

`range` と `anchorDate` から対象期間を決める。

| range | 期間 | グラフの粒度 |
|---|---|---|
| day | anchorDateを含む月 | 1日ごと |
| week | anchorDateを含む週（月曜開始） | 曜日ごと |
| month | anchorDateを含む年 | 月ごと |

```js
data = {
  period: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', label: 'กันยายน 2026' },
  summary: { income: 184200, expense: 96400, net: 87800 },
  series: [{ label: '1', income: 0, expense: 320 }, ...],
  byCategory: [{ categoryId, businessId, businessNameTh, nameTh, amount, ratio }], // 支出のみ、金額降順
  recent: [ <transaction>, ... ]                          // 最大10件
}
```

`businessId='ALL'` の場合、簿帳で絞らず全取引を集計する。アーカイブ済み簿帳も、対象期間に取引があれば含める。`byCategory` はカテゴリIDごとに集計し、フロントは簿帳名を併記する。

## 5.3 listTransactions(params)

```js
params = { businessId: string|'ALL', from, to, type?, categoryId?, limit=50, offset=0 }
data = {
  items: [ <transaction> ],
  total: 123,
  summary: { income, expense, net }
}
```

`<transaction>` の形（フロントに渡す形。スプレッドシートのカラム名をキャメルケースに変換）：

```js
{ id, businessId, businessNameTh, type, date, amount, categoryId, categoryNameTh,
  vendor, note, paymentMethod, inputMethod, receiptUrl,
  createdBy, createdByName, createdAt, updatedAt, aiConfidence }
```

`businessId='ALL'` の場合、簿帳で絞らず、アーカイブ済み簿帳を含む全取引を対象にする。並び順・ページング・合計は、簿帳横断後の結果に対して適用する。

## 5.4 createTransaction(payload)

```js
payload = {
  requestId, businessId, type, date, amount, categoryId,
  vendor?, note?, paymentMethod?, inputMethod,
  image? : { base64, mimeType }     // photoの場合のみ
}
data = { id }
```

処理順：
1. バリデーション（5.10参照）
2. `image` があればDriveへ保存し、`receipt_file_id` / `receipt_url` を取得
3. `transactions` に1行追記（`created_by` はログインユーザー、`created_at`/`updated_at` は現在時刻）

`requestId` はクライアントで作成するUUIDで必須。同じ `requestId` が再送された場合は、新しい行や画像を作らず、最初に作成した `{ id }` を成功として返す。確認と書き込みは同じスクリプトロック内で行う。

### カードの分割払い（`installmentMonths`）

`payload.installmentMonths`（2〜36の整数）を付けると、保存した明細を分割払いの1回目にし、2回目以降を独立した明細として追加する。`type='expense'` かつ `paymentMethod='card'` のときだけ受け付け、それ以外や範囲外は `VALIDATION_ERROR`（`จำนวนเดือนผ่อนชำระไม่ถูกต้อง`）。

- 対象金額は税込みの合計（`amount`）。1回あたりは通貨の最小単位で切り捨て、端数は最終回に寄せて合計を元の金額と一致させる。1回あたりが0になる場合は `VALIDATION_ERROR`
- n回目の日付は入力日の n-1 か月後の同日。存在しない日はその月の末日にする。明日より先の日付の制限は入力日だけにかかり、自動作成分にはかからない
- `note` は `NN/MM ผ่อนจ่ายMเดือน 累計/合計` に置き換え、ユーザーの備考があれば半角スペースで後ろに付ける（金額は桁区切りカンマ付き）
- 2回目以降は `request_id` を1回目と同じにし、`input_method='manual'`・レシートなし。各回に総回数を `installment_months` として保存する。レシート付きの場合、レシートと明細は1回目（บัญชีごとの明細）にだけ残り、บัญชีごとに分割する
- `updateTransaction` の `patch` にも同じ項目を付けられ、更新後の明細を1回目として分割する
- 分割明細（`installment_months` が入っている行）の編集：`patch` に `installmentMonths` があれば `VALIDATION_ERROR`（`รายการนี้แบ่งผ่อนชำระแล้ว`）。レシート付きでも明細から金額を計算し直さず、保存済みの分割後の金額を残す（同じレシートの他のบัญชีの分割明細は備考も残す）。日付は保存済みの日付のままなら、明日より先でも受け付ける
- 分割明細のレシートは読み取り専用。1回目も含め、`image` や `items` を送ると `VALIDATION_ERROR`（`รายการผ่อนชำระนี้แก้ไขใบเสร็จไม่ได้`）。レシートは1回目だけが持つ。1回目は `items` なしで項目だけ更新でき、競合検出・削除にはレシートではなくその明細自身の `updated_at` を使う（1回目を削除すると、従来どおりレシートと明細も削除される）
- 一覧・ホームの表示：同じ `request_id` と `business_id` を持ち、レシートの付いた有効な分割明細を「1回目」とみなす。2回目以降は1回目の品名を `productName` に、1回目のレシートURLを `installmentReceiptUrl` に入れる（参照表示のみ）。品名が無ければ店名を出す。1回目を削除すると参照は出なくなる
- 新規作成では、分割が終わるまで1回目（手入力は明細、レシート付きはレシート）を `commit_state='pending'` にして一覧に出さず、最後に `committed` にする。2回目以降も `pending` で追記し、1回目を更新してから `committed` にする
- 途中で失敗したら、追記分を `deleted` にし、1回目の金額・備考を元に戻す。同じ `requestId` で再送すると、未確定の1回目（またはレシート）から分割をやり直して完了する。前回の失敗で残った追記分は先に `deleted` にする。すでに分割済みの行は分割しないので、二重には作られない

## 5.5 updateTransaction(id, patch)

`patch` は変更する項目と `expectedUpdatedAt` を含む。`created_by` と `created_at` は変更しない。保存済みの `updated_at` と `expectedUpdatedAt` が一致するときだけ更新し、`updated_at` を更新する。
`member` は自分が `created_by` の行のみ更新できる。違反時は `UNAUTHORIZED`。
一致しない場合は `{ ok:false, error:{ code:'CONFLICT', message:'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่' } }` を返す。

レシートのない取引（`receipt_id` と `receipt_url` が空）に限り、`patch` に `image`（`{ base64, mimeType }`）、`aiConfidence`、`aiModel` を含めて、後からレシートを付けられる。このとき `patch` は取引の全項目と `receiptSummary`・`items` を含むこと（明細がなければ `VALIDATION_ERROR`、`กรุณาส่งรายการสินค้าในใบเสร็จให้ครบ`）。すでにレシートがある取引に `image` を送ると `VALIDATION_ERROR` になる。動作の詳細は `09-receipt-line-items-design.md` の「既存の取引に後からレシートを付ける」を参照。

## 5.6 deleteTransaction(id, expectedUpdatedAt)

`status='deleted'` に更新するのみ（行は消さない）。権限と競合検出は 5.5 と同じ。

## 5.7 analyzeReceipt(params)

```js
params = { base64, mimeType, businessId }
data = {
  type: 'income' | 'expense',
  date: 'YYYY-MM-DD' | null,
  amount: number | null,
  vendor: string | null,
  categoryId: string | null,
  confidence: number,          // 0〜1
  model: string                // '<接続先>:<モデル>'
}
```

詳細は `06-receipt-ai.md`。設定で選んだ接続先・モデルで解析する。一般の失敗は `{ ok:false, error:{ code:'AI_FAILED', message:'ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง' } }`。HTTP状態ごとのエラーと、役割で分ける文言は 6.8。

`data` は上の項目に加えて `receiptSummary` と `items`（明細）も返す。詳細は `09-receipt-line-items-design.md`。

## 5.8 getProfitLoss(params)

```js
params = { businessId: string | 'ALL', month: 'YYYY-MM' }
data = {
  period: { month: '2026-09', label: 'กันยายน 2026' },
  columns: [{ businessId, nameTh }],       // businessId='ALL' のときは簿帳ごとに列
  income: [{ categoryId, nameTh, amounts: [..列ごとの金額..] }],
  expense: [{ categoryId, nameTh, amounts: [...] }],
  totals: { income: [...], expense: [...], net: [...] },
  byPayment: [{ method: 'cash' | 'transfer' | 'card' | 'other' | '', income, expense, net, count, expenseRatio }]  // 取引のある行だけ。'' は支払方法が空または想定外
}
```

`businessId='ALL'` のとき、`columns` には有効な簿帳に加え、対象月に取引があるアーカイブ済み簿帳も含める。全簿帳合計表示では各配列の合計値を使い、比較トグルがONのときは簿帳ごとの列を表示する。

## 5.9 マスタ操作（ownerのみ）

| 関数 | 引数 | 説明 |
|---|---|---|
| createBusiness | `{ nameTh, nameEn }` | idを自動生成。Driveフォルダも作成 |
| archiveBusiness | `{ id }` | `active=FALSE` |
| createCategory | `{ businessId, type, nameTh, nameEn, keywords }` | |
| updateCategory | `{ id, patch }` | 名称・keywords・sortOrder |
| archiveCategory | `{ id }` | `active=FALSE` |
| createUser | `{ email, displayName, role }` | |
| updateUser | `{ email, patch }` | role / active。最後の有効な owner を member にする・無効にする変更は `LAST_OWNER`（`ต้องมีเจ้าของที่ใช้งานอย่างน้อยหนึ่งคน`）で何も保存しない（以前から実装済み。2026-10 に仕様へ明記）。有効な owner が2人以上なら、自分を含めどの owner も変更できる |

`owner` 以外が呼んだ場合は `UNAUTHORIZED`。

### 一般設定（ownerのみ）

| 関数 | 引数 | 説明 |
|---|---|---|
| getAdminData | なし | `generalSettings`（`general` と同じ形）、`currencyOptions`（`[{ code, symbol, name }]`）、`currencyLocked`（取引が1行でもあるか）も返す |
| updateGeneralSettings | `{ weekStart, timezone, currency }` | すべて必須。保存済みと違う通貨で、取引が1行でもあれば `CURRENCY_LOCKED`（`มีรายการแล้ว ไม่สามารถเปลี่ยนสกุลเงินได้`）で何も保存しない。`monday` / `sunday` 以外、正しい IANA 名でない（Intl が受け付けない、または `Utilities.formatDate` の時差が Intl と合わない）タイムゾーン、一覧にない通貨は `VALIDATION_ERROR`（`ค่าที่เลือกไม่ถูกต้อง`）。settings の行が無ければ足す。戻り値は保存後の値 |

`getDashboard` は settings も同じ batchGet で読み、`week_start` で週の期間を作る。

### AI設定（ownerのみ。詳細は `22-multi-provider-ai-design.md`）

| 関数 | 引数 | 説明 |
|---|---|---|
| getAdminData | なし | マスタに加え `aiProviders`（`[{id, label, registered, last4}]`。キー本体は返さない）と `aiSettings`（`{provider, model, effort, baseUrl}`）を返す |
| registerAiKey | `{ key, provider?, baseUrl? }` | キーの先頭から接続先を判別し、判別できないときだけ `provider` を使う。`provider:'custom'` と `baseUrl` ならカスタムURL。その接続先のモデル一覧APIでキーを確かめてから Script Properties に保存する。戻り値 `{id, label, registered, last4, detected, baseUrl}` |
| listAiModels | `{ provider, refresh? }` | 画像を読めるモデルの一覧（新しい順）。6時間キャッシュし、`refresh` で取り直す |
| updateAiSettings | `{ provider, model, effort }` | モデルが一覧にあるか、effort が使える値かを確かめ、テスト画像付きの接続テストに成功したときだけ `ai_*` を保存する |
| compareReceiptModels | `{ fileId, businessId, targets:[{provider, model, effort}] }`、または Script Property `AI_COMPARE_CONFIG` | 手動実行用。同じレシート画像を最大6件の接続先・モデルで解析して結果を並べる。シートに書かない |

旧 `updateAnthropicSettings` / `testAnthropicSettings` は廃止した。

## 5.10 バリデーション規則

| 項目 | 規則 | 違反時メッセージ（タイ語） |
|---|---|---|
| type | `income`/`expense` のみ | ประเภทไม่ถูกต้อง |
| date | `YYYY-MM-DD` 形式、未来日は今日+1日まで | วันที่ไม่ถูกต้อง |
| amount | 数値、0より大きい、1,000,000,000未満 | จำนวนเงินไม่ถูกต้อง |
| categoryId | 存在し、`business_id` と `type` が一致し `active=TRUE` | หมวดหมู่ไม่ถูกต้อง |
| businessId | 存在し `active=TRUE` | ไม่พบบัญชีนี้ |
| image | 10MB以下、`image/jpeg` のみ（画面側で JPEG に変換して送る） | ไฟล์รูปไม่ถูกต้อง |
| requestId | UUID形式 | คำขอบันทึกไม่ถูกต้อง |

`businessId='ALL'` は `getDashboard`、`listTransactions`、`getProfitLoss` の読み取り時のみ許可する。取引作成・更新およびマスタ操作では実在し `active=TRUE` の簿帳IDを必須とする。

## 5.11 実装上の注意

- シートアクセスは毎回 `getDataRange().getValues()` で全件読み、JS側でフィルタする（行数が数万件になるまではこれで十分）。1関数の中で同じシートを2回以上読まない。
- 書き込みは `appendRow` または `setValues` で1回にまとめる。1セルずつ書かない。
- 同時書き込み対策として、書き込み系関数は `LockService.getScriptLock()` を30秒で取得する。
- 日付計算は必ず `settings.timezone`（Asia/Bangkok）基準で行う。`new Date()` の暗黙のタイムゾーンに依存しない。
- Apps Scriptの実行時間上限は6分。AI呼び出しは1リクエスト1枚のみとし、複数枚の一括処理はしない。

## レシート画像の保存（2026-10 追記）

- 保存先は `drive_root_folder_id` / 簿帳フォルダ / `YYYY-MM`（取引の `date` の年月）。年月のフォルダが無ければ作る
- ファイルの作成（file_create）が Drive の容量の上限で失敗したときは `RECEIPT_STORAGE_QUOTA`（`พื้นที่ Google Drive ของบัญชีคุณเต็มแล้ว กรุณาลบไฟล์ที่ไม่ใช้หรือเพิ่มพื้นที่ แล้วลองบันทึกอีกครั้ง`）。アプリは使う人の権限で動くので、owner のフォルダに保存してもファイルは保存した本人の容量を使う。DriveApp の例外にはエラーコードが無く、文はアカウントの言語で変わるため、まず本人の `DriveApp.getStorageUsed()` / `getStorageLimit()` で容量がいっぱい（上限の99.9%以上）かを見て、加えて例外の文の「上限を超えた」表現（タイ語 `เกินขีดจำกัด`、英語 `Limit Exceeded` / `storage quota` / `quota exceeded`、日本語 `上限` / `容量`）でも見分ける。どちらでもなければ下の `RECEIPT_STORAGE_ACCESS`。どちらの場合も取引・レシートの行は書かない
- それ以外で画像の保存に失敗したときは `RECEIPT_STORAGE_ACCESS`（`ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ`）を返し、取引の行は書かない。画面には段階名やDriveのエラーを出さず、実行ログに `Receipt image storage issue at <段階>: <Driveのエラー>` を残す（段階: root_folder / business_folder / month_folder / image_decode / file_create / file_metadata。保存を止めない問題は business_folder_id など）
