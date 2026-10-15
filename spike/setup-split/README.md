# spike/setup-split

「アプリとデータの分離」構成（`docs/21-setup-automation-design.md` の変更案）が、実際の Google アカウントで成立するかを確かめる検証キット。本体（`src/`）には触れない。公開版に含めるかは後で決める。

構成：アプリ用スプレッドシート（バインドスクリプトのみ・owner だけ）、データ用スプレッドシートと `receipts` フォルダ（Setup が owner の Drive に作り、メンバーにはこちらだけ共有）、Web アプリは `USER_ACCESSING` / `ANYONE`。

| ファイル | 内容 |
|---|---|
| `Code.gs` | 検証用の最小スクリプト。ブラウザの Apps Script エディタに貼る（clasp 不要） |
| `appsscript.json` | 検証用マニフェスト。使うスコープだけ（`script.external_request` は使わないので入れていない。メニューとダイアログのため `script.container.ui` を入れている） |
| `CHECKLIST.md` | 手順と、記入式の結果表 |

使い方：`CHECKLIST.md` の手順どおりに実行し、結果欄を記入する。

結果を記入したら、**記入済みの `CHECKLIST.md`** を Claude に渡す。あわせて次があると判断が早い（個人情報は隠す）：

- 承認画面の権限の文言（f と a の「メモ」欄でよい）
- エラー文言（FAIL になった行）
- 結果が個人 gmail.com のみか、Workspace も試したか
