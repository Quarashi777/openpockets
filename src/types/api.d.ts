// The google.script.run boundary: what the client (src/ui/*.html, through apiRequest in app.html) may call, with the
// argument and result types. Declarations only. The server functions are checked against these signatures in
// api-check.d.ts, and tests/server-api-contract.test.ts checks that the HTML calls exactly the functions in ClientApi.
// Values cross google.script.run as JSON: a Date or a non-finite number anywhere in a result makes the client get null.

interface ApiError {
  /** e.g. VALIDATION_ERROR, UNAUTHORIZED, CONFLICT, NOT_FOUND, DATA_READ_FAILED, AI_*, RECEIPT_*, INTERNAL_ERROR. */
  code: string;
  /** Thai text for the user. */
  message: string;
}

/** Every client-callable function returns this (apiCall_); errors never reach google.script.run's failure handler. */
type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };
/** The two branches of ApiResponse, for code that has already checked ok (or a test that knows the outcome). */
type ApiSuccess<T> = Extract<ApiResponse<T>, { ok: true }>;
type ApiFailure = Extract<ApiResponse<unknown>, { ok: false }>;

/** An Error carrying an ApiError code (appError_). */
interface AppError extends Error {
  code: string;
}

interface MoneySummary {
  income: number;
  expense: number;
  net: number;
}

// ---- Bootstrap ----

interface Bootstrap {
  user: AppUser;
  /** Active businesses (บัญชี) by sortOrder. */
  businesses: { id: string; nameTh: string; nameEn: string; sortOrder: number }[];
  /** Active categories. */
  categories: { id: string; businessId: string; type: TransactionType; nameTh: string; nameEn: string; keywords: string; sortOrder: number }[];
  /** Every settings row, keyed in camelCase. */
  settings: Record<string, CellValue>;
  general: GeneralSettings;
  /** Ids of every business, active or archived, in sortOrder. */
  businessOrder: string[];
  /** The app-wide UI language (settings.language): 'en', 'th' or 'ja'. */
  language: string;
  /** The first home data, read in the same batchGet when getBootstrap is asked for it; absent when it could not be built, and the client then calls getDashboard. */
  dashboard?: { params: DashboardParams; data: Dashboard };
}

/** Asks getBootstrap for the first home data too, for the period the client will show. */
interface BootstrapParams {
  dashboard?: DashboardParams;
}

// ---- Dashboard and lists ----

interface DashboardParams {
  range: 'day' | 'week' | 'month';
  /** yyyy-MM-dd inside the period to show. */
  anchorDate: string;
  /** A business id, or 'ALL'. */
  businessId: string;
}

interface Dashboard {
  period: { from: string; to: string; label: string; range: string };
  summary: MoneySummary;
  series: { label: string; income: number; expense: number }[];
  byCategory: { categoryId: string; businessId: string; businessNameTh: string; businessNameEn?: string; nameTh: string; nameEn?: string; amount: number; ratio: number }[];
  recent: ClientTransaction[];
  /** Up to today, whatever the period (docs/25 25.6.1, K8). */
  balances: SavingsBalances;
  /** Deposits less withdrawals dated inside the period. */
  periodSavingsSatang: Satang;
}

interface SavingsBalances {
  /** Opening cash + income - expense - deposits + withdrawals. */
  cashSatang: Satang;
  savingsSatang: Satang;
  totalAssetsSatang: Satang;
}

/** A transaction as lists show it (transactionForClient_). */
interface ClientTransaction {
  id: string;
  businessId: string;
  businessNameTh: string;
  businessNameEn?: string;
  type: TransactionType;
  date: string;
  amount: number;
  categoryId: string;
  categoryNameTh: string;
  categoryNameEn?: string;
  /** Product names from the receipt lines, joined with ', '. */
  productName: string;
  vendor: string;
  note: string;
  paymentMethod: PaymentMethod | '';
  installmentMonths: number;
  receiptTaxSatang: Satang;
  inputMethod: InputMethod;
  receiptUrl: string;
  /** For a later installment row: the first row's receipt URLs. */
  installmentReceiptUrl: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  aiConfidence: number | '';
}

