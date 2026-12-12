const APP_TIMEZONE = 'Asia/Bangkok';
const SHEET_SCHEMAS: Record<SheetName, string[]> = {
  transactions: ['id', 'business_id', 'type', 'date', 'amount', 'category_id', 'vendor', 'note', 'payment_method', 'input_method', 'receipt_file_id', 'receipt_url', 'created_by', 'created_at', 'updated_at', 'ai_confidence', 'ai_model', 'status', 'request_id', 'commit_state', 'has_line_items', 'item_subtotal_satang', 'receipt_discount_satang', 'receipt_tax_satang', 'receipt_tax_mode', 'rounding_satang', 'calculated_total_satang', 'payment_total_satang', 'difference_satang', 'reconciliation_status', 'receipt_id', 'installment_months'],
  businesses: ['id', 'name_th', 'name_en', 'active', 'sort_order', 'drive_folder_id', 'created_at'],
  categories: ['id', 'business_id', 'type', 'name_th', 'name_en', 'keywords', 'sort_order', 'active'],
  users: ['email', 'display_name', 'role', 'active', 'created_at'],
  settings: ['key', 'value'],
  receipt_items: ['id', 'transaction_id', 'line_no', 'name', 'quantity', 'unit_price_satang', 'base_amount_satang', 'discount_satang', 'tax_satang', 'tax_mode', 'category_id', 'final_amount_satang', 'allocated_adjustment_satang', 'allocated_amount_satang', 'source', 'status', 'created_at', 'updated_at', 'receipt_id', 'business_id', 'line_kind', 'order_discount_eligible', 'order_discount_allocated_satang', 'shipping_eligible'],
  receipts: ['id', 'request_id', 'date', 'vendor', 'payment_method', 'receipt_file_id', 'receipt_url', 'item_subtotal_satang', 'receipt_discount_satang', 'receipt_tax_satang', 'receipt_tax_mode', 'rounding_satang', 'calculated_total_satang', 'payment_total_satang', 'difference_satang', 'reconciliation_status', 'created_by', 'created_at', 'updated_at', 'status', 'commit_state', 'shipping_fee_satang', 'shipping_discount_satang', 'coupon_scope', 'payment_status', 'receipt_tax_scope', 'shipping_allocation_json'],
  savings: ['id', 'business_id', 'kind', 'goal_id', 'date', 'amount_satang', 'name', 'target_amount_satang', 'due_date', 'auto_share_pct', 'sort_order', 'source', 'withdraw_id', 'transaction_id', 'note', 'settings_json', 'request_id', 'created_by', 'created_at', 'updated_at', 'status']
};

const INITIAL_BUSINESSES = [
  ['household', 'ครัวเรือน', 'Household', true, 1, '']
];

const INITIAL_CATEGORIES = [
  ['hh_food', 'household', 'expense', 'อาหารและเครื่องดื่ม', 'Food & drink', '7-eleven, lotus, big c, makro, restaurant, market', 1, true],
  ['hh_household', 'household', 'expense', 'ของใช้ในบ้าน', 'Household goods', 'detergent, tissue, cleaning, kitchenware', 2, true],
  ['hh_utilities', 'household', 'expense', 'ค่าน้ำค่าไฟ', 'Utilities', 'electricity, water, PEA, MEA', 3, true],
  ['hh_transport', 'household', 'expense', 'ค่าเดินทางและน้ำมัน', 'Transport & fuel', 'ptt, bangchak, shell, gas, taxi, grab', 4, true],
  ['hh_telecom', 'household', 'expense', 'ค่าโทรศัพท์และอินเทอร์เน็ต', 'Phone & internet', 'ais, true, dtac, 3bb', 5, true],
  ['hh_medical', 'household', 'expense', 'ค่ารักษาพยาบาล', 'Medical', 'pharmacy, hospital, clinic', 6, true],
  ['hh_education', 'household', 'expense', 'ค่าการศึกษา', 'Education', 'school, tuition, books', 7, true],
  ['hh_other', 'household', 'expense', 'อื่นๆ', 'Other', '', 8, true],
  ['hh_salary', 'household', 'income', 'เงินเดือน', 'Salary', '', 1, true],
  ['hh_side_income', 'household', 'income', 'รายได้เสริม', 'Side income', '', 2, true],
  ['hh_income_other', 'household', 'income', 'อื่นๆ', 'Other', '', 3, true]
];

// The data spreadsheet of the split layout (setupOpenPockets for a new install, copyToDataSpreadsheet for an existing one).
const DATA_SPREADSHEET_NAME_ = 'OpenPockets data';

const INITIAL_SETTINGS = [
  ['currency', 'THB'],
  ['timezone', APP_TIMEZONE],
  ['drive_root_folder_id', ''],
  ['ai_provider', 'anthropic'],
  ['ai_model', 'claude-sonnet-5'],
  ['ai_effort', 'low'],
  ['ai_thinking', 'adaptive'],
  ['week_start', 'monday']
];
