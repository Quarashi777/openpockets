# 21. セットアップ自動化 設計書

最終更新：2026-11-18（実機検証 spike/setup-split の結果を反映。設計のみ。コードは未実装）

後で英語化する前提で、日本語で書く。コードの識別子・関数名・設定キーは英語のまま。

## 21.1 目的と範囲

配布方式を「テンプレートのコピー」とし、利用者が次を最小の操作で終えられるようにする設計を示す。

- スプレッドシートをコピーして開く
- メニューから Setup を実行する（Drive の `Finance/receipts` フォルダ作成、実行者を owner に登録、言語選択）
- Web アプリをデプロイして URL を得る
- owner が設定画面からメンバーを追加すると、スプレッドシートと `receipts` フォルダが自動で共有される

**範囲外（後のステップ）：** 多言語化の実装、AI プロバイダー対応、`drive.file` スコープへの縮小。これらとの関係は 21.9 に書く。

**根拠の区分。** 本書の事実には次の区分を付ける。

| 区分 | 意味 |
|---|---|
| 公式 | Google の公式ドキュメントに記載がある（URL を 21.14 に示す） |
| 実績 | 本リポジトリの実装・運用記録、または `node_modules/@google/clasp` のコードで確認できる |
| コミュニティ | 公式ではない投稿・記事。参考情報として扱う |
| 要検証 | 公式ドキュメントで確認できなかった。実際の Google アカウントで試すまで断定しない（21.12 に集約） |
| 実機 | `spike/setup-split/CHECKLIST.md` の実機検証（2026-11-18、個人 gmail.com の owner役・member役。Workspace は未確認）で確認した。項目の記号を添える |

## 21.2 現状（事実）

| 項目 | 内容 | 区分 |
|---|---|---|
| スクリプトの種類 | **スプレッドシートにバインドされたスクリプト**。`SpreadsheetApp.getActiveSpreadsheet()` を `initializeSheets_`・`ensureSchema_`・`SheetRepo.gs` が使い、`SpreadsheetApp.openById` は使わない。Web アプリ（`doGet`）からも同じ呼び出しで動いている | 実績 |
| データの場所 | バインド先のスプレッドシート自身。ID は保存せず、実行時に決まる | 実績 |
| receipts フォルダの場所 | `settings` シートの `drive_root_folder_id`（初期値は空文字）。保存時に `DriveApp.getFolderById` で開く。未設定なら `CONFIG_ERROR`（`ยังไม่ได้ตั้งค่าโฟลเดอร์ใบเสร็จ`） | 実績（`src/Config.gs`、`src/ReceiptService.gs`、`src/MasterService.gs`） |
| 簿帳フォルダ | `receipts/<簿帳ID>/<年月>/` を保存時に自動作成。`businesses.drive_folder_id` に簿帳フォルダの ID を保持 | 実績 |
| Script Properties | `ANTHROPIC_API_KEY` だけ（手動設定、`docs/08-setup-guide.md`）。ほかの設定は `settings` シート | 実績 |
| `initializeSheets_()` | `onOpen` やメニューからは呼ばれない。末尾 `_` の内部関数で、エディタの関数選択に出ないため、エディタからは公開関数 `setupOpenPockets()` 経由で実行する（`users` に行があれば有効な owner だけ、空なら実行者を最初の owner に登録）。`Session.getActiveUser()` のメールが取れなければ失敗。`transactions`・`businesses`・`categories`・`users`・`settings`・`receipt_items`・`receipts` の7シートを作り、`businesses`（household）・`categories`（household 11件）・`users`（実行者を owner で1行）・`settings`（`currency`、`timezone`、`drive_root_folder_id`、`anthropic_model`、`anthropic_effort`、`week_start`）に初期値を入れる。既に全シートがあれば何もしない。一部だけある場合は `ensureSchema_` か `Spreadsheet schema is incomplete` で失敗する | 実績 |
| 現在のマニフェスト | `webapp: { access: "ANYONE", executeAs: "USER_ACCESSING" }`。`oauthScopes` は `drive`、`script.external_request`、`spreadsheets`、`userinfo.email`。Advanced Service は Sheets v4 | 実績（`src/appsscript.json`） |
| 利用者の認可 | `USER_ACCESSING` のため、users 登録だけでは Google 側の権限は付かない。owner がスプレッドシートの編集権限と `receipts` フォルダの権限を手動で共有している（`docs/08-setup-guide.md` §4） | 実績 |
| 公開関数の制約 | クライアントから呼べる関数は `tests/public-api-boundary.test.js` の許可リストに限る。それ以外の関数は末尾 `_` を付ける | 実績 |

## 21.3 調査結果（B の要約）

### B-2. テンプレートコピーで何がコピーされるか

| 対象 | 結果 | 区分 |
|---|---|---|
| バインドスクリプト本体 | コピーされる。コピーした人がスプレッドシートとスクリプトの owner になる（「`they become the owner of the copy and can see and run a copy of the script`」） | 公式 |
| スクリプトの編集権限 | コンテナ（スプレッドシート）の共有設定に従う。「`Only users who have permission to edit a container can run its bound script`」「`All container-bound scripts use the same owner, viewer, and editor access list defined for the container file`」 | 公式 |
| Script Properties | コピーされない。「`The data in Properties Service will never get copied`」（Script・Document・User のすべて） | コミュニティ（Google Apps Script Community の投稿）＋**実機（項目 i：コピー先の Script Properties は空）** |
| インストール型トリガー | コピーされない（作成者のアカウントに紐付くため）。単純トリガー（`onOpen`）はコードの一部なので動く | コミュニティ＋**実機（項目 i：トリガー0件、コピー先でメニュー `Spike` が出た）** |
| Web アプリのデプロイ | コピーされない。コピー先は未デプロイの状態で、デプロイは新規に作る必要がある | **実機（項目 i）** |
| 承認（OAuth） | 各コピーは別プロジェクトとして新たに承認が必要 | コミュニティ。**要検証**（項目 i ではコピー側でメニューを実行しておらず未確認） |
| スクリプトのコードの見え方 | **閲覧者にもスクリプトのコードが見える**。閲覧者のコピー画面に「The attached Apps Script file and functionality will also be copied」と「View Apps Script file」リンクが出た。したがって **API キーなどの秘密は、コードにもシートにも書かず Script Properties にだけ置く**（現行どおり。リポジトリの .ts をビルドした結果（dist/）がテンプレートに入る。中身を確かめたい人は npm run build で同じものを作れる） | **実機（項目 i）** |
| `settings` シートの値 | シートのデータなのでコピーされる。**テンプレートの `settings.drive_root_folder_id` と `users` に作成者の値を入れたまま配布してはならない** | 実績（シートはデータ） |

**帰結：** テンプレートは、7シートを持たない（または全7シートが無い）空のスプレッドシート＋スクリプトにする。部分的にシートがあると `initializeSheets_` が失敗する（21.2）。`ANTHROPIC_API_KEY` は各利用者が設定する。

### B-3. onOpen のカスタムメニューから1クリックで実行できるか

| 項目 | 結果 | 区分 |
|---|---|---|
| メニューの作成 | バインドスクリプトの `onOpen` で `SpreadsheetApp.getUi().createMenu(...).addItem(...).addToUi()` により作る。メニュー項目は関数名に結び付く。「`Only bound scripts can create menus`」 | 公式 |
| `onOpen` の権限 | 単純トリガーは認可が必要なサービスにアクセスできない（「`They can't access services that require authorization`」）。バインド先のファイルは変更できるが他のファイルには触れない。30秒の制限、閲覧専用で開いた場合は動かない。通常 `AuthMode.LIMITED` で実行される | 公式 |
| `onOpen` で呼べない処理 | `DriveApp`・`UrlFetchApp`・`ScriptApp` のトークン取得は `onOpen` では使わない。`onOpen` はメニュー作成だけにする | 公式（上記からの設計判断） |
| メニュー項目の実行時の権限 | メニュー項目から実行される関数は、承認後は通常の（`FULL`）権限で動く。初回は承認画面が出る。バインドスクリプトでも、初回は「Authorization required」→ 別ウィンドウで承認 → **再実行せずにそのまま完了**した（`DriveApp`・`SpreadsheetApp.create`・Script Properties を使用） | 公式（Editor アドオンの文書）＋**実機（項目 a）** |
| 承認画面の警告 | 未検証のスクリプトでは「`unverified`」の警告画面が出ることがある。「`Web apps and other scripts that use sensitive scopes are subject to review by Google`」 | 公式 |
| `1クリック` | メニューから Setup を選ぶ → 承認画面（初回のみ）→ 実行、までは自動化できる。承認画面そのものは利用者の操作が必要で、省略できない | 公式（承認は利用者が行う） |
| 実行者のメール | メニュー実行時も、Web アプリ（`USER_ACCESSING`）を owner役・member役が開いたときも、`Session.getActiveUser().getEmail()` は本人のメールが取れた（`getEffectiveUser` と同じ値） | **実機（項目 b、個人 gmail.com のみ。Workspace は未確認）** |