interface ListTransactionsParams {
  from: string;
  to: string;
  /** A business id, or 'ALL'. */
  businessId: string;
  type?: TransactionType | '';
  categoryId?: string;
  offset?: number;
  limit?: number;
}

interface TransactionList {
  items: ClientTransaction[];
  total: number;
  summary: MoneySummary;
}

interface TransactionDetail {
  transaction: TransactionRow;
  receipt: ReceiptRow | null;
  /** Every active transaction of the receipt (one per business), or the transaction itself. */
  transactions: TransactionRow[];
  items: ReceiptItemRow[];
}

interface ProfitLossParams {
  /** yyyy-MM. */
  month: string;
  /** A business id, or 'ALL'. */
  businessId: string;
}

interface ProfitLossRow {
  categoryId: string;
  /** '' (with categoryId '' and empty names) is the uncategorized row: amounts outside the master, one per column (#96). */
  businessId: string;
  nameTh: string;
  nameEn?: string;
  /** One amount per column. */
  amounts: number[];
  ratios: number[];
}

interface PaymentBreakdownRow {
  /** '' collects blank and unknown methods. */
  method: PaymentMethod | '';
  income: number;
  expense: number;
  net: number;
  count: number;
  expenseRatio: number;
}

interface ProfitLoss {
  period: { month: string; label: string };
  columns: { businessId: string; nameTh: string; nameEn?: string }[];
  income: ProfitLossRow[];
  expense: ProfitLossRow[];
  totals: { income: number[]; expense: number[]; net: number[] };
  /** By column, in the month: savings in, savings out, and net - in + out. */
  savings: { deposit: number[]; withdraw: number[]; afterSavings: number[] };
  byPayment: PaymentBreakdownRow[];
}

// ---- Transactions and receipts ----

/** createTransaction's payload; also the shape updateTransaction merges a patch into. */
interface TransactionPayload {
  /** A UUID made by the client; a retried request with the same id does not save twice. */
  requestId: string;
  businessId: string;
  type: TransactionType;
  date: string;
  /** Up to two decimals (none for zero-decimal currencies), as a number or its text. */
  amount: number | string;
  categoryId: string;
  vendor?: string;
  note?: string;
  paymentMethod?: PaymentMethod | '';
  inputMethod: InputMethod;
  /** 1-3 images in attach order; image is the single image of older clients. */
  images?: ReceiptImage[];
  image?: ReceiptImage;
  aiConfidence?: number | '';
  aiModel?: string;
  receiptSummary?: ReceiptSummary;
  items?: ReceiptLineItem[];
  shippingAllocation?: { categoryByBusiness?: Record<string, string>; zeroBasisBusinessId?: string };
  /** The user confirmed saving although the receipt total does not match. */
  confirmMismatch?: boolean;
  /** 2-36 to split a card expense into monthly installments. */
  installmentMonths?: number | '' | null;
  /** ใช้เงินออม: the goal this expense of one business was paid from (docs/25 25.5). In an edit, '' clears it and leaving it out keeps the links. */
  savingsGoalId?: string;
}

/** An edit of a saved receipt's images: keep lists ids already on the receipt in display order; add holds new images after them. */
interface ReceiptImagesEdit {
  keep: string[];
  add: ReceiptImage[];
}

interface TransactionPatch extends Partial<Omit<TransactionPayload, 'requestId' | 'inputMethod'>> {
  /** updatedAt of the version being edited; a newer saved version makes the update fail with CONFLICT. */
  expectedUpdatedAt: string;
  receiptImages?: ReceiptImagesEdit;
}

interface SavedTransaction {
  /** The first transaction's id. */
  id: string;
  receiptId?: string;
  /** Every transaction written for the receipt (one per business). */
  transactionIds?: string[];
  updatedAt?: string;
}

/** A saved receipt: its transactions, one per business. */
interface SavedReceipt extends SavedTransaction {
  receiptId: string;
  transactionIds: string[];
}

/** The receipt photo (base64 and mimeType, JPEG only) and the business it is analyzed for. */
interface AnalyzeReceiptPayload extends Partial<ReceiptImage> {
  businessId: string;
  /** 1-3 images; older clients send one image as base64 and mimeType on the payload itself. */
  images?: ReceiptImage[];
}

