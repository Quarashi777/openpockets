<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/openpockets-icon-dark.svg">
    <img src="assets/openpockets-icon.svg" width="40" height="40" alt="" align="absmiddle">
  </picture>
  OpenPockets
</h1>

家計と小規模事業（および今後追加する事業）の収支を、ひとつの仕組みで記録・可視化するアプリ。

## コンセプト（絶対条件）

- 使いやすく、見やすく、ぱっと見ですぐ理解できる、手間がかからない
- 日別・週別・月別で視覚的に見られる
- 全事業の合計と事業別の内訳を切り替えて見られる
- 支出はレシート写真からAIが自動分類。レシートがない場合は手入力
- 収入は手入力（給料など）
- 収支データから損益表を自動生成
- 事業（簿帳）を追加・アーカイブでき、共通の取引台帳で管理する
- データはGoogle Driveに保管

## 構成（フェーズ1）

| 役割 | 実体 |
|---|---|
| データ保管 | Google スプレッドシート（Google Drive上） |
| レシート画像保管 | Google Drive フォルダ |
| サーバー | Google Apps Script（スプレッドシートにバインド） |
| 画面 | Apps Script Web アプリ（HtmlService / レスポンシブ） |
| レシートAI分類 | Anthropic Claude API（Vision） |
| ログイン | Googleアカウント（Web アプリのアクセス制御） |

## 言語ルール

- アプリのUI文言・カテゴリ名・記録データ：**タイ語**
- タイ語以外が必要な箇所（コード内の識別子、コメント、ドキュメント）：**英語**
- 開発時のやり取り・設計ドキュメント：**日本語**

## ドキュメント

| ファイル | 内容 |
|---|---|
| [docs/01-requirements.md](docs/01-requirements.md) | 確定仕様・スコープ・非スコープ |
| [docs/02-architecture.md](docs/02-architecture.md) | システム構成とデータの流れ |
| [docs/03-data-model.md](docs/03-data-model.md) | スプレッドシートのスキーマと初期データ |
| [docs/04-screens.md](docs/04-screens.md) | 画面仕様（タイ語UI文言つき） |
| [docs/05-apps-script-api.md](docs/05-apps-script-api.md) | サーバー関数のAPI仕様 |
| [docs/06-receipt-ai.md](docs/06-receipt-ai.md) | レシートAI分類の仕様とプロンプト |
| [docs/07-implementation-plan.md](docs/07-implementation-plan.md) | 実装手順と各ステップの検証条件 |
| [docs/08-setup-guide.md](docs/08-setup-guide.md) | 初回セットアップ手順 |
| [docs/09-receipt-line-items-design.md](docs/09-receipt-line-items-design.md) | 商品明細、保存整合性、複数簿帳レシートの拡張設計 |
| [docs/10-receipt-line-items-implementation-plan.md](docs/10-receipt-line-items-implementation-plan.md) | 商品明細・保存後導線の実装計画 |
