import type { AppServer } from './apps-script-env.ts';

// A fictional second business with its categories. The seed only creates one business, so tests that need two add this one.
const WORKSHOP: BusinessRow = { id: 'workshop', nameTh: 'งานฝีมือ', nameEn: 'Workshop', active: true, sortOrder: 2, driveFolderId: '', createdAt: '2026-09-10T12:00:00+07:00' };

const WORKSHOP_CATEGORIES: CategoryRow[] = ([
  ['ws_materials', 'expense', 'ค่าวัตถุดิบ', 'Raw materials', 'materials, supplies', 1],
  ['ws_electricity', 'expense', 'ค่าไฟ', 'Electricity', 'electricity, PEA', 2],
  ['ws_equipment', 'expense', 'อุปกรณ์และวัสดุสิ้นเปลือง', 'Equipment & consumables', 'tool, hose, filter', 3],
  ['ws_packaging', 'expense', 'ค่าบรรจุภัณฑ์และขนส่ง', 'Packaging & shipping', 'plastic bag, box, kerry, flash, j&t', 4],
  ['ws_supplies', 'expense', 'ค่าวัสดุเสริม', 'Extra supplies', 'supplies', 5],
  ['ws_labor', 'expense', 'ค่าแรง', 'Labor', 'wage, worker', 6],
  ['ws_marketing', 'expense', 'ค่าการตลาดและโฆษณา', 'Marketing & ads', 'tiktok ads, facebook ads, shopee ads', 7],
  ['ws_other', 'expense', 'อื่นๆ', 'Other', '', 8],
  ['ws_sales', 'income', 'ขายสินค้า', 'Sales', '', 1],
  ['ws_materials_sales', 'income', 'ขายวัตถุดิบ', 'Materials sales', '', 2],
  ['ws_commission', 'income', 'ค่าคอมมิชชั่น', 'Commission', '', 3],
  ['ws_income_other', 'income', 'อื่นๆ', 'Other', '', 4]
] as [string, TransactionType, string, string, string, number][]).map(([id, type, nameTh, nameEn, keywords, sortOrder]) => ({ id, businessId: WORKSHOP.id, type, nameTh, nameEn, keywords, sortOrder, active: true }));

// `context` is a loaded Apps Script context that already ran initializeSheets_().
function addWorkshop(context: Pick<AppServer, 'appendRow_'>): void {
  context.appendRow_('businesses', WORKSHOP);
  WORKSHOP_CATEGORIES.forEach((category) => context.appendRow_('categories', category));
}

export { addWorkshop, WORKSHOP, WORKSHOP_CATEGORIES };