/** analyzeReceipt's result: the fields the form is filled in with. */
interface ReceiptAnalysis {
  type: TransactionType;
  /** yyyy-MM-dd, or null when unreadable or in the future. */
  date: string | null;
  amount: number;
  vendor: string;
  categoryId: string;
  confidence: number;
  receiptSummary?: ReceiptSummary;
  items?: ReceiptLineItem[];
  /** Only for 2-3 images: whether overlapping lines were merged without counting one twice. */
  overlapCheck?: ReceiptOverlapCheck;
  /** The answer came split per store and only some stores could be read. */
  partialStores?: boolean;
  /** provider:model, recorded with the saved transaction. */
  model?: string;
}

interface ReceiptImageParams {
  transactionId: string;
  /** 0-based position in the transaction's images. */
  index: number;
}

// ---- Settings ----

interface IdPayload {
  id: string;
}

interface CreateBusinessPayload {
  nameTh: string;
  nameEn: string;
}

interface CreateCategoryPayload {
  businessId: string;
  type: TransactionType;
  nameTh: string;
  nameEn: string;
  keywords?: string;
}

interface UpdateCategoryPayload {
  id: string;
  patch: { nameTh?: string; nameEn?: string; keywords?: string; sortOrder?: number };
}

interface CreateUserPayload {
  email: string;
  displayName: string;
  role: UserRole;
}

interface UpdateUserPayload {
  email: string;
  patch: { role?: UserRole; active?: boolean };
}

/** The welcome screen's choices for Start. */
interface HouseholdSummary {
  id: string;
  ownerEmail: string;
  createdAt: string;
  mine: boolean;
  current: boolean;
}

interface WelcomeData {
  currencies: { code: string; symbol: string; name: string }[];
  email: string;
  households: HouseholdSummary[];
}

interface MyAccount {
  email: string;
  households: HouseholdSummary[];
  ai: { provider: string; label: string; registered: boolean; last4: string } | null;
}

interface UserSaved {
  email: string;
  shared?: boolean;
  appUrl?: string;
  unshareHint?: boolean;
}

interface StartPayload {
  currency: string;
  language: string;
}

interface GeneralSettingsPayload {
  weekStart: WeekStart;
  timezone: string;
  currency: string;
  /** 'en', 'th' or 'ja'; left out, the language is not changed. */
  language?: string;
}

interface ListAiModelsPayload {
  provider: string;
  /** Skip the cached list. */
  refresh?: boolean;
}

interface RegisterAiKeyPayload {
  key: string;
  /** Used only when the prefix of the key names no provider; 'custom' always wins. */
  provider?: string;
  /** For the custom provider: an https URL that is not a local or private host. */
  baseUrl?: string;
}

interface AiProviderSummary {
  id: string;
  label: string;
  registered: boolean;
  /** Last four characters of the stored key, or ''. The key itself never leaves the server. */
  last4: string;
}

interface AdminData {
  businesses: { id: string; nameTh: string; nameEn: string; active: boolean; sortOrder: number; openingCashSatang: Satang }[];
  categories: CategoryRow[];
  users: UserRow[];
  aiProviders: AiProviderSummary[];
  generalSettings: GeneralSettings;
  currencyOptions: { code: string; symbol: string; name: string }[];
  /** The currency cannot change once any transaction exists. */
  currencyLocked: boolean;
  aiSettings: { provider: string; model: string; effort: string; baseUrl: string };
}

interface AiKeyRegistration extends AiProviderSummary {
  /** The provider came from the key's prefix rather than the manual choice. */
  detected: boolean;
  baseUrl: string;
}

interface AiConnectionTest {
  provider: string;
  model: string;
  effort: string;
  usage: object;
  stopReason: string;
}

// ---- Editor-only tools ----

interface DuplicateReceiptItemsReport {
  sameLineCount: number;
  sameLine: { receiptId: string; lineNo: number; itemIds: string[] }[];
  unlinkedCount: number;
  unlinked: { transactionId: string; receiptId: string; itemIds: string[] }[];
}

