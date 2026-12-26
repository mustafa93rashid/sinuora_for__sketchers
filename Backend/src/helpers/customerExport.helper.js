const ExcelJS = require("exceljs");

// ==================== Customer Excel Export ====================
// Builds a .xlsx buffer from already-filtered, already-redacted customer
// rows (customerHelper.redactCustomerFinancials runs before this is
// called) - the financial column is omitted from the sheet ENTIRELY for a
// caller without canViewFinancials, not just blanked, matching the same
// redact-not-deny rule used everywhere else in Phase 2.

const BASE_COLUMNS = [
  { header: "الاسم", key: "name", width: 24 },
  { header: "اسم المستخدم", key: "username", width: 20 },
  { header: "رقم الهاتف", key: "normalizedPhone", width: 16 },
  { header: "المحافظة", key: "governorate", width: 14 },
  { header: "المدينة", key: "city", width: 14 },
  { header: "الوحدات المشتراة", key: "netUnits", width: 16 },
  { header: "إجمالي الطلبات", key: "totalOrders", width: 14 },
  { header: "الطلبات المكتملة", key: "completedOrders", width: 16 },
  { header: "تصنيف الولاء", key: "loyaltyLabel", width: 16 },
  { header: "آخر عملية شراء", key: "lastPurchaseAt", width: 18 },
];

const FINANCIAL_COLUMNS = [
  { header: "إجمالي المشتريات", key: "merchandiseAmount", width: 18 },
];

const buildWorkbook = async (customers, canViewFinancials) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("العملاء");

  sheet.columns = canViewFinancials ? [...BASE_COLUMNS, ...FINANCIAL_COLUMNS] : BASE_COLUMNS;
  sheet.views = [{ rightToLeft: true }];

  for (const customer of customers) {
    sheet.addRow({
      ...customer,
      lastPurchaseAt: customer.lastPurchaseAt ? new Date(customer.lastPurchaseAt).toISOString().slice(0, 10) : "",
    });
  }

  return workbook.xlsx.writeBuffer();
};

module.exports = { buildWorkbook };
