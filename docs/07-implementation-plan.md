# 07. 実装計画

> 各ステップはチェックリスト順に「テスト先行の実装 → 確認 → 進捗記録 → コミット」で閉じる。

**目的:** Google スプレッドシート、Apps Script、Drive、Claude APIで、タイ語UIの収支管理Webアプリを完成させる。

**構成:** `src/`はApps Script V8のサーバーとHtmlService画面、`tests/`はApps Scriptサービスのフェイクを使うローカル回帰テストとする。業務ロジックはローカル実行可能な純粋関数へ分離する。

**参照仕様:** `docs/01-requirements.md`～`docs/06-receipt-ai.md`、`docs/08-setup-guide.md`

## 全工程共通制約

- UI・カテゴリ・利用者向けエラーはタイ語。識別子・コードコメント・ログは英語、設計とコミットは日本語。
- THB固定、Asia/Bangkok、週は月曜開始。金額は正数で保存し、収支は`type`で区別する。
- 取引削除は`status='deleted'`、事業・カテゴリは`active=FALSE`。`ALL`は読取専用で保存しない。
- 外部ライブラリは固定版Chart.jsだけ。APIキー、認証情報、`.clasp.json`、`.env`をコミットしない。
- 書込APIはスクリプトロックを使い、作成は`requestId`で冪等、更新・削除は`expectedUpdatedAt`で競合検出する。
- ローカル検証とGoogle実環境検証を区別する。Google確認だけが残る工程は`awaiting-live-verification`とし、後続のローカル実装を継続する。

## 進行状態と依存関係

- `implemented`: 対象コードとテストの実装が完了した状態。
- `verified-local`: ローカルの対象テスト、全テスト、lint、buildが成功した状態。
- `awaiting-live-verification`: `verified-local`まで完了し、Google認証、実データ、実アカウントまたは実端末による確認だけが残る状態。
- `verified-live`: 対応するGoogle実環境確認も成功した状態。

工程の「前提」は実装上の依存を表す。前工程が`verified-local`または`awaiting-live-verification`なら、後工程のローカル実装へ進んでよい。Spreadsheet、Drive、Session、Lock、Properties、UrlFetchは本番コード内でApps Scriptサービスとして使い、ローカルでは同じ境界を振る舞いの分かるフェイクへ置き換える。Google実環境確認は各工程に記録してステップ22でまとめて実施する。

## 1. 開発環境とGoogle連携

**目的:** 再現可能なローカル検証環境とApps Scriptへの同期経路を作る。
**前提:** なし。
**対象ファイル:** `package.json`、テスト設定、`tests/helpers/`、`src/appsscript.json`、`.gitignore`、ローカル限定`.clasp.json`。
**実装内容:** test/lint/build、Apps Scriptフェイク、V8・Asia/Bangkok・最小スコープのmanifestを用意し、Google Drive上の作業フォルダ、スプレッドシート、バインドスクリプトへclasp接続する。
**確認方法:** `npm test`、`npm run lint`、`npm run build`、`clasp status`、無害なmanifestの`clasp push`反映、秘密ファイルのignoreを確認する。
**ローカル完了条件:** ローカル3コマンドが成功し、秘密情報が未追跡である。
**実環境完了条件:** 実Googleへのpush反映を確認する。

## 2. シート初期化

**目的:** 5シートと初期マスタを冪等に作る。
**前提:** 1。
**対象ファイル:** `src/Config.gs`、`src/MasterService.gs`、`tests/master-initialize.test.js`。
**実装内容:** 全ヘッダー、初期事業・カテゴリ・設定、実行者ownerを一括作成する`initializeSheets()`を実装する。既存シートは変更せず、不完全構造は明示エラーにする。
**確認方法:** 空ブック、2回目無変更、全初期値、実行者メールなしをテストし、実シートでも2回実行する。
**ローカル完了条件:** フェイクシートで仕様どおり作られ、重複しない。
**実環境完了条件:** 実シートで2回実行し、同じ結果を確認する。

## 3. データアクセス層

**目的:** シートI/O、命名変換、日付書式を一箇所で保証する。
**前提:** 2。
**対象ファイル:** `src/SheetRepo.gs`、`tests/sheet-repo.test.js`。
**実装内容:** `readAll`、`appendRow`、`updateRow`、`findById`、snake/camel変換、ヘッダー検証、日付列テキスト書式、一括書込を実装する。
**確認方法:** 正常系、空、未知キー/ID、日付文字列保持をテストし、実シートで追加・読取・更新する。
**ローカル完了条件:** フェイク上で対象行だけが正しい列へ読み書きされ、異常系が規定エラーになる。
**実環境完了条件:** 実シートで追加・読取・更新を確認する。

## 4. ログイン・権限・初期データ取得

