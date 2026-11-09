# 02. システム構成

## 2.1 全体像

```
[スマホ / PC ブラウザ]
        |  HTTPS（Web アプリURL / Googleアカウントでログイン）
        v
[Google Apps Script Web アプリ]  ← サーバー兼画面配信
  - doGet()        : HTMLを返す
  - google.script.run 経由の各API関数
        |                         |
        v                         v
[Google スプレッドシート]     [Google Drive フォルダ]
  取引データ・マスタ           レシート画像
        |
        v
[AI接続先: Anthropic / Google Gemini / OpenAI互換（OpenAI・xAI・OpenRouter・カスタムURL）]
                         ← レシート画像の解析・分類（Apps ScriptからUrlFetchApp。設定で1つを選ぶ）
```

## 2.2 各要素の役割

| 要素 | 役割 | 備考 |
|---|---|---|
| スプレッドシート | データベース。全シートがテーブル相当 | Apps Scriptをバインドする本体 |
| Drive フォルダ | レシート画像の保管 | 簿帳ID/年月のサブフォルダに整理 |
| Apps Script | サーバーロジック、画面配信、AI接続先の呼び出し | V8ランタイム |
| Web アプリ | ユーザーが実際に開くURL | ブックマーク／ホーム画面追加して使う |
| AI接続先 | レシート画像からの項目抽出とカテゴリ判定 | 接続先ごとのAPIキーは設定画面から登録し、Script Propertiesに保管（`22-multi-provider-ai-design.md` 22.5） |

## 2.3 認証と権限

- Web アプリのデプロイ設定：実行ユーザー「アクセスしているユーザー」、アクセスできるユーザー「Googleアカウントを持つ全員」
- `Session.getActiveUser().getEmail()` でログインユーザーを識別
- `users` シートに登録があり `active=TRUE` のメールのみ利用可能。未登録なら「ไม่มีสิทธิ์เข้าใช้งาน」（アクセス権なし）画面を返す
- 取引レコードには `created_by` として入力者のメールを記録

## 2.4 データの流れ（レシート入力）

1. ユーザーが画面で「ถ่ายรูปใบเสร็จ」を選び、カメラまたはファイルから画像を選択
2. ブラウザ側で画像をリサイズ（長辺1600px、JPEG品質0.8）してbase64化
3. `analyzeReceipt()` を呼ぶ → Apps Scriptが設定で選んだAI接続先へ画像とカテゴリ一覧を送信
4. AIが JSON（日付・金額・店名・カテゴリID・信頼度・明細）を返す。どの接続先でも同じ形に正規化する
5. 画面に確認フォームとして表示。ユーザーが必要なら修正
6. 「บันทึก」（保存）で `createTransaction()` → 画像をDriveへ保存し、取引行を追記

## 2.5 データの流れ（手入力）

1. ユーザーが「กรอกเอง」を選ぶ
2. 空のフォームを表示（日付は今日、簿帳は現在選択中の簿帳）
3. 「บันทึก」で `createTransaction()` → 取引行を追記（`input_method=manual`、画像なし）

## 2.6 データの流れ（全簿帳表示）

1. 画面の簿帳タブで `ทั้งหมด`（すべて）を選ぶ
2. フロントは読み取り系APIへ `businessId='ALL'` を渡す
3. Apps Scriptは `transactions` の `status='active'` の行を簿帳で絞らず集計する
4. ダッシュボード、取引一覧、損益表に全簿帳の合計を表示する
5. 取引行やカテゴリ内訳には簿帳名を併記し、どの簿帳のデータか判別できるようにする

`ALL` は画面とAPIだけで使う仮想値であり、スプレッドシートには保存しない。過去データの欠落を防ぐため、対象期間に取引があるアーカイブ済み簿帳も全簿帳集計に含める。

## 2.7 コード構成（Apps Script プロジェクト）

`src/` 配下に置き、claspで同期する。

```
src/
  appsscript.json        マニフェスト（タイムゾーン、スコープ）
  Code.gs                doGet / include ヘルパー / ルーティング
  Config.gs              定数、シート名、Script Properties取得
  SheetRepo.gs           シート読み書きの共通処理（CRUDの土台）
  TransactionService.gs  取引のCRUD・バリデーション
  DashboardService.gs    集計（日/週/月）、損益表
  MasterService.gs       簿帳・カテゴリ・ユーザーのCRUD
  ReceiptService.gs      Drive保存、レシート解析（プロンプト・正規化）、比較用の compareReceiptModels
  AiProviders.gs         AI接続の共通部分（接続先一覧、キーの登録・判別、モデル一覧のキャッシュ、HTTP呼び出し）
  AiProviderAnthropic.gs Anthropic 用のリクエスト組み立てと応答の読み取り
  AiProviderGemini.gs    Google Gemini 用
  AiProviderOpenAiCompat.gs OpenAI互換（OpenAI / xAI / OpenRouter / カスタムURL）用
  ui/
    index.html           画面本体（テンプレート）
    styles.html          CSS
    app.html             フロントJS（画面遷移・API呼び出し）
    charts.html          グラフ描画
```

## 2.8 外部ライブラリ

- Chart.js（cdnjsからCDN読み込み、バージョン固定）：棒グラフとドーナツグラフのみ使用
- Plus Jakarta Sans 800（Google Fonts、`text=OpenPockets` で文字を絞って読み込む）：ヘッダーのワードマークのみ。読めない時は Noto Sans Thai / Tahoma で表示する
- それ以外のフレームワークは使わない（素のJavaScript）

## 2.9 設定画面

設定画面はDashboardとは別の画面状態を持つ。設定表示中はDashboard chromeと取引追加FABを隠し、遅れて届いたDashboard応答は画面状態を確認して破棄する。簿帳・期間・基準日の選択値は保持し、Dashboardへ戻した時に再利用する。
