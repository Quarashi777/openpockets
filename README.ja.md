[English](README.md) | **日本語** | [ไทย](README.th.md)

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/openpockets-icon-dark.svg">
    <img src="assets/openpockets-icon.svg" width="40" height="40" alt="" align="absmiddle">
  </picture>
  OpenPockets
</h1>

家計と小規模事業（および今後追加する事業）の収支を、ひとつの仕組みで記録・可視化するアプリ。

## リリース

リリースのダウンロードとリリースノートは [Releases](https://github.com/Quarashi777/openpockets/releases) のページにあります。変更の一覧は [CHANGELOG.md](CHANGELOG.md)（英語）です。1.0.0 より前は正式版の前で、互換性のない変更が入ることがあります。

## 使い始める

詳しい手順は [docs/08-setup-guide.md](docs/08-setup-guide.md)（日本語）にあります。英語の短い手順（セットアップ・更新・よくある問題）は [docs/setup.md](docs/setup.md) です。Google アカウントが要ります。レシート AI の API キーは任意です。

## コンセプト（絶対条件）

- 使いやすく、見やすく、ぱっと見ですぐ理解できる、手間がかからない
- 日別・週別・月別で視覚的に見られる
- 全簿帳の合計と簿帳別の内訳を切り替えて見られる
- 支出はレシート写真からAIが自動分類。レシートがない場合は手入力
- 収入は手入力（給料など）
- 収支データから損益表を自動生成
- 簿帳を追加・アーカイブでき、共通の取引台帳で管理する
- データはGoogle Driveに保管

## 構成（フェーズ1）

| 役割 | 実体 |
|---|---|
| データ保管 | Google スプレッドシート（Google Drive の `Finance` フォルダにあるデータ用スプレッドシート `OpenPockets data`） |
| レシート画像保管 | Google Drive フォルダ（`Finance/receipts`） |
| サーバー | Google Apps Script（誰とも共有しない別のアプリ用スプレッドシートにバインド） |
| 画面 | Apps Script Web アプリ（HtmlService / レスポンシブ） |
| レシートAI分類 | 選んだ接続先の画像を読めるモデル（Anthropic、Google Gemini、OpenAI、xAI、OpenRouter、OpenAI 互換の URL） |
| ログイン | Googleアカウント（Web アプリのアクセス制御） |

## 言語

- アプリの画面：**英語**・**タイ語**・**日本語**。オーナーが 設定 → General（一般）→ Language（言語）で全員の言語を選ぶ。新しく使い始めると英語
- 利用者が付けた名前（帳簿・カテゴリ・店）は翻訳されない。帳簿とカテゴリにはタイ語名と英語名がある
- コードの識別子・コメント：英語。設計ドキュメント（`docs/01`〜`docs/25`）：日本語。README とセットアップ手順：英語（日本語・タイ語の README あり）

## スマホのホーム画面に追加する

### 基本の追加手順

- **iPhone**：Safari でアプリの URL を開く → 共有 →「ホーム画面に追加」。Chrome では、この項目が出ないことが多いので、Safari を使ってください。
- **Android**：Chrome でアプリの URL を開く → メニュー（︙）→「ホーム画面に追加」。

### アイコンと表示について

- Apps Script の制約で、ホーム画面のアイコンは、アプリ名の頭文字（OpenPockets なら「O」）になります。Apps Script の Web アプリは、ホーム画面のアイコン（apple-touch-icon）を外側のページに書けないためです。
- 全画面で開きます。画面の上に Google の警告バー（This application was created by a Google Apps Script user）が出ますが、×で閉じられます。このバーは開くたびに出ます。Google が付けるもので、アプリからは消せません。

### ロゴのアイコンを使いたい場合（任意）：ランチャー

GitHub Pages に、ロゴのアイコン付きの入口ページ（ランチャー）を置き、それをホーム画面に追加する方法もあります。テンプレートは [docs/launcher/](docs/launcher/) にあります。

1. `docs/launcher/config.ts` の `APP_URL` を、自分の Web アプリの URL に変え（**ここを自分の URL に変える**）、`npm run build` を実行する。
2. `docs/launcher/dist/` の `index.html` と `apple-touch-icon-180.png` を、自分の公開リポジトリにコピーする。
3. GitHub Pages を有効にし、公開 URL を iPhone の Safari で開いて「ホーム画面に追加」する。

詳しい手順は [docs/launcher/README.ja.md](docs/launcher/README.ja.md) にあります。

**注意（省略せずに読んでください）**

- ロゴのアイコンにはなりますが、起動後に script.google.com へ移動するため、iPhone が上下にバーを付け、**全画面にはなりません**。
- GitHub Pages の公開ページに、**自分のアプリの URL が載ります**。URL が分かっても、アプリを使うには Google アカウントでのログインと、`users` シートへの登録が要ります。

「全画面＋頭文字のアイコン」（基本の追加手順）と、「バー付き＋ロゴのアイコン」（ランチャー）のどちらにするかは、好みで選んでください。

## 開発（TypeScript）

コードはすべて TypeScript で書き、`tsc` でファイルごとに JavaScript に変換します（バンドラは使いません）。

| 場所 | 内容 |
|---|---|
| `src/*.ts` | Apps Script のサーバー側。ビルドで `dist/*.js` になる |
| `src/client/*.ts` | 画面のスクリプト。ビルドで `dist/ui/<名前>.html`（`<script>` 1つ）になり、`include_('ui/<名前>')` で読み込まれる |
| `src/types/` | データ構造と、画面から呼ぶ関数の引数・戻り値の型 |
| `spike/setup-split/` | 検証キット。ビルドで `spike/setup-split/dist/Code.js` になる |
| `docs/launcher/` | ランチャー。ビルドで `docs/launcher/dist/index.html` になる |
| `tests/`、`scripts/` | テストとビルド・検査のスクリプト（Node.js が型を取り除いて直接実行する） |

- `npm ci`：依存を入れる（Playwright のブラウザも自動で入る）
- `npm run build`：`dist/` を作る。`dist/` は Git に入れない
- `npm run typecheck` / `npm test` / `npm run lint`：型チェック・テスト・検査
- clasp で送るときは、`.clasp.json` の `rootDir` を `dist` にし、ビルドしてから push する

### File encoding

日本語・タイ語を含むファイルは UTF-8（BOM なし）・改行 LF で読み書きできる方法だけで編集します（エディタ、または Node.js の fs で `'utf8'` を指定）。Windows PowerShell 5.1 の `Set-Content` / `Out-File` / `>` や、sed・perl の一行コマンドで書き換えないでください。編集後は `npm run lint`（文字化けの検査を含む）を通します。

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
| [docs/08-setup-guide.md](docs/08-setup-guide.md) | 初回セットアップ・更新の手順 |
| [docs/setup.md](docs/setup.md) | セットアップ・更新・よくある問題（英語） |
| [docs/09-receipt-line-items-design.md](docs/09-receipt-line-items-design.md) | 商品明細、保存整合性、複数簿帳レシートの拡張設計 |
| [docs/10-receipt-line-items-implementation-plan.md](docs/10-receipt-line-items-implementation-plan.md) | 商品明細・保存後導線の実装計画 |