**Setup に必要なスコープ（現行の範囲で足りるもの）：** `drive`（フォルダ作成・スプレッドシートの移動・共有）、`spreadsheets`（シート作成）、`userinfo.email`（実行者の特定）。**現行マニフェストで追加不要。**

### B-4. Web アプリのデプロイを Apps Script API で自動化できるか

| 項目 | 結果 | 区分 |
|---|---|---|
| バージョン作成 | `POST https://script.googleapis.com/v1/projects/{scriptId}/versions`（本文は任意の `description`）。スコープは `https://www.googleapis.com/auth/script.projects` | 公式 |
| デプロイ作成 | `POST https://script.googleapis.com/v1/projects/{scriptId}/deployments`（本文は `versionNumber`・`manifestFileName`・`description`）。スコープは `https://www.googleapis.com/auth/script.deployments` | 公式 |
| 応答 | `Deployment`（`deploymentId`、`entryPoints[]`）。Web アプリの場合は `entryPoints[].webApp.url` に URL が入る。`webApp.entryPointConfig.access`（`MYSELF`・`DOMAIN`・`ANYONE`・`ANYONE_ANONYMOUS`）と `executeAs`（`USER_ACCESSING`・`USER_DEPLOYING`）が応答の値として定義されている | 公式 |
| `access`・`executeAs` を API で指定できるか | **リクエスト本文のフィールドには無い**（`versionNumber`・`manifestFileName`・`description` のみ）。設定は **マニフェスト（`appsscript.json` の `webapp`）が決める** と考えられる | 公式（本文に無い）＋実績（`clasp` は `manifestFileName: 'appsscript'` だけを渡し、本リポジトリは `clasp deploy` で `USER_ACCESSING`／`ANYONE` のデプロイを運用している）。公式文書に「マニフェストから決まる」という明記は無いので**要検証** |
| 利用者側の事前操作 | **「Google Apps Script API」の個人設定をオンにする**（https://script.google.com/home/usersettings）。オフだと「`User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings`」で失敗する。公式の概念ページは「`the Apps Script API cannot access your script projects by default`」と述べ、プロジェクトやデプロイを作る呼び出しは付与なしでは失敗するとしている | 公式（付与が必要）＋コミュニティ（具体的なエラー文、反映に数分かかる場合がある） |
| スクリプト内から呼べるか | `UrlFetchApp.fetch` に `Authorization: Bearer ` ＋ `ScriptApp.getOAuthToken()` を付ける方式。トークンには「現在スクリプトが必要としているスコープ」だけが含まれるため、`appsscript.json` の `oauthScopes` に `script.projects` と `script.deployments` を追加する必要がある。`script.external_request` は既に宣言済み | 公式（トークンの範囲・マニフェストでのスコープ宣言）。**スクリプトの既定の Cloud プロジェクトのトークンで `script.googleapis.com` の `projects.versions/deployments` が通るかは、公式に記載が見つからず要検証** |
| Cloud プロジェクトの要件 | 公式は「アプリ内で API を使う場合は、アプリの Google Cloud プロジェクトで Apps Script API を有効にする」と述べる。バインドスクリプトの既定プロジェクトでこの有効化が必要か・可能かは不明 | **要検証（最大のリスク）** |
| 失敗時の典型エラー | ① 403 `User has not enabled the Apps Script API`（個人設定が未設定）。② 403/401（トークンのスコープ不足＝マニフェスト未宣言）。③ 403 Cloud プロジェクトで API が無効（既定プロジェクトの場合に起こり得る）。④ 429/クォータ。⑤ 上限超過（バージョンは1プロジェクト200まで） | ①コミュニティ ②公式（トークンの範囲）③推測のため**要検証** ④⑤公式（クォータ表：バージョン 200／スクリプト） |
| 制限 | バージョンは 1 スクリプトあたり 200（個人・Workspace 共通）。Apps Script API はサービスアカウントでは動かない | 公式 |
| 承認画面への影響 | `script.projects`（「`Create and update Google Apps Script projects`」）と `script.deployments`（「`Create and update Google Apps Script deployments`」）が承認画面に追加される。**マニフェストのスコープは1つのリストなので、owner だけでなく Web アプリを開く全メンバーの承認画面にも出る**（アプリがスコープを使うのは owner 専用の関数だけでも） | 公式（スコープの説明）。同意画面の表示のされ方・「機密」分類のラベルは**要検証** |

### B-5. メンバー追加時の自動共有

| 項目 | 結果 | 区分 |
|---|---|---|
| 編集者の追加 | `DriveApp.getFileById(id).addEditor(email)`／`DriveApp.getFolderById(id).addEditor(email)`。スコープは `https://www.googleapis.com/auth/drive`（現行マニフェストにある） | 公式 |
| 共有できる人 | ファイルの owner、または編集者に共有を許している場合の編集者。`setShareableByEditors(false)` で編集者による共有・権限変更を禁止できる（owner が設定） | 公式（メソッドの記載。`setShareableByEditors` の細部は**要検証**） |
| `USER_ACCESSING` で実行されるのが owner 本人であることの保証 | ① アプリ側：`requireOwner_()`（`users` シートの `role=owner` と `Session.getActiveUser()` の突き合わせ）。`USER_ACCESSING` では `Session.getActiveUser()` はアクセスしている本人なので、なりすましはできない。② Drive 側：共有の実行自体が実行者の Drive 権限で行われるため、権限の無い人が実行しても失敗する。③ 追加の防御：Setup で `setShareableByEditors(false)` を設定し、共有実行時に `file.getOwner().getEmail()` と実行者を比較する | 実績（`requireOwner_`）＋公式（Drive の権限は実行者のもの） |
| 通知メール | `DriveApp.addEditor` では通知メールが送られる（スプレッドシート分とフォルダ分の2通。実機・項目 d）。止められるかは、公式のリファレンスに記載が見つからなかった。Drive API v3 の `permissions.create` には `sendNotificationEmail`（既定 `true`）と `emailMessage` があり、Advanced Drive Service の公式サンプルでは `sendNotificationEmail: false` で通知なしに編集者を追加している。スコープは `drive` または `drive.file` | 送られることは**実機（項目 d）**。`DriveApp` で止められるかは**要検証**。Drive API は公式 |
| 通知の扱い（設計上の選択肢） | Advanced Drive Service（Drive v3）を有効にして `permissions.create` を使えば、通知の有無と本文（Web アプリの URL を載せる等）を制御できる。2つの共有対象（スプレッドシート・フォルダ）それぞれに通知が出るので、通知ありなら2通届く | 公式（API）＋**実機**（`DriveApp` でも2通届いた、項目 d）。本文の見え方は**要検証** |
| 重要な前提 | バインドスクリプトの編集権限は「コンテナの編集権限」と同じ（B-2）。つまり、メンバーにスプレッドシートの編集権限を与えると、**メンバーはスクリプトのコードと Script Properties（`ANTHROPIC_API_KEY`）を見られる・書き換えられる可能性がある**。`docs/08-setup-guide.md` §4 にも同じ制約が書かれている。自動共有はこの状態を自動で作る。**実機で確認：編集者はスクリプトエディタを開け、Script Properties の名前と値が見え、「Edit script properties」が押せる（編集できる）**（項目 k）。このため公開前に分離構成（21.15・21.16）へ移す | 公式（編集者の定義）＋実績（既存ドキュメント）＋**実機（項目 k）** |

### B-6. `drive.file` への縮小（ステップ6）との両立

