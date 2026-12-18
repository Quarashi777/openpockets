**English** | [日本語（詳しい手順）](08-setup-guide.md)

# Setup, updating and troubleshooting

> **Changed after v0.5.1 (being rewritten for v1.0).** The app no longer reads Script Properties: API keys are saved per user from **Settings → AI settings**, and the data spreadsheet is remembered per user (run `setupOpenPockets` once after updating; it finds your own `OpenPockets data`). The receipt writer (step 7) was removed: receipt photos belong to whoever saved them. Members of an existing install cannot open the app again until a later update. See [design/hosted-app.md](design/hosted-app.md).

This guide takes you from nothing to a working OpenPockets, then explains how to update it and what to do when something goes wrong. It takes about 20–30 minutes. The more detailed Japanese guide is [08-setup-guide.md](08-setup-guide.md).

Screen names in this guide are the English ones. A new install starts in English; you can change the language later (step 8).

## What you need

- A Google account for the **owner** (the person who manages the app). Use an account you plan to keep: the data and the code live in its Google Drive.
- Optional: an API key for the receipt AI (Anthropic, Google Gemini, OpenAI, xAI, OpenRouter, or an OpenAI-compatible URL). Without a key you can still enter everything by hand.
- A computer for the setup. Members only need a phone or computer with a browser.

## How it is laid out

OpenPockets uses two spreadsheets on purpose:

| What | Contents | Share with |
|---|---|---|
| App spreadsheet (you create it in step 1) | The code (Apps Script) and Script Properties (API keys, the receipt writer secret) | **Nobody** |
| `Finance` folder (made by `setupOpenPockets` in step 3) | The data spreadsheet `OpenPockets data` and the `receipts` photo folder | Your members, as **Editor** (step 6) |

## Setting up

### 1. Create the app spreadsheet

1. In Google Drive, create a new spreadsheet in **My Drive** (not inside any folder you share). Name it anything, for example `OpenPockets app`.
2. Do not create `Finance`, `receipts` or `OpenPockets data` yourself. Step 3 creates them.
3. Never share this spreadsheet and never move it into `Finance`: anyone who can open it can read the code and the API keys.

### 2. Put the code in

Open the spreadsheet and choose **Extensions → Apps Script**. Then use one of these two ways.

**A. From a release (no developer tools)**

