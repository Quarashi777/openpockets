**English** | [日本語](README.ja.md) | [ไทย](README.th.md)

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/openpockets-icon-dark.svg">
    <img src="assets/openpockets-icon.svg" width="40" height="40" alt="" align="absmiddle">
  </picture>
  OpenPockets
</h1>

An app that records and visualizes the income and expenses of a household and small businesses (and any businesses added later) in one place.

## Releases

Download a release and read its notes on the [Releases](https://github.com/Quarashi777/openpockets/releases) page; changes are listed in [CHANGELOG.md](CHANGELOG.md). Versions before 1.0.0 are pre-releases and may change in incompatible ways.

## Getting started

Follow [docs/setup.md](docs/setup.md): setting up, updating, and troubleshooting, in English. You need a Google account; an API key for the receipt AI is optional. The more detailed Japanese guide is [docs/08-setup-guide.md](docs/08-setup-guide.md).

## Concept (must-haves)

- Easy to use, easy to read, understandable at a glance, and low effort
- Visual views by day, week, and month
- Switch between the total of all ledgers and a per-ledger breakdown
- Expenses are categorized automatically by AI from a receipt photo; without a receipt, they are entered by hand
- Income is entered by hand (salary, etc.)
- A profit and loss statement is generated automatically from the income and expense data
- Ledgers can be added and archived, and all of them share one transaction register
- Data is stored in Google Drive

## Architecture (phase 1)

| Role | Implementation |
|---|---|
| Data storage | Google Sheets: the data spreadsheet `OpenPockets data` in a `Finance` folder on Google Drive |
| Receipt image storage | Google Drive folder (`Finance/receipts`) |
| Server | Google Apps Script (bound to a separate app spreadsheet that is shared with nobody) |
| Screens | Apps Script web app (HtmlService / responsive) |
| Receipt AI categorization | An image-capable model from the provider you choose: Anthropic, Google Gemini, OpenAI, xAI, OpenRouter, or an OpenAI-compatible URL |
| Sign-in | Google account (web app access control) |

## Languages

- App screens: **English**, **Thai** and **Japanese**. The owner chooses one for everyone in Settings → General → Language. A new install starts in English
- Names you type (accounts, categories, shops) are not translated. Accounts and categories have a Thai and an English name
- Code identifiers and comments: English. Design documents (`docs/01`–`docs/25`): Japanese. README and the setup guide: English, with Japanese and Thai READMEs

## Add to your phone's home screen

### Basic steps

- **iPhone**: Open the app URL in Safari → Share → "Add to Home Screen". Chrome often does not show this option, so use Safari.
- **Android**: Open the app URL in Chrome → menu (︙) → "Add to Home screen".

### About the icon and display

- Because of an Apps Script limitation, the home screen icon is the first letter of the app name ("O" for OpenPockets). An Apps Script web app cannot put a home screen icon (apple-touch-icon) on the outer page.
- The app opens full screen. A Google warning bar (This application was created by a Google Apps Script user) appears at the top; you can close it with ×. It appears every time you open the app. Google adds it, and the app cannot remove it.

### If you want the logo icon (optional): launcher

You can also put an entry page with the logo icon (a launcher) on GitHub Pages and add that to your home screen instead. The template is in [docs/launcher/](docs/launcher/).

1. Set `APP_URL` in `docs/launcher/config.ts` to your own web app URL (**change this to your URL**), then run `npm run build`.
2. Copy `index.html` and `apple-touch-icon-180.png` from `docs/launcher/dist/` to your own public repository.
3. Turn on GitHub Pages, open the published URL in Safari on your iPhone, and choose "Add to Home Screen".

See [docs/launcher/README.md](docs/launcher/README.md) for detailed steps.

**Caution (please read all of this)**

- You get the logo icon, but after launch the page moves to script.google.com, so the iPhone adds bars at the top and bottom and the app is **not full screen**.
- **Your app URL appears** on the public GitHub Pages page. Even if someone knows the URL, they still need to sign in with a Google account and be registered in the `users` sheet to use the app.

Choose whichever you prefer: "full screen + first-letter icon" (the basic steps) or "with bars + logo icon" (the launcher).

## Development (TypeScript)

All code is TypeScript. `tsc` compiles it file by file to JavaScript (no bundler).

| Location | Contents |
|---|---|
| `src/*.ts` | Apps Script server code. Built to `dist/*.js` |
| `src/client/*.ts` | Browser scripts. Built to `dist/ui/<name>.html` (one `<script>`), loaded with `include_('ui/<name>')` |
| `src/types/` | Data shapes and the argument and return types of the functions the screen calls |
| `spike/setup-split/` | Verification kit. Built to `spike/setup-split/dist/Code.js` |
| `docs/launcher/` | Launcher. Built to `docs/launcher/dist/index.html` |
| `tests/`, `scripts/` | Tests and build/check scripts (Node.js strips the types and runs them directly) |

- `npm ci`: install dependencies (also installs the Playwright browser)
- `npm run build`: create `dist/`. `dist/` is not committed
- `npm run typecheck` / `npm test` / `npm run lint`: type check, tests, checks
- To push with clasp, set `rootDir` in `.clasp.json` to `dist` and build before pushing

### File encoding

Edit files that contain Japanese or Thai only in ways that read and write UTF-8 without BOM and LF line endings (an editor, or Node.js fs with `'utf8'`). Do not rewrite them with Windows PowerShell 5.1 `Set-Content` / `Out-File` / `>`, or with sed or perl one-liners. Run `npm run lint` (which includes the encoding check) after editing.

## Documentation

| File | Contents |
|---|---|
| [docs/setup.md](docs/setup.md) | Setup, updating and troubleshooting (English) |
| [docs/01-requirements.md](docs/01-requirements.md) (Japanese only) | Confirmed specification, scope, and out of scope |
| [docs/02-architecture.md](docs/02-architecture.md) (Japanese only) | System architecture and data flow |
| [docs/03-data-model.md](docs/03-data-model.md) (Japanese only) | Spreadsheet schema and initial data |
| [docs/04-screens.md](docs/04-screens.md) (Japanese only) | Screen specifications (with Thai UI text) |
| [docs/05-apps-script-api.md](docs/05-apps-script-api.md) (Japanese only) | API specification of the server functions |
| [docs/06-receipt-ai.md](docs/06-receipt-ai.md) (Japanese only) | Receipt AI categorization specification and prompts |
| [docs/07-implementation-plan.md](docs/07-implementation-plan.md) (Japanese only) | Implementation steps and the verification conditions for each step |
| [docs/08-setup-guide.md](docs/08-setup-guide.md) (Japanese only) | First-time setup steps |
| [docs/09-receipt-line-items-design.md](docs/09-receipt-line-items-design.md) (Japanese only) | Extension design for line items, save consistency, and receipts across multiple ledgers |
| [docs/10-receipt-line-items-implementation-plan.md](docs/10-receipt-line-items-implementation-plan.md) (Japanese only) | Implementation plan for line items and the flow after saving |