| 項目 | 結果 | 区分 |
|---|---|---|
| `drive.file` の性質 | 「`Create new Drive files, or modify existing files, that you open with an app`」、ユーザーが Picker などで明示的にアプリへ共有したファイルにも及ぶ。機密でない（non-sensitive）スコープ。`drive` は restricted | 公式 |
| `DriveApp` との関係 | `DriveApp` は `drive` スコープを要求する（`addEditor` の記載は `drive`）。`drive.file` で動かすには Advanced Drive Service（Drive API v3）への置き換えが必要になる可能性が高い | 公式（`addEditor` のスコープ）。置き換えの必要性は**要検証** |
| 自動共有との両立 | `permissions.create` は `drive.file` でも呼べるが、対象は「アプリが作った／開いたファイル」に限られるはず。**コピーされたスプレッドシート本体は、スクリプトが作ったファイルではない**ので、`drive.file` で共有できるか不明 | **要検証** |
| メンバーのレシート保存との両立 | `USER_ACCESSING` では、メンバーは自分の認可でスクリプトを動かす。owner の実行で作られた `receipts` フォルダは、メンバーの `drive.file` では「アプリが作ったファイル」に当たらない可能性が高い。そうだとメンバーが画像を保存できなくなる | **要検証（ステップ6の設計で最重要）** |
| 結論 | **自動共有は `drive` スコープを前提とする設計にし、`drive.file` へ縮小するなら、自動共有を無くして手動共有の案内に戻すか、アーキテクチャ（誰の認可で Drive を触るか）を見直す必要がある可能性が高い。** ステップ6で改めて検証・決定する | 設計判断 |

## 21.4 利用者の初回体験の流れ

自動＝コードが行う、手動＝利用者の操作が必要。

| # | 手順 | 自動／手動 | 備考 |
|---|---|---|---|
| 1 | テンプレートのコピー用リンク（URL の末尾を `/copy` にする）を開き、「コピーを作成」を押す | 手動 | コピーした人がスプレッドシートとスクリプトの owner になる（公式）。リンクの作り方はヘルプに記載あり（Google Workspace Learning Center） |
| 2 | コピーを開く | 手動 | `onOpen` がメニュー `OpenPockets` を作る（自動、`LIMITED` で動く範囲のみ） |
| 3 | `OpenPockets > Setup` を選ぶ | 手動 | 1クリック |
| 4 | Google の承認画面（未検証アプリの警告を含む）で許可 | **手動（省略不可）** | 警告から「詳細 → 安全ではないページに移動」の操作が必要になる場合がある（公式は「`unverified`」の警告が出ることがあると述べる） |
| 5 | 言語（th／en／ja）を選ぶダイアログ | 手動（選択のみ） | 既定は `en`（docs/23 の決定）。`settings.language` に保存 |
| 6 | シート作成（`initializeSheets_` 相当）、実行者を owner に登録 | 自動 | 既存データがあれば何もしない（冪等） |
| 7 | `Finance` フォルダ（マイドライブ直下）と `Finance/receipts` を作成、スプレッドシートを `Finance` へ移動、`settings.drive_root_folder_id` に `receipts` の ID を書く | 自動 | `DriveApp`（`drive` スコープ）。既に同名のフォルダがある場合の扱いは 21.5 |
| 8 | Anthropic の API キーを入力（任意） | 手動 | Script Properties に保存。コピーで引き継がれないため各利用者が設定する。入力方法（ダイアログ／エディタ）は決定事項（21.13） |
| 9 | Apps Script API の個人設定をオンにする（https://script.google.com/home/usersettings） | **手動（事前操作）** | 自動デプロイを使う場合のみ。ダイアログに案内と確認ボタンを出す |
| 10 | `OpenPockets > Deploy web app` を選ぶ | 手動 | 1クリック。追加スコープの承認画面が出る（初回のみ） |
| 11 | バージョン作成＋デプロイ作成、URL を取得 | 自動（要検証：21.3 B-4） | 成功したらダイアログに URL を表示し、`settings.web_app_url` に保存 |
| 12 | URL をブラウザで開き、承認画面で許可（Web アプリとしての初回承認） | **手動（省略不可）** | `USER_ACCESSING` なので、アクセスする各利用者が自分で承認する |
| 13 | ホーム画面に追加（スマホ） | 手動 | `docs/08-setup-guide.md` §5 |

## 21.5 Setup の動作（詳細）

### 冪等性と再実行

- Setup は何度実行しても壊れない。既に全シートがあれば何もしない（`initializeSheets_` の既存動作を維持）。
- `settings.drive_root_folder_id` が既に設定されている場合は上書きしない。フォルダ作成の手順は飛ばす。
- マイドライブ直下に既に `Finance` があった場合は、新規作成せず利用するかを確認ダイアログで尋ねる（`getFoldersByName`）。複数あれば自動選択せず、手動手順（21.6）へ案内する。
- 実行は `LockService.getScriptLock()` で直列化する（既存の書き込み系と同じ）。

### 誰が実行できるか

- 初回（`users` シートがまだ無い）：**スプレッドシートの owner 本人だけ**が実行できる。判定は `DriveApp.getFileById(id).getOwner().getEmail()` と実行者のメールの一致。共有ドライブ上のファイルなど `getOwner()` が使えない場合の扱いは**要検証**。
- 2回目以降：`requireOwner_()`（`users` の owner）。
- メニューは編集者全員に見える（`onOpen` はコンテナの共有設定に従う）。見えても実行時に上記で拒否する。

### 言語の保存

- `settings` に `language`（`th`／`en`／`ja`、既定 `en`。docs/23 の決定。多言語化の途中は `th` を既定に置き、段階7で `en` に切り替える）を追加する。値の利用（UI 文言の切替）は多言語化のステップで行う。今回の設計の範囲はキーの追加と保存まで。
- 既存のスプレッドシートには `ensureSchema_` が `language` 行を足す（`anthropic_effort` を足している既存の方法と同じ）。

## 21.6 自動デプロイが失敗した場合の手動手順への切り替え

自動デプロイは「できれば便利」な部分で、失敗しても Setup 全体は失敗にしない（Setup と Deploy は別メニュー項目）。

1. `Deploy web app` の実行でエラーを捕捉し、HTTP ステータスと応答本文の `error.status`／`error.message` を種類に分類する（次の表）。**応答本文は秘密を含まないが、そのままログへ出さず種類だけを記録する**。
2. ダイアログに、原因別の案内と**手動手順**を表示する。

| 失敗の種類 | 判定 | 案内 |
|---|---|---|
| Apps Script API の個人設定がオフ | 403＋本文に `usersettings` を含む | 設定ページのリンクを表示し、オンにしてから数分後に再実行 |
| スコープ不足・承認不足 | 401／403（スコープ関連） | Deploy をもう一度実行して承認する |
| 既定 Cloud プロジェクトの制約・その他 | 上記以外の 403／404／400 | 「自動デプロイを使えません」と表示し、手動手順へ |
| 上限・クォータ | 429、バージョン 200 超過 | 手動手順（既存バージョンの整理を案内） |
| 通信エラー | 例外 | 再実行を案内 |

3. **手動手順（常に表示できる固定の案内）：** スクリプトエディタ（`拡張機能 → Apps Script`）→ `デプロイ → 新しいデプロイ` → 種類「ウェブアプリ」→ 実行ユーザー「ウェブアプリケーションにアクセスしているユーザー」→ アクセスできるユーザー「Google アカウントを持つ全員」→ デプロイ → 表示された URL を控える。`docs/08-setup-guide.md` §4 の「配置手順」と同じ内容なので、Setup ダイアログからそのドキュメントへもリンクする。
4. 手動で作った URL は、`settings.web_app_url` を設定画面（owner のみ）から貼り付けて保存できるようにするか、保存しない運用にするかを決める（21.13）。

## 21.7 メンバー追加時の自動共有の仕組み

### 流れ

`createUser`（owner のみ）が `users` に行を追加した直後に、`shareWithMember_(email)` を呼ぶ。

1. `requireOwner_()` は `createUser` の先頭で実行済み。
2. `shareWithMember_` の先頭で再度、実行者が **スプレッドシートの Drive 上の owner**（またはドキュメントで許可した共有権限者）であることを確認する。
3. スプレッドシートに `addEditor(email)`（または Drive API の `permissions.create`、`role: writer`）。
4. `settings.drive_root_folder_id` の `receipts` フォルダにも `addEditor(email)`（フォルダに付けた権限は配下の簿帳フォルダ・月フォルダ・画像にも継承される）。
5. `Finance` フォルダ自体は共有しない（メンバーに他のファイルを見せない）。

### owner 以外が実行できないようにする方法

- 入口：`requireOwner_()`。`USER_ACCESSING` では `Session.getActiveUser()` はアクセスしている本人のメール。
- Drive の権限：共有の実行は実行者の Drive 権限で行われるため、owner（または共有権限を持つ編集者）以外の実行は Drive 側でも失敗する。
- 追加の防御：Setup で、スプレッドシートと `receipts` フォルダに `setShareableByEditors(false)` を設定し、編集者による共有の追加・変更を禁止する。
- 公開関数：新しい公開関数（メニュー項目の関数、`onOpen`）は `tests/public-api-boundary.test.js` の許可リストに「メニュー用」として分けて追加し、各関数の先頭で上記の認可を行う。クライアント（`google.script.run`）から直接呼ばれても拒否される。
- 複数の owner：`createUser` は `role: 'owner'` も許す。Drive 上の owner でない owner が共有を試みた場合は Drive 側で失敗するので、`SHARE_FAILED` として扱う（下記）。

### 失敗時

- `users` への追加と共有は別の処理。共有に失敗しても `users` の行は残し、`createUser` の応答に `shareStatus: 'failed'` と、手動で共有する手順（`docs/08-setup-guide.md` §4）を返す。共有のやり直しは `retryShareUser`（owner のみ）で行えるようにするかを決める（21.13）。
- 既に共有済みのメールの場合は成功扱い（冪等）。
- Google アカウントでないメールは、共有は成功してもメンバーがアクセスできない。事前のチェックはできないため、エラーは「共有先が Google アカウントか確認」の案内にとどめる。

### 無効化・解除（要決定）

- `updateUser` で `active: false` にしたとき、スプレッドシートとフォルダの編集権限を外すか。**外さないと、無効化されたメンバーが Google 側の権限でデータを直接見られる**。外す場合は `removeEditor(email)`。

### 通知メール（要決定）

- Advanced Drive Service（Drive v3）を有効にして `permissions.create` を使えば、`sendNotificationEmail` と `emailMessage` を指定できる（公式）。Web アプリの URL を `emailMessage` に入れて通知ありにする方法も取れる。
- `DriveApp.addEditor` の通知の有無は公式に記載が見つからない（要検証）。確実に制御したいなら Advanced Drive Service を使う。

## 21.8 追加・変更が必要なスコープと影響

| スコープ | 用途 | 現状 | 追加時の影響 |
|---|---|---|---|
| `https://www.googleapis.com/auth/script.projects` | バージョン作成（`projects.versions.create`） | 無し | 承認画面に「`Create and update Google Apps Script projects`」が追加される |
| `https://www.googleapis.com/auth/script.deployments` | デプロイ作成（`projects.deployments.create`） | 無し | 承認画面に「`Create and update Google Apps Script deployments`」が追加される |
| `https://www.googleapis.com/auth/drive` | フォルダ作成・移動・共有 | 有り | 変更なし（ステップ6で縮小を検討） |
| `https://www.googleapis.com/auth/script.external_request` | `UrlFetchApp`（Apps Script API 呼び出し） | 有り | 変更なし |
| Advanced Drive Service（Drive v3） | 通知を制御した共有 | 無し | 通知を制御する場合のみ。`drive` スコープは既存のものを使うので、スコープの追加は無いと想定（**要検証**） |

### 影響

- **承認画面：** スコープは1つのリストなので、`script.projects`・`script.deployments` は **owner だけでなく Web アプリを開くすべてのメンバー** の承認画面に出る。メンバーが「Apps Script プロジェクトの作成・更新」を許可するのは心理的な負担が大きく、実際にはコード上は owner 専用の関数でしか使わない。
- **Google の検証：** 利用者が自分のコピーを自分で使う限り、スクリプトは各利用者の既定の Cloud プロジェクトで動き、未検証の警告が出る（公式：未検証の警告が出ることがある）。**公開アドオンとして審査を受ける場合の要否は、スコープの分類（sensitive／restricted）に依存し、ここでは断定しない（要検証）。** `drive` は restricted（公式の Drive スコープ表）。
- **既存の利用者：** スコープが増えると、次回アクセス時に再承認が求められる。データへの影響は無い。

## 21.9 `drive.file` 縮小（ステップ6）、多言語化との関係

- 自動共有（21.7）と Setup のフォルダ作成・移動（21.4 #7）は、現状 `drive` スコープに依存する。`drive.file` では、スクリプトが作っていないファイル（コピーされたスプレッドシート本体）や、他のユーザーの実行で作られたフォルダに触れない可能性が高い（B-6）。
- ステップ6では次のどちらかを選ぶことになる見込み：① 自動共有をやめて手動共有の案内に戻す（`drive.file` で足りる範囲に絞る）、② Drive を触る処理の認可の持ち方を見直す（例：Drive 操作を owner の認可で行う構成）。②は「誰が Session.getActiveUser() で特定できるか」と衝突する可能性があるため、別途設計が必要。
- 言語（`settings.language`）は保存だけ行い、画面文言の切替は多言語化のステップに任せる。Setup ダイアログ自体の言語（`th`／`en`／`ja`）は決定事項（下記）。

## 21.10 実装するファイルと関数の一覧

実装は次のステップで行う。ここは設計のみ。

| ファイル | 追加・変更 | 内容 |
|---|---|---|
| `src/SetupService.gs`（新規） | 追加 | `onOpen()`（メニュー作成だけ）、`openPocketsSetup()`（メニュー用、Setup 本体を呼ぶ）、`openPocketsDeploy()`（メニュー用）、`runSetup_(options)`、`createFinanceFolders_()`、`registerOwner_()`、`createWebAppDeployment_()`、`callScriptApi_(method, path, body)`、`classifyDeployError_(response)`、`requireSetupOperator_()`、`shareWithMember_(email)`、`unshareMember_(email)`（要決定） |
| `src/ui/setup-dialog.html`（新規） | 追加 | 言語選択・進捗・URL 表示・失敗時の手動手順（`HtmlService.createHtmlOutputFromFile` で出す） |
| `src/MasterService.gs` | 変更 | `createUser` から `shareWithMember_` を呼ぶ。`updateUser`（`active: false`）から `unshareMember_` を呼ぶか（要決定）。`ensureSchema_` に `settings.language` 行を追加 |
| `src/Config.gs` | 変更 | `INITIAL_SETTINGS` に `language`（`en`。多言語化の途中は `th`、docs/23）と `web_app_url`（空）を追加（要決定） |
| `src/appsscript.json` | 変更 | `oauthScopes` に `script.projects`・`script.deployments` を追加。Drive v3 を使うなら `enabledAdvancedServices` に追加 |
| `tests/public-api-boundary.test.js` | 変更 | メニュー用の公開関数（`onOpen`・`openPocketsSetup`・`openPocketsDeploy`）を許可リストに別枠で追加 |
| `docs/08-setup-guide.md` | 変更 | 手動手順を維持したまま、メニュー手順を追加 |

メニュー項目の関数名に末尾 `_` を付けられる：メニューからは動き、スクリプトエディタの関数の選択欄には出ない（実機・項目 j）。よってメニュー用の関数は末尾 `_` にでき、公開関数を増やさずに済む（許可リストへの追加は `onOpen` などに限られる見込み。実装時に決める）。

### テスト方針

- Apps Script のサービス（`DriveApp`、`UrlFetchApp`、`ScriptApp`、`Session`、`SpreadsheetApp`、`LockService`、`HtmlService`、`PropertiesService`）は、既存の `tests/helpers/apps-script-env.js` と `fake-spreadsheet.js` の流儀で偽物に差し替え、`runSetup_` などの内部関数を直接テストする。
- 確認する項目：
  - Setup の冪等性（2回実行して重複・上書きが無い）。部分的なシートがある場合の失敗。
  - フォルダ作成（`Finance`／`receipts`）、スプレッドシートの移動、`drive_root_folder_id` の設定。既に `drive_root_folder_id` がある場合は上書きしない。同名フォルダが複数ある場合は自動選択しない。
  - 初回の実行者は Drive 上の owner のみ。owner 以外は拒否される。
  - `callScriptApi_`：URL・メソッド・`Authorization` ヘッダ・本文が仕様どおり。`muteHttpExceptions: true`。応答を種類へ分類（個人設定オフ、スコープ不足、その他、上限、通信エラー）。応答本文・トークンがログに出ない。
  - `shareWithMember_`：owner 以外は拒否される。スプレッドシートと `receipts` の両方に共有する。`Finance` は共有しない。既に共有済みでも成功。失敗しても `users` の行は残り `shareStatus: 'failed'` が返る。
  - マニフェスト：`oauthScopes` の内容、`webapp` の `executeAs`／`access` が変わっていないこと。
  - 公開関数の境界：許可リスト以外が増えていないこと。
- **実際の Google への呼び出しは自動テストでは行えない。** 21.12 の「要検証」は手動検証の手順書として別に残す。

## 21.11 既存の利用者データ・動作への影響

