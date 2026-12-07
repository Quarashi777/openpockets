// Shapes of the browser state in src/client/*.ts. Declarations only: nothing here reaches dist/. The data that crosses
// google.script.run is typed in src/types/api.d.ts.

/** The screen state (appState in app.ts). */
interface ClientAppState {
  businessId: string;
  range: 'day' | 'week' | 'month';
  anchorDate: string;
  profitMonth: string;
  profitView: string;
  screen: string;
  loading: boolean;
  error: string | null;
  profitData?: ProfitLoss;
  adminData?: AdminData;
}

/** The values of the transaction form (currentForm in app.ts) and what validateTransactionForm reads of them. */
interface TransactionFormValues {
  type: string;
  businessId: string;
  date: string;
  amount: string | number;
  categoryId: string;
  vendor?: string;
  note?: string;
  paymentMethod?: string;
  requirePayment?: boolean;
  installment?: string;
  installmentMonths?: string;
  installmentLocked?: boolean;
}

/** Field name to Thai error text. */
type FormErrors = Record<string, string>;

/** An image of the receipt being edited: new ones carry base64, saved ones fileId/url and where to load them from. */
interface ReceiptImageEntry {
  base64?: string;
  mimeType?: string;
  previewUrl?: string;
  fileId?: string;
  url?: string;
  source?: ReceiptImageParams;
}

/** A receipt line on the confirmation screen. Amounts hold what was typed until saving (a number, '' or null), so
 * code that does arithmetic on them checks them first. */
interface ReceiptDetailItem {
  businessId: string;
  categoryId: string;
  name?: string;
  lineNo?: number;
  [field: string]: unknown;
}

/** The confirmation screen of an analysed or saved receipt (createReceiptDetailState in receipt.ts). */
interface ReceiptDetailState {
  receiptSummary: ReceiptSummary & { [field: string]: unknown };
  items: ReceiptDetailItem[];
  shippingAllocation: { version: number; categoryByBusiness: Record<string, string>; zeroBasisBusinessId: string };
  legacyContract?: boolean;
  confirmMismatch?: boolean;
  zeroBasisAuto?: boolean;
  [field: string]: unknown;
}

/** The images and analysis of the receipt on the form (receiptImageState in receipt.ts). */
interface ReceiptImageState extends ReceiptImageEntry {
  images?: ReceiptImageEntry[];
  analysis?: Partial<ReceiptAnalysis> | null;
  analysisStatus?: string;
  detailState?: ReceiptDetailState | null;
  detailEditVersion?: number;
  existingReceiptId?: string | null;
  imagesChanged?: boolean;
  dateFromReceipt?: string | null;
  /** The form values when the analysis was applied, to tell whether the user has changed them since. */
  formAtAnalysis?: string;
  [field: string]: unknown;
}

/** One image in the full-screen viewer. */
interface ReceiptViewerImage {
  url?: string;
  previewUrl?: string;
  source?: ReceiptImageParams;
}

/** The receipt summary calculateReceiptDetailState reads. It checks the amounts are safe integers before using them. */
interface ReceiptSummaryForCalculation {
  paymentTotalSatang: number;
  orderDiscountSatang: number;
  shippingFeeSatang: number;
  shippingDiscountSatang: number;
  receiptTaxSatang: number;
  roundingSatang: number;
  receiptTaxMode?: string;
  [field: string]: unknown;
}

/** What applyReceiptConfirmationDefaults_ and validateReceiptDetailState check the receipt lines against. */
interface ReceiptConfirmationOptions {
  selectedBusinessId?: string;
  selectedCategoryId?: string;
  enforceSelectedBusiness?: boolean;
  type?: string;
  categories?: Partial<CategoryRow>[];
}

/** How receiptField_ draws one input of the confirmation screen. */
interface ReceiptFieldOptions {
  type?: string;
  options?: { value: string; label: string }[];
  [option: string]: unknown;
}

/** A time zone offered in the general settings (TIMEZONE_CHOICES in settings.ts). */
interface TimezoneChoice {
  zone: string;
  [field: string]: unknown;
}

/** google.script.run: handlers are chained, then a ClientApi function is called; its result goes to the success handler. */
type GoogleScriptRun = {
  withSuccessHandler(handler: (value: unknown) => void): GoogleScriptRun;
  withFailureHandler(handler: (error: unknown) => void): GoogleScriptRun;
} & { [K in keyof ClientApi]: (...args: Parameters<ClientApi[K]>) => void };
declare var google: { script: { run: GoogleScriptRun } };

/** A UI dictionary (I18N_EN, I18N_TH, I18N_JA in src/client/i18n-*.ts): flat key to text, {name} marks a parameter. */
type I18nDictionary = Record<string, string>;

/** One text or attribute change of applyI18n, with the value it replaced so a failed pass can be undone. */
interface I18nChange {
  element: Element;
  /** The attribute to set; without it the element's text is set. */
  name?: string;
  value: string;
  old?: string | null;
}
