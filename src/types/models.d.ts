// Shared data shapes of the app. Declarations only: nothing here is compiled into dist/.
// Sheet rows use the camelCase keys that rowToObject_ (src/SheetRepo.ts) makes from the headers in SHEET_SCHEMAS (src/Config.ts).

/** A cell as the code reads it: date cells are turned into their display text first (textForDateCells_). */
type CellValue = string | number | boolean;

type SheetName = 'transactions' | 'businesses' | 'categories' | 'users' | 'settings' | 'receipt_items' | 'receipts' | 'savings';

type TransactionType = 'income' | 'expense';
/** Stored as '' when no method was chosen. */
type PaymentMethod = 'cash' | 'transfer' | 'card' | 'other';
type InputMethod = 'manual' | 'photo';
/** Rows are never removed; deleting sets status to 'deleted'. */
type RowStatus = 'active' | 'deleted';
/** Multi-row writes are 'pending' until every row is written; rows from before this column read as ''. */
type CommitState = 'pending' | 'committed';
type UserRole = 'owner' | 'member';
type WeekStart = 'monday' | 'sunday';
type TaxMode = 'none' | 'inclusive' | 'exclusive';
type ReconciliationStatus = 'matched' | 'mismatch' | 'incomplete';
type LineKind = 'product' | 'shipping';

/** A money amount as an integer of 1/100 of the currency unit (satang for THB). */
type Satang = number;
/** A satang amount as the AI or the client sends it: blanks are filled in by normalizeReceiptPayload_ and checked before saving. */
type SatangInput = Satang | null | '';

/** Sheet "transactions": one income or expense record. A receipt for several businesses has one row per business. */
interface TransactionRow {
  id: string;
  businessId: string;
  type: TransactionType;
  /** yyyy-MM-dd in the owner's timezone. */
  date: string;
  /** Always positive; type tells income from expense. */
  amount: number;
  categoryId: string;
  vendor: string;
  note: string;
  paymentMethod: PaymentMethod | '';
  inputMethod: InputMethod;
  /** Drive file ids of the receipt images joined with ',' in attach order (one id in older rows). */
  receiptFileId: string;
  /** Drive URLs in the same order as receiptFileId. */
  receiptUrl: string;
  createdBy: string;
  createdAt: string;
  /** Also the version the client sends back as expectedUpdatedAt. */
  updatedAt: string;
  aiConfidence: number | '';
  aiModel: string;
  status: RowStatus;
  requestId: string;
  commitState: CommitState | '';
  hasLineItems: boolean;
  itemSubtotalSatang: Satang | '' | null;
  receiptDiscountSatang: Satang | '';
  receiptTaxSatang: Satang | '';
  receiptTaxMode: TaxMode | '';
  roundingSatang: Satang | '';
  calculatedTotalSatang: Satang | '' | null;
  paymentTotalSatang: Satang | '';
  differenceSatang: Satang | '' | null;
  reconciliationStatus: ReconciliationStatus | '';
  /** The receipts row this transaction belongs to, or '' for a transaction without line items. */
  receiptId: string;
  /** Set on every row of a purchase split into monthly installments; '' otherwise. */
  installmentMonths: number | '';
}

/** Sheet "businesses": a ledger, called บัญชี (account) in the UI. */
interface BusinessRow {
  id: string;
  nameTh: string;
  nameEn: string;
  active: boolean;
  sortOrder: number;
  /** The business's receipt folder in Drive; '' until the first receipt is saved. */
  driveFolderId: string;
  createdAt: string;
}

/** Sheet "categories". Each category belongs to one business and one transaction type. */
interface CategoryRow {
  id: string;
  businessId: string;
  type: TransactionType;
  nameTh: string;
  nameEn: string;
  /** Comma-separated hints for the receipt AI. */
  keywords: string;
  sortOrder: number;
  active: boolean;
}

