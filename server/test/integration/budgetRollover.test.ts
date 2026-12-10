import { describe, expect, it } from "vitest";

import type { MonthlyBudgetDto } from "../../../shared/api.js";
import { getDb } from "../../src/db/firestore.js";
import * as store from "../helpers/store.js";
import { addMember, createCategory, createHousehold } from "../helpers/scenarios.js";
import { createTestContext, type TestUser } from "../helpers/testApp.js";

/**
 * Monthly budget rollover: the current month (in Israel) starts from the previous month's budget
 * amounts the first time its budgets are requested, at most once. The test clock is mid-October
 * 2026 unless a test moves it.
 */

const ctx = createTestContext();

async function setup() {
  const owner = ctx.user("owner");
  await createHousehold(ctx, owner);
  const food = await createCategory(ctx, owner, "Food");
  const fun = await createCategory(ctx, owner, "Fun");
  return { owner, food, fun };
}

const put = (user: TestUser, categoryId: string, year: number, month: number, amountAgorot: number) =>
  ctx.as(user).put("/api/budgets").send({ categoryId, year, month, amountAgorot });
const listMonth = async (user: TestUser, year: number, month: number) => {
  const res = await ctx.as(user).get(`/api/budgets?year=${year}&month=${month}`);
  expect(res.status).toBe(200);
  return res.body as MonthlyBudgetDto[];
};
const amounts = (budgets: MonthlyBudgetDto[]) =>
  Object.fromEntries(budgets.map((b) => [b.categoryId, b.amountAgorot]));
const storedCount = (year: number, month: number) => store.count("budgets", (b) => b.year === year && b.month === month);

describe("monthly budget rollover", () => {
  it("starts the current month from the previous month's amounts, as independent budgets", async () => {
    const { owner, food, fun } = await setup();
    await put(owner, food.id, 2026, 9, 300_000);
    await put(owner, fun.id, 2026, 9, 50_000);
    const september = await listMonth(owner, 2026, 9);

    const october = await listMonth(owner, 2026, 10);
    expect(amounts(october)).toEqual({ [food.id]: 300_000, [fun.id]: 50_000 });
    expect(october.every((b) => b.year === 2026 && b.month === 10)).toBe(true);
    expect(october.map((b) => b.id)).not.toEqual(expect.arrayContaining(september.map((b) => b.id)));

    // Editing the new month leaves the previous one alone.
    const octFood = october.find((b) => b.categoryId === food.id)!;
    await ctx.as(owner).patch(`/api/budgets/${octFood.id}`).send({ amountAgorot: 320_000 });
    expect(amounts(await listMonth(owner, 2026, 9))).toEqual({ [food.id]: 300_000, [fun.id]: 50_000 });
    expect(amounts(await listMonth(owner, 2026, 10))[food.id]).toBe(320_000);
  });

  it("copies amounts only: no spending and no budget-alert history", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 9, 100_000);
    await ctx.as(owner).post("/api/transactions").send({
      type: "EXPENSE",
      amountAgorot: 95_000,
      categoryId: food.id,
      transactionDate: "2026-09-20",
    });
    const householdId = store.householdOf(await store.row("categories", food.id));
    await getDb()
      .collection(`households/${householdId}/budgetAlerts`)
      .doc(`${food.id}-2026-9-80`)
      .create({ categoryId: food.id, year: 2026, month: 9, threshold: 80, createdAt: new Date() });

    await listMonth(owner, 2026, 10);
    expect(await store.count("budgetAlerts", (a) => a.year === 2026 && a.month === 10)).toBe(0);
    expect(await store.count("budgetAlerts", (a) => a.year === 2026 && a.month === 9)).toBe(1);
    expect(await store.count("transactions", (t) => (t.transactionDate as string) >= "2026-10-01")).toBe(0);
  });

  it("rolls December over into January, deciding the month in Asia/Jerusalem", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 12, 400_000);
    // 22:30 UTC on 31 December is already 00:30 on 1 January in Israel.
    ctx.clock.now = new Date("2026-12-31T22:30:00.000Z");
    expect(amounts(await listMonth(owner, 2027, 1))).toEqual({ [food.id]: 400_000 });
  });

  it("does not roll over before the month has started in Israel", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 12, 400_000);
    ctx.clock.now = new Date("2026-12-31T21:30:00.000Z"); // 23:30 on 31 December in Israel
    expect(await listMonth(owner, 2027, 1)).toEqual([]);
  });

  it("keeps a month that is already set up exactly as it is", async () => {
    const { owner, food, fun } = await setup();
    await put(owner, food.id, 2026, 9, 300_000);
    await put(owner, fun.id, 2026, 9, 50_000);
    await put(owner, food.id, 2026, 10, 999_00);
    expect(amounts(await listMonth(owner, 2026, 10))).toEqual({ [food.id]: 999_00 });
  });

  it("does not refill a month whose budgets were deleted on purpose", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 9, 300_000);
    const [copied] = await listMonth(owner, 2026, 10);
    await ctx.as(owner).delete(`/api/budgets/${copied!.id}`);
    expect(await listMonth(owner, 2026, 10)).toEqual([]);
  });

  it("leaves the normal setup when the previous month has no budgets, and rolls over once it has", async () => {
    const { owner, food } = await setup();
    expect(await listMonth(owner, 2026, 10)).toEqual([]);
    await put(owner, food.id, 2026, 9, 300_000);
    expect(amounts(await listMonth(owner, 2026, 10))).toEqual({ [food.id]: 300_000 });
  });

  it("lets the user set up the month by hand when there is nothing to copy", async () => {
    const { owner, food } = await setup();
    expect(await listMonth(owner, 2026, 10)).toEqual([]);
    expect((await put(owner, food.id, 2026, 10, 120_000)).status).toBe(200);
    expect(amounts(await listMonth(owner, 2026, 10))).toEqual({ [food.id]: 120_000 });
  });

  it("only initializes the current month, never a past or future one", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 8, 100_000);
    await put(owner, food.id, 2026, 10, 100_000);
    expect(await listMonth(owner, 2026, 9)).toEqual([]);
    expect(await listMonth(owner, 2026, 11)).toEqual([]);
  });

  it("skips budgets of deactivated categories", async () => {
    const { owner, food, fun } = await setup();
    await put(owner, food.id, 2026, 9, 300_000);
    await put(owner, fun.id, 2026, 9, 50_000);
    await ctx.as(owner).patch(`/api/categories/${fun.id}`).send({ isActive: false });
    expect(amounts(await listMonth(owner, 2026, 10))).toEqual({ [food.id]: 300_000 });
  });

  it("copies only within the household", async () => {
    const { owner, food } = await setup();
    await put(owner, food.id, 2026, 9, 300_000);
    const other = ctx.user("other");
    await createHousehold(ctx, other, "Other");
    expect(await listMonth(other, 2026, 10)).toEqual([]);
    expect(await storedCount(2026, 10)).toBe(0);
  });

  it("creates each budget once when both partners open the month repeatedly and at the same time", async () => {
    const { owner, food, fun } = await setup();
    const partner = ctx.user("partner");
    await addMember(ctx, owner, partner);
    await put(owner, food.id, 2026, 9, 300_000);
    await put(owner, fun.id, 2026, 9, 50_000);

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => listMonth(i % 2 ? partner : owner, 2026, 10)),
    );
    for (const result of results) expect(amounts(result)).toEqual({ [food.id]: 300_000, [fun.id]: 50_000 });
    expect(new Set(results.flatMap((r) => r.map((b) => b.id))).size).toBe(2);

    await listMonth(owner, 2026, 10);
    expect(await storedCount(2026, 10)).toBe(2);
    expect(await store.count("budgetRollovers")).toBe(1);
  });
});
