import type { TransactionDto } from "../../../shared/api.js";
import * as categoriesRepository from "../repositories/categoriesRepository.js";
import * as paymentMethodsRepository from "../repositories/paymentMethodsRepository.js";
import * as transactionsRepository from "../repositories/transactionsRepository.js";
import type { TransactionData, TransactionFilter } from "../repositories/transactionsRepository.js";
import type { AuthContext, HouseholdContext } from "../types/auth.js";
import { dateOnlyToDate, dateToDateOnly, monthRange, yearRange } from "../utils/dates.js";
import { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, forbidden, notFound } from "../utils/errors.js";
import { toTransactionDto } from "../utils/serializers.js";
import type { CreateTransactionInput, UpdateTransactionInput } from "../validators/resourceValidators.js";
import { MANAGER_ROLES } from "../middleware/requireHousehold.js";
import * as subCategoriesRepository from "../repositories/subCategoriesRepository.js";

const transactionNotFound = () => notFound("TRANSACTION_NOT_FOUND", "Transaction was not found");

export async function list(
  ctx: HouseholdContext,
  query: { year?: number; month?: number; categoryId?: string; type?: "EXPENSE" | "INCOME"; q?: string },
): Promise<TransactionDto[]> {
  const filter: TransactionFilter = {};
  if (query.year !== undefined) {
    filter.dateRange = query.month !== undefined ? monthRange(query.year, query.month) : yearRange(query.year);
  }
  if (query.categoryId) filter.categoryId = query.categoryId;
  if (query.type) filter.type = query.type;
  if (query.q) filter.search = query.q;
  return (await transactionsRepository.list(ctx.householdId, filter)).map(toTransactionDto);
}

export async function get(ctx: HouseholdContext, transactionId: string): Promise<TransactionDto> {
  const transaction = await transactionsRepository.findInHousehold(ctx.householdId, transactionId);
  if (!transaction) throw transactionNotFound();
  return toTransactionDto(transaction);
}

/**
 * Business rules shared by create and update:
 * - EXPENSE requires a category; incomeSource only applies to INCOME.
 * - Referenced category / payment method must belong to the caller's household.
 * - Newly chosen categories / subcategories / payment methods must be active (an edit may keep an
 *   inactive one).
 */
async function validateReferences(
  ctx: HouseholdContext,
  data: TransactionData,
  previous?: { categoryId: string | null; subCategoryId: string | null; paymentMethodId: string | null },
): Promise<void> {
  if (data.type === "EXPENSE" && !data.categoryId) {
    throw badRequest("CATEGORY_REQUIRED", "Expenses require a category");
  }
  if (data.type === "EXPENSE" && data.incomeSource) {
    throw badRequest("INCOME_SOURCE_NOT_ALLOWED", "Income source applies to income only");
  }

  if (data.categoryId) {
    const category = await categoriesRepository.findInHousehold(ctx.householdId, data.categoryId);
    if (!category) throw badRequest("INVALID_CATEGORY", "Category does not exist in this household");
    if (!category.isActive && category.id !== previous?.categoryId) {
      throw badRequest("CATEGORY_INACTIVE", "Category is inactive");
    }
  }

  if (data.subCategoryId) {
  const subCategory = await subCategoriesRepository.findInHousehold(
    ctx.householdId,
    data.subCategoryId,
  );

  if (!subCategory) {
    throw badRequest(
      "INVALID_SUBCATEGORY",
      "Subcategory does not exist in this household",
    );
  }

  if (subCategory.categoryId !== data.categoryId) {
    throw badRequest(
      "SUBCATEGORY_CATEGORY_MISMATCH",
      "Subcategory does not belong to the selected category",
    );
  }

  if (!subCategory.isActive && subCategory.id !== previous?.subCategoryId) {
    throw badRequest("SUBCATEGORY_INACTIVE", "Subcategory is inactive");
  }
}

  if (data.paymentMethodId) {
    const method = await paymentMethodsRepository.findInHousehold(ctx.householdId, data.paymentMethodId);
    if (!method) {
      throw badRequest("INVALID_PAYMENT_METHOD", "Payment method does not exist in this household");
    }
    if (!method.isActive && method.id !== previous?.paymentMethodId) {
      throw badRequest("PAYMENT_METHOD_INACTIVE", "Payment method is inactive");
    }
  }
}