/** Sheet "users": who may open the app. */
interface UserRow {
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

/** Sheet "settings": key/value rows (currency, timezone, week_start, ai_*, drive_root_folder_id, ...). */
interface SettingRow {
  key: string;
  value: CellValue;
}

/** Settings rows as an object keyed by the snake_case setting key. */
type SettingsMap = Record<string, CellValue>;

/** Sheet "receipts": the receipt (one per saved photo record), parent of one transaction per business. */
interface ReceiptRow {
  id: string;
  requestId: string;
  date: string;
  vendor: string;
  paymentMethod: PaymentMethod | '';
  receiptFileId: string;
  receiptUrl: string;
  itemSubtotalSatang: Satang | null;
  receiptDiscountSatang: Satang;
  receiptTaxSatang: Satang;
  receiptTaxMode: TaxMode;
  roundingSatang: Satang;
  calculatedTotalSatang: Satang | null;
  paymentTotalSatang: Satang;
  differenceSatang: Satang | null;
  reconciliationStatus: ReconciliationStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  status: RowStatus;
  commitState: CommitState | '';
  shippingFeeSatang: Satang;
  shippingDiscountSatang: Satang;
  couponScope: string;
  paymentStatus: string;
  receiptTaxScope: string;
  /** JSON of ShippingAllocation, or ''. */
  shippingAllocationJson: string;
}

/** Sheet "receipt_items": one line of a receipt (a product, or a shipping share per business). */
interface ReceiptItemRow {
  id: string;
  transactionId: string;
  lineNo: number;
  name: string;
  quantity: number | '';
  unitPriceSatang: Satang | '';
  baseAmountSatang: Satang | '';
  discountSatang: Satang | '';
  taxSatang: Satang | '';
  taxMode: TaxMode;
  categoryId: string;
  finalAmountSatang: Satang;
  allocatedAdjustmentSatang: Satang;
  /** The item's share of the amount paid, after order discounts, shipping, tax and rounding. */
  allocatedAmountSatang: Satang;
  source: 'ai' | 'manual' | '';
  status: RowStatus;
  createdAt: string;
  updatedAt: string;
  receiptId: string;
  businessId: string;
  lineKind: LineKind | '';
  orderDiscountEligible: boolean | '';
  orderDiscountAllocatedSatang: Satang | '';
  shippingEligible: boolean | '';
}

/** The kind of a savings row (docs/25-savings-design.md 25.3.2). M1 writes goal, deposit and withdraw; M3 writes link. */
type SavingsKind = 'goal' | 'deposit' | 'withdraw' | 'link' | 'config' | 'opening';
/** How a deposit or withdrawal was made: by hand, by the monthly auto savings, by deleting its goal (returned to cash), with
 * expenses on the withdrawal form (M3, old data only), or for an expense paid from savings (spend, P9-M7). */
type SavingsSource = 'manual' | 'auto' | 'goal_close' | 'expense' | 'spend';

/** Sheet "savings": goals and their passbook rows in one sheet, told apart by kind. Amounts are satang integers. */
interface SavingsRow {
  id: string;
  businessId: string;
  kind: SavingsKind;
  goalId: string;
  /** yyyy-MM-dd in the owner's timezone. */
  date: string;
  /** Always positive; kind tells a deposit from a withdrawal. */
  amountSatang: Satang | '';
  name: string;
  /** '' when the goal has no target amount. */
  targetAmountSatang: Satang | '';
  /** yyyy-MM-dd, or '' when the goal has no due date. */
  dueDate: string;
  autoSharePct: number | '';
  sortOrder: number | '';
  source: SavingsSource | '';
  withdrawId: string;
  transactionId: string;
  note: string;
  settingsJson: string;
  requestId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  status: RowStatus;
}

interface SheetRowMap {
  transactions: TransactionRow;
  businesses: BusinessRow;
  categories: CategoryRow;
  users: UserRow;
  settings: SettingRow;
  receipt_items: ReceiptItemRow;
  receipts: ReceiptRow;
  savings: SavingsRow;
}

/** What appendRow_ and updateRow_ write: some or all of a row's fields; null is written as an empty cell. */
type RowPatch<T> = { [P in keyof T]?: T[P] | null };

/** One transaction's amount, or one receipt line's share of it, by business, type and category (categoryAmounts_). */
interface CategoryAmount {
  businessId: string;
  type: TransactionType;
  categoryId: string;
  amount: number;
}

/** The signed-in user, as requireUser_ returns them. */
interface AppUser {
  email: string;
  displayName: string;
  role: UserRole;
}

/** Sheets read in one batchGet for the dashboard and the list (readDashboardBatch_), keyed in camelCase. Only the sheets asked for are present: readDashboardContext_ leaves out settings. */
interface DashboardContext {
  users: UserRow[];
  businesses: BusinessRow[];
  categories: CategoryRow[];
  receipts: ReceiptRow[];
  transactions: TransactionRow[];
  receiptItems: ReceiptItemRow[];
  settings?: SettingRow[];
  savings?: SavingsRow[];
  /** Set when an authorize function is given; it runs right after the users range is read. */
  user?: AppUser;
}

/** A raw cell from Range.getValues(): date cells are still Date objects. */
type RawCell = CellValue | Date;

interface SheetData {
  sheet: GoogleAppsScript.Spreadsheet.Sheet;
  headers: string[];
  /** Rows below the header row. */
  rows: RawCell[][];
}

/** One chart bucket of a period: a day, a week (key is its first day) or a month (key is yyyy-MM). */
interface PeriodBucket {
  key: string;
  label: string;
  /** Last day of a week bucket. */
  to?: string;
}

/** The dates and chart buckets of a dashboard range (getPeriod_). */
interface Period {
  from: string;
  to: string;
  label: string;
  range: string;
  buckets: PeriodBucket[];
  weekStart: WeekStart;
}

// ---- General settings (the ทั่วไป tab) ----

interface CurrencyFormat {
  symbol: string;
  /** 0 or 2: amounts are stored as integers of 1/100. */
  decimals: number;
  name: string;
  /** The word shown after amounts in the Thai UI. */
  unit: string;
}

interface GeneralSettings {
  weekStart: WeekStart;
  /** An IANA zone name such as Asia/Bangkok. */
  timezone: string;
  /** ISO 4217 code, one of GENERAL_CURRENCIES. */
  currency: string;
  currencyFormat: CurrencyFormat;
}

// ---- Receipts ----

/** One receipt photo as the client sends it. */
interface ReceiptImage {
  mimeType: string;
  base64: string;
}

interface ReceiptSummary {
  itemSubtotalSatang?: SatangInput;
  /** Order-level discount; receiptDiscountSatang is the older name of the same amount. */
  orderDiscountSatang?: SatangInput;
  receiptDiscountSatang?: SatangInput;
  shippingFeeSatang?: SatangInput;
  shippingDiscountSatang?: SatangInput;
  /** 'all_products', 'selected_products', 'none' or 'unknown'. */
  couponScope?: string;
  receiptTaxSatang?: SatangInput;
  /** A TaxMode, or 'unknown' from the AI. */
  receiptTaxMode?: string;
  /** 'products_only', 'all_charges', 'none' or 'unknown'. */
  receiptTaxScope?: string;
  roundingSatang?: SatangInput;
  paymentTotalSatang?: SatangInput;
  /** 'confirmed', 'not_confirmed' or 'unknown'. */
  paymentStatus?: string;
  /** Added by prepareReceiptDetails_ from the payload's shippingAllocation for calculateOrderAllocation_. */
  shippingCategoryByBusiness?: Record<string, string>;
  zeroBasisShippingBusinessId?: string;
}

/** A receipt summary after prepareReceiptDetails_ has checked it: the amounts it relies on are integers. */
interface CheckedReceiptSummary extends ReceiptSummary {
  /** Set on receipts with order discounts or shipping; others carry the amount in receiptDiscountSatang only. */
  orderDiscountSatang?: Satang;
  receiptDiscountSatang: Satang;
  receiptTaxSatang: Satang;
  receiptTaxMode: TaxMode;
  roundingSatang: Satang;
  paymentTotalSatang: Satang;
  shippingFeeSatang: Satang;
  shippingDiscountSatang: Satang;
}

/** One receipt line as the AI returns it and the client sends it back. */
interface ReceiptLineItem {
  lineNo?: number;
  name: string;
  quantity: number | null | '';
  unitPriceSatang: SatangInput;
  baseAmountSatang: SatangInput;
  discountSatang: SatangInput;
  taxSatang: SatangInput;
  /** A TaxMode, or 'unknown' from the AI. */
  taxMode: string;
  businessId: string;
  categoryId: string;
  finalAmountSatang: SatangInput;
  orderDiscountEligible?: boolean;
  shippingEligible?: boolean;
  source?: 'ai' | 'manual';
  lineKind?: LineKind;
}

/** A receipt line after checking (prepareReceiptDetails_), ready for allocation. */
interface CheckedReceiptLine {
  lineNo: number;
  name: string;
  quantity: number | '';
  unitPriceSatang: Satang | '';
  baseAmountSatang: Satang | '';
  discountSatang: Satang | '';
  taxSatang: Satang | '';
  taxMode: TaxMode;
  businessId: string;
  categoryId: string;
  finalAmountSatang: Satang;
  orderDiscountEligible: boolean;
  shippingEligible: boolean;
  source: 'ai' | 'manual';
}

/** A line with its share of the amount paid; these are written to receipt_items. */
interface AllocatedReceiptLine extends Partial<Omit<CheckedReceiptLine, 'lineNo' | 'businessId' | 'categoryId' | 'finalAmountSatang'>> {
  lineNo: number;
  lineKind?: LineKind;
  businessId: string;
  categoryId: string;
  finalAmountSatang: Satang;
  orderDiscountAllocatedSatang?: Satang;
  allocatedAdjustmentSatang: Satang;
  allocatedAmountSatang: Satang;
}

/** Result of calculateReceipt_ (receipts without order-level shipping and coupons). */
interface ReceiptCalculation {
  itemSubtotalSatang: Satang | null;
  calculatedTotalSatang: Satang | null;
  differenceSatang: Satang | null;
  reconciliationStatus: ReconciliationStatus;
}

/** Result of calculateOrderAllocation_ (receipts with order discounts and shipping). */
interface OrderAllocation extends ReceiptCalculation {
  itemSubtotalSatang: Satang;
  orderDiscountSatang: Satang;
  shippingFeeSatang: Satang;
  shippingDiscountSatang: Satang;
  netShippingSatang: Satang;
  calculatedTotalSatang: Satang;
  rows: AllocatedReceiptLine[];
  childTotals: { businessId: string; amountSatang: Satang }[];
}

/** Which category takes each business's share of the shipping fee; stored as receipts.shipping_allocation_json. */
interface ShippingAllocation {
  version: number;
  categoryByBusiness: Record<string, string>;
  zeroBasisBusinessId: string;
}

/** A checked receipt ready to be written (prepareReceiptDetails_). */
interface ReceiptDetail {
  summary: CheckedReceiptSummary;
  calculation: ReceiptCalculation | OrderAllocation;
  items: AllocatedReceiptLine[];
  shippingAllocation?: ShippingAllocation;
}

interface ReceiptOverlapCheck {
  status: 'matched' | 'mismatch' | 'unknown';
  /** 1-based positions in items of lines that may be counted twice or wrongly dropped. */
  suspectedLineNos: number[];
  note: string;
}

/** A saved receipt image, or several saved together (fileId and url joined with ','). setTrashed undoes the save. */
interface SavedReceiptImage {
  file: { setTrashed(trashed: boolean): void; getId?(): string };
  fileId: string;
  url: string;
}

interface SavedReceiptImages extends SavedReceiptImage {
  files: SavedReceiptImage[];
}

/** Where a set of receipt images is saved: 1-3 images in attach order, or the single image of older clients. */
interface ReceiptImagesPayload {
  businessId: string;
  /** yyyy-MM-dd; the images go in the yyyy-MM folder. */
  date: string;
  images?: ReceiptImage[];
  image?: ReceiptImage;
}

/** One receipt image to save. */
interface ReceiptImagePayload {
  businessId: string;
  /** yyyy-MM-dd; the image goes in the yyyy-MM folder. */
  date: string;
  image: ReceiptImage;
}

/** Script Properties RECEIPT_WRITER_URL and RECEIPT_WRITER_SECRET (receiptWriterConfig_). */
interface ReceiptWriterConfig {
  url: string;
  secret: string;
}

/** The reply of the receipt writer deployment (src/ReceiptWriter.ts). */
interface ReceiptWriterReply {
  ok: boolean;
  /** A result kind such as BAD_SIGNATURE or STORAGE_QUOTA; never exception text. */
  error?: string;
  fileId?: string;
  url?: string;
  /** create_many: the files in the order of the request. */
  files?: { fileId: string; url: string }[];
}

/** A request to the receipt writer, parsed from the POST body. Nothing is trusted: doPost checks the time, nonce and signature first. */
interface WriterRequest {
  /** 'create', 'create_many' or 'trash'. */
  action?: string;
  /** Milliseconds since the epoch, as text. */
  ts?: unknown;
  nonce?: string;
  sig?: string;
  businessId?: string;
  /** yyyy-MM-dd */
  date?: string;
  transactionId?: string;
  /** JPEG bytes for create. */
  base64?: unknown;
  /** JPEG bytes for create_many, in attach order. */
  images?: unknown;
  /** For trash. */
  fileId?: string;
}

/** Every writer reply carries only a result kind; exception text, folder ids and the secret never leave doPost. */
interface WriterReply {
  ok: boolean;
  error?: string;
  fileId?: string;
  url?: string;
  /** create_many: the files in the order of the request. */
  files?: { fileId: string; url: string }[];
}

/** The JSON object the receipt prompt asks the AI for (snake_case as in the prompt). Nothing guarantees it: every field is checked. */
interface AiReceiptJson {
  type?: string;
  date?: string | null;
  amount?: number | string | null;
  vendor?: string | null;
  store_names?: unknown;
  /** Set by the server when an answer split per store could not all be added up. */
  partial_stores?: boolean;
  category_id?: string;
  confidence?: number | string;
  receipt_summary?: AiReceiptSummaryJson;
  items?: AiReceiptItemJson[];
  /** Only asked for 2-3 images. */
  overlap_check?: { status?: string; suspected_duplicate_items?: unknown; note?: unknown };
}

interface AiReceiptSummaryJson {
  item_subtotal?: string | number | null;
  order_discount?: string | number | null;
  /** Older name of order_discount. */
  receipt_discount?: string | number | null;
  shipping_fee?: string | number | null;
  shipping_discount?: string | number | null;
  coupon_scope?: string;
  receipt_tax?: string | number | null;
  receipt_tax_mode?: string;
  receipt_tax_scope?: string;
  rounding?: string | number | null;
  payment_total?: string | number | null;
  payment_status?: string;
}

interface AiReceiptItemJson {
  name?: string;
  quantity?: number | string | null;
  unit_price?: string | number | null;
  base_amount?: string | number | null;
  discount?: string | number | null;
  tax?: string | number | null;
  tax_mode?: string;
  business_id?: string;
  category_id?: string;
  final_amount?: string | number | null;
  order_discount_eligible?: unknown;
  shipping_eligible?: unknown;
}

// ---- AI providers ----

interface AiModel {
  id: string;
  label: string;
  /** Seconds (number) or an ISO date (string); '' when the provider does not say. */
  createdAt: number | string;
  /** Effort levels the model accepts; empty when it has no effort setting. */
  efforts: string[];
  thinking: string;
}

interface AiModelPage {
  models: AiModel[];
  /** Cursor of the next page, or '' on the last page. */
  next: string;
}

interface AiHttpRequest {
  url: string;
  options: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions;
}

interface AiInput {
  system: string;
  text: string;
  image?: ReceiptImage;
  images?: ReceiptImage[];
  maxTokens: number;
}

/** The AI settings rows (ai_provider, ai_model, ...) as aiSettingsFromRows_ reads them. */
interface AiConfig {
  provider: string;
  model: string;
  effort: string;
  thinking: string;
  baseUrl: string;
}

interface AiGeneration {
  text: string;
  truncated: boolean;
  stopReason: string;
  model: string;
  usage: object;
  errorType: string;
}

/** Parsed JSON from a provider's HTTP response; its shape is not checked, so every field is read as optional. */
interface AiResponseBody {
  [key: string]: unknown;
  error?: { type?: string; status?: string; code?: string };
}

/** A provider adapter: pure request building and response parsing. */
interface AiProvider {
  id: string;
  label: string;
  headers(key: string): GoogleAppsScript.URL_Fetch.HttpHeaders;
  listRequest(key: string, options: { baseUrl: string }, cursor: string): AiHttpRequest;
  parseList(body: AiResponseBody): AiModelPage;
  buildRequest(key: string, config: AiConfig, input: AiInput): AiHttpRequest;
  parseResponse(body: AiResponseBody): AiGeneration;
}

// ---- AI provider HTTP responses: only the fields the adapters read. Nothing guarantees them, so every field is optional. ----

interface AnthropicModelList extends AiResponseBody {
  data?: (AnthropicModel | null)[];
  has_more?: boolean;
  last_id?: string;
}

interface AnthropicModel {
  id?: string;
  display_name?: string;
  created_at?: string;
  lifecycle?: string;
  capabilities?: {
    image_input?: { supported?: boolean };
    effort?: { supported?: boolean; low?: { supported?: boolean }; medium?: { supported?: boolean }; high?: { supported?: boolean } };
    thinking?: { types?: { adaptive?: { supported?: boolean } } };
  };
}

interface AnthropicMessage extends AiResponseBody {
  content?: ({ type?: string; text?: unknown } | null)[];
  stop_reason?: string;
  model?: string;
  usage?: object;
}

/** The Anthropic Messages API request body. */
interface AnthropicRequestBody {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: string; content: object[] }[];
  thinking?: { type: string };
  output_config?: { effort: string };
}

