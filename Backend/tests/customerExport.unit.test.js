const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { buildWorkbook } = require("../src/helpers/customerExport.helper");

const customers = [
  { name: "Ali", username: "ali_x", normalizedPhone: "07701111111", governorate: "بغداد", city: "الكرخ", netUnits: 5, totalOrders: 3, completedOrders: 2, loyaltyLabel: "عميل مميز", lastPurchaseAt: "2026-01-15T00:00:00.000Z", merchandiseAmount: 500 },
  { name: "Sara", username: "sara_y", normalizedPhone: "07702222222", governorate: "البصرة", city: "المعقل", netUnits: 1, totalOrders: 1, completedOrders: 1, loyaltyLabel: "عميل جديد", lastPurchaseAt: null, merchandiseAmount: 100 },
];

const readSheet = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook.getWorksheet("العملاء");
};

test("buildWorkbook", async (t) => {
  await t.test("includes the financial column with correct values when canViewFinancials is true", async () => {
    const buffer = await buildWorkbook(customers, true);
    const sheet = await readSheet(buffer);
    const headers = sheet.getRow(1).values.filter(Boolean);
    assert.ok(headers.includes("إجمالي المشتريات"));
    const firstDataRow = sheet.getRow(2).values;
    assert.ok(firstDataRow.includes(500));
  });

  await t.test("omits the financial column entirely when canViewFinancials is false", async () => {
    const buffer = await buildWorkbook(customers, false);
    const sheet = await readSheet(buffer);
    const headers = sheet.getRow(1).values.filter(Boolean);
    assert.equal(headers.includes("إجمالي المشتريات"), false);
    // Confirm no row contains the raw amount at all, not just under that header.
    const allValues = [];
    sheet.eachRow((row) => allValues.push(...row.values.filter((v) => v !== undefined)));
    assert.equal(allValues.includes(500), false);
    assert.equal(allValues.includes(100), false);
  });

  await t.test("sets the sheet to right-to-left for Arabic content", async () => {
    const buffer = await buildWorkbook(customers, true);
    const sheet = await readSheet(buffer);
    assert.equal(sheet.views[0].rightToLeft, true);
  });
});