**目的:** 登録済み利用者だけに初期データを返すサーバー境界を作る。
**前提:** 3。
**対象ファイル:** `src/AuthService.gs`、`src/ApiResponse.gs`、`src/MasterService.gs`、`src/Code.gs`、`tests/auth-bootstrap.test.js`。
**実装内容:** 現在利用者、active/owner判定、共通応答、`getBootstrap()`、`doGet()`、`include()`を実装する。
**確認方法:** owner/member/未登録/無効/メール空をサーバーレベルでテストし、有効事業順・カテゴリ・設定と実ownerアカウントを確認する。
**ローカル完了条件:** Sessionフェイクにより画面に依存せず全利用者区分で仕様どおり応答する。
**実環境完了条件:** owner/member/未登録の実Googleアカウントで同じ権限制御を確認する。

## 5. 取引一覧の取得

**目的:** 有効取引を検索し、合計と表示名を返す。
**前提:** 4。
**対象ファイル:** `src/TransactionService.gs`、`tests/transaction-list.test.js`。
**実装内容:** `listTransactions`の検証、deleted除外、降順、ページング、表示名結合、全結果の合計を実装する。
**確認方法:** 個別/`ALL`、境界日、種別、カテゴリ、ページング、空、不正期間、アーカイブ事業の過去取引をテストする。
**完了条件:** 件数・順序・合計・表示名が手計算と一致する。

## 6. 手入力による取引作成

**目的:** 検証済みの収入・支出を一度だけ保存する。
**前提:** 5。
**対象ファイル:** `src/TransactionService.gs`、`tests/transaction-create.test.js`。
**実装内容:** `createTransaction`、全入力検証、監査列、ロック、`requestId`冪等処理をmanual作成について実装する。
**確認方法:** 正常収支、金額・日付境界、事業/カテゴリ不整合、`ALL`、未認証、同一requestId二重送信をテストする。
**完了条件:** 正常行が正しく、異常はタイ語エラー、二重送信は1行だけになる。

## 7. 取引の編集

**目的:** 許可利用者だけが最新行を部分更新する。
**前提:** 6。
**対象ファイル:** `src/TransactionService.gs`、`tests/transaction-update.test.js`。
**実装内容:** `updateTransaction`、patch許可list、再検証、owner/member所有者判定、ロック、`expectedUpdatedAt`競合検出を実装する。
**確認方法:** owner/作成者/別member/未登録、未知・deleted ID、不正patch、監査列不変、古いupdatedAtをテストする。
**完了条件:** 許可された最新更新だけが反映され、競合上書きがない。

## 8. 取引の論理削除

**目的:** 権限と競合を検証して取引を論理削除する。
**前提:** 7。
**対象ファイル:** `src/TransactionService.gs`、`tests/transaction-delete.test.js`。
**実装内容:** `deleteTransaction(id, expectedUpdatedAt)`でstatusとupdatedAtだけを更新し、再削除を拒否する。
**確認方法:** 各権限、物理行数不変、読取除外、再削除、同時更新後削除をテストする。
**完了条件:** 許可行だけがdeletedとなり、履歴は残る。

## 9. 日・週・月の集計

**目的:** Bangkok基準の期間とグラフ系列を算出する。
**前提:** 8。
**対象ファイル:** `src/DateService.gs`、`src/DashboardService.gs`、`tests/date-ranges.test.js`、`tests/dashboard-aggregation.test.js`。
**実装内容:** day=対象月の日別、week=月曜開始週の日別、month=対象年の月別となる境界・ラベル・ゼロ区間と収支集計を実装する。
**確認方法:** 月末、年末年始、うるう日、Bangkok境界、期間端、deleted、空期間、net恒等式を手計算fixtureで確認する。
**完了条件:** 全粒度で欠落・二重計上がなく、系列とsummaryが一致する。

## 10. 全簿帳／簿帳別集計

**目的:** 全簿帳と個別簿帳を同じAPIで正確に切り替える。
**前提:** 9。
**対象ファイル:** `src/DashboardService.gs`、`tests/dashboard-business-scope.test.js`。
**実装内容:** `getDashboard`の事業scope、支出カテゴリ比率、最近10件、事業名、アーカイブ事業履歴を実装する。
**確認方法:** ALLと個別和、同名カテゴリ分離、比率・順序、最近10件、アーカイブ、未知事業をテストする。
**完了条件:** 全/個別結果が整合し、過去簿帳も欠落しない。

## 11. ダッシュボード基本画面

**目的:** 初期ロード、共通ナビ、事業・期間切替、サマリーと状態表示を提供する。
**前提:** 10。
**対象ファイル:** `src/ui/index.html`、`styles.html`、`app.html`、`tests/ui/dashboard.test.js`。
**実装内容:** タイ語layout、ownerのみ設定、tabs、期間移動、summary、recent、loading/empty/error/unauthorized、API wrapperを実装する。
**確認方法:** DOMで権限・状態遷移・無reload切替、ブラウザ375px/1280pxでoverflowと可読性を確認する。
**完了条件:** 両幅・全状態・権限別ナビが仕様どおりである。

