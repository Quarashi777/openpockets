# レシート商品明細・保存後導線 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 保存済み取引を即時確認でき、レシート商品明細をサタン整数で安全に保存・編集・集計できるようにする。

**Architecture:** `transactions.amount`を収支正本として維持し、`receipt_items`をカテゴリ配賦用従属データとして追加する。複数Sheet/Driveの保存はrequestId、pending/committed状態、script lockで可視性と再試行整合性を保証する。

**Tech Stack:** Google Apps Script V8、Google Sheets、DriveApp、HtmlService、Vanilla JavaScript、Node.js `node:test`、Playwright

**Spec:** `docs/09-receipt-line-items-design.md`

## Global Constraints

- UI文言はタイ語、コード識別子・コメント・ログは英語、設計とコミットは日本語。
- 既存データ、本人が削除したSheet1、本人が削除した重複取引へ変更を加えない。
- `.env`、APIキー、トークンをコード・ログ・Gitへ出力しない。
- 金額計算はサタン整数で行い、収支総額へレシート合計と明細を二重加算しない。
- 1工程ごとにRED→GREEN→全テスト→進捗更新→コミットを行う。
- 最終公開とmainへのマージは行わない。

---

### Task 1: 表示問題と保存後導線

**Files:**
- Modify: `src/ui/app.html`
- Modify: `src/ui/index.html`
- Modify: `src/ui/styles.html`
- Test: `tests/ui/manual-form.test.js`
- Test: `tests/ui/responsive.test.js`

**Interfaces:**
- Produces: `createDraftRequestId()`, `savedTransactionTarget(result, form)`, 保存完了画面

- [x] 保存再試行で同じrequestIdを使う失敗テストを追加する。
- [x] 保存成功以外でdraftとフォームを消さない失敗テストを追加する。
- [x] 保存成功画面と`ดูรายการนี้`遷移の失敗テストを追加する。
- [x] 最小実装を行い対象テストを成功させる。
- [x] 375px/1280pxと全テスト、lint、buildを実行する。
- [x] 表示原因と修正を進捗へ記録しコミットする。

### Task 2: サタン計算とカテゴリ配賦

**Files:**
- Create: `src/ReceiptCalculation.gs`
- Test: `tests/receipt-calculation.test.js`
- Modify: `tests/helpers/apps-script-context.js`

**Interfaces:**
- Produces: `parseSatang_`, `normalizeDiscountSatang_`（削除済み。最後に残っていたコミットは 8121450）, `calculateReceipt_`, `allocateReceiptAmounts_`

- [x] 通常・数量複数・商品値引き・符号なし/負数値引きの失敗テストを追加する。
- [x] 内税・外税・全体値引き・端数の失敗テストを追加する。
- [x] 不明値・差額・架空調整禁止の失敗テストを追加する。
- [x] largest remainder配賦と負調整の失敗テストを追加する。
- [x] 最小の純粋関数実装を行う。
- [x] 対象テストと全テストを実行しコミットする。

### Task 3: 非破壊スキーマ追加

**Files:**
- Modify: `src/Config.gs`
- Modify: `src/MasterService.gs`
- Modify: `src/SheetRepo.gs`
- Test: `tests/master-initialize.test.js`
- Test: `tests/schema-migration.test.js`

**Interfaces:**
- Produces: `ensureSchema()`, `receipt_items` schema、transactions追加列

- [x] 既存5シート・既存行・列を保持する失敗テストを追加する。
- [x] 不足列だけ末尾追加しreceipt_itemsを1回だけ作る失敗テストを追加する。
- [x] Sheet1を作成・削除しないテストを追加する。
- [x] 最小実装と全テストを行いコミットする。

### Task 4: 明細付き取引の原子的可視性と再試行

**Files:**
- Modify: `src/TransactionService.gs`
- Modify: `src/ReceiptService.gs`
- Test: `tests/receipt-storage.test.js`
- Test: `tests/transaction-create.test.js`