interface GeminiModelList extends AiResponseBody {
  models?: ({ name?: unknown; displayName?: string; supportedGenerationMethods?: string[] } | null)[];
  nextPageToken?: string;
}

interface GeminiResponse extends AiResponseBody {
  candidates?: { content?: { parts?: ({ thought?: boolean; text?: unknown } | null)[] }; finishReason?: string }[];
  modelVersion?: string;
  usageMetadata?: object;
}

/** A model entry of an OpenAI-compatible list (OpenAI, xAI, OpenRouter, custom). */
interface OpenAiCompatModel {
  id?: unknown;
  name?: string;
  created?: unknown;
  /** xAI */
  input_modalities?: string[];
  /** OpenRouter */
  architecture?: { input_modalities?: string[] };
}

interface OpenAiCompatResponse extends AiResponseBody {
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
  model?: string;
  usage?: object;
}

/** Settings of one OpenAI-compatible provider (aiOpenAiCompatProvider_). */
interface OpenAiCompatSpec {
  id: string;
  label: string;
  baseUrl?: string;
  listPath: string;
  /** The list response field holding the models: data or models. */
  listField: string;
  /** max_completion_tokens or max_tokens. */
  maxTokensField: string;
  /** Sends response_format json_object. */
  jsonMode: boolean;
  /** Input modalities of a listed model; without it every listed model counts as reading images. */
  imageInput?: (model: OpenAiCompatModel) => string[] | undefined;
  excludedNameParts?: string[];
}

/** An adapter that leaves out list entries whose name contains one of these parts. */
interface AiProviderWithExclusions extends AiProvider {
  excludedNameParts: string[];
}

interface OpenAiCompatProvider extends AiProviderWithExclusions {
  baseUrl: string;
}
