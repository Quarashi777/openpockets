# レシート商品明細・保存後導線 詳細設計

最終更新：2026-09-13

## 1. 目的と非目的

本設計は、保存済み取引が表示期間外でも保存成功を利用者が確認できる導線と、レシートの商品明細・税・値引き・端数・カテゴリ配賦を追加する。

- 既存の手入力取引と明細なし写真取引は移行なしで読み取り・編集・集計できる。
- `transactions.amount` は確定支払合計（THB）の唯一の正本とし、収支総額へ1回だけ加算する。
- 明細はカテゴリ内訳の根拠に使うが、収支総額へ別途加算しない。
- 同日・同店舗・同額は重複条件にしない。重複防止キーは作成操作単位の`request_id`だけとする。
- 読めない値を推測せず、差額を架空明細で埋めない。

## 2. 表示されなかった取引の問題

保存した取引が現在の表示期間（基準日を含む月など）の外にある場合、保存直後の一覧やダッシュボードに現れない。原因は保存・status・日付型・簿帳・デプロイではなく、保存日と表示中期間の不一致、および保存後の案内不足である。

## 3. 保存後の画面遷移とrequestId

### 3.1 クライアント状態

新規フォームを開いた時点で`draftRequestId`を1つ生成する。同じフォームからの保存再試行では保持し、次の場合だけ更新する。

- 保存成功後に「別の取引を追加」を選ぶ。
- フォームを閉じ、改めて新規フォームを開く。

入力値、通信失敗、APIの`ok:false`、画面再描画だけでは更新しない。編集は既存IDと`expectedUpdatedAt`を使い、requestIdを新規発行しない。

### 3.2 成功・失敗

- `createTransaction`が`{ok:true,data:{id}}`を返した場合だけ成功とする。
- Promise rejection、`ok:false`、ID欠落は失敗としてフォームと画像・明細・requestIdを保持する。
- 成功時はタイ語の完了画面を表示する。
  - `บันทึกรายการเรียบร้อยแล้ว`（保存しました）
  - 保存日・簿帳・金額を表示
  - `ดูรายการนี้`（この取引を見る）
  - `เพิ่มรายการใหม่`（新しい取引を追加）
- `ดูรายการนี้`は保存取引の日付をanchorDateに、簿帳をbusinessIdに設定し、取引一覧のfrom/toをその日にして読み込む。現在期間外でも確認できる。
- 自動でdashboardへ戻して成功表示を消さない。

## 4. データモデル

### 4.1 transactionsへの非破壊追加列

既存19列の末尾へ追加する。既存行の空値は互換値として扱う。

| カラム | 型 | 説明 |
|---|---|---|
| commit_state | string | 空または`committed`は読取可能、`pending`は読取・集計対象外 |
| has_line_items | boolean | 明細が確定保存されている場合TRUE |
| item_subtotal_satang | integer/null | 明細最終金額の合計 |
| receipt_discount_satang | integer/null | 明細へ未反映のレシート全体値引き。正の絶対値 |
| receipt_tax_satang | integer/null | レシート全体税額。正の絶対値 |
| receipt_tax_mode | string | `inclusive` / `exclusive` / `none` / `unknown` |
| rounding_satang | integer/null | レシート全体の符号付き端数調整 |
| calculated_total_satang | integer/null | 明細と全体調整から計算した合計 |
| payment_total_satang | integer/null | 確定支払合計。`amount*100`と一致 |
| difference_satang | integer/null | `payment_total_satang-calculated_total_satang` |
| reconciliation_status | string | `matched` / `mismatch` / `incomplete` |

`amount`は後方互換のためTHB数値を維持する。写真明細取引では`payment_total_satang / 100`を保存し、両者の不一致を拒否する。

### 4.2 receipt_itemsシート

