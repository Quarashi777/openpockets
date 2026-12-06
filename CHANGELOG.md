# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Before 1.0.0, minor versions may include breaking changes.

## [Unreleased]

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

[Unreleased]: https://github.com/Quarashi777/openpockets/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Quarashi777/openpockets/releases/tag/v0.1.0