type TransactionRow = NonNullable<Awaited<ReturnType<typeof transactionsRepository.findByImportId>>>;

/**
 * An import id already used in this household: the same import retried, so its transaction is
 * returned instead of creating another. A different amount or type under the same id means the
 * client reused an id for another payment; that is refused rather than silently ignored.
 */
function replayedImport(existing: TransactionRow, data: TransactionData): TransactionDto {
  if (existing.type !== data.type || existing.amountAgorot !== data.amountAgorot) {
    throw conflict("IMPORT_ID_CONFLICT", "This import id was already used for a different transaction");
  }
  return toTransactionDto(existing);
}

/** `created` is false when an import id was replayed and the existing transaction is returned. */
export async function create(
  ctx: HouseholdContext,
  auth: AuthContext,
  input: CreateTransactionInput,
): Promise<{ transaction: TransactionDto; created: boolean }> {
  const data: TransactionData = {
    type: input.type,
    amountAgorot: input.amountAgorot,
    categoryId: input.categoryId ?? null,
    subCategoryId: input.subCategoryId ?? null,
    description: input.description ?? null,
    transactionDate: dateOnlyToDate(input.transactionDate),
    paymentMethodId: input.paymentMethodId ?? null,
    incomeSource: input.incomeSource ?? null,
  };
  const importId = input.importId ?? null;
  if (importId) {
    // Checked before validation: a retry still succeeds after, say, its category was deactivated.
    const existing = await transactionsRepository.findByImportId(ctx.householdId, importId);
    if (existing) return { transaction: replayedImport(existing, data), created: false };
  }
  await validateReferences(ctx, data);
  try {
    const transaction = await transactionsRepository.create(ctx.householdId, auth.user.id, data, importId);
    return { transaction: toTransactionDto(transaction), created: true };
  } catch (error) {
    // Two concurrent submissions of the same import: the unique index lets only one insert win.
    if (importId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await transactionsRepository.findByImportId(ctx.householdId, importId);
      if (existing) return { transaction: replayedImport(existing, data), created: false };
    }
    throw error;
  }
}

/** Any member may record transactions; only the creator or an OWNER/ADMIN may change them. */
function assertCanModify(ctx: HouseholdContext, auth: AuthContext, createdByUserId: string): void {
  if (createdByUserId !== auth.user.id && !MANAGER_ROLES.includes(ctx.role)) {
    throw forbidden("INSUFFICIENT_ROLE", "You can only change transactions you created");
  }
}

export async function update(
  ctx: HouseholdContext,
  auth: AuthContext,
  transactionId: string,
  patch: UpdateTransactionInput,
): Promise<TransactionDto> {
  const existing = await transactionsRepository.findInHousehold(ctx.householdId, transactionId);
  if (!existing) throw transactionNotFound();
  assertCanModify(ctx, auth, existing.createdByUserId);

  const type = patch.type ?? existing.type;
  const categoryId = patch.categoryId !== undefined ? patch.categoryId : existing.categoryId;
  const data: TransactionData = {
    type,
    amountAgorot: patch.amountAgorot ?? existing.amountAgorot,
    categoryId,
    subCategoryId: patch.subCategoryId !== undefined ? patch.subCategoryId : categoryId !== existing.categoryId ? null : existing.subCategoryId,
    description: patch.description !== undefined ? patch.description : existing.description,
    transactionDate: dateOnlyToDate(patch.transactionDate ?? dateToDateOnly(existing.transactionDate)),
    paymentMethodId: patch.paymentMethodId !== undefined ? patch.paymentMethodId : existing.paymentMethodId,
    // Switching to EXPENSE clears an income source left over from INCOME.
    incomeSource:
      patch.incomeSource !== undefined ? patch.incomeSource : type === "EXPENSE" ? null : existing.incomeSource,
  };
  await validateReferences(ctx, data, existing);
  return toTransactionDto(await transactionsRepository.update(existing.id, data));
}

export async function remove(ctx: HouseholdContext, auth: AuthContext, transactionId: string): Promise<void> {
  const existing = await transactionsRepository.findInHousehold(ctx.householdId, transactionId);
  if (!existing) throw transactionNotFound();
  assertCanModify(ctx, auth, existing.createdByUserId);
  await transactionsRepository.remove(existing.id);
}