| カラム | 型 | 必須 | 説明 |
|---|---|---|---|
| id | string | ○ | UUID |
| transaction_id | string | ○ | transactions.id |
| line_no | integer | ○ | 1始まり、取引内で一意 |
| name | string | ○ | 印字された商品名。手動追加可 |
| quantity | number/null | | 読めない場合null |
| unit_price_satang | integer/null | | 読めない場合null |
| base_amount_satang | integer/null | | 数量×単価または印字された値引前金額 |
| discount_satang | integer/null | | 商品値引きの正の絶対値 |
| tax_satang | integer/null | | 商品税額 |
| tax_mode | string | ○ | `inclusive` / `exclusive` / `none` / `unknown` |
| category_id | string | ○ | 同一business/typeのカテゴリ |
| final_amount_satang | integer | ○ | 印字または利用者確認済みの明細最終金額 |
| allocated_adjustment_satang | integer | ○ | 全体値引き・外税・端数の配賦額（符号付き） |
| allocated_amount_satang | integer | ○ | カテゴリ集計額。final+配賦 |
| source | string | ○ | `ai` / `manual` |
| status | string | ○ | `active` / `deleted` |
| created_at | string | ○ | ISO8601 |
| updated_at | string | ○ | ISO8601 |

既存取引には明細行を作らない。`has_line_items`が空/false、またはactive明細が0件なら従来の`transactions.category_id`と`amount`をカテゴリ集計に使う。

## 5. サタン整数による計算

金額入力は小数文字列をサタン整数へ変換する。計算途中でTHBの浮動小数点を使わない。

### 5.1 正規化

- 値引きは表示符号にかかわらず意味が値引きなら`abs(value)`を`discount_satang`へ保存する。
- `-50`をさらに負数化せず、計算時に1回だけ減算する。
- `final_amount_satang`が印字済み値引後金額なら、その商品値引きを再減算しない。
- `base_amount_satang`から算出する場合だけ`base-discount+exclusiveTax`を用いる。
- inclusive taxは情報として保持するが合計へ再加算しない。
- tax_modeがunknownでfinal_amountも読めない場合は計算不能とする。

### 5.2 レシート合計

明細最終金額が全件確定している場合：

```
itemSubtotal = Σ item.finalAmountSatang
receiptAdjustment = -receiptDiscountSatang
                  + (receiptTaxMode == 'exclusive' ? receiptTaxSatang : 0)
                  + roundingSatang
calculatedTotal = itemSubtotal + receiptAdjustment
difference = paymentTotalSatang - calculatedTotal
```

全体値引き・税・端数が既に商品最終金額へ配賦済みの場合、その欄は0にする。unknown/nullは0と同一視せず`reconciliation_status=incomplete`とする。全項目が確定し差額0なら`matched`、確定済みで差額非0なら`mismatch`とする。不一致でも確認画面には表示できるが、保存には利用者が差額を確認した明示フラグを必要とする。架空の明細や調整は生成しない。

## 6. カテゴリ配賦と丸め

カテゴリ集計へ使う総額は必ず支払合計と一致させる。

1. 各明細の`final_amount_satang`を基礎額とする。
2. レシート全体の未配賦調整額を`paymentTotal-ΣfinalAmount`として求める。この値は全体値引き、外税、端数を含むが、商品単位調整は含めない。
3. 基礎額が正の明細へ比例配賦する。各明細の理論値を整数除算し、余りサタンは剰余の大きい順、同率は`line_no`順に1サタンずつ配る（largest remainder）。負調整も絶対値で同じ順序を使い負符号を付ける。
4. 基礎額合計が0で明細がある場合はline_no順の均等配賦とする。
5. `allocated_amount_satang=final_amount_satang+allocated_adjustment_satang`。
6. 配賦後合計がpaymentTotalと一致しない保存要求は拒否する。

カテゴリ内訳、グラフ、損益表は明細あり取引では`allocated_amount_satang`をcategory_idごとに集計する。収支summary/series/netは従来どおりtransactions.amountだけを使う。

## 7. AI出力契約

`analyzeReceipt`は従来項目に次を加える。JSON以外を返さない指示と、見えない値はnull、合計合わせの捏造禁止を明記する。

```json
{
  "type": "expense",
  "date": "YYYY-MM-DD or null",
  "vendor": "string or null",
  "payment_total": "decimal number or null",
  "item_subtotal": "decimal number or null",
  "receipt_discount": "decimal number or null",
  "receipt_tax": "decimal number or null",
  "receipt_tax_mode": "inclusive|exclusive|none|unknown",
  "rounding": "signed decimal number or null",
  "items": [{
    "name": "printed name",
    "quantity": "number or null",
    "unit_price": "decimal number or null",
    "base_amount": "decimal number or null",
    "discount": "absolute decimal number or null",
    "tax": "decimal number or null",
    "tax_mode": "inclusive|exclusive|none|unknown",
    "category_id": "one allowed id",
    "final_amount": "decimal number or null",
    "final_amount_source": "printed|computed|unknown"
  }],
  "confidence": 0.0
}
```

- `payment_total`を従来のamountとして正規化する。
- itemsは0件を許容し、従来レシートとして保存できる。
- final_amountがnullの明細は確認画面で未完了表示し、確定保存を拒否する。
- category不正は同typeの`_other`へ落としconfidenceを0.3以下にする。
- AI解析では保存しない。利用者確認後のcreateTransactionだけが永続化する。

## 8. API

### 8.1 analyzeReceipt

返却`data`へ`receiptSummary`と`items`を追加する。従来の`amount`と`categoryId`も維持し、古いフロントとの互換性を保つ。

### 8.2 createTransaction

写真明細のpayload：

```js
{
  requestId, businessId, type, date, amount, categoryId, vendor,
  inputMethod: 'photo', image,
  receiptSummary: {
    itemSubtotalSatang, receiptDiscountSatang, receiptTaxSatang,
    receiptTaxMode, roundingSatang, paymentTotalSatang,
    differenceSatang, reconciliationStatus, mismatchConfirmed
  },
  items: [{ name, quantity, unitPriceSatang, baseAmountSatang,
    discountSatang, taxSatang, taxMode, categoryId, finalAmountSatang, source }]
}
```

サーバーは金額・カテゴリ・配賦を再計算し、クライアント計算値を信用しない。requestIdがcommitted取引に一致すれば既存IDを返す。別requestIdなら日付・店・金額が同じでも新規作成する。

### 8.3 getTransactionDetail

`getTransactionDetail(id)`は取引とactive明細を返す。既存取引はitems空配列とする。list/dashboardは一覧性能と互換性のため明細本体を返さない。

### 8.4 update/delete

- updateは取引と明細置換を同じscript lockで行い、`expectedUpdatedAt`を照合する。
- 明細置換中はcommit_stateをpendingにし、完了時だけcommittedへ戻す。
- deleteはtransactions.statusをdeletedにし、関連active明細もdeletedへ更新する。集計はどちらも除外する。

## 9. 保存整合性

Apps Scriptと複数Sheet/Driveには単一トランザクションがないため、可視性をcommit markerで制御する。

1. script lockを取得しrequestIdを検索する。
2. committed既存行なら既存IDを返す。
3. pending既存行なら同じtransactionIdで再開する。
4. 画像がなければDriveへ作成する。
5. transactionを`commit_state=pending`でappend/updateする。
6. 同transactionIdのpending明細を置換し、全明細をappendする。
7. サーバー再計算・配賦・行数を検証する。
8. transactionを`commit_state=committed`へ更新する。

全read/集計は`commit_state`が空またはcommittedの行だけを扱う。失敗時はpendingのままにして成功を返さない。新規作成画像で取引行すら残せなければtrashする。再試行は同requestId・同transactionIdを使い、pending明細を再構築して完了させる。片方だけを確定表示しない。

## 10. 確認画面

既存フォーム内に写真レシート確認領域を追加する。

