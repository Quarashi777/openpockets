**English** | [日本語](README.ja.md) | [ไทย](README.th.md)

# Launcher (an entry page for a logo home screen icon)

An optional entry page for adding OpenPockets to your iPhone home screen with the logo icon. When you launch it from the home screen icon, it moves to your own OpenPockets (the Apps Script web app).

**Caution**: You get the logo icon, but after launch the page moves to script.google.com, so the iPhone adds bars at the top and bottom and the app is not full screen. Also, your app URL appears on the public GitHub Pages page (even if someone knows the URL, they still need to sign in with a Google account and be registered in the `users` sheet to use the app). For details, see "Add to your phone's home screen" in the repository [README](../../README.md).

## How to use

1. Create a new **public** repository on GitHub (GitHub Pages on the free plan needs a public repository).
2. Put your web app URL (`https://script.google.com/macros/s/<deployment ID>/exec`) inside the `''` of `var APP_URL: string = '';` in `config.ts` in this folder, then run `npm run build` at the repository root. `index.html` and `apple-touch-icon-180.png` appear in `docs/launcher/dist/` (the scripts are compiled from TypeScript into `index.html`).
3. Copy `index.html` and `apple-touch-icon-180.png` from `docs/launcher/dist/` to the root of that repository, then commit and push.
4. In the repository's **Settings → Pages**, set Source to "Deploy from a branch", Branch to `main`, and the folder to `/ (root)`, then save.
5. After a few minutes, open the published URL (`https://<username>.github.io/<repository name>/`) in Safari on your iPhone. The page shows the logo and instructions without moving.
6. Tap Share → "Add to Home Screen". When you launch from the added icon, it moves to the app.

If you open the page with `APP_URL` still empty, it shows "Set APP_URL in docs/launcher/config.ts to your web app URL, then run npm run build." and does not move. Put the URL in `config.ts` and build again.
