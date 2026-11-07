**English** | [日本語](README.ja.md) | [ไทย](README.th.md)

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/openpockets-icon-dark.svg">
    <img src="assets/openpockets-icon.svg" width="40" height="40" alt="" align="absmiddle">
  </picture>
  OpenPockets
</h1>

An app that records and visualizes the income and expenses of a household and small businesses (and any businesses added later) in one place.

## Concept (must-haves)

- Easy to use, easy to read, understandable at a glance, and low effort
- Visual views by day, week, and month
- Switch between the total of all businesses and a per-business breakdown
- Expenses are categorized automatically by AI from a receipt photo; without a receipt, they are entered by hand
- Income is entered by hand (salary, etc.)
- A profit and loss statement is generated automatically from the income and expense data
- Businesses (ledgers) can be added and archived, and are managed in one shared transaction ledger
- Data is stored in Google Drive

## Architecture (phase 1)

| Role | Implementation |
|---|---|
| Data storage | Google Sheets (on Google Drive) |
| Receipt image storage | Google Drive folder |
| Server | Google Apps Script (bound to the spreadsheet) |
| Screens | Apps Script web app (HtmlService / responsive) |
| Receipt AI categorization | Anthropic Claude API (Vision) |
| Sign-in | Google account (web app access control) |

## Language rules

- App UI text, category names, and recorded data: **Thai**
- Places where something other than Thai is needed (code identifiers, comments, documentation): **English**
- Development discussions and design documents: **Japanese**

## Add to your phone's home screen

### Basic steps

- **iPhone**: Open the app URL in Safari → Share → "Add to Home Screen". Chrome often does not show this option, so use Safari.
- **Android**: Open the app URL in Chrome → menu (︙) → "Add to Home screen".

### About the icon and display

- Because of an Apps Script limitation, the home screen icon is the first letter of the app name ("O" for OpenPockets). An Apps Script web app cannot put a home screen icon (apple-touch-icon) on the outer page.
- The app opens full screen. A Google warning bar (This application was created by a Google Apps Script user) appears at the top; you can close it with ×. It appears every time you open the app. Google adds it, and the app cannot remove it.

### If you want the logo icon (optional): launcher

You can also put an entry page with the logo icon (a launcher) on GitHub Pages and add that to your home screen instead. The template is in [docs/launcher/](docs/launcher/).

1. Copy `index.html` and `apple-touch-icon-180.png` from `docs/launcher/` to your own public repository.
2. Change `APP_URL` at the top of `index.html` to your own web app URL (**change this to your URL**).
3. Turn on GitHub Pages, open the published URL in Safari on your iPhone, and choose "Add to Home Screen".

See [docs/launcher/README.md](docs/launcher/README.md) for detailed steps.

**Caution (please read all of this)**

- You get the logo icon, but after launch the page moves to script.google.com, so the iPhone adds bars at the top and bottom and the app is **not full screen**.
- **Your app URL appears** on the public GitHub Pages page. Even if someone knows the URL, they still need to sign in with a Google account and be registered in the `users` sheet to use the app.

Choose whichever you prefer: "full screen + first-letter icon" (the basic steps) or "with bars + logo icon" (the launcher).

## Documentation

| File | Contents |
|---|---|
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