- 上部：元画像、保存前確認メッセージ、支払合計、計算合計、差額。
- 全体欄：小計、全体値引き、税額、税区分、端数、支払合計。
- 明細カード：商品名、数量、単価、値引き、税額、税区分、カテゴリ、最終金額。
- `เพิ่มรายการสินค้า`で追加、各カードの`ลบ`で削除。
- 入力ごとにサタン整数で再計算し、差額0は緑、非0/不明は警告表示。
- 差額非0の保存には`ยืนยันยอดต่าง`チェックを必要とする。
- 1列レイアウトを基本とし、タップ対象44px以上、数値入力はdecimal keyboardを使う。
- 手入力・既存明細なし取引では明細領域を表示せず従来フォームを保つ。

## 11. 非破壊マイグレーション

`ensureSchema()`を新設し、起動時または管理者実行時に次だけを行う。

- transactions末尾に不足列だけ追加する。既存列の順序・値・書式を変更しない。
- receipt_itemsがなければ作成しヘッダーを設定する。
- `Sheet1`を含む無関係なシートは作成・削除・変更しない。
- 既存行へ値を埋めない。空commit_stateはcommitted互換として読む。

## 12. 完了条件

- 対象の8月30日取引が適切な期間で表示される原因説明と再現確認がある。
- 保存成功画面と保存取引への導線があり、失敗時はフォーム・画像・明細・requestIdを保持する。

## 13. 空欄正規化と項目別検証

AIのnull、未操作の空文字、利用者が消去した値を、画面描画・再計算・payload生成・サーバー検証の共通境界で明示的に正規化する。

- 数量のnull/空文字は1。
- 商品値引き、商品税、全体値引き、全体税、端数調整のnull/空文字は0。数値0は欠損ではない。
- 単価が空で、数量と最終金額が確定しており最終金額が数量で割り切れる場合は、`unit_price_satang = final_amount_satang / quantity`とする。割り切れない場合はnullのまま保持する。
- 商品名、最終金額、簿帳、カテゴリを保存必須とする。必須エラーは`items[index].field`形式で返し、画面上部の要約と該当商品カード・入力欄のタイ語エラーを同時表示する。
- 保存ボタンはidle/saving/succeeded/failedを表示し、failedでは画像、明細、requestIdを保持する。

## 14. 複数簿帳レシートの親子構造

### 14.1 receiptsシート

1枚の画像と1つのrequestIdを表す親レコードを非破壊追加する。

| カラム | 説明 |
|---|---|
| id | receipt UUID |
| request_id | 再試行キー。一意 |
| date / vendor / payment_method | レシート共通情報 |
| receipt_file_id / receipt_url | 1枚だけ保存する画像 |
| item_subtotal_satang / receipt_discount_satang / receipt_tax_satang / receipt_tax_mode / rounding_satang / calculated_total_satang / payment_total_satang / difference_satang / reconciliation_status | 共通計算結果 |
| created_by / created_at / updated_at | 監査情報 |
| status | active / deleted |
| commit_state | pending / committed。committedになるまで子を表示・集計しない |

transactions末尾へ`receipt_id`を追加する。写真レシートでは明細の`business_id`ごとに子transactionを1件作り、`amount`はその簿帳へ配賦された`allocated_amount_satang`合計とする。全子transactionのamount合計は親payment_total_satangと一致する。画像ID/URLは親を正本とし、互換表示のため子にも同じ参照を持てるがDriveファイルは複製しない。

receipt_items末尾へ`receipt_id`と`business_id`を追加する。各明細のカテゴリは同じbusiness/typeに属する必要がある。`transaction_id`は配賦後に対応する簿帳別子transactionを指す。

### 14.2 互換性

- `receipt_id`が空の既存transactionは従来どおり独立取引として読む。
- 既存写真取引や画像を移行・複製・削除しない。
- `receipts`がなければ作成し、既存シートは不足列だけ末尾追加する。Sheet1には触れない。

### 14.3 保存・再試行・更新