/** An AI provider, model and effort level (updateAiSettings, compareReceiptModels). */
interface ReceiptModelTarget {
  provider: string;
  model: string;
  effort: string;
}

interface ReceiptModelComparisonRequest {
  /** Drive file id of a stored receipt image. */
  fileId: string;
  businessId: string;
  /** 1-6 provider/model pairs. */
  targets: ReceiptModelTarget[];
}

interface ReceiptModelComparison extends ReceiptModelTarget {
  ok?: boolean;
  error?: string;
  vendor?: string;
  date?: string | null;
  amount?: number;
  categoryId?: string;
  confidence?: number;
  items?: { name: string; quantity: number | null | ''; finalAmountSatang: SatangInput; categoryId: string }[];
  seconds?: number;
}

// ---- Savings (docs/25-savings-design.md) ----

interface SavingsParams {
  /** A business id, or 'ALL' for every active business. */
  businessId: string;
}

interface CreateSavingsGoalPayload {
  businessId: string;
  name: string;
  targetAmountSatang?: Satang | null;
  /** yyyy-MM-dd */
  dueDate?: string | null;
  requestId: string;
}

interface DeleteSavingsGoalPayload {
  id: string;
  expectedUpdatedAt: string;
}

interface CreateSavingsEntryPayload {
  kind: 'deposit' | 'withdraw';
  goalId: string;
  amountSatang: Satang;
  /** yyyy-MM-dd */
  date: string;
  note?: string;
  requestId: string;
}

/** P9-M6: amount, date and reason of a deposit or withdrawal (docs/25 25.13.7). Kind and goal never change. */
interface UpdateSavingsEntryPayload {
  id: string;
  expectedUpdatedAt: string;
  amountSatang: Satang;
  /** yyyy-MM-dd, today or before */
  date: string;
  note?: string;
}

interface DeleteSavingsEntryPayload {
  id: string;
  expectedUpdatedAt: string;
}

interface SavingsGoalSummary {
  id: string;
  businessId: string;
  name: string;
  targetAmountSatang: Satang | null;
  dueDate: string;
  sortOrder: number;
  balanceSatang: Satang;
  /** Months to the due date counting this month, or null without a due date or once it has passed. */
  monthsLeft: number | null;
  /** What is still needed divided by monthsLeft, rounded up; null without a target, a due date, or once it has passed. */
  monthlyNeededSatang: Satang | null;
  overdue: boolean;
  updatedAt: string;
}

interface SavingsEntry {
  id: string;
  goalId: string;
  kind: 'deposit' | 'withdraw';
  date: string;
  amountSatang: Satang;
  note: string;
  source: SavingsSource | '';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Whether this user may edit and delete the row (docs/25 25.13.5). */
  canEdit: boolean;
  /** The goal's balance after this row. */
  balanceAfterSatang: Satang;
  /** Spend withdrawals (P9-M7) whose expense is still there: that expense and its shop (else its category). */
  transactionId?: string;
  vendor?: string;
  /** The same with the category's English name, for the en and ja screens. */
  vendorEn?: string;
}

interface SavingsUsageParams {
  /** The expense being edited: its own withdrawal counts as available and its goal is returned. */
  transactionId?: string;
}

interface SavingsUsage {
  /** Active goals of active businesses, in screen order, with their balance (the edited expense's withdrawal added back). */
  goals: { id: string; businessId: string; name: string; availableSatang: Satang }[];
  /** The goal the edited expense withdrew from, or ''. */
  selectedGoalId: string;
}

interface SavingsData {
  /** false while the data spreadsheet has no savings sheet yet (runEnsureSchema adds it). */
  schemaReady: boolean;
  canManageGoals: boolean;
  goals: SavingsGoalSummary[];
  /** Every passbook row of the listed goals, newest first. */
  entries: SavingsEntry[];
  totalSatang: Satang;
  cashSatang: Satang;
  totalAssetsSatang: Satang;
}

interface SetOpeningCashPayload {
  businessId: string;
  /** null or 0 clears it. */
  amountSatang: Satang | null;
}

// ---- The function lists ----