| 項目 | 影響 |
|---|---|
| データ（`transactions` ほか） | 変更なし。`settings` に `language`（と `web_app_url`）の行が増えるだけ（`ensureSchema_` が行を足す、既存の方法と同じ） |
| `initializeSheets_` | 既存の動作を保つ。呼び出し元が増えるだけ（Setup から） |
| 既存の Web アプリ | URL・動作は変わらない。ただし `oauthScopes` が増えるため、次回デプロイ後の初回アクセスで再承認が求められる |
| 既存のスプレッドシートのメニュー | `onOpen` が加わり、編集者全員にメニュー `OpenPockets` が見える。メンバーが選んでも拒否される |
| 既に手動で共有している利用者 | 変更なし。共有の追加は新規メンバーの追加時のみ |
| テンプレートからのアップグレード | コピーしたスクリプトは独立しており、元のテンプレートの更新は自動では届かない。新バージョンへの移行手順（再コピーとデータ移行、または手動のコード更新）は別途決める必要がある |

## 21.12 要検証事項（実際の Google アカウントで試す）

優先度の高い順。テスト用の個人 Google アカウント（gmail.com）と、可能なら Workspace アカウントの両方で、テンプレートのコピーを使って確認する。

**2026-11-18 の実機検証（`spike/setup-split`、個人 gmail.com のみ）で分かったこと：**

| # | 結果 | 項目 |
|---|---|---|
| 3 | Script Properties・トリガー・デプロイはコピーされない。スクリプトはコピーされ、メニューも出る | i |
| 4 | メニュー初回実行で承認画面が出て、承認後そのまま完了（`DriveApp` は使えた）。`UrlFetchApp`・`getOAuthToken`・`script.*` スコープは未確認 | a |
| 5 | 取れる | b |
| 7 | `DriveApp.addEditor` で通知メールが届く（2通）。止める方法は未確認 | d |
| 9 | 分離構成では、データ用スプレッドシートと `receipts` の編集権限だけで読み書き・ファイル作成ができた（アプリ用の共有は不要） | f・h |
| 10・15 | メニューからは動く。エディタの選択欄には出ない | j |
| 13 | 見える。編集もできる | k |
| 14 | 最小構成では成立（f）。メンバーはアプリ用スプレッドシートとスクリプトエディタを開けない（g）。AI 解析は未確認（l、実装後） | f・g |

#1・#2・#6・#8・#11・#12 は未実施。#12（`drive.file`）の検証手順案は `spike/setup-split/CHECKLIST-scope.md`（21.16 の未決事項2）。

1. **（最重要）スクリプト内から、既定の Cloud プロジェクトのトークン（`ScriptApp.getOAuthToken()`）で `projects.versions.create`／`projects.deployments.create` が成功するか。** 失敗する場合のエラー文（Cloud プロジェクトで API が無効、等）と、個人設定をオンにしただけで通るか。
2. API 経由で作ったデプロイが、マニフェストの `webapp`（`executeAs: USER_ACCESSING`、`access: ANYONE`）どおりになるか（応答の `entryPoints[].webApp.entryPointConfig` を確認）。
3. テンプレートのコピーで、Script Properties・インストール型トリガー・デプロイが実際にコピーされないか。コピー直後に `onOpen` のメニューが出るか。
4. メニュー項目の初回実行時に承認画面が出て、その後 `DriveApp`・`UrlFetchApp`・`ScriptApp.getOAuthToken()` が使えるか。承認画面の警告の見え方と、スコープ追加後の見え方（`script.projects`・`script.deployments`）。
5. `Session.getActiveUser().getEmail()` がメニュー実行時に個人の gmail.com アカウントで取れるか。
6. 初回 Setup の owner 判定（`DriveApp.getFileById(...).getOwner()`）が、コピーしたスプレッドシートで owner 本人と一致するか。
7. `DriveApp.addEditor` で通知メールが送られるか。Advanced Drive Service の `sendNotificationEmail: false` で止められるか。`emailMessage` に URL を入れた場合の見え方。
8. `setShareableByEditors(false)` を設定した状態で、編集者が共有を試みて失敗するか。
9. メンバーのアカウントで、スプレッドシート編集権限と `receipts` フォルダ編集権限だけで、Web アプリの利用（読み取り・保存・画像保存）ができるか。メンバーがスクリプトエディタと Script Properties を見られるか。
10. メニュー項目に末尾 `_` の関数名を指定できるか。
11. 共有ドライブ上のコピー、Workspace の管理者ポリシー（外部共有の制限、Apps Script API の制限）での動作。
12. `drive.file` に縮小した場合（ステップ6）：スプレッドシートの共有、`receipts` フォルダの作成・メンバーによる画像保存が成立するか。
13. 現行のバインド構成で、スプレッドシートの編集権限を持つ別アカウントが、スクリプトエディタの「プロジェクトの設定」で Script Properties の値を見られるか（#9 の後半を具体化したもの。検証キットの項目 k）。
14. 分離構成で、アプリ用スプレッドシートを共有していないメンバーが、Web アプリで記録の閲覧・登録・レシート画像の保存・AI 解析をできるか。そのメンバーにスクリプトとアプリ用スプレッドシートが見えないか（検証キットの項目 f・g で最小構成を確かめ、AI 解析は分離構成の実装後に項目 l で確かめる）。
15. 末尾 `_` の関数が、スクリプトエディタの実行メニュー（関数の選択欄）に出るか、そこから実行できるか（#10 はスプレッドシートのメニューの場合。検証キットの項目 j）。

## 21.13 決定が必要な点

| # | 決定事項 | 選択肢 | 推奨 |
|---|---|---|---|
| 1 | 自動デプロイを採用するか | A. 自動（`script.projects`・`script.deployments` を全員の承認画面に追加）／B. 手動デプロイの案内のみ（スコープ追加なし） | 要検証 #1 の結果が出るまで B を既定とし、A は検証後に判断。承認画面の変化（全メンバー）が大きいため |
| 2 | メンバーの自動共有を採用するか | A. 自動／B. 手動案内 | 自動共有は `drive` スコープ前提で、ステップ6と衝突し得る（21.9）。編集者＝スクリプト編集権限（API キーが見える）という制約があるため、信頼できる利用者に限る前提を README に明記する |
| 3 | 共有の通知メール | 通知なし／通知あり（URL を本文に入れる）／`DriveApp` 任せ | Advanced Drive Service を使い通知ありで URL を送る方法を検討 |
| 4 | メンバー無効化時に共有を解除するか | 解除する／しない | 解除する（無効化後もデータを直接見られるため） |
| 5 | Setup ダイアログの言語 | `th`／`en`／`ja`／選択後に切替 | 英語を既定にして、選択した言語を以降に反映 |
| 6 | API キーの入力方法 | Setup ダイアログ／エディタで手動 | ダイアログ（Script Properties へ保存するだけでスコープは不要）。ただしメンバーが編集者になるとキーが見える点を注意書きにする |
| 7 | `web_app_url` を保存するか | 保存する（設定画面に表示）／しない | 保存する（メンバーへの案内に使う） |
| 8 | テンプレートのアップグレード方法 | 再コピー＋移行／手動のコード更新 | 別途設計 |

## 21.14 根拠 URL

