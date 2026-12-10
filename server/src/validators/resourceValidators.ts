import { z } from "zod";

import { MAX_NAME_LENGTH } from "../../../shared/limits.js";
import {
  dateOnlySchema,
  idSchema,
  monthSchema,
  nameSchema,
  nonNegativeAgorotSchema,
  optionalTextSchema,
  positiveAgorotSchema,
  queryBooleanSchema,
  queryMonthSchema,
  queryYearSchema,
  yearSchema,
} from "./common.js";

// ---- Categories & payment methods ----

export const listActiveQuerySchema = z.strictObject({
  includeInactive: queryBooleanSchema.optional(),
});

export const createNamedSchema = z.strictObject({ name: nameSchema });

export const updateNamedSchema = z
  .strictObject({ name: nameSchema.optional(), isActive: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, {
    message: "Provide name and/or isActive",
  });

// ---- Budgets ----

export const budgetListQuerySchema = z.strictObject({
  year: queryYearSchema,
  month: queryMonthSchema,
});

export const upsertBudgetSchema = z.strictObject({
  categoryId: idSchema,
  year: yearSchema,
  month: monthSchema,
  amountAgorot: nonNegativeAgorotSchema,
});

export const updateBudgetSchema = z.strictObject({ amountAgorot: nonNegativeAgorotSchema });

// ---- Transactions ----

const transactionTypeSchema = z.enum(["EXPENSE", "INCOME"]);

export const transactionListQuerySchema = z
  .strictObject({
    year: queryYearSchema.optional(),
    month: queryMonthSchema.optional(),
    categoryId: idSchema.optional(),
    type: transactionTypeSchema.optional(),
    q: z.string().trim().max(MAX_NAME_LENGTH).optional(),
  })
  .refine((v) => v.month === undefined || v.year !== undefined, {
    message: "month requires year",
    path: ["month"],
  });

const transactionFields = {
  type: transactionTypeSchema,
  amountAgorot: positiveAgorotSchema,
  categoryId: idSchema.nullable().optional(),
  subCategoryId: idSchema.nullable().optional(),
  description: optionalTextSchema,
  transactionDate: dateOnlySchema,
  paymentMethodId: idSchema.nullable().optional(),
  incomeSource: optionalTextSchema,
};

/**
 * Stable id of an automatic import, e.g. "wallet:<hash of the captured notification>". Only on
 * create: a transaction's import id never changes.
 */
export const importIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,19}:[A-Za-z0-9_-]{16,100}$/, "Invalid import id");

export const createTransactionSchema = z.strictObject({ ...transactionFields, importId: importIdSchema.optional() });

export const updateTransactionSchema = z
  .strictObject({
    type: transactionFields.type.optional(),
    amountAgorot: transactionFields.amountAgorot.optional(),
    categoryId: transactionFields.categoryId,
    subCategoryId: transactionFields.subCategoryId,
    description: transactionFields.description,
    transactionDate: transactionFields.transactionDate.optional(),
    paymentMethodId: transactionFields.paymentMethodId,
    incomeSource: transactionFields.incomeSource,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Provide at least one field to update" });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;

export const createSubCategorySchema = z.strictObject({
  categoryId: idSchema,
  name: nameSchema,
});

export type CreateSubCategoryInput =
  z.infer<typeof createSubCategorySchema>;

export const subCategoryListQuerySchema = z.strictObject({
  categoryId: idSchema,
  includeInactive: queryBooleanSchema.optional(),
});