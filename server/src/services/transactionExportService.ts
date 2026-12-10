import { Buffer } from "node:buffer";
import ExcelJS from "exceljs";

import { readForExport } from "../repositories/transactionsRepository.js";
import type { HouseholdContext } from "../types/auth.js";

function createSheet(workbook: ExcelJS.Workbook, name: string) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1, rightToLeft: true }],
  });

  sheet.columns = [
    { header: "תאריך", key: "date", width: 15 },
    { header: "סוג תנועה", key: "type", width: 15 },
    { header: "קטגוריה", key: "category", width: 22 },
    { header: "תת־קטגוריה", key: "subCategory", width: 22 },
    { header: "תיאור", key: "description", width: 40 },
    { header: "סכום בשקלים", key: "amount", width: 18 },
    { header: "אמצעי תשלום", key: "paymentMethod", width: 22 },
    { header: "מקור הכנסה", key: "incomeSource", width: 24 },
    { header: "הוזן על ידי", key: "createdBy", width: 30 },
  ];

  sheet.getColumn("date").numFmt = "dd/mm/yyyy";
  sheet.getColumn("amount").numFmt = '#,##0.00 "₪"';

  sheet.getRow(1).height = 28;
  sheet.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF087F6B" },
    };
    cell.alignment = {
      horizontal: "right",
      vertical: "middle",
    };
  });

  return sheet;
}

export async function exportTransactionsToExcel(
  ctx: HouseholdContext,
): Promise<Buffer> {
  // One consistent snapshot of every transaction and the names it refers to.
  const { transactions, categoryNames, subCategoryNames, paymentMethodNames } = await readForExport(ctx.householdId);

  transactions.sort(
    (a, b) =>
      a.transactionDate.getTime() - b.transactionDate.getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Spendo";
  workbook.created = new Date();

  for (const transaction of transactions) {
    // Calendar dates are represented as UTC midnight.
    const month = transaction.transactionDate.toISOString().slice(0, 7);
    const sheet =
      workbook.getWorksheet(month) ?? createSheet(workbook, month);

    sheet.addRow({
      date: transaction.transactionDate,
      type: transaction.type === "EXPENSE" ? "הוצאה" : "הכנסה",
      category: (transaction.categoryId && categoryNames.get(transaction.categoryId)) || "",
      subCategory: (transaction.subCategoryId && subCategoryNames.get(transaction.subCategoryId)) || "",
      description: transaction.description ?? "",
      amount: transaction.amountAgorot / 100,
      paymentMethod: (transaction.paymentMethodId && paymentMethodNames.get(transaction.paymentMethodId)) || "",
      incomeSource: transaction.incomeSource ?? "",
      createdBy:
        transaction.createdBy.displayName?.trim() ||
        transaction.createdBy.email,
    });
  }

  if (transactions.length === 0) {
    const sheet = createSheet(workbook, "תנועות");
    sheet.mergeCells("A2:I2");
    sheet.getCell("A2").value = "אין תנועות לייצוא";
  }

  workbook.eachSheet((sheet) => {
    sheet.autoFilter = `A1:I${sheet.rowCount}`;
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}