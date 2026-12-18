# 「コピー＋Start setup」の試作の結果（P9-M3）

最終更新：2026-12-18。P9-M3 の試作（使い捨てのプロジェクト「P9-M3 proto template」、仕事用の Gmail）の結果と、P9-M4 の作り方のおすすめ。先行する設計と 2026-11-18 の実機検証は docs/21-setup-automation-design.md（B-2・B-4）にある。

区分：**確認済み**＝今回の試作で確かめた／**実機（11-18）**＝docs/21 の実機検証で確かめた／**未確認**＝Claude Desktop の確認待ち（末尾の手順）。

## 結論（2026-12-18、Claude Desktop の確認のあと）

**案 A は成り立たない。案 X（Kim が 1 つのアプリを公開し、データは使う人それぞれの Drive に作る）に決めた。設計は [hosted-app.md](hosted-app.md)。**

- 試作のひな形で Start setup → 承認のあと 403。個人の設定の Apps Script API はオン（script.google.com/home/usersettings）でも「Apps Script API has not been used in project 794922766643 before or it is disabled」で失敗した
- スプレッドシートに付いたスクリプトの既定の Cloud プロジェクトでは Apps Script API が有効にならず、使う人がそれを変える手段も無い。したがって (b)・(c) の「スクリプトの中から自分を公開する」はできない（clasp の認証から呼べたのは、clasp の Cloud プロジェクトで API が有効だから）
- 案 B（約 25 操作）・C（約 18 操作。依頼の言い方では B'）は Kim の「3 操作で終わらせたい」に合わない
- 試作の不具合：403 の種類を区別せず、どちらにも「API をオンに」と出していた（オンにしても直らない人が同じ所を回る）。案 X では Apps Script API を使わないので、このメッセージ自体が要らない
- 承認画面に出た項目の記録は取れていない（Kim が承認した）。(a) のコピーの確認（手順 3・4）は案 X では要らなくなったので行っていない

以下は試作の時点の記録（2026-12-18 の前半）。「M4 の作り方のおすすめ」は案 X に置き換えた。

## 結果

### (a) /copy でコピーしたとき何が付いてくるか

| 物 | 結果 | 区分 |
|---|---|---|
| スクリプトのコード・appsscript.json | 付いてくる。コピーした人がスクリプトの owner になる。onOpen のメニューも出る | 実機（11-18） |
| スクリプト プロパティ | 付いてこない（コピー先は空） | 実機（11-18）。今回の試作でもう一度確かめる（手順 4） |
| インストール型トリガー | 付いてこない | 実機（11-18） |
| デプロイ（ウェブアプリ） | 付いてこない。コピー先は @HEAD だけ | 実機（11-18） |
| 承認 | コピーごとに承認し直し | 未確認（手順 3） |
| シートの値 | 付いてくる。ひな形の settings・users に作成者の値を入れて配布しない | 実績 |

→ Start setup は、プロパティ・秘密（RECEIPT_WRITER_SECRET）・デプロイをすべて自分で作る。ひな形にプロパティが残っていても使わない作りにする。

### (b) Start setup からスクリプト自身をウェブアプリとして公開できるか

- Apps Script API（`GET /content` → `PUT /content` → `POST /versions` → `POST /deployments`）でできる。今回、試作のプロジェクトに対して同じ呼び出しを順に行い、ウェブアプリの URL が返った（**確認済み**。呼んだのは clasp の認証。スクリプトの中から `ScriptApp.getOAuthToken()` で呼ぶのは**未確認**、手順 2）
- マニフェストに `script.projects`・`script.deployments`・`script.external_request` が要る。承認画面に「Apps Script のプロジェクトとデプロイの作成・更新」が増える
- 使う人は一度だけ https://script.google.com/home/usersettings で「Google Apps Script API」をオンにする必要がある（公式・docs/21 B-4）。オフのときは 403 `User has not enabled the Apps Script API` になるので、それを捕まえて次のメッセージを出す（試作の startSetup に入れた）：
  - 英語の案：「One more step: turn on "Google Apps Script API" once at https://script.google.com/home/usersettings , then come back and click OpenPockets → Start setup again.」
  - リンクは alert では押せないので、M4 では HtmlService のダイアログにして `<a target="_blank">` で開けるようにする
