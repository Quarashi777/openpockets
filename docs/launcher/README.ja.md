[English](README.md) | **日本語** | [ไทย](README.th.md)

# ランチャー（ロゴのホーム画面アイコン用の入口ページ）

iPhone のホーム画面に OpenPockets のロゴのアイコンで追加するための、任意の入口ページです。ホーム画面のアイコンから起動すると、自分の OpenPockets（Apps Script の Web アプリ）へ移動します。

**注意**：ロゴのアイコンにはなりますが、起動後に script.google.com へ移動するため、iPhone が上下にバーを付け、全画面にはなりません。また、GitHub Pages の公開ページに自分のアプリの URL が載ります（URL が分かっても、アプリを使うには Google アカウントでのログインと `users` シートへの登録が要ります）。詳しくはリポジトリの [README](../../README.ja.md) の「スマホのホーム画面に追加する」を見てください。

## 使い方

1. GitHub で新しい**公開**リポジトリを作る（GitHub Pages を無料プランで使うには公開リポジトリが必要）。
2. このフォルダの `config.ts` にある `var APP_URL: string = '';` の `''` の中に、自分の Web アプリの URL（`https://script.google.com/macros/s/<デプロイID>/exec`）を入れ、リポジトリ直下で `npm run build` を実行する。`docs/launcher/dist/` に `index.html` と `apple-touch-icon-180.png` ができる（スクリプトは TypeScript から変換されて `index.html` に入る）。
3. `docs/launcher/dist/` の `index.html` と `apple-touch-icon-180.png` を、そのリポジトリのルートにコピーして、コミット・push する。
4. リポジトリの **Settings → Pages** で、Source を「Deploy from a branch」、Branch を `main`、フォルダを `/ (root)` にして保存する。
5. 数分後に表示される公開 URL（`https://<ユーザー名>.github.io/<リポジトリ名>/`）を、iPhone の Safari で開く。移動せずにロゴと案内が表示される。
6. 共有 →「ホーム画面に追加」を押す。追加したアイコンから起動すると、アプリへ移動する。

`APP_URL` が空のまま開くと、「Set APP_URL in docs/launcher/config.ts to your web app URL, then run npm run build.」と表示され、移動しません。`config.ts` に URL を入れてから、もう一度ビルドしてください。
