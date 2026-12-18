# 案 X：Kim が 1 つのアプリを公開し、データは使う人それぞれの Drive に作る（設計）

最終更新：2026-12-18。P9 の新しい入れ方の設計。試作の結果（案 A が成り立たなかった理由）は one-click-setup.md にある。コードはまだ変えていない（P9-M4 以降で変える）。

## 1. 前提（Kim の決定、2026-12-18）

- Kim が OpenPockets のウェブアプリを 1 つだけ公開する。実行者：アクセスしているユーザー（USER_ACCESSING）。アクセス：Google アカウントを持つ全員（ANYONE）。Kim がデプロイを新しい版にすると全員に届く
- 使う人の操作は 3 つ：①リンクを開く ②アカウントを選んで許可（未確認アプリの警告の「詳細 → 移動」を含む）③画面の「Start」を押す。AI を使うときだけ API キーを入れる
- データは使う人の Drive にあり、Kim からは見えない
- v1.0 では書き込み口（オーナーとして動くデプロイ）を使わない。メンバーの写真はメンバーの所有で、オーナーが共有した receipts フォルダに入る
- Google の審査は v1.0 ではしない（未確認アプリのまま。使える人は 100 人まで）。exe・導入専用サイトはやらない

## 2. 一番大事な性質：すべて「使う人の権限」で動く

USER_ACCESSING なので、どの関数も開いた人の Google アカウントの権限で動く。使う人が読める・書けるのは、Drive でその人が開けるファイルだけになる。Kim のアカウントの権限は誰にも渡らない。

このため、守るべきことは次の 2 つに絞られる。

1. **Kim のプロジェクトに、使う人のデータや秘密を置かない。** スクリプト プロパティ（ScriptProperties）は Kim のプロジェクトの 1 か所で、どの使う人の実行からもコードを通して読み書きできる。今そこにある DATA_SPREADSHEET_ID・AI の API キー・書き込み口の値を、すべてそこから出す（3 章）
2. **Kim に見えるログに、使う人のデータを出さない。** 使う人の実行も Kim のプロジェクトの「実行数」とログ（exceptionLogging: STACKDRIVER）に出る（未確認：内容がどこまで見えるかは M9 で確かめる）。console.log/console.warn（今 8 か所）とエラーの文に、金額・店名・メール・キー・ファイル ID を入れない。M4 で全部を見直す（ApiResponse.ts の `console.error(error)` はエラーをまるごと出すので特に）
3. **ScriptProperties に戻って読みに行く道を作らない。** 「UserProperties に無ければ ScriptProperties を読む」形を残すと、公開用のプロジェクトにキーが 1 つあるだけで全員がそのキーで AI を使える（費用を勝手に使われる）。公開用のプロジェクトの ScriptProperties は空にしておき、Kim 用の手順（M7）で確かめる

信頼の前提：使う人のデータが Kim から見えないのは「Kim がそれを読むコードを公開しない限り」である。Kim はデプロイし直せば別のコードを全員に届けられる。README に、コードは GitHub で公開していて、公開用のデプロイはリリースのコードと同じ、と 1 行書く。

## 3. 設定の持ち方

| 今の置き場所 | 値 | 案 X の置き場所 | 理由 |
|---|---|---|---|
| ScriptProperties | DATA_SPREADSHEET_ID | **UserProperties**（使う人ごと、本人だけが読める） | 使う人ごとに違うデータのシートを指す |
| ScriptProperties | AI の API キー（6 種、AI_KEY_PROPERTIES） | **UserProperties**（使う人ごと） | 他の人から読めないこと。Kim にも見えない |
| ScriptProperties | RECEIPT_WRITER_URL・RECEIPT_WRITER_SECRET・書き込み口の nonce | 使わない（読まない） | 書き込み口を使わない |
| ScriptProperties | AI_COMPARE_CONFIG（オーナーの手作業の道具） | UserProperties | 同上の理由。エディタから動かす道具なので、Kim 以外は使わない |
| データのシートの settings | 言語・通貨・時間帯・週の始まり・ai_provider/model/effort・drive_root_folder_id | **そのまま** | もともと家計（オーナーのデータ）ごとの値。オーナーとメンバーで同じ値を使う |

**API キーはおすすめ：使う人ごと（UserProperties）。** AI を使う人がそれぞれ自分のキーを入れる。オーナーのキーはメンバーに渡らない。メンバーにはオーナーが選んだ接続先のキーが要る（Settings にそう書く）。Settings の AI の画面は「あなたの API キー（この端末のアカウントだけに保存）」とし、メンバーにもキーの欄だけ見せる（接続先・モデルの選択はオーナーだけ、今どおり）。キーが無いメンバーが写真を読ませようとしたら「AI を使うには自分の API キーを入れてください」と出す。

