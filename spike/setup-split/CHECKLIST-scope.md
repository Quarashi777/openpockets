# 追加の実機検証：メンバーの権限を `drive.file` に絞れるか（案）

`docs/21-setup-automation-design.md` 21.16「未決事項2」の選択肢 B を確かめるための手順案。**実施するかはオーナーが決める。** 本体（`src/`）には触れない。結果の書き方・書かないもの（メールアドレス、ID、URL、キーの値）は `README.md` と `CHECKLIST.md` と同じ。

## 確かめたいこと

公式ドキュメントでは確証が取れなかった次の点。

| 記号 | 問い | 公式から分かること |
|---|---|---|
| s1 | マニフェストを `drive.file` にすると、`DriveApp.getFolderById`（owner が作り、メンバーに共有された `receipts`）がメンバーの実行で失敗するか | `DriveApp` のリファレンスは `drive.readonly`／`drive` だけを挙げる。失敗する見込み |
| s2 | Advanced Drive Service（Drive API v3）＋`drive.file` で、共有された `receipts` の中にメンバーがファイルを作れるか（Picker を使わない場合） | 他人から共有されただけのファイルは `drive.file` の対象外。失敗する見込み |
| s3 | メンバーが Google Picker で `receipts` を選んだあと、s2 が成功するか | Picker で共有したファイルは対象。フォルダを選んだときに中へ作れるかは記載なし |
| s4 | `spreadsheets` を残したまま `drive` を外した場合、`SpreadsheetApp.openById`（データ用）が動き続けるか | `openById` は `spreadsheets` だけを挙げる。動く見込み |
| s5 | 承認画面の文言がどう変わるか | `drive.file` は non-sensitive |

## 準備

- `CHECKLIST.md` と同じ owner役・member役のアカウント、Chrome のプロファイル（またはシークレットウィンドウ）をアカウントごとに分ける。**1つのブラウザに2つのアカウントでログインしない**（「ファイルを開けません」になる）
- `CHECKLIST.md` の「1. 準備」〜項目 d と同じ状態（Finance・Spike Data・receipts を作り、member役にデータ用と receipts を共有）を作る
- 検証用のコード（s2・s3 用の Advanced Drive Service の呼び出し、Picker の画面）は、実施が決まってから Claude Code が `Code.gs` に追加するか別ファイルで用意する。この文書は手順と記入欄だけ

## 手順と記入欄

### s1・s4・s5. `drive` を外す（この表で s1 の結果も兼ねる）

1. owner役：`appsscript.json` の `oauthScopes` から `https://www.googleapis.com/auth/drive` を消し、`https://www.googleapis.com/auth/drive.file` を足して保存する
2. 新しいバージョンでデプロイし直す（実行ユーザーとアクセスは変えない）
3. member役：Web アプリを開き、承認画面の文言を控える。結果表を見る

| 期待結果 | 実際の結果 | メモ（承認画面の文言） |
|---|---|---|
| 承認画面から「Drive のすべてのファイル」が消え、「このアプリで使用する特定のファイル」相当の文言になる。`data spreadsheet` の2行は OK。`receipts: create text file` は FAIL（s1） | 承認画面：<br>data（追記・読み取り）：<br>receipts（作成）：エラー文言： | |

### s2. Advanced Drive Service で作る（Picker なし）

1. owner役：エディタの「サービス」から Drive API（v3）を追加する
2. owner役：Claude Code が用意する関数（`receipts` に Drive API でテキストファイルを作る行）を結果表に加え、デプロイし直す
3. member役：Web アプリを開く

| 期待結果 | 実際の結果 | メモ（エラー文言をそのまま） |
|---|---|---|
| FAIL（共有されただけのフォルダは `drive.file` の対象外の見込み） | | |

### s3. Picker で選んでから作る

1. owner役：Claude Code が用意する Picker の画面（`receipts` を選ぶボタン）をデプロイする。Picker に Cloud プロジェクトの設定が必要な場合は、どこで止まったかを書く
2. member役：Picker で `receipts` を選び、そのあと s2 の行をもう一度実行する

| 期待結果 | 実際の結果 | メモ（Picker が開いたか、出た文言、作ったファイルの所有者） |
|---|---|---|
| 不明（これを確かめる項目）。成功すれば、未決事項2 の選択肢 B が成り立つ | Picker：<br>作成： | |

## 後片付け

`CHECKLIST.md` の「5. 後片付け」と同じ。あわせて、追加した Drive API サービスとデプロイを削除し、両アカウントで承認を取り消す。

## 結果の扱い

- s3 が成功すれば、21.16 未決事項2 の B を実装の候補にできる（実装量は大きい）
- s3 が失敗するか、Picker を既定の Cloud プロジェクトで使えなければ、B は採れない。A（今のまま、手順書で説明）に決める材料になる