| 内容 | URL |
|---|---|
| バインドスクリプトとコンテナの共有・コピー | https://developers.google.com/apps-script/guides/bound |
| 単純トリガーの制限 | https://developers.google.com/apps-script/guides/triggers |
| カスタムメニュー | https://developers.google.com/apps-script/guides/menus |
| 承認・未検証の警告 | https://developers.google.com/apps-script/guides/services/authorization |
| `AuthMode`（`onOpen` は通常 `LIMITED`） | https://developers.google.com/apps-script/reference/script/auth-mode |
| `onOpen` とメニュー項目の認可（Editor アドオン） | https://developers.google.com/apps-script/add-ons/concepts/editor-auth-lifecycle |
| `projects.versions.create` | https://developers.google.com/apps-script/api/reference/rest/v1/projects.versions/create |
| `projects.deployments.create` | https://developers.google.com/apps-script/api/reference/rest/v1/projects.deployments/create |
| `Deployment`・`WebAppConfig` | https://developers.google.com/apps-script/api/reference/rest/v1/projects.deployments |
| Apps Script API の有効化（アクセスの付与） | https://developers.google.com/apps-script/api/how-tos/enable |
| Apps Script API の概念 | https://developers.google.com/apps-script/api/concepts |
| `ScriptApp.getOAuthToken` | https://developers.google.com/apps-script/reference/script/script-app |
| クォータ（バージョン 200 ほか） | https://developers.google.com/apps-script/guides/services/quotas |
| Web アプリのデプロイ | https://developers.google.com/apps-script/guides/web |
| `DriveApp` の `Folder`・`File`（`addEditor`、`moveTo`、`setShareableByEditors`） | https://developers.google.com/apps-script/reference/drive/folder 、 https://developers.google.com/apps-script/reference/drive/file |
| Drive API `permissions.create`（`sendNotificationEmail`） | https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create |
| Advanced Drive Service（通知なしの共有サンプル） | https://developers.google.com/apps-script/advanced/drive |
| Drive スコープの分類（`drive.file` ほか） | https://developers.google.com/workspace/drive/api/guides/api-specific-auth |
| OAuth スコープ一覧（`script.projects`・`script.deployments`） | https://developers.google.com/identity/protocols/oauth2/scopes |
| コピー用リンクの作り方 | https://support.google.com/a/users/answer/13004165 |
| Properties がコピーされない（コミュニティ） | https://groups.google.com/g/google-apps-script-community/c/PjXqSOb3Ttg |
| `usersettings` のエラー例（コミュニティ） | https://www.zidooka.com/archives/429 |
| `clasp` のデプロイ実装（`manifestFileName: 'appsscript'`） | 本リポジトリの `node_modules/@google/clasp/build/src/core/project.js` |
| ファイルの所有権の移転（個人アカウントは `pendingOwner` と受け入れが必要） | https://developers.google.com/workspace/drive/api/guides/transfer-file |
| `DriveApp` の各メソッドのスコープ | https://developers.google.com/apps-script/reference/drive/drive-app |
| `SpreadsheetApp.openById` のスコープ | https://developers.google.com/apps-script/reference/spreadsheet/spreadsheet-app |
| Sheets のスコープの分類 | https://developers.google.com/workspace/sheets/api/scopes |
| Apps Script のスコープ設定・granular consent | https://developers.google.com/apps-script/concepts/scopes |

## 21.15 情報の置き場所（2026-11-03 追加）

実際の値は書かない。種類と置き場所だけを示す。「分離構成」は公開計画で決定済みの構成（アプリ用スプレッドシートにバインドスクリプトだけを置いて owner 以外に共有せず、データ用スプレッドシートと `receipts` フォルダを owner の Drive の `Finance` に作ってメンバーにはこちらだけ共有する）。本書の 21.2〜21.11 はまだバインド構成のままで、分離構成への書き直しは実装の作業で行う。実機検証の結果と、分離構成の実装前に決める点は 21.16 にまとめた。

| 情報 | 公開してよいか | 分離構成での置き場所 | 分離構成でメンバーに見えるか | 現状のコード | 差 |
|---|---|---|---|---|---|
| AI の API キー（接続先ごと、6種） | 不可（秘密） | アプリ用スプレッドシートの Script Properties | 見えない（実機：項目 g でメンバーはアプリ用スプレッドシートもスクリプトエディタも開けない。AI 解析までの確認は項目 l） | バインド先の Script Properties。メンバーは編集者なので**見え、編集もできる（実機：項目 k）** | 未実装 |
| 比較用の設定 `AI_COMPARE_CONFIG`（Drive のファイル ID を含む） | 不可 | アプリ用スプレッドシートの Script Properties | 見えない（要検証） | バインド先の Script Properties | 未実装 |
| データ用スプレッドシート・`Finance`・`receipts` の ID | 不可 | アプリ用スプレッドシートの Script Properties（検証キットの方式。本書には未記載） | 見えない（要検証） | なし（データは同じスプレッドシート。`receipts` の ID は `settings` シート） | 未実装 |
| カスタム URL（`ai_custom_base_url`） | 不可（接続先） | 未決定（要確認） | 未決定 | `settings` シート。`getBootstrap` でメンバーにも返る | 要確認 |
| `drive_root_folder_id` | 不可 | 未決定（上の ID と重複。要確認） | 未決定 | `settings` シート。`getBootstrap` でメンバーにも返る | 要確認 |
| 取引・レシート・レシート明細（`transactions`・`receipts`・`receipt_items`） | 不可（利用者のデータ） | データ用スプレッドシート | 見える（全員の記録。シートを直接開くこともできる） | バインド先のスプレッドシート | 未実装（場所だけ） |
| アカウント（`businesses`）・カテゴリ | 不可（利用者のデータ） | データ用スプレッドシート | 見える | 同上 | 未実装（場所だけ） |
| 利用者の一覧（`users`：メールアドレス・表示名・役割） | 不可（個人情報） | データ用スプレッドシート | 見える（シートを直接開いた場合。アプリでは owner だけ） | 同上 | 未実装（場所だけ） |
| アカウントごとのフォルダ ID（`businesses.drive_folder_id`） | 不可 | データ用スプレッドシートの `businesses`（予定。要確認） | 見える（シートを直接開いた場合） | `businesses` シート。`createBusiness` が `receipts` の下にフォルダを作って保存し、レシート画像の保存先に使う | 未実装（場所だけ） |
| レシート画像 | 不可 | owner の Drive の `Finance/receipts` | 見える（共有されたフォルダ） | `drive_root_folder_id` のフォルダの下の、アカウントごとのフォルダと年月のフォルダ（手動で共有） | 未実装（場所だけ）。**メンバーが保存したファイルの所有者はメンバー**（実機：項目 f）。扱いは 21.16 の未決事項1 |
| 設定の各項目（通貨・タイムゾーン・週の始まり・言語・AI の接続先・モデル・effort・thinking） | 不可（利用者のデータ。秘密ではない） | データ用スプレッドシートの `settings` | 見える | `settings` シート。`getBootstrap` で全行を返す | 返す項目を絞るのは多言語化の段階7 |
| `web_app_url`（21.13 #7） | 不可 | 未決定（要確認5） | 見える（メンバーへの案内に使う） | なし | 未実装 |
| 実行ログ（`console` の出力） | 不可 | アプリ用スクリプトの実行ログ | 見えない（要検証） | バインド先のスクリプトの実行ログ。編集者に見え得る（要検証） | 未実装 |
| モデル一覧のキャッシュ | 不可（秘密は含まない。キーのハッシュの一部を名前に使う） | アプリ用スクリプトの Script Cache | 見えない | Script Cache | 差なし |
| コード（`src/`）・テスト・docs | 可 | 公開リポジトリ | 見える（誰でも） | 同じ | 差なし |
| Script ID・デプロイ ID・`.clasp.json`・`.clasprc.json` | 不可 | 利用者の手元だけ（`.gitignore` 済み） | 見えない | 同じ | 差なし |

### 要確認（現状にも分離構成の決定にも置き場所が決まっていないもの）

1. カスタム URL：アプリ用の Script Properties に移すか、データ用の `settings` に残してメンバーに返さないようにするか。
2. `drive_root_folder_id` と、検証キットが Script Properties に置く `receipts` の ID：どちらを正とするか。アカウントごとのフォルダ ID（`businesses.drive_folder_id`）をデータ用スプレッドシートに残すかも、あわせて決める。
3. `getBootstrap` がメンバーに返す設定の項目（言語の値の重複の整理と一緒に、多言語化の段階7で決める）。
4. 実行ログの閲覧者：分離構成でメンバーに見えないことを実機で確かめる。
5. `web_app_url`：保存することは 21.13 #7 の推奨だが未決定。保存する場合の置き場所（データ用の `settings` か、アプリ用の Script Properties か）も決める。

## 21.16 分離構成の実機検証の結果と未決事項（2026-11-18 追加）

`spike/setup-split/CHECKLIST.md`（項目 a〜k）の結果のうち、設計に影響するものをまとめる。条件は個人 gmail.com の owner役・member役で、Workspace は未確認。項目 l（AI 解析）は分離構成の実装後に行う。

### 確認できたこと（実機）

