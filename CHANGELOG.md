# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Before 1.0.0, minor versions may include breaking changes.

## [Unreleased]

### Added
- English setup guide `docs/setup.md`: setting up (from a release zip or with clasp), updating, and troubleshooting

### Changed
- README (English, Japanese, Thai): the screens are in English, Thai and Japanese, the receipt AI works with several providers, and a link to the setup guide. docs/08 uses the English screen names and explains installing from a release zip

## [0.5.1] - 2026-12-18

### Fixed
- Summary (and the per-business cards): amounts whose category is not in the master or belongs to another business are now shown as one "Uncategorized" row (Thai ไม่ระบุหมวดหมู่, Japanese カテゴリなし) at the end of income and of expenses, so each column adds up to its total. Months without such amounts show no extra row. The home category chart shows the same label for a category without a name

## [0.5.0] - 2026-12-17

**Existing installs keep the Thai screens.** An install without a `language` row in the `settings` sheet shows Thai, as before. To change the language, the owner opens Settings (gear) → ทั่วไป (General) → ภาษา (Language), chooses English, ไทย or 日本語 and presses บันทึก (Save). It applies to everyone. No `runEnsureSchema` is needed.

### Added
- Language setting in Settings → General (owner only): English, Thai or Japanese for the whole app. The screen switches as soon as it is saved
- Every screen, message and date label is in the dictionaries in English, Thai and Japanese (docs/23 stage 2). Server messages stay Thai on the server and are shown in the chosen language. Names typed by users (businesses, categories, vendors) are not translated
- Business and category names follow the language: English and Japanese show `name_en`, Thai shows `name_th`. A name left empty in one language shows the other. The category names sent to the receipt AI are unchanged

### Changed
- A new install made with `setupOpenPockets` starts in English (`language` = `en`)
- A passbook withdrawal made for an expense shows the badge "for an expense" (Japanese 「支出に使用」) instead of "Spend", which read as one label with "Withdraw". The Thai badge is unchanged (ใช้จ่าย)

### Fixed
- At desktop width the floating "+ เพิ่มรายการ" button covered the save button of the savings forms; it is now hidden while a savings form is open

## [0.4.0] - 2026-12-16

**Existing installs do not need `runEnsureSchema`** (no new sheet or column).

**If you use the receipt writer: update the writer deployment to the new version first, then the app deployment** (see docs/08). The new app sends the images of one save in one request, which an older writer refuses.

### Changed
- Saving with photos is faster: the images of one save go to the receipt writer in one request (`create_many`, up to 3 images, split above 20 MB), and the writes after the images read only the header row and the rows they change. The writer still accepts the one-image request
- Paying from savings (ใช้เงินออม, or the new ใช้จ่าย button on a goal card) now withdraws the expense's amount from the goal by itself (as much as the goal has; the rest is cash). Withdrawn money is plain cash: a withdrawal no longer records expenses, and nothing tracks which withdrawal paid which expense. See docs/25 25.14 (Japanese)
- The goal card buttons (Save, Withdraw, Spend) are on one row, and deleting an expense asks inside the form instead of a browser dialog
- Japanese translations reviewed

### Added
- Passbook rows can be edited and deleted: members their own rows, owners every row. A change that would take a goal below zero on any day is refused. See docs/25 25.13 (Japanese)
- No new sheet or column: updating from 0.3.0 needs no `runEnsureSchema`. Withdrawals made for an expense have `source` = `spend` in the `savings` sheet

### Removed
- Recording a withdrawal as expenses (added in 0.3.0). Withdrawn money is plain cash; to pay an expense from a goal, use ใช้จ่าย or ใช้เงินออม

## [0.3.0] - 2026-12-12

**Existing installs: after updating, run `runEnsureSchema` once from the Apps Script editor** (add the new files `SavingsService.js` and `ui/savings.html`). It adds the `savings` sheet to the data spreadsheet and changes no other sheet. See [docs/08](docs/08-setup-guide.md) (Japanese).

### Added

- Savings (the เงินออม tab): goals, deposits and withdrawals with a passbook per goal, the month-end leftover saved automatically, opening cash per account, cash and savings balances on home, and savings rows in สรุป. A withdrawal can be recorded as expenses, and an expense can be paid from a goal (ใช้เงินออม). See [docs/25](docs/25-savings-design.md) (Japanese)
- The savings words are in the i18n dictionaries in English, Thai and Japanese
- Existing installs run `runEnsureSchema` once from the editor after updating; it adds the `savings` sheet to the data spreadsheet and changes no other sheet. New installs get it from `setupOpenPockets`
- Until then, the เงินออม tab tells an owner to run `runEnsureSchema` (or `setupOpenPockets` again), and a member to contact an owner

### Changed

- The income-minus-expense label กำไรสุทธิ is now คงเหลือ ("Remaining" in English)
- Receipts with several stores: the store names are joined, and the paid total, discounts and shipping add up over every store
- Settings (owners only) moved to the gear at the top right, so the bottom menu holds home, รายการ, ＋ เพิ่ม, เงินออม and สรุป
- Faster startup, settings and photo saves (fewer sheet reads and writes)

### Fixed

- iPhone: closing the keyboard brings the bottom bars back even if an input keeps the focus
- Inputs no longer zoom the page on iPhone

## [0.2.1] - 2026-12-10

### Added