1. Download `openpockets-<version>-dist.zip` from the [Releases](https://github.com/Quarashi777/openpockets/releases) page and unzip it.
2. In the Apps Script editor, open **Project Settings** (gear icon) and turn on **Show "appsscript.json" manifest file in editor**.
3. Back in **Editor**, open `appsscript.json` and replace all of its text with the `appsscript.json` from the zip. This sets the permissions, the time zone, the web app settings and the Sheets service the app needs. Save.
4. For every `.js` file in the zip (for example `Code.js`, `MasterService.js`), add a script file with **+ → Script**, name it without `.js` (`Code`, `MasterService`; the editor shows `.gs`) and paste the file's text in place of everything in it. The editor's own `Code.gs` becomes `Code`: replace its text too.
5. For every file in the zip's `ui` folder, add an HTML file with **+ → HTML** and name it with the folder and without `.html`, for example `ui/index`, `ui/app`, `ui/i18n-en`. The `ui/` part is required. Paste the file's text in place of everything in it.
6. Save all files (Ctrl+S). Check that the number of script files and HTML files matches the zip.

**B. With clasp (developers)**

1. Clone this repository and run `npm ci`.
2. Turn on **Google Apps Script API** at https://script.google.com/home/usersettings (needed once; otherwise `clasp push` fails). Run `npx clasp login`, then create `.clasp.json` in the repository root with the Script ID (Project Settings → IDs) and `"rootDir": "dist"`. Do not commit this file.
3. Run `npm run build`, then `npx clasp push`. `src/` is TypeScript; `dist/` is what Apps Script runs.

### 3. Run `setupOpenPockets`

1. In the editor, choose `setupOpenPockets` in the function list next to **Run**, and press **Run**.
2. The first run asks for permissions. Choose your owner account. If Google shows **Google hasn't verified this app**, choose **Advanced → Go to (project name) (unsafe)**: it is your own script. Allow access.
3. The execution log should end with `{"ok":true,...}`. Run it **once more**: the second run changes nothing (this confirms it is set up).

The first run creates, in My Drive:

- a new `Finance` folder with the `receipts` folder and the data spreadsheet `OpenPockets data` (even if you already have a folder called `Finance`)
- the app's sheets in `OpenPockets data`, with you as the first **owner** in `users`, one account (`Household`) and its categories, and the language set to English
- the Script Property `DATA_SPREADSHEET_ID`, and protection on the `users`, `settings`, `businesses` and `categories` sheets so that only owners can edit them

You can rename or move `Finance` later: the app opens everything by ID. If the first run fails before `DATA_SPREADSHEET_ID` appears in **Project Settings → Script Properties**, move the new `Finance` folder to the trash and run it again (otherwise you get a second `Finance`).

Do not delete every row of the `users` sheet: when it is empty, whoever runs `setupOpenPockets` next becomes the owner.

### 4. Deploy the web app

1. **Deploy → New deployment**, select type **Web app**.
2. Description: `app` (anything that tells it apart from the receipt writer).
3. **Execute as: User accessing the web app.**
4. **Who has access: Anyone with Google account.**
5. **Deploy**, allow access if asked, and copy the **Web app URL** (ending in `/exec`). This is the address of your app.

The app runs with the permissions of the person using it, so each person sees a Google permission screen the first time they open it. Being in `users` alone is not enough: members also need the `Finance` share (step 6).

### 5. First look and AI settings

1. Open the web app URL with the owner account. You should see **Home**, **Transactions**, **Savings** and **Summary**, and a gear icon (**Settings**) at the top, which only owners see.
2. To use the receipt AI, open **Settings → AI settings**:
   1. Under **1. Register an API key**, paste the key and press **Save API key**. The provider is detected from the key; if it is not, choose it under **Provider of this API key**. For your own OpenAI-compatible server, tick **Use a custom URL (OpenAI-compatible)** and enter the **API URL** (https only).
   2. Under **2. Choose the AI to use**, choose the **AI provider**, the **Model** and, if shown, the **Thinking level**, then press **Test and save**. Wait for **Test passed and saved**.
   The key is stored in Script Properties, never in the sheets. You can also put `ANTHROPIC_API_KEY` in Script Properties by hand.
3. Check **Settings → General**: **Week starts on**, **Time zone**, **Language** and **Currency**, then press **Save**. Choose the currency before you record anything: it cannot be changed once there are transactions.

### 6. Add members

1. **Settings → Users → + Add user**: enter the **Email** (their Google account), the **Display name** and the **Role** (**Member** or **Owner**), and press **Save**.
2. In Google Drive, right-click the `Finance` folder → **Share** → add each member's Google account as **Editor**. This shares `OpenPockets data` and `receipts` with them. Do it once for each new member. Do not use "Anyone with the link".
3. After you add, remove or change an **owner**, run `protectMasterSheets` once in the editor (the sheet protection is not updated by itself; a new owner cannot save settings until you do). `inspectMasterSheetProtection` shows `ok: true` when it is right.

Members can record and see everything, and edit or delete their own transactions. Owners can also edit all transactions and use Settings. This is a limit of the screens, not a security boundary: an editor of `OpenPockets data` can edit the sheets directly, so only add people you trust.

### 7. Receipt writer (v0.5.1 and earlier only — removed after v0.5.1)

Without it, receipt photos saved by a member belong to that member and use their Drive storage. With it, they belong to the owner.

1. In the editor with the owner account: **Deploy → New deployment → Web app**.
2. Description: `receipt writer`. **Execute as: Me.** **Who has access: Anyone.**
3. **Deploy**, allow access, and copy the URL (ending in `/exec`).
4. Open the app as the owner: **Settings → General → Receipt photo storage**, paste the URL into **URL of the photo storage web app** and press **Save**. It should say **In use: receipt photos saved by members belong to the owner**.

- Opening the writer URL in a browser only shows `OpenPockets receipt writer`. It accepts only requests signed with a secret that the app creates on the first save (`RECEIPT_WRITER_SECRET` in Script Properties).
- Keep the two deployments apart: the app is **User accessing the web app**, the writer is **Me**. Check this whenever you edit a deployment.
- To stop using it, empty the URL field and press **Save** first, then archive the writer deployment in **Deploy → Manage deployments**.

### 8. Language

**Settings → General → Language**: English, ไทย or 日本語, then **Save**. It changes the screens for everyone at once. Names you type (accounts, categories, shops) are not translated; for accounts and categories, English and Japanese screens show **Name (English)** and the Thai screen shows **Name (Thai)**.

### 9. Add to the phone's home screen

- **iPhone**: open the app URL in **Safari** → Share → **Add to Home Screen**.
- **Android**: open the app URL in Chrome → menu (︙) → **Add to Home screen**.

See "Add to your phone's home screen" in the [README](../README.md) for the icon and the Google warning bar.

## Updating

Read the release notes first: they say whether a version needs anything extra.

1. **Put the new code in.**
   - From a release: replace the text of every file as in step 2 A. Add files that are new in the zip; delete files that are no longer in it. Replace `appsscript.json` too.
   - With clasp: `git pull`, `npm ci`, `npm run build`, `npx clasp push`.
2. **If you use the receipt writer and the release notes say the writer changed**, update the writer first: **Deploy → Manage deployments** → the `receipt writer` deployment → edit (pencil) → **Version: New version** → check **Execute as: Me** → **Deploy**.
3. **Update the app:** **Deploy → Manage deployments** → the app deployment → edit → **Version: New version** (not the version you made for the writer) → check **Execute as: User accessing the web app** → **Deploy**. The URL stays the same.
4. **If the release notes say so**, run `runEnsureSchema` once in the editor (it adds new sheets or columns and changes no data). Until then, a screen that needs it says **The data structure needs an update first**.
5. Open the app and check it.

`clasp push` and saving in the editor change only the editor's code (the `/dev` URL). The app's `/exec` URL keeps running the version its deployment points to until you do steps 2–3. To roll back, edit the deployment again and choose the earlier version (the app first, then the writer).

Updating from a version before 0.5.0 keeps the Thai screens (there is no `language` row in `settings`). Change it in **Settings → General → Language**. Older versions have one-time steps (the `savings` sheet, sheet protection, the two-spreadsheet layout): see "既存の利用者の更新" in [08-setup-guide.md](08-setup-guide.md) and the [CHANGELOG](../CHANGELOG.md).

## Troubleshooting

| What you see | What to do |
|---|---|
| **You do not have access** | The account is not in `users`, or `active` is not TRUE. Add it in **Settings → Users** (or **Activate** it). If you typed it into the sheet by hand, check that each value is in its own cell. |
| **Sorry, unable to open the file at this time** (often with `/u/1/` in the URL) | The browser is signed in to several Google accounts. Open the app in a private/incognito window or a browser profile signed in to only the account that uses the app. |
| **This Google account cannot open the data. Please contact an owner.** | The member has no access to `OpenPockets data`. Share the `Finance` folder with them as **Editor** (step 6). |
| A Google permission screen when opening the app | Normal the first time for each person (the app runs as the person using it). Allow it. |
| **Google hasn't verified this app** when running a function | It is your own script: **Advanced → Go to (project name) (unsafe)**. |
| Script functions not in the editor's list | Functions ending in `_` are hidden on purpose. Run `setupOpenPockets`, `runEnsureSchema`, `protectMasterSheets` and the other functions named in this guide. |
| `Unable to identify active user` when running `setupOpenPockets` | Run it from the editor while signed in to the owner account (not from a trigger). |
| `Spreadsheet schema is incomplete` | Some of the app's sheets exist in `OpenPockets data` but not all. Do not delete the app's sheets by hand. Restore them from **File → Version history**, or for a brand-new install, trash `Finance`, delete `DATA_SPREADSHEET_ID` in Script Properties and run `setupOpenPockets` again. |
| **The data structure needs an update first** | An owner runs `runEnsureSchema` once in the editor. |
| **No API key is registered** / **The AI API key does not work** | Register a key in **Settings → AI settings** and press **Test and save**. You can always enter a receipt by hand. |
| **The receipt photo folder cannot be opened. Please contact an owner.** | The receipt writer URL is wrong or its deployment was archived, or (without a writer) the member has no access to `receipts`. Check **Settings → General → Receipt photo storage** and the `Finance` share. |
| **The owner's Google Drive is full. Please contact an owner.** / **Your Google Drive is full. Please delete files you do not need or get more storage, then save again.** | Free up Drive storage for that account, then save again. |
| A new owner cannot save settings | Run `protectMasterSheets` (step 6). |
| The currency cannot be changed | It is locked once there are transactions. |
| The bar "This application was created by a Google Apps Script user" | Google adds it to every Apps Script web app. Close it with ×. |

## Keeping it safe

- Keep API keys only in Script Properties (the app's AI settings put them there). To change a key, register the new one in the app and delete the old one at the provider.
- Do not edit the `id` and `status` columns in the sheets by hand. Deleted transactions stay in the sheet with `status` = `deleted`.
- Besides Google's version history, make a copy of `OpenPockets data` now and then (**File → Make a copy**) and keep it **outside** `Finance`, which is shared with members.