/** Functions src/ui/*.html calls with apiRequest(name, args) (google.script.run). */
interface ClientApi {
  getBootstrap: (params?: BootstrapParams) => ApiResponse<Bootstrap>;
  getDashboard: (params: DashboardParams) => ApiResponse<Dashboard>;
  listTransactions: (params: ListTransactionsParams) => ApiResponse<TransactionList>;
  getTransactionDetail: (id: string) => ApiResponse<TransactionDetail>;
  createTransaction: (payload: TransactionPayload) => ApiResponse<SavedTransaction>;
  updateTransaction: (id: string, patch: TransactionPatch) => ApiResponse<SavedTransaction>;
  deleteTransaction: (id: string, expectedUpdatedAt: string) => ApiResponse<{ id: string }>;
  analyzeReceipt: (payload: AnalyzeReceiptPayload) => ApiResponse<ReceiptAnalysis>;
  getReceiptImage: (params: ReceiptImageParams) => ApiResponse<ReceiptImage>;
  getProfitLoss: (params: ProfitLossParams) => ApiResponse<ProfitLoss>;
  getAdminData: () => ApiResponse<AdminData>;
  createBusiness: (payload: CreateBusinessPayload) => ApiResponse<{ id: string }>;
  archiveBusiness: (payload: IdPayload) => ApiResponse<{ id: string }>;
  createCategory: (payload: CreateCategoryPayload) => ApiResponse<{ id: string }>;
  updateCategory: (payload: UpdateCategoryPayload) => ApiResponse<{ id: string }>;
  archiveCategory: (payload: IdPayload) => ApiResponse<{ id: string }>;
  createUser: (payload: CreateUserPayload) => ApiResponse<UserSaved>;
  updateUser: (payload: UpdateUserPayload) => ApiResponse<UserSaved>;
  updateGeneralSettings: (payload: GeneralSettingsPayload) => ApiResponse<GeneralSettings>;
  startOpenPockets: (payload: StartPayload) => ApiResponse<{ created: boolean }>;
  getWelcome: () => ApiResponse<WelcomeData>;
  joinHousehold: (payload: IdPayload) => ApiResponse<{ id: string }>;
  getMyAccount: () => ApiResponse<MyAccount>;
  registerMyAiKey: (payload: { key: string }) => ApiResponse<AiKeyRegistration>;
  listAiModels: (payload: ListAiModelsPayload) => ApiResponse<{ models: AiModel[] }>;
  registerAiKey: (payload: RegisterAiKeyPayload) => ApiResponse<AiKeyRegistration>;
  updateAiSettings: (payload: ReceiptModelTarget) => ApiResponse<AiConnectionTest>;
  getSavings: (params: SavingsParams) => ApiResponse<SavingsData>;
  createSavingsGoal: (payload: CreateSavingsGoalPayload) => ApiResponse<{ id: string }>;
  deleteSavingsGoal: (payload: DeleteSavingsGoalPayload) => ApiResponse<{ id: string }>;
  createSavingsEntry: (payload: CreateSavingsEntryPayload) => ApiResponse<{ id: string }>;
  getSavingsUsage: (params: SavingsUsageParams) => ApiResponse<SavingsUsage>;
  updateSavingsEntry: (payload: UpdateSavingsEntryPayload) => ApiResponse<{ id: string }>;
  deleteSavingsEntry: (payload: DeleteSavingsEntryPayload) => ApiResponse<{ id: string }>;
  setOpeningCash: (payload: SetOpeningCashPayload) => ApiResponse<{ businessId: string }>;
}

/** Public functions the client does not call: the web app entry and owner tools run from the Apps Script editor. */
interface EditorApi {
  doGet: () => GoogleAppsScript.HTML.HtmlOutput;
  runEnsureSchema: () => ApiResponse<Record<string, never>>;
  findDuplicateReceiptItems: () => ApiResponse<DuplicateReceiptItemsReport>;
  /** Without targets in the payload, the AI_COMPARE_CONFIG script property is read. */
  compareReceiptModels: (payload?: ReceiptModelComparisonRequest) => ApiResponse<{ fileId: string; businessId: string; results: ReceiptModelComparison[] }>;
}

type ServerApi = ClientApi & EditorApi;