## 12. グラフ表示

**目的:** 棒・ドーナツグラフで集計を表示する。
**前提:** 11。
**対象ファイル:** `src/ui/charts.html`、`index.html`、`styles.html`、`tests/ui/charts.test.js`。
**実装内容:** 固定版Chart.js、再描画destroy、収支2系列、支出上位6件＋อื่นๆ、ALLの事業付き凡例、空状態を実装する。
**確認方法:** 入力変換、連続切替、0件、長い凡例、両画面幅を確認する。
**完了条件:** 数値・凡例がAPIと一致し、重複canvasや横あふれがない。

## 13. 取引一覧画面

**目的:** 取引を検索し合計とともに閲覧する。
**前提:** 12。
**対象ファイル:** `src/ui/index.html`、`app.html`、`styles.html`、`tests/ui/transaction-list.test.js`。
**実装内容:** 日付・種別・カテゴリfilter、事業別カテゴリgroup、合計、paging、事業・入力者・receipt、全状態を実装する。
**確認方法:** API引数、ALL、空/失敗、連打時の古い応答破棄、375px/1280pxを確認する。
**完了条件:** 一覧と合計がAPIと一致し、全状態・両幅で操作できる。

## 14. 手入力画面

**目的:** 収支を検証・保存・編集・削除できるUIを作る。
**前提:** 13。
**対象ファイル:** `src/ui/index.html`、`app.html`、`styles.html`、`tests/ui/manual-form.test.js`。
**実装内容:** 新規/編集form、初期値、連動category、タイ語field error、送信無効化、UUID、保存後更新、削除確認、競合案内を実装する。
**確認方法:** 収支、ALLからの事業必須、空/不正、二重click、失敗時保持、権限、競合、削除cancel/confirmを確認する。
**完了条件:** 正常時は即時反映し、異常・重複・競合でデータを壊さない。

## 15. レシート画像の前処理

**目的:** 画像をpreviewし、転送用JPEGへ変換する。
**前提:** 14。
**対象ファイル:** `src/ui/receipt.html`、`app.html`、`styles.html`、`tests/ui/receipt-image.test.js`。
**実装内容:** file input、MIME/10MB、向き反映canvas、長辺1600px、JPEG 0.8、base64、差替・削除・状態保持を実装する。
**確認方法:** 横/縦/小画像、JPEG/PNG、不正MIME、容量境界、差替・削除・遷移後保持をfixtureで確認する。
**完了条件:** 縦横比と向きを保ち上限内へ変換し、不正画像を送らない。

## 16. Claude APIによる解析

（2026-10 追記: 解析は複数のAI接続先に対応した。現在の仕様は `06-receipt-ai.md` と `22-multi-provider-ai-design.md`。この節は当初の計画として残す）

**目的:** 画像から種別、日付、金額、店名、カテゴリを抽出する。
**前提:** 15。
**対象ファイル:** `src/ReceiptService.gs`、`tests/receipt-analysis.test.js`。
**実装内容:** Script Properties、設定model、prompt、1回のMessages API、JSON検証、仏暦、未来日、other fallback、ログ秘匿、AI_FAILEDを実装する。
**確認方法:** 正常収支、仏暦、null、不正JSON/HTTP/timeout、未知category、type不整合、keyなしをtestし、実APIでタイreceipt3枚と仏暦1枚を確認する。
**ローカル完了条件:** Properties・UrlFetchフェイクによる正常系と全異常系を満たす。
**実環境完了条件:** 実APIでタイのレシート3枚と仏暦1枚の条件を満たす。

## 17. Driveへの画像保存

**目的:** 確認後の保存時だけ画像を整理・保存する。
**前提:** 16。
**対象ファイル:** `src/ReceiptService.gs`、`src/TransactionService.gs`、`tests/receipt-storage.test.js`。
**実装内容:** `<businessId>/<YYYY-MM>/`、規定名、URL/ID、requestId再送時重複防止、sheet失敗時cleanupを実装する。
**確認方法:** 保存前未作成、確認後保存、階層/名前/MIME/URL、二重送信、失敗cleanup、画像なしをtestし、実Drive URLを確認する。
**ローカル完了条件:** Driveフェイクの正しい階層に1ファイルだけ作り、URL/IDを保存し、孤児を残さない。
**実環境完了条件:** 実Driveの保存階層、ファイル、取引URLからの閲覧を確認する。

## 18. 損益表

