# 03. データモデル

スプレッドシート1ファイルに、以下5シートを置く。1行目は必ずヘッダー行（英語のカラム名）。

画面上の全事業選択は `ALL` という仮想IDで扱う。これは検索・集計専用であり、`transactions.business_id` や `businesses.id` には保存しない。

## 3.1 transactions（取引）

全事業・全取引を1シートに持ち、`business_id` で分離する。事業ごとにシートを分けない。

| 列 | カラム名 | 型 | 必須 | 説明 |
|---|---|---|---|---|
| A | id | string | ○ | `Utilities.getUuid()` で採番 |
| B | business_id | string | ○ | businesses.id を参照 |
| C | type | string | ○ | `income` または `expense` |
| D | date | string | ○ | 取引日 `YYYY-MM-DD` |
| E | amount | number | ○ | 正の数のみ。THB。小数2桁まで |
| F | category_id | string | ○ | categories.id を参照 |
| G | vendor | string | | 店名／支払先／入金元 |
| H | note | string | | メモ |
| I | payment_method | string | | `cash` / `transfer` / `card` / `other` |
| J | input_method | string | ○ | `photo` または `manual` |
| K | receipt_file_id | string | | DriveのファイルID |
| L | receipt_url | string | | Driveの表示URL |
| M | created_by | string | ○ | 入力者のメールアドレス |
| N | created_at | string | ○ | ISO8601 |
| O | updated_at | string | ○ | ISO8601 |
| P | ai_confidence | number | | 0〜1。手入力時は空 |
| Q | ai_model | string | | 使用したモデル。2026-10 以降の新しい記録は `<接続先>:<モデル>`（例 `anthropic:claude-sonnet-5-5`）。それより前の行はモデル名だけ |
| R | status | string | ○ | `active` または `deleted`（論理削除） |
| S | request_id | string | ○ | 作成要求ごとのUUID。二重送信防止に使用 |

（レシート関連の追加列の後ろ）`installment_months`（number、任意）：カードの分割払いで作った明細だけに総回数を入れる。空は分割ではない。分割明細の判定はこの列で行う。既存のシートには `ensureSchema_()` で追加する。

**重要なルール**

- 金額は常に正の数で保存する。収入／支出の区別は `type` のみで行う（マイナス値は使わない）。
- 削除は行を消さず `status=deleted` にする。集計は必ず `status='active'` で絞る。
- 日付は必ず文字列で保存する（スプレッドシートの日付型に自動変換されないよう、書き込み時にセル書式をテキストにする）。
- `request_id` はクライアントで作成し、同じ値の再送時は既存の取引IDを返して行を追加しない。
- 更新・削除はクライアントが最後に取得した `updated_at` を照合し、一致しない場合は競合として拒否する。

## 3.2 businesses（事業）

| 列 | カラム名 | 型 | 説明 |
|---|---|---|---|
| A | id | string | 英小文字とアンダースコアのみ（例 `shop`） |
| B | name_th | string | 画面表示名（タイ語） |
| C | name_en | string | 英語名 |
| D | active | boolean | FALSE ならアーカイブ済み |
| E | sort_order | number | タブの並び順 |
| F | drive_folder_id | string | この事業のレシート保管フォルダID。空なら保存時に `drive_root_folder_id` の下の事業IDの名前のフォルダを使い（無ければ作る）、そのIDを書き込む。アプリは使う人の権限で動くので、member がこのIDのフォルダを開けないときは同じく共有のルート/事業IDのフォルダに保存し、IDは書き換えない。事業シートに書き込めない（保護されているなど）ときも、書き込みだけ飛ばして保存は続ける（2026-10） |
| G | created_at | string | ISO8601 |

初期データ：

| id | name_th | name_en | active | sort_order |
|---|---|---|---|---|
| household | ครัวเรือน | Household | TRUE | 1 |

## 3.3 categories（カテゴリ）

| 列 | カラム名 | 型 | 説明 |
|---|---|---|---|
| A | id | string | 英小文字とアンダースコア |
| B | business_id | string | 対象事業のid。全事業共通なら `*` |
| C | type | string | `income` または `expense` |
| D | name_th | string | 画面表示名（タイ語） |
| E | name_en | string | 英語名（AIプロンプト用） |
| F | keywords | string | AI分類のヒント。カンマ区切り |
| G | sort_order | number | 並び順 |
| H | active | boolean | FALSE ならアーカイブ済み |

初期データ（household / expense）：