- 最大のリスク：バインドされたスクリプトの既定の Cloud プロジェクトから Apps Script API を呼べるか（docs/21 B-4 の「要検証」）。**未確認**（手順 2）

### (c) 書き込み口を自動で作れるか、本体にまとめられるか

- **できる（確認済み）**：同じプロジェクトで、マニフェストの `webapp.executeAs` だけを `USER_DEPLOYING` に変えて版を作りデプロイ（書き込み口）、`USER_ACCESSING` に戻して版を作りデプロイ（アプリ）、最後に HEAD のマニフェストを元に戻す。デプロイの一覧で、2 つのデプロイが別々の executeAs（`USER_DEPLOYING`/`ANYONE_ANONYMOUS` と `USER_ACCESSING`/`ANYONE`）を持つことを確かめた
- 「デプロイした人」＝ Start setup を押した owner なので、写真は owner の所有で保存される（今の書き込み口と同じ役割を守れる）。owner が Start setup で全スコープを承認するので、書き込み口もそのまま動く見込み（承認前に書き込み口の URL を開くと「アクセスが拒否されました」だった＝未承認の状態として正しい。承認後に動くかは**未確認**、手順 2）
- URL の保存（今の receipt writer の設定）と RECEIPT_WRITER_SECRET の作成は、Start setup の中でスクリプト プロパティに書けばつながる（試作ではプロパティに保存するところまで）
- 「本体にまとめる」＝別のプロジェクトにせず、今と同じ「1 つのプロジェクトに 2 つのデプロイ」にする。新しいプロジェクトは要らない
- 注意：Start setup を押すたびに版が 2 つ増える（版の上限は 1 プロジェクト 200）。M4 では、2 回目からは既存の 2 つのデプロイを新しい版に付け替える（`PUT /deployments/{id}`）か、版が変わっていなければ何もしない

### (d) できなかったときの代わりと手数

| 場合 | 代わりの方法 | 使う人の操作 |
|---|---|---|
| A. API がそのまま使える（おすすめの形） | 全部 Start setup が行う | コピーのリンク → 「コピーを作成」 → メニュー OpenPockets → Start setup → 承認（アカウント選択・詳細・安全ではないページへ移動・許可）→ （初回だけ）API をオン → Start setup をもう一度 → URL を開く。**約 10〜12 操作** |
| B. 既定の Cloud プロジェクトから API が呼べない | Start setup はフォルダ・データ・設定・秘密まで作り、デプロイは手順をダイアログに出す。URL は ui.prompt で貼ってもらう | 上の操作に加えて、エディタで Deploy → New deployment を 2 回（アプリ・書き込み口）、各回の種類・説明・実行者・アクセスの選択、URL の貼り付け。**約 25 操作** |
| C. B で書き込み口を省く | アプリのデプロイだけ。写真は使う人の所有になる（今の「書き込み口なし」と同じ） | **約 18 操作** |

### 更新（P9-T3-4）

コピーした人のスクリプトは独立しているので、ひな形の更新は届かない。案：①新しい版の zip のコードを貼り直す（今の更新の手順と同じ、上級者向け）。②Start setup と同じ API で、公開している配布元（GitHub のリリースの zip など）からコードを取って `PUT /content` し、デプロイを付け替える「Update」メニュー。②は M4 の範囲外（機能の追加になる）なので、v1.0 では①を手順に書き、②は改善候補にする。

## ~~M4 の作り方のおすすめ~~（2026-12-18 取り消し：案 A が成り立たず、案 X に決めた）