**Interfaces:**
- Consumes: Task 2の計算・配賦、Task 3のschema
- Produces: pending/committed保存、明細再開、`getTransactionDetail(id)`

- [x] committed再試行が同じID・1画像・1明細組を返す失敗テストを追加する。
- [x] pending再試行が同じtransactionIdを完成させる失敗テストを追加する。
- [x] 明細保存失敗を成功扱いせずread/集計へ出さない失敗テストを追加する。
- [x] 別requestIdの同日・同店・同額を許可する失敗テストを追加する。
- [x] サーバー再計算、カテゴリ検証、差額確認を実装する。
- [x] 全テストを行いコミットする。

### Task 5: AI明細抽出契約

**Files:**
- Modify: `src/ReceiptService.gs`
- Modify: `docs/06-receipt-ai.md`
- Test: `tests/receipt-analysis.test.js`

**Interfaces:**
- Produces: 後方互換の`analyzeReceipt`結果、`receiptSummary`、`items`

- [x] 通常明細、null項目、商品/全体値引き、税区分の失敗テストを追加する。
- [x] プロンプトへ推測・架空調整・二重計上禁止を追加する。
- [x] AI応答をサタンへ正規化し、不正カテゴリをotherへ落とす。
- [ ] 必要最小限の実Claude APIテストを行う（キー値は出力しない）。
- [x] 全テストを行いコミットする。

### Task 6: 明細確認・編集UI

**Files:**
- Modify: `src/ui/index.html`
- Modify: `src/ui/receipt.html`
- Modify: `src/ui/app.html`
- Modify: `src/ui/styles.html`
- Test: `tests/ui/receipt-image.test.js`
- Test: `tests/ui/responsive.test.js`

**Interfaces:**
- Consumes: Task 2と同じ計算規則、Task 5の解析結果
- Produces: タイ語の全体/明細確認、追加・削除・再計算・差額確認

- [x] AI結果から明細編集stateを作る失敗テストを追加する。
- [x] 商品追加・削除・数値/カテゴリ修正と再計算の失敗テストを追加する。
- [x] mismatch確認なし保存拒否の失敗テストを追加する。
- [x] スマホUIを実装し375px/1280pxを検証する。
- [x] 全テストを行いコミットする。

### Task 7: 編集・論理削除とカテゴリ集計

**Files:**
- Modify: `src/TransactionService.gs`
- Modify: `src/DashboardService.gs`
- Test: `tests/transaction-update.test.js`
- Test: `tests/transaction-delete.test.js`
- Test: `tests/dashboard-aggregation.test.js`
- Test: `tests/dashboard-business-scope.test.js`
- Test: `tests/profit-loss.test.js`

**Interfaces:**
- Produces: 明細置換/論理削除、明細カテゴリ配賦を使うdashboard/chart/P&L

- [x] 明細編集の競合・原子的可視性テストを追加する。
- [x] 取引削除で明細も集計除外するテストを追加する。
- [x] 明細ありは配賦額、明細なしは従来カテゴリを使うテストを追加する。
- [x] ALL/個別/dashboard/graph/P&Lの総額とカテゴリ内訳を照合する。
- [x] 全テストを行いコミットする。

### Task 8: Googleテスト環境反映

**Files:**
- Modify: `docs/implementation-progress.md`
- Modify: `docs/08-setup-guide.md`

- [x] 全テスト、lint、build、秘密scan、git diff checkを実行する。
- [x] 18+追加ソースをclasp pushする。
- [x] `ensureSchema()`を1回実行し、既存行保持とreceipt_items作成を確認する。
- [x] テストデプロイを更新する。
- [ ] desktopで保存成功導線、8月30日取引、明細確認、再試行、ALL/個別集計を確認する。
- [ ] 必要最小限のClaude実解析を行う。
- [x] 実スマホ/複数アカウント残件を具体的手順として記録する。
- [x] 最終検証と進捗更新をコミットする。