選ばなかった案：
- キーをデータのシートに置く：メンバーは編集者なので読めてしまう（docs/21 の項目 k と同じ問題）。不可
- キーを Kim のスクリプト プロパティに使う人の名前を付けて置く：Kim と全員から読める。不可
- オーナーのキーを、オーナーだけが開けるファイルに置いてメンバーの分も使う：メンバーの実行はメンバーの権限なので、そのファイルを開けない。書き込み口と同じ「オーナーとして動く」仕組みが要り、v1.0 の範囲外

UserProperties の注意：同じ人が別のブラウザ・端末で開いても同じ値（Google アカウントとスクリプトごと）。スクリプトを消すと消える（Kim がプロジェクトを消すと全員のキーとつながりが消える＝8 章のリスク）。

**DataSplit.ts（今の入れ方の分割の移行の道具）と、スプレッドシートに付いた形（getActiveSpreadsheet）を前提にした所**は、公開する形では動かない。dataSpreadsheet_ は「UserProperties の DATA_SPREADSHEET_ID が無ければ、データ無し（Start が要る）」にする。~~getActiveSpreadsheet に戻す道は無くす。~~（2026-12-18 変更：下の P9-M4 の決定のとおり、スプレッドシートに付いた形に限って残した）上級者向けの入れ方の分割前の古い一式のために DataSplit を残すか、先に分割してもらうかは M4 の T4-1 で順番を決める。

**P9-M4 の決定（2026-12-18）：** UserProperties に ID が無いとき、スプレッドシートに付いた形（今の入れ方）に限り、付いた先のスプレッドシートを従来どおり使う（分割前の一式と DataSplit のため）。スタンドアロンでは getActiveSpreadsheet が null なのでこの道は通らず SETUP_REQUIRED になる。スクリプト プロパティはどちらでも読まない。書き込み口のコードは削除した。

**公開用のプロジェクトはスタンドアロン（スプレッドシートに付けない）にする。** M7 の手順で、スタンドアロンであることを必ず確かめる。 スプレッドシートに付けると、createSplitLayout_ などの getActiveSpreadsheet が Kim のシートを指し、何かの拍子に使う人の実行がそこへ書き込む危険がある。

## 4. 開いたときの流れとメンバーのつながり

開いたとき（doGet の後、画面が最初に呼ぶ関数）：

1. UserProperties に DATA_SPREADSHEET_ID があり、開けて、users にその人が active で入っている → いつもの画面
2. 無い（または開けない・users にいない）→ 「つながり先を探す」：使う人の Drive で `title = 'OpenPockets data'` のスプレッドシートを探し（自分のものと、共有されたもの）、users にその人が active で入っているものだけを候補にする
   - 候補 0 件 → **ようこそ画面**：「Start（自分の家計を作る）」と「家族の家計に入るなら、オーナーに Settings → Users であなたのメール（xxx@gmail.com）を足してもらってから、このページを開き直してください」
   - 自分が持ち主の候補がある → それを優先してつなぐ（複数あれば選ぶ画面）
   - 自分が持ち主でない候補だけ → **件数が 1 件でも、自動でつながず確かめの画面を出す**（オーナーのメールと作成日を見せて「この家計に入る」を押させる）。2 件以上なら選ぶ画面。押したものを UserProperties に保存
   - 理由：誰でも「OpenPockets data」という名前のシートを作り、users に相手のメールを入れて共有できる。自動でつなぐと、相手の記録・写真・AI の結果（相手のキーで呼んだもの）が、罠を仕掛けた人のシートに書かれる
3. Settings に「家計を切り替える」を足し、2 の候補を出し直せるようにする（複数のオーナーに入っている人のため）

**メンバーを足すとき（オーナー、Settings → Users → + Add user）：** 今の users の行を足す処理に、Finance フォルダの共有（DriveApp の addEditor）を足す。これでメンバーはデータのシートと receipts を開けるようになり、Google から共有のお知らせのメールが届く（メールに「アプリのリンクを開いてください」とは書けないので、画面に「このリンクを本人に送ってください：<アプリの URL>」を出す）。外すとき（active を false、または Owner→Member の変更）は共有はそのまま残す（今の docs と同じ：外すのは Drive の画面で。自動で外すのは改善候補）。外したメンバーはデータのシートと receipts を編集できるまま残るので、Users の画面で外したときに「Drive の Finance の共有も外してください」と案内する。オーナーを足したあとのシートの保護（protectMasterSheets）は、Users の保存の中で自動で行う。

選ばなかった案：
- 招待のリンク（?join=<データの ID>）：URL に ID が出て、転送されると意味が分かりにくい。Drive を探すほうが操作が少ない（両方作る必要は無い）
- Kim のプロジェクトに「どのメールがどのデータか」の表を置く：Kim に家族の関係が見える。不可