| id | name_th | name_en | keywords |
|---|---|---|---|
| hh_food | อาหารและเครื่องดื่ม | Food & drink | 7-eleven, lotus, big c, makro, restaurant, market |
| hh_household | ของใช้ในบ้าน | Household goods | detergent, tissue, cleaning, kitchenware |
| hh_utilities | ค่าน้ำค่าไฟ | Utilities | electricity, water, PEA, MEA |
| hh_transport | ค่าเดินทางและน้ำมัน | Transport & fuel | ptt, bangchak, shell, gas, taxi, grab |
| hh_telecom | ค่าโทรศัพท์และอินเทอร์เน็ต | Phone & internet | ais, true, dtac, 3bb |
| hh_medical | ค่ารักษาพยาบาล | Medical | pharmacy, hospital, clinic |
| hh_education | ค่าการศึกษา | Education | school, tuition, books |
| hh_other | อื่นๆ | Other | |

初期データ（household / income）：

| id | name_th | name_en |
|---|---|---|
| hh_salary | เงินเดือน | Salary |
| hh_side_income | รายได้เสริม | Side income |
| hh_income_other | อื่นๆ | Other |

## 3.4 users（利用者）

| 列 | カラム名 | 型 | 説明 |
|---|---|---|---|
| A | email | string | Googleアカウントのメール |
| B | display_name | string | 画面表示名 |
| C | role | string | `owner`（全権）または `member`（入力・閲覧） |
| D | active | boolean | FALSE ならログイン不可 |
| E | created_at | string | ISO8601 |

初期データ：`initializeSheets()` を実行したGoogleアカウントのメールを `owner` で1行。メールを取得できない場合は初期化を失敗させる。memberユーザーはセットアップ時に追加。

権限差（フェーズ1）：`owner` のみ設定画面（事業・カテゴリ・ユーザー管理）にアクセスできる。`member` は入力・閲覧・自分が作成した取引の編集ができる。

## 3.5 settings（設定）

key-value形式。

| key | 初期値 | 説明 |
|---|---|---|
| currency | THB | 通貨コード。設定 > `ทั่วไป` で owner が選ぶ（小数2桁以下の13通貨。KWD など小数3桁の通貨は出さない）。金額の記号・小数の桁数、手入力の金額の桁数チェック、レシート解析のプロンプトの通貨名に使う。金額は今までどおり100倍の整数（明細）と小数（取引の `amount`）で保存し、換算はしない。取引が1行でもあれば（削除済みを含む）変更できない。行が無い・不正な値なら `THB` |
| timezone | Asia/Bangkok | タイムゾーン。設定 > `ทั่วไป` で owner が主要都市の一覧（36項目）から選ぶ（保存できるのは IANA のタイムゾーン名ならどれでも。保存時にサーバーが Intl と `Utilities.formatDate` で使えるか確かめる）。「今日」の判定（初期の期間、未来日の補正、レシート解析の今日）と `created_at` / `updated_at` に使う。Apps Script のプロジェクトのタイムゾーンには頼らない。行が無い・不正な値なら `Asia/Bangkok`。取引の `date` は文字列で保存するので、変えても過去の日付は変わらない |
| drive_root_folder_id | （セットアップ時に設定） | レシート保管のルートフォルダID |
| ai_provider | anthropic | AI接続先 id（anthropic / gemini / openai / xai / openrouter / custom） |
| ai_model | claude-sonnet-5 | モデル id。設定画面で接続先のモデル一覧から選ぶ |
| ai_effort | low | 思考の深さ。Anthropic だけで使い、ほかの接続先では空 |
| ai_thinking | adaptive | Anthropic の adaptive thinking を送るか。保存時にモデルの機能から決める |
| ai_custom_base_url | （無し） | カスタムURLの接続先。カスタムのキーを登録したときに行を足す |
| anthropic_model / anthropic_effort | （移行元） | 複数社対応の前の設定。`ensureSchema_` が `ai_*` へコピーし、行は戻せるように残す。`ai_provider` の行が無い間はこちらを読む |
| week_start | monday | 週の開始曜日（`monday` / `sunday`）。設定 > `ทั่วไป` で owner が変える。行が無い・不正な値なら `monday`。週の表示の期間と週ごとの区切りに使う（画面とサーバーで同じ値） |

APIキーはシートに置かない。接続先ごとに Script Properties（`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、`OPENAI_API_KEY`、`XAI_API_KEY`、`OPENROUTER_API_KEY`、`CUSTOM_AI_API_KEY`）に保存する。詳細は `22-multi-provider-ai-design.md` 22.5。

## 3.6 Drive のフォルダ構成

```
<drive_root_folder_id>/
  household/
    2026-09/
      2026-09-09_<transaction_id>.jpg
```

フォルダは保存時に存在しなければ自動作成する。

## 3.7 ID採番ルール

- transactions.id：`Utilities.getUuid()`
- businesses.id / categories.id：ユーザー入力の名前から英小文字＋アンダースコアへ変換し、重複時は末尾に `_2`, `_3` を付ける

## 3.8 カテゴリの所属

keywordsは分類候補の補助情報であり、事業所属を強制しない。カテゴリの所属は`business_id`を正本とし、手入力・商品明細・サーバー検証は選択簿帳との一致を必要とする。