- Protection of the four settings sheets (`users`, `settings`, `businesses`, `categories`): only active owners can edit them. The owner-only editor functions `protectMasterSheets` and `inspectMasterSheetProtection` apply and check it. For a new install, `setupOpenPockets` protects them automatically; running it again changes no protection. Existing installs run `protectMasterSheets` once from the editor after updating, and again after adding or removing an owner. See [docs/08](docs/08-setup-guide.md#設定のシートの保護issue-17) (Japanese)

## [0.2.0] - 2026-12-09

A v0.2.0 published on 2026-12-07 was withdrawn because members' receipt images were saved differently from the owner's own app; this release replaces it and adds the receipt writer and the split layout.

### Added

- Split layout: the data lives in a separate data spreadsheet, `OpenPockets data`, in a `Finance` folder, and the spreadsheet holding the code and script properties (API keys, the receipt writer secret) is shared with nobody. Members are shared on the `Finance` folder once. The app reads the data spreadsheet from the `DATA_SPREADSHEET_ID` script property; without it, the bound spreadsheet is used as before
- For a new install, `setupOpenPockets` makes `Finance`, `Finance/receipts` and `OpenPockets data` in the owner's My Drive and fills in `DATA_SPREADSHEET_ID` and `drive_root_folder_id`; running it again changes nothing. An existing install is left as it is
- Owner-only editor functions to move an existing install to the split layout: `inspectDataSpreadsheet`, `backupSpreadsheet`, `copyToDataSpreadsheet`, `compareDataSpreadsheet`, and `switchToDataSpreadsheet`, which sets `DATA_SPREADSHEET_ID` only when the copy still matches and otherwise changes nothing and reports the differences. See docs/08
- An optional receipt writer: deploy the same project a second time as a web app that runs as the owner, and paste its URL in the settings (ตั้งค่า → ทั่วไป → ที่เก็บรูปใบเสร็จ). Receipt images that members save, and their folders, are then owned by the owner and use the owner's Drive storage. Without the URL, images are saved as the signed-in user as before. The shared secret is created automatically. See docs/08
- The tab and home screen icon (favicon) shows the OpenPockets logo
- Receipts with up to three images (for long receipts or several screenshots of one order): the images are analyzed together in one request, overlapping lines are checked, and a warning is shown when a line may be counted twice
- An in-app viewer for receipt images, opened from the list and the form; a list row shows how many images a receipt has
- Editing a saved receipt with line items can add and remove its images (up to three)

### Fixed

- On a transaction with line items, ลบรูป (remove photo) and saving now keeps the line items and removes only the images; saving with neither images nor line items is still refused
- A photo added to a receipt whose images were all removed is saved as an added image, without a new analysis, and the line items stay
- On iPhone, the bottom menu and the save button are hidden only while a field the user touched has the keyboard, not when focus moves by itself (for example after an analysis)
- The first list read right after a save is not cached, so a list that still shows the old row is read again on the next visit
- When the saved receipt of a transaction cannot be loaded, it is retried once; if it still fails, the photo buttons and saving are turned off and a message with a โหลดอีกครั้ง (reload) button stays on the form. A photo picked while the receipt is loading is added once it has loaded, instead of being dropped

### Changed

- On a transaction with line items, the photo pick and capture buttons are shown again, because its images can now be added and removed. A transaction with only a photo (no analysis) still cannot take a new photo

## [0.1.0] - 2026-12-06

First public release.

### Added

- Record income and expenses of a household and small businesses in one Google Sheets spreadsheet, with a Google Apps Script web app as the screens
- Ledgers (households or businesses) that can be added and archived, sharing one transaction register; view the total of all ledgers or one ledger
- Dashboard with daily, weekly and monthly views and charts
- Summary (profit and loss) by total, by ledger and by payment method
- Receipt photo analysis by AI: line items, discounts, shipping and tax, with each line assigned to a ledger and category; receipts split across ledgers are supported
- AI connections to Anthropic, Google Gemini and OpenAI-compatible providers (OpenAI, xAI, OpenRouter, custom URL); the model list is fetched from the provider
- Installment payments
- Members with owner and member roles, managed from the settings screen
- Settings for ledgers, categories, members, AI and general options (time zone, language)
- First-time setup from the script editor with `setupOpenPockets`
- Logo, home-screen launcher template, and English, Japanese and Thai READMEs
- Source in TypeScript with type checks, lint, an encoding check, and unit and browser tests in CI

### Fixed

- Saved receipt images are shown through the server, so they also appear on iPhone
- A transaction saved with only a photo (no analysis) shows its saved image when opened
- Editing a saved receipt and changing its ledger moves its line items to the new ledger, also when the ledger is picked while the items are still loading
- Server errors thrown as `null` or `undefined` still return an error response
- Saving a receipt image for a ledger that no longer exists returns a clear error
- Model comparison does not send files that are not images to the AI
- Installments and new receipts whose rows cannot be read return a conflict instead of leaving partial data; a retry with the same request resumes
- JSON is extracted more robustly from AI replies, and the failing step is logged
- Later installments appear in the list, dashboard and summary only after the original row is committed
- Calls made before setup explain how to run `setupOpenPockets`

### Changed

- On a transaction with a saved photo, the photo pick and capture buttons are hidden, because replacing a saved photo is not supported yet
- The setup guide recommends adding members from the settings screen instead of typing them into the sheet

### Removed

- Unused code (`normalizeDiscountSatang_`, `THAI_WEEKDAYS`)

[Unreleased]: https://github.com/Quarashi777/openpockets/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/Quarashi777/openpockets/releases/tag/v0.4.0
[0.3.0]: https://github.com/Quarashi777/openpockets/releases/tag/v0.3.0
[0.2.1]: https://github.com/Quarashi777/openpockets/releases/tag/v0.2.1
[0.2.0]: https://github.com/Quarashi777/openpockets/releases/tag/v0.2.0
[0.1.0]: https://github.com/Quarashi777/openpockets/releases/tag/v0.1.0