- **分離構成は成り立つ。** メンバーにデータ用スプレッドシートと `receipts` フォルダだけを共有すれば、Web アプリ（`USER_ACCESSING`／`ANYONE`）で、`SpreadsheetApp.openById` による読み書き、`receipts` へのファイル作成、サーバー側での Script Properties の読み取りができる（項目 f）。アプリ用スプレッドシートの共有は不要（項目 h のあとの再共有でも確認）。
- メンバーはアプリ用スプレッドシートもスクリプトエディタも、ブラウザで直接は開けない（項目 g）。
- ただし、メンバーの実行（Web アプリ）の中では、共有していないアプリ用スプレッドシートを `SpreadsheetApp.getActiveSpreadsheet()` で取得できた（項目 f の extra 行が member役でも `opened`。member役が一時的に編集者になった期間があったが、共有を外したあとの再確認でも OK と記録されている）。取得したあとシートの内容を読めるかは試していない。**アプリ用スプレッドシートのシートに秘密を置かない**（秘密は Script Properties だけ）根拠になる。
- 現行構成（メンバーが編集者）では、メンバーが API キーの名前と値を見られ、編集もできる（項目 k）。公開前に分離構成へ移す根拠になる。
- 閲覧者にもスクリプトのコードは見える（項目 i）。**API キーはコードにもシートにも書かず、Script Properties にだけ置く**方針を維持する。リポジトリの .ts をビルドした結果（dist/）がテンプレートに入る。中身を確かめたい人は npm run build で同じものを作れるので、見えることは問題にしない。
- メニュー用の関数は末尾 `_` にできる（項目 j）。手動デプロイの画面には、マニフェストの `webapp` の値が最初から入っていた（項目 e）。

### 想定と違った点（項目 h）と設計への影響

- **想定：** 共有を外すと、データの読み書きと `receipts` へのファイル作成の行だけが FAIL になり、`getActiveUser` と Script Property の行は OK のまま。
- **実際：** 行ごとの FAIL ではなく、Web アプリ全体が `You do not have permission to access the requested document.` で開けなくなった。データ用と `receipts` だけを再共有すると（アプリ用は共有しない）、また使えた。
- **原因（推測。確かめていない）：** 結果表が一行も出なかったことから、`doGet` の結果が返る前に Google 側でアクセスが拒まれていると考えられる。何を基準に拒まれたかは確認していない。
- **設計への影響：**
  - 安全側の違い。共有を外したメンバーはアプリ自体を使えなくなる（21.13 #4「無効化時に共有を解除する」の効果がより強い）。
  - アプリ側でエラーを捕まえて「共有が外れています」と案内することは、この結果からはできない見込み。案内は Google の英語のエラー画面になる。owner 向けの手順書に「メンバーがこの画面になったら、データ用スプレッドシートと `receipts` の共有を確認する」と書く。
  - 共有が片方だけ（データ用だけ、`receipts` だけ）外れた場合の挙動は未確認。

### 運用上の注意（セットアップ手順に入れる案）

- **1つのブラウザに複数の Google アカウントでログインしていると、`拡張機能 > Apps Script` やメンバーの Web アプリ（`/exec`）が「ファイルを開けません」になり、メニューも出ない**（検証中に発生）。アカウントごとに Chrome のプロファイルかシークレットウィンドウを分けると開ける。
- 書く場所の提案（今回は README・`docs/08-setup-guide.md` を変更しない）：
  1. `docs/08-setup-guide.md` の、Web アプリの URL を開く手順（§4・§5）の直前に「注意」として置く。owner・メンバーの両方が読む場所なので第一候補
  2. README のセットアップ手順（3言語）にも1行で入れ、詳細は 08 へ案内する
  3. Setup ダイアログ（21.4 #12）の URL 表示の下に、短い注意を出す（実装時に検討）

### 未決事項1：メンバーが作ったファイルの所有者

**事実（実機・項目 f）：** `receipts` にメンバーが Web アプリ（`USER_ACCESSING`）経由で作ったファイルは、所有者がメンバーになる。容量はメンバーの Drive から使われ、所有者がメンバーなので、メンバーを共有から外してもファイルはメンバーのものとして残ると考えられる（外したあとの状態は観察していない。owner 側の `receipts` にそのファイルが見え続けるかも未確認）。

**所有権の移転に関する公式の制約：**

- `DriveApp` の `File.setOwner`：スコープは `drive`。所有者の変更は Workspace アカウントで使え、個人の gmail.com アカウントが所有する項目の所有者変更には Drive が対応していない旨の記載がある（公式：https://developers.google.com/apps-script/reference/drive/file ）。
- Drive API：個人アカウント間の移転は、現在の所有者が相手の権限を `role=writer`・`pendingOwner=true` にして申し出て、**相手が `role=owner`・`transferOwnership=true` で受け入れるまで移らない**。各段階で通知メールが送られる。移転後、元の所有者は `writer` になる。共有ドライブ内のファイルは移転できない。Workspace では同じ組織内のみ（公式：https://developers.google.com/workspace/drive/api/guides/transfer-file ）。

| 選択肢 | 実現性（Apps Script・個人 gmail.com） | セキュリティ | 実装量 | ユーザー体験 |
|---|---|---|---|---|
| A. このまま（メンバー所有） | できる（実機で確認済み） | owner はメンバーを外してもメンバー側のファイルを消せない（メンバーの手元に残る）。それを受け入れる前提 | なし | 変化なし。メンバーの容量を少し使う。手順書に明記が要る |
| B. メンバーの実行で移転を申し出て、owner 側で受け入れる（Advanced Drive Service：メンバーが保存時に owner の権限を `pendingOwner=true` にし、owner のインストール型トリガーが定期的に `transferOwnership=true` で受け入れる） | 公式の手順上は個人アカウントでもできる。**Advanced Drive Service から `pendingOwner` を扱えるか、owner のトリガーで受け入れられるかは実機検証が必要** | 移転後は owner 所有になり、メンバーは `writer` に下がる。受け入れまでの間はメンバー所有 | 中（Advanced Drive Service の追加、トリガー、失敗時の再試行） | **画像1枚ごとに通知メールが出る**（申し出・受け入れの各段階）。受け入れまで時間差がある |
| C. owner のトリガーが owner 所有のコピーを作り（`makeCopy`）、元を外す | コピーはできる見込み。**元（メンバー所有）を owner が削除できるかは実機検証が必要**（できない可能性が高い。その場合、元はメンバー側に残る） | 元が残れば A と同じ問題が残る | 中（`receipts` シートの画像の参照の書き換えも要る） | 通知は出ない見込み。参照の切り替えで時間差がある |
| D. 画像の保存だけを owner の権限で行う（`USER_DEPLOYING` の別デプロイで受ける等） | 技術的には可能。ただし別デプロイでは呼び出し元を `Session.getActiveUser()` で確かめられない場合があり、**誰でも owner の Drive に書き込める入口になる危険**がある。呼び出し元を確かめる別の仕組みが必要 | 入口の認証を誤ると重大 | 大 | メンバーの承認画面から Drive の権限を外せる可能性がある（未決事項2 と関係） |
| E. 保存先をメンバー自身の Drive にし、データにはリンクだけ記録する | できる | 画像がメンバーごとに分散する。メンバーを外すと owner は画像を見られなくなる | 中 | 所有の分かれ方が A より大きい |

**推奨（決定ではない）：** 当面は **A**。理由：実機で動くことを確認済み。個人 gmail.com では所有権の移転に相手の受け入れが必須で、B は通知メールが増え、C は元が残る可能性が高く、D は危険が大きい。そのうえで、手順書と owner の設定画面の説明に「メンバーが保存したレシート画像はメンバーの Drive の容量を使い、メンバーを外してもメンバーの手元に残る」と明記する。B を採るかは、オーナーの判断と B の実機検証のあとに決める。

#### 決定（2026-12-08）：D を、同じプロジェクトの 2 つ目のデプロイで入れる