**A（Apps Script API で全部自動）を作り、API が使えないと分かったときだけ B のダイアログに落ちる形**にする。

1. Start setup（メニュー、関数名は末尾 `_`）：setupOpenPockets と同じ処理（フォルダ・データ・設定。何度押しても壊れない）
2. API の呼び出し：403 `has not enabled` ならリンク付きダイアログを出して終わる。ほかの 403（Cloud プロジェクト）なら B の手順のダイアログ
3. 書き込み口 → アプリの順に版を作ってデプロイし、HEAD のマニフェストを戻す。デプロイ ID・URL・RECEIPT_WRITER_SECRET をスクリプト プロパティへ。2 回目からは既存のデプロイを付け替える
4. 最後にアプリの URL をリンク付きで出す（「Open on your iPhone」）
5. マニフェストのスコープが 3 つ増えるので、今の入れ方の人は更新で承認し直しになる（P9-T4-2 で確かめる）

M4 に入る前に、末尾の手順 2 の結果で A が成り立つかを確かめる。手順 2 で既定の Cloud プロジェクトから呼べないと分かったら B にする（要件の「ボタン 1 つ」に近い形は保てるが手数が増える。その場合は Kim に確かめる）。

## Claude Desktop に頼む確認（内蔵ブラウザ、仕事用の Gmail）

対象：スプレッドシート「P9-M3 proto template」1FOoGhICm-VYkelCWjD3_8JsrC_4JxXn4RySCDGZ055U（スクリプト 1PTBE2zZFSBgMfZi5pDQQo_HutErmsrhk0zfwUroojG0lTtsI4ty_E7Ur）

1. ひな形を開き、メニュー「P9-M3 proto → Start setup」。承認画面に出る項目を写真に撮る
2. 結果を記録：①「One more step」が出たら、リンク先で Apps Script API をオンにし、数分後にもう一度 Start setup。②「Done」が出たら、出た App URL と Writer URL を開き、それぞれ `effective`（Writer は owner のメール、App は開いた人のメール）を記録。③ほかのエラーが出たら全文を記録（既定の Cloud プロジェクトの問題かどうか）
3. URL の末尾を /edit から /copy に変えて開き、「コピーを作成」。コピーでメニュー「Start setup」を押し、承認がもう一度求められるかを記録
4. コピーで、Start setup の前に「Show properties」を押し、props が空・triggers が 0 かを記録
5. 終わったら、ひな形とコピーのスプレッドシートで Deploy → Manage deployments の全デプロイをアーカイブし、2 つのスプレッドシートをゴミ箱へ

## 片付け（2026-12-18）

| 物 | ID | 作成 | 結果 |
|---|---|---|---|
| P9 test のウェブアプリのデプロイ | AKfycbyWcvo6… | 12-18 | アーカイブした |
| スプレッドシート「OpenPockets app (P9 test)」 | 1dgo2S1R… | 12-18 14:32 | ゴミ箱へ入れた |
| 「OpenPockets data」 | 1jEZWkz0… | 12-18 14:40 | **残っている**（setup が作ったファイルで、clasp の認証（drive.file）では触れない。Claude Desktop に頼む） |
| P9 用の「Finance」・「receipts」 | 1ntOHdnu…・1n6mk6c3… | 12-18 14:40 | 同上 |
| 試作の API で作ったデプロイ 2 つ | AKfycbxiqydw…・AKfycbybf_Jv… | 12-18 | アーカイブした |
| 試作のひな形「P9-M3 proto template」 | 1FOoGhICm… | 12-18 14:48 | Claude Desktop の確認のため残した（手順 5 で片付け） |

取り違えないもの：12-09 作成の「OpenPockets data」1S9AjyBK…、Finance 1Df5glHP…、receipts 1ZWQEdhT…、「OpenPockets app (new install test)」1pe9S3dx…（テスト用一式）。