**目的:** 月次カテゴリ損益と全簿帳比較を表示する。
**前提:** 17。
**対象ファイル:** `src/DashboardService.gs`、`src/ui/index.html`、`src/ui/app.html`、`src/ui/styles.html`、`tests/profit-loss.test.js`、`tests/ui/profit-loss.test.js`。
**実装内容:** `getProfitLoss`の列・行・割合・合計、月移動、ALL合計、比較toggle、archive列、全状態を実装する。
**確認方法:** 手計算fixtureでcategory和/total/ALL/0除算/archiveと、UI値・切替・両幅を確認する。
**完了条件:** APIと画面の全数値が一致し、合計/比較/過去簿帳を表示する。

## 19. 事業管理

**目的:** ownerが事業を追加・アーカイブする。
**前提:** 18。
**対象ファイル:** `src/MasterService.gs`、`src/ui/settings.html`、`src/ui/app.html`、`src/ui/styles.html`、`tests/business-management.test.js`、`tests/ui/settings-business.test.js`。
**実装内容:** `createBusiness`、ID正規化・重複suffix、sortOrder、Drive folder、`archiveBusiness`、owner UIを実装する。
**確認方法:** 全権限、入力、重複、失敗cleanup、archive後tab非表示・過去集計をローカルと実Drive/Sheetで確認する。
**ローカル完了条件:** ownerだけが管理でき、フェイクDriveと画面に新規事業が現れ、履歴を失わない。
**実環境完了条件:** 実Sheet/Driveで作成とアーカイブ後の履歴を確認する。

## 20. カテゴリ管理

**目的:** ownerがカテゴリを追加・編集・並替・アーカイブする。
**前提:** 19。
**対象ファイル:** `src/MasterService.gs`、`src/ui/settings.html`、`src/ui/app.html`、`tests/category-management.test.js`、`tests/ui/settings-category.test.js`。
**実装内容:** `createCategory`、`updateCategory`、`archiveCategory`、ID重複、patch許可list、sortOrder、owner UIを実装する。
**確認方法:** 全操作の権限、事業/type/名称/重複/archive、取引form反映、過去取引表示を確認する。
**完了条件:** owner操作だけが反映され、候補はactiveのみ、過去取引を解釈できる。

## 21. ユーザー管理

**目的:** ownerが利用者・役割・状態を管理し、owner喪失を防ぐ。
**前提:** 20。
**対象ファイル:** `src/MasterService.gs`、`src/ui/settings.html`、`src/ui/app.html`、`tests/user-management.test.js`、`tests/ui/settings-user.test.js`。
**実装内容:** `createUser`、`updateUser`、メール正規化、role/active、owner UI、最後のactive owner変更拒否を実装する。
**確認方法:** 全権限、重複mail、不正role、無効後login、最後のowner保護、別owner存在時を確認する。
**完了条件:** 権限操作がowner限定で、active ownerが1人以上残る。

## 22. 実機確認とデプロイ

**目的:** Googleテスト環境で全機能を実データ・実アカウント・実端末確認し、公開判断の証拠を揃える。
**前提:** 1～21。
**対象ファイル:** `docs/08-setup-guide.md`、`docs/implementation-progress.md`、必要な最小修正。
**実装内容:** 全test/lint/build、push、初期化、テストWebアプリ配置。権限、両幅、全状態、CRUD/集計/archive、receipt解析・保持・Drive、二重送信・同時更新を確認する。
**確認方法:** 375px/1280px、owner/member/未登録、実receipt3枚＋仏暦1枚でchecklistを実施し、`clasp deployments`、公開範囲、実行ユーザー、結果を秘密なしで記録する。
**ローカル完了条件:** ステップ1～21が`verified-local`または`awaiting-live-verification`で、全ローカル検証が成功する。
**実環境完了条件:** Google統合確認が成功しテスト配置済み。最終公開とmainマージは結果提示後の明示承認待ちとして区別する。

## 網羅性確認

22ステップは環境、初期化、I/O、認証、取引CRUD、期間・簿帳集計、dashboard、graph、一覧、手入力、画像、Claude、Drive、損益、3種master、実機配置を網羅する。横断要件のタイ語、THB、Bangkok、論理削除、archive履歴、3権限、loading/empty/error、二重送信、同時更新、秘密保護も該当工程へ含めた。

## 各ステップの実行チェックリスト

- [ ] 対象ステップ、前提、完了条件を再読し、実装内容を短く報告する。
- [ ] 失敗する最小テストを作り、期待した理由で失敗することを確認する。
- [ ] 最小実装で通し、関連テストと全体検証を実行する。
- [ ] `git diff --check`、`git diff`、`git status`で差分・機密・無関係変更を確認する。
- [ ] `docs/implementation-progress.md`へローカル/実環境の結果、制約、次工程を記録する。
- [ ] Google確認だけが残る場合は`awaiting-live-verification`として、本人操作、後日の確認手順、失敗時の見直し範囲を記録する。
- [ ] ステップ番号入りの日本語コミットを作成し、次へ進む。
