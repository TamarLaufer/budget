/**
 * Behaviour that depends on how the data is stored in Firestore: the Excel export's snapshot and
 * joins, unique names kept by claim documents, and the paged transaction list.
 */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import type { CategoryDto, PaymentMethodDto, SubCategoryDto, TransactionDto } from "../../../shared/api.js";
import { getDb } from "../../src/db/firestore.js";
import { newId } from "../../src/db/ids.js";
import * as store from "../helpers/store.js";
import { addMember, createCategory, createHousehold } from "../helpers/scenarios.js";
import { createTestContext, type TestUser } from "../helpers/testApp.js";

const ctx = createTestContext();

async function setup() {
  const owner = ctx.user("owner");
  await createHousehold(ctx, owner);
  const food = await createCategory(ctx, owner, "Food");
  return { owner, food };
}

async function exportBook(user: TestUser): Promise<ExcelJS.Workbook> {
  const res = await ctx
    .as(user)
    .get("/api/transactions/export")
    .buffer(true)
    .parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => done(null, Buffer.concat(chunks)));
    });
  expect(res.status).toBe(200);
  expect(res.headers["content-type"]).toContain("spreadsheetml");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(new Uint8Array(res.body as Buffer).buffer);
  return book;
}

const values = (sheet: ExcelJS.Worksheet) =>
  sheet.getSheetValues().slice(2).map((row) => (row as ExcelJS.CellValue[]).slice(1));

describe("Excel export", () => {
  it("exports every transaction by month, with names, exact amounts and who entered it", async () => {
    const { owner, food } = await setup();
    const partner = ctx.user("partner");
    await addMember(ctx, owner, partner);
    await ctx.as(partner).patch("/api/auth/me").send({ displayName: "Partner" });
    const bakery = (await ctx.as(owner).post("/api/subcategories").send({ categoryId: food.id, name: "Bakery" })).body as SubCategoryDto;
    const visa = (await ctx.as(owner).post("/api/payment-methods").send({ name: "Visa" })).body as PaymentMethodDto;

    await ctx.as(owner).post("/api/transactions").send({
      type: "EXPENSE", amountAgorot: 8790, categoryId: food.id, subCategoryId: bakery.id, paymentMethodId: visa.id,
      description: "Bread", transactionDate: "2026-09-30",
    });
    await ctx.as(partner).post("/api/transactions").send({ type: "INCOME", amountAgorot: 1, incomeSource: "Salary", transactionDate: "2026-10-01" });

    const book = await exportBook(owner);
    expect(book.worksheets.map((s) => s.name)).toEqual(["2026-09", "2026-10"]);
    const [september, october] = book.worksheets;
    expect(values(september!)).toEqual([[new Date("2026-09-30T00:00:00.000Z"), "הוצאה", "Food", "Bakery", "Bread", 87.9, "Visa", "", "owner@example.com"]]);
    expect(values(october!)).toEqual([[new Date("2026-10-01T00:00:00.000Z"), "הכנסה", "", "", "", 0.01, "", "Salary", "Partner"]]);
  });

  it("contains only the caller's household", async () => {
    const { owner } = await setup();
    const outsider = ctx.user("outsider");
    await createHousehold(ctx, outsider, "Other home");
    const theirs = await createCategory(ctx, outsider, "Theirs");
    await ctx.as(outsider).post("/api/transactions").send({ type: "EXPENSE", amountAgorot: 500, categoryId: theirs.id, transactionDate: "2026-10-02" });

    const book = await exportBook(owner);
    expect(book.worksheets.map((s) => s.name)).toEqual(["תנועות"]);
    expect(book.worksheets[0]!.getCell("A2").value).toBe("אין תנועות לייצוא");
  });
});

describe("unique names", () => {
  it("frees a name when its category is renamed", async () => {
    const { owner, food } = await setup();
    expect((await ctx.as(owner).patch(`/api/categories/${food.id}`).send({ name: "Groceries" })).status).toBe(200);
    expect((await ctx.as(owner).post("/api/categories").send({ name: "Food" })).status).toBe(201);
    const taken = await ctx.as(owner).patch(`/api/categories/${food.id}`).send({ name: "Food" });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ error: { code: "CATEGORY_NAME_TAKEN" } });
    // Renaming to its own current name, or changing only isActive, is not a conflict.
    expect((await ctx.as(owner).patch(`/api/categories/${food.id}`).send({ name: "Groceries", isActive: false })).status).toBe(200);
  });

  it("creates one category when the same name is submitted concurrently", async () => {
    const { owner } = await setup();
    const results = await Promise.all(Array.from({ length: 6 }, () => ctx.as(owner).post("/api/categories").send({ name: "Rent" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    const categories = (await ctx.as(owner).get("/api/categories")).body as CategoryDto[];
    expect(categories.filter((c) => c.name === "Rent")).toHaveLength(1);
  });

  it("keeps subcategory names unique per category, not per household", async () => {
    const { owner, food } = await setup();
    const fun = await createCategory(ctx, owner, "Fun");
    const sub = (categoryId: string) => ctx.as(owner).post("/api/subcategories").send({ categoryId, name: "Other" });
    expect((await sub(food.id)).status).toBe(201);
    expect((await sub(fun.id)).status).toBe(201);
    expect((await sub(food.id)).status).toBe(409);
  });
});

describe("transaction list paging", () => {
  it("returns the newest 1000 of a larger month, in the app's order", async () => {
    const { owner, food } = await setup();
    const householdId = store.householdOf(await store.row("categories", food.id));
    const creator = (await store.members())[0]!.id;
    const collection = getDb().collection(`households/${householdId}/transactions`);
    const at = new Date("2026-10-01T10:00:00.000Z");
    // 1,220 expenses over 30 days of one month, all created at the same moment: 41 a day on
    // days 1-20, 40 a day on days 21-30.
    const total = 1220;
    for (let start = 0; start < total; start += 400) {
      const batch = getDb().batch();
      for (let i = start; i < Math.min(start + 400, total); i++) {
        batch.set(collection.doc(newId()), {
          type: "EXPENSE", amountAgorot: 100, categoryId: food.id, subCategoryId: null, description: null,
          transactionDate: `2026-10-${String(1 + (i % 30)).padStart(2, "0")}`, paymentMethodId: null, incomeSource: null,
          importId: null, createdByUserId: creator, createdAt: at, updatedAt: at,
        });
      }
      await batch.commit();
    }

    const res = await ctx.as(owner).get("/api/transactions?year=2026&month=10");
    const listed = res.body as TransactionDto[];
    expect(listed).toHaveLength(1000);
    // Days 30-21 (10 × 40) and 20-7 (14 × 41) are complete: 974. The remaining 26 come from
    // day 6's 41, cut by id order (a cut that falls inside one date).
    expect(listed[0]!.transactionDate).toBe("2026-10-30");
    expect(listed.at(-1)!.transactionDate).toBe("2026-10-06");
    expect(listed.filter((t) => t.transactionDate === "2026-10-06")).toHaveLength(26);
    const day6 = (await store.rows("transactions", (t) => t.transactionDate === "2026-10-06")).map((t) => t.id).sort().reverse();
    expect(listed.filter((t) => t.transactionDate === "2026-10-06").map((t) => t.id)).toEqual(day6.slice(0, 26));
    const ordered = [...listed].sort((a, b) =>
      a.transactionDate < b.transactionDate ? 1 : a.transactionDate > b.transactionDate ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    expect(listed.map((t) => t.id)).toEqual(ordered.map((t) => t.id));
    expect(listed[0]!.createdBy).toMatchObject({ email: "owner@example.com" });
  });

  it("applies category, type and text filters across pages", async () => {
    const { owner, food } = await setup();
    const fun = await createCategory(ctx, owner, "Fun");
    const post = (body: Record<string, unknown>) => ctx.as(owner).post("/api/transactions").send({ transactionDate: "2026-10-03", ...body });
    await post({ type: "EXPENSE", amountAgorot: 100, categoryId: food.id, description: "Weekly SHOPPING" });
    await post({ type: "EXPENSE", amountAgorot: 200, categoryId: fun.id, description: "Cinema" });
    await post({ type: "INCOME", amountAgorot: 300, incomeSource: "Shopping refund" });

    const ids = async (query: string) => ((await ctx.as(owner).get(`/api/transactions${query}`)).body as TransactionDto[]).map((t) => t.amountAgorot).sort();
    expect(await ids(`?categoryId=${food.id}`)).toEqual([100]);
    expect(await ids("?type=INCOME")).toEqual([300]);
    expect(await ids("?q=shopping")).toEqual([100, 300]);
    expect(await ids("?year=2026&month=11")).toEqual([]);
  });
});