検索の注意：Drive の検索は名前で行うので、使う人が名前を変えると見つからない。見つからない人は Settings の「家計を切り替える」で URL を貼れる欄を置く（任意。M6 で要るか決める）。自分が持ち主の「OpenPockets data」が複数あるとき（5 章の 3 も）は、選ぶ画面にする。

**P9-M6 の決定（2026-12-18）：**
- 共有するのは Finance フォルダではなく、データのシートと receipts フォルダの 2 つ（Finance に他のファイルがある、または古い入れ方でデータがマイドライブの直下にあるときに、関係ないものまで共有しないため）。スプレッドシートに付いた形（コードも入っている）は自動で共有せず、今どおり手で共有する
- 自分が持ち主の候補が複数あるときは、M5 のとおり最新に自動でつなぐ（選ぶ画面は作らない）。ほかの家計へは「マイアカウント」（画面右上の名前を押す）で切り替える
- 外されたメンバー（users で active が false、または行が無い）は、開いたときに保存した ID を消してようこそ画面へ。保存した ID を消すのは、ゴミ箱入り、または Drive が使う人のマイドライブには答えるのにそのファイルだけ拒むとき（見つからない・権限が無い）だけ。Drive 自体が答えないときは一時的なエラーとして ID を残す
- 残る注意：確かめの画面のオーナーは Drive の持ち主。Workspace の同じドメインでは持ち主を本人の承諾なしに移せることがあり、移されると「自分の家計」として自動でつながる。「消えた」の判定は、そのファイルだけに一時的なエラーが出てマイドライブは答えた場合にも ID を消す（起きにくい。次に開いたときの検索で自分のものはつなぎ直る。共有の家計は確かめの画面からまた入る）
- メンバーの AI のキーは「マイアカウント」に入れる（オーナーも同じ欄を使える）。接続先はオーナーが選んだものに固定し、別の接続先のキーは断る
- Start のロックは使う人ごと（UserLock）。Start は本人のデータだけを作る・仕上げるので、ほかの人の Start を待たせない。家計のデータを書くほかの処理は、オーナーとメンバーが同じシートに書くので、今どおり全員で 1 つのロック

## 5. Start の処理

今の setupOpenPockets（createSplitLayout_ → initializeSheets_ → 最初のオーナー → 保護 → 言語）を、ようこそ画面の「Start」から呼べる公開関数（startOpenPockets）にする。

1. Start を押す前に、ようこそ画面で**通貨と言語を選ぶ**（M2 の改善点 4。通貨は記録を作ると変えられないため最初に決める）
2. UserLock を取り、UserProperties の DATA_SPREADSHEET_ID を見る。開けるデータがあれば何もしない（何度押しても壊れない）
3. 自分の Drive に「OpenPockets data」があり、自分が owner として入っていればそれにつなぐ（今の入れ方の人が移るとき、途中で止まった Start の続き）
4. 無ければ Finance・Finance/receipts・データのシートを作り、Finance に移す。シートを作り終えたら**最初の空の「Sheet1」を消す**（M2 の改善点 3）
5. 作ったデータの ID を、シートを作り終える前に UserProperties に書く（途中で止まっても 2 で同じデータに戻る。initializeSheets_ は何度呼んでも壊れない）
6. users に本人を owner で入れ、保護をかけ、通貨・言語を settings に書く
7. いつもの画面へ（「ホームに追加」の案内を一度だけ出す）

エディタから動かす setupOpenPockets は、今の入れ方（上級者向け）のために残す。中身は同じ処理を呼ぶ。

## 6. 写真の保存

- 今の書き込み口なしの経路（saveReceiptImage_：settings.drive_root_folder_id の receipts の下に、使う人の権限で保存）をそのまま使う。メンバーは Finance の編集者なので保存できる。写真の所有はメンバー（メンバーの Drive の容量を使う）
- 書き込み口の経路（RECEIPT_WRITER_URL があるとき）は、公開する形では通らない（プロパティを読まない）。Settings の「Receipt photo storage」（M2 の改善点 5）は公開する形では出さない
- doGet の「active と effective が違えば receipt writer の文を返す」は、USER_ACCESSING では常に同じなので害は無い。そのまま残す（今の入れ方のため）
- v1.0 の後の候補：写真をオーナーの所有にする工夫（例：オーナーが別に書き込み口を持つ。ただし「3 操作」から外れる）

## 7. スコープ

今の appsscript.json と同じ 4 つ。増やさない（Apps Script API は使わない）。

| スコープ | 何に使う | README の説明の案（英語） |
|---|---|---|
| auth/drive | Finance・receipts・データのシートを作る、共有されたデータを探す、写真を保存する、メンバーと共有する | See, edit, create and delete your Google Drive files: to create your OpenPockets data and receipts folders in your Drive, find a household shared with you, and save receipt photos. OpenPockets only opens its own files. |
| auth/spreadsheets | データのシートを読み書きする | See and edit your spreadsheets: to read and write your OpenPockets data sheet. |
| auth/script.external_request | AI（あなたの API キーで）に写真を送る | Connect to external services: to send a receipt photo to the AI provider you chose, with your own API key. |
| auth/userinfo.email | 誰が開いたか（users の照合） | See your email address: to know which member is signed in. |

drive.file に狭める案：共有されたデータを探せず、メンバーが他の人が作ったフォルダに書けない（docs/21 B-6）。v1.0 では選ばない。drive は「制限付き」のスコープで、未確認のまま使えるのは 100 人まで（8 章）。README に「Kim のアプリは未確認です。Google の審査を受けていません。データはあなたの Drive にあり、Kim からは見えません。コードは GitHub で公開しています」と書く。

## 8. 今の入れ方の人の移り方

- データのシート（OpenPockets data）はそのまま使える（シートの作りは同じ）
- 手順（Kim の公開リンクを開く → 許可 → 画面が自分の「OpenPockets data」を見つけてつなぐ → Settings で API キーを入れ直す）。オーナーが先に移り、メンバーは同じリンクを開くだけ（4 章の 2 で見つかる）
- 古い自分のスクリプト（スプレッドシートに付いたもの）は、移ったあとデプロイをアーカイブする（書き込み口も）。写真はそのまま残り、取引から開ける
- 古い形で作った分割前のスプレッドシート（データがスプレッドシートに付いたまま）は、先に今の手順で分割してから移る（自動ではつながない）
- テスト用一式（openpockets-live-test-newinstall）で M9 に確かめる
- 上級者向けの入れ方（zip・clasp で自分のスクリプトを持つ）は残す。そのときは ScriptProperties ではなく UserProperties に置く作りになるが、使う人が 1 人の持ち主なので差は無い

## 9. 自分用アプリへの影響

無い。OpenPockets のリポジトリだけを変える。自分用アプリ（unified-finance-dashboard）は別のコード・別のデプロイ・別のデータ。

## 10. 残るリスクと対策

| リスク | 内容 | 対策 |
|---|---|---|
| 100 人の上限 | 未確認アプリで制限付きのスコープを使うと、新しく許可できる人は通算 100 人まで（Google の決まり） | README に書く。超えそうなら審査（v1.0 の後の候補）か、上級者向けの入れ方 |
| Kim のデプロイ・アカウント | Kim がデプロイを消す・アカウントが止まると全員が開けなくなる。プロジェクトを消すと UserProperties（つながり・キー）も消える | データは各自の Drive に残る。上級者向けの入れ方で自分のスクリプトから開き直せることを README に書く。Kim は公開用のプロジェクトを消さない（Kim 用の手順に書く） |
| 更新で全員が壊れる | Kim のデプロイし直しが全員に一度に届く | 先にテスト用のデプロイ（@HEAD）で確かめてから公開用を新しい版にする。戻すときは前の版へ（Kim 用の手順） |
| ScriptLock が全員で 1 つ | LockService.getScriptLock は Kim のプロジェクトで 1 つなので、別の家計どうしも順番待ちになる | 人数が少ないうちは今のまま（30 秒の待ち）。混むなら、データのシートごとの鎖（UserLock では家族の間を守れない）を後で考える。M4 で使っている所を一覧にしておく |
| 割り当て | 実行時間・UrlFetch・SpreadsheetApp・DriveApp は、実行した使う人ごとに数えられる。ただし高度なサービスの Sheets（v4、appsscript.json で有効）は Kim の Cloud プロジェクトの API の割り当て（1 分あたりの読み取り回数など）を全員で分け合う | 使う人が増えたら Sheets API の割り当ての使い方を確かめる。既定の Cloud プロジェクトで Sheets API が有効なままかを M7 で確かめる |
| 外したメンバーの共有 | Users で外しても Drive の共有は残り、データを編集できるまま | 外したときに画面で共有を外す案内を出す（4 章）。自動で外すのは改善候補 |
| 確かめずにつなぐ | 名前が同じで users に自分が入ったシートを他人が作れる | 自分が持ち主でないシートには必ず確かめの画面（4 章） |
| ログ | 使う人の実行のログが Kim のプロジェクトに出る | 2 章の 2。M4 で console の文を見直す |
| 誰でも関数を呼べる | ANYONE なので、どの Google アカウントでも google.script.run の公開関数を呼べる | 動くのは呼んだ人の権限だけ。データは requireUser_ で users を照らす。開けないデータはそもそも開けない。公開関数の一覧を M4 で見直す。startOpenPockets とつながり先を探す関数は users を照らす前に動くので、呼んだ人自身の Drive にしか触れないことを確かめる |
| 名前での検索 | 「OpenPockets data」を名前で探すので、名前を変えると見つからない | 4 章の URL を貼る欄（任意） |