script lock内で、親receipt pending作成、画像1件作成、子transactions pending作成、全items作成、合計検証、親と全子のcommitted化を行う。途中失敗は成功を返さず全行をpendingのまま非表示にする。同一requestIdは同じreceiptId、同じ画像、同じ子transaction群を再構築する。

記録後の編集はreceiptIdを単位に全明細を読み、変更後の簿帳配分から子transaction群を再構築する。既存子はpending化し、不要になった子と旧明細を論理削除、新しい配分をcommitした後だけ表示する。`expectedUpdatedAt`は親receiptに照合する。一方の子transactionからも同じ親詳細を開く。

### 既存の取引に後からレシートを付ける

レシートのない取引の編集画面で画像を選んで解析し、保存すると、その取引を写真から作った取引と同じ形にする（2026-10-19 追加）。

- 取引の `id`、`created_at`、`created_by`、`request_id` は変えない。新しい取引を作って古いものを消す方式にはしない。
- script lock 内で、画像を Drive に保存 → 親receiptをpendingで作成（`created_by` は取引の作成者）→ 明細が別の簿帳にも分かれる場合はその簿帳の子transactionをpendingで作成 → 全itemsを作成 → 親と新しい子をcommitted化 → レシートを付ける前にこの取引へ保存されていた明細（`receipt_id` が空。以前の編集で画像なしに保存されたもの）を論理削除 → 最後に既存の取引を1回の書き込みで更新（`receipt_id`、`receipt_url`、`input_method='photo'`、`has_line_items=true` など）。既存の取引は、明細に同じ簿帳があればその簿帳の子になり、なければ最初の簿帳の子になる。
- 画像の保存に失敗したら、どのシートも変更しない。
- 画像の保存後にシートへの書き込みが失敗したら、既存の取引は変更前のまま残す。途中まで作った親receipt・子transaction・itemsは論理削除し、保存した画像はゴミ箱に入れる（新規作成の失敗時と同じ扱い。Drive のゴミ箱から30日間は戻せる）。後始末の書き込みまで失敗した場合は途中の行が残ることがあり、実行ログに `Receipt attach cleanup failed` が出る（最後の書き込みの直前に失敗した場合、別簿帳に分けた子transactionが見えることがある）。
- 最後の書き込みが失敗したら、論理削除した以前の明細は active と元の `updated_at` に戻す。
- 重複の点検用に、読み取りだけの `findDuplicateReceiptItems()`（ownerのみ）がある。同じ receipt の同じ行番号に active な明細が2つ以上あるもの（`sameLine`）と、receipt の付いた取引に残る `receipt_id` が空の active な明細（`unlinked`）を返し、実行ログにも出す。
- 解析せず明細がないまま画像だけを付けて保存することはできない（`กรุณาส่งรายการสินค้าในใบเสร็จให้ครบ`）。
- すでにレシートがある取引の編集は、上の「記録後の編集」のまま変えない。

## 15. 複数簿帳集計

largest remainder配賦は全明細を対象に一度だけ行い、その後`business_id + category_id`で合算する。各簿帳のdashboard、graph、P&Lは子transactionのamountを収支総額に使い、カテゴリ内訳は対応itemsのallocated_amount_satangを使う。ALLは全子の和であり親支払合計と一致する。親receipt自体を収支へ加算しない。
- 通常明細、数量複数、商品値引き、全体値引き、符号なし/負数値引き、内税、外税、端数、読み取り不明、合計不一致、既存取引、再試行を自動テストする。
- 同requestIdは取引・画像・明細を重複作成せず、別requestIdの同日・同店・同額は作成できる。
- summaryはtransaction合計、カテゴリ内訳は配賦後明細を使い、ALL/個別/dashboard/chart/損益表で整合する。
- update/delete後の明細と集計が整合する。
- 既存5シートと既存行を保持したままschema追加できる。
- テストWebアプリへ反映し、デスクトップで主要導線を確認する。
- 実スマホ・実レシートで未確認の項目は完了扱いにしない。