- **決定（オーナー）：** 機能を自分用アプリ（unified-finance-dashboard）と同じにすることを優先し、D（receipt-writer）を入れる。2026-12-06 の「分離構成の設計と一緒にする」は見直した。分離構成は、自分用アプリで先に実装・検証してから移す（この決定の範囲外）
- **自分用アプリでの実績：** 2026-11-19 から本番で D を使っている（受け口は別プロジェクト、署名つき要求。写真つきの保存は 1 回の往復で数秒長くなる）。自分用アプリも分離構成ではなく、メンバーはシートの編集者なので、API キーと受け口の秘密はメンバーに見える。違いは画像とフォルダの持ち主・容量だけ
- **組み方：** 受け口を別プロジェクトにせず、同じプロジェクトに `doPost`（`src/ReceiptWriter.ts`）を入れ、2 つ目のデプロイ（実行ユーザー「自分」、アクセス「全員」）を受け口にする。秘密（`RECEIPT_WRITER_SECRET`）は、オーナーが設定画面で受け口の URL を初めて保存したときにアプリが作る。利用者の作業は「2 つ目のデプロイを作り、URL を設定画面に貼る」だけ（手順は docs/08 の「レシート画像の書き込み口」）
- **前提の実機確認（2026-12-08、テスト用プロジェクト）：** 1 つのプロジェクトで、アクセスしているユーザーとして実行するデプロイ（@7）と、自分として実行・匿名を含む全員がアクセスできるデプロイ（@8）を同時に持てた。ログインせずに開くと、@8 は応答を返し、@7 は Google のログインに回された。実行ユーザーはデプロイが指す**版のマニフェスト**で決まる（受け口を通常のマニフェストの版 9 に付け替えると、受け口もログインを求めるようになり、版 8 に戻すと元に戻った）。そのため、受け口のデプロイには `USER_DEPLOYING` のマニフェストで作った版を指定する
- **既定：** 受け口の URL が設定されていれば受け口を使い、無ければ今までどおりメンバーの権限で保存する。受け口が失敗しても、メンバーの権限での保存には戻さない（自分用アプリの docs/22 の 22.9 と同じ）
- **同じプロジェクトにしたことで増えた点と対策：** 受け口のデプロイはオーナーとして誰でも開けるので、ログインしている人と実行している人（オーナー）が違う呼び出し（匿名、同じドメインの Workspace の利用者）には `doGet` がアプリの画面を返さない（`src/Code.ts`）。サーバーの公開関数は、これまでどおり利用者の確認（`requireUser_`）で、メールの無い呼び出しを拒む
- **既存の画像：** 自動では移さない。移したい人向けに、Drive の「オーナー権限の譲渡」の手順を docs/08 に書いた
- **メンバーに要る共有：** シートの編集者と `receipts` フォルダの共有は今までどおり要る。受け口を使う場合、フォルダは閲覧者で足りる見込み（コードから。実機の確認結果は docs/08 に書く）

### 未決事項2：メンバーの承認画面の権限の広さ

**事実（実機・項目 f）：** メンバーの承認画面に「Drive のすべてのファイルの表示・編集・作成・削除」「すべてのスプレッドシートの表示・編集・作成・削除」「Google アプリ内のプロンプトとサイドバーで外部コンテンツを表示・実行」が出た。最後の1つは検証用マニフェストに入れた `script.container.ui` によるもので、本体（`src/appsscript.json`）には無い。本体には代わりに `script.external_request` がある。

**公式ドキュメントから分かること：**

- `DriveApp` のリファレンスは `drive.file` を挙げていない。`getFolderById`・`getFileById` は `drive.readonly` か `drive`、`createFile`・`createFolder`・`addEditor`・`setOwner` は `drive` だけを挙げている（公式：https://developers.google.com/apps-script/reference/drive/drive-app 、 https://developers.google.com/apps-script/reference/drive/file ）。**`DriveApp` を使う限り、メンバーにも `drive` が必要と考えられる。**
- `drive.file` の対象は「アプリで作った・開いたファイル」と「利用者が Google Picker などでアプリに共有したファイル」。**他人から共有されただけのファイルは、それだけでは対象にならない**（公式：https://developers.google.com/workspace/drive/api/guides/api-specific-auth ）。owner の実行で作られた `receipts` フォルダとデータ用スプレッドシートは、メンバーにとって「アプリで作ったファイル」に当たらない可能性が高い。
- `SpreadsheetApp.openById` は `spreadsheets`（すべてのスプレッドシート）を要求する。`spreadsheets.currentonly` は `getActiveSpreadsheet` 用で、分離構成のデータ用スプレッドシートには使えない（公式：https://developers.google.com/apps-script/reference/spreadsheet/spreadsheet-app ）。分類は `spreadsheets` が sensitive、`drive.file` が non-sensitive（公式：https://developers.google.com/workspace/sheets/api/scopes ）、`drive` が restricted（公式：https://developers.google.com/workspace/drive/api/guides/api-specific-auth ）。
- マニフェストの `oauthScopes` で使うスコープを明示でき、最小のスコープを使うべきとされる。承認画面は項目ごとに許可を選べる形式（granular consent）がある（公式：https://developers.google.com/apps-script/concepts/scopes ）。

| 選択肢 | 実現性 | セキュリティ | 実装量 | ユーザー体験 |
|---|---|---|---|---|
| A. 今のまま（`drive`＋`spreadsheets`） | できる（実機で確認済み） | スクリプトは技術的にメンバーの Drive 全体に触れられる。コードは公開されていて確かめられるが、利用者には分かりにくい | なし | 承認画面が強い文言になる。未検証の警告もある |
| B. Drive だけ `drive.file` に絞る（`DriveApp` をやめて Advanced Drive Service に置き換え、`receipts` は Google Picker でメンバーに一度選んでもらう） | 公式の記述からは、Picker で選んだフォルダには `drive.file` で書ける見込みだが、**フォルダを選んだときにその中へファイルを作れるかの確証は無い。実機検証が必要**。Picker の利用に Cloud プロジェクト側の設定が要り、各利用者の既定 Cloud プロジェクトで使えるかも未確認 | Drive 全体への権限が無くなる | 大（Drive 操作の書き換え、Picker の組み込み、初回の選択手順） | 承認画面の Drive の項目は軽くなるが、初回に「フォルダを選ぶ」手順が増える。`spreadsheets` は残る |
| C. Sheets も Picker で選ばせ、Sheets API（Advanced Service）と `drive.file` で扱う | `openById` が `spreadsheets` を要求するため、データ層の全面置き換えが必要。**実機検証が必要** | 最も狭い | 最大 | 承認画面は最も軽い。初回の選択が2回 |
| D. メンバーは Drive に触れない構成にする（画像の保存を owner の権限で行う。未決事項1 の D と同じ） | 未決事項1 の D と同じ危険がある | 入口の認証次第 | 大 | メンバーの承認画面から `drive` を外せる |

**推奨（決定ではない）：** 分離構成の最初の実装は **A のまま**にし、承認画面の文言と理由（スクリプトはデータ用スプレッドシートと `receipts` 以外に触れないこと、コードは公開されていること）を手順書に書く。並行して `spike/setup-split/CHECKLIST-scope.md` の実機検証を行い、B が成り立つと確かめられたら、別の作業で移行を検討する（21.9 のステップ6）。C・D は実装量と危険に見合わないため勧めない。

**オーナーが決めること：** 未決事項1（A〜E のどれにするか）、未決事項2（A〜D のどれにするか）、`CHECKLIST-scope.md` の実機検証を行うか。

## 21.17 分離構成と Setup の自動化の実装（2026-12-09 決定）

自分用アプリ（unified-finance-dashboard）で 2026-12-08〜09 に本番へ入れた分離構成を移し、新しく使い始める人の Setup を一部自動にした。21.4〜21.7 の設計のうち、入れたのは次だけ。

- **決定（オーナー）：** `setupOpenPockets` は、新しい利用者（`DATA_SPREADSHEET_ID` が無く、アプリ用スプレッドシートにアプリのシートが 1 つも無い）のときだけ、マイドライブ直下に `Finance`・`Finance/receipts`・データ用スプレッドシート `OpenPockets data` を作り、`DATA_SPREADSHEET_ID` と `settings.drive_root_folder_id` を書き込む。2 回目は何もしない。アプリ用スプレッドシートは `Finance` に入れない（フォルダの共有が引き継がれるため）
- **入れないもの：** テンプレートの `/copy`（B-2）、メニュー（B-3）、自動デプロイ（B-4）、メンバー追加時の自動共有（B-5、21.7）。メンバーへの共有は、オーナーが `Finance` を 1 回共有するだけ
- **既存の利用者：** 自動では移さない。`inspectDataSpreadsheet`・`backupSpreadsheet`・`copyToDataSpreadsheet`・`compareDataSpreadsheet`（自分用アプリと同じ）に、照合が合ったときだけ `DATA_SPREADSHEET_ID` を入れる `switchToDataSpreadsheet` を足した（`src/DataSplit.ts`。手順は docs/08 の「既存の利用者の分離構成への移行」）
- **実機確認の範囲：** 自分用アプリで本番まで確かめた部分（写す・照合、`DATA_SPREADSHEET_ID` での読み書き、メンバーがアプリ用スプレッドシートとスクリプトを開けないこと、書き込み口で写真の持ち主がオーナーになること、移行の手順）は、OpenPockets ではテストで同じ動きを確かめるだけにする。実機で確かめるのは、Setup の自動化と、同じプロジェクトの 2 つ目のデプロイを書き込み口にする組み方だけ（新しく使い始める人の流れを 1 回通す）
- **スコープ：** 変えていない（`drive`・`spreadsheets` は前から入っている。`SpreadsheetApp.create`・`openById`・`DriveApp.getRootFolder().createFolder` はその範囲で動く）
