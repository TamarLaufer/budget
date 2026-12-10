import type { InvitationStatus, Role, TransactionType } from "../../../shared/api.js";

export type { InvitationStatus, Role, TransactionType };

/*
 * Records as the services see them. Firestore layout (all ids are UUIDs, see ids.ts):
 *
 *   users/{userId}                         User; userId = keyedId("user", firebaseUid).
 *                                          Membership lives on the user: one household at most.
 *   households/{householdId}               Household
 *     categories/{id}                      Category
 *     subCategories/{id}                   SubCategory (categoryId field)
 *     paymentMethods/{id}                  PaymentMethod
 *     names/{keyedId(kind, scope, name)}   Claims a unique name (category, subcategory, method)
 *     budgets/{keyedId(category, y, m)}    MonthlyBudget: one per category and month
 *     budgetRollovers/{y-m}                The month's starting budgets were settled
 *     budgetAlerts/{category-y-m-pct}      A threshold already reached this month
 *     transactions/{id}                    Transaction; id = keyedId("import", importId) for imports
 *     pendingInvitations/{keyedId(email)}  The pending invitation to an email, if any
 *   invitations/{id}                       Invitation (householdId field; recipients query by email)
 *   pushDevices/{keyedId(token)}           PushDevice
 */

export interface UserRow {
  id: string;
  email: string;
  displayName: string | null;
}

export interface User extends UserRow {
  firebaseUid: string;
  budgetAlertsEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Household {
  id: string;
  name: string;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdMember {
  id: string;
  householdId: string;
  userId: string;
  role: Role;
  createdAt: Date;
}

export interface Invitation {
  id: string;
  householdId: string;
  email: string;
  role: Role;
  invitedByUserId: string;
  status: InvitationStatus;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  id: string;
  householdId: string;
  name: string;
  isActive: boolean;
  selectionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubCategory {
  id: string;
  categoryId: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
}

export interface PaymentMethod {
  id: string;
  householdId: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MonthlyBudget {
  id: string;
  householdId: string;
  categoryId: string;
  year: number;
  month: number;
  amountAgorot: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Transaction {
  id: string;
  householdId: string;
  createdByUserId: string;
  type: TransactionType;
  amountAgorot: number;
  categoryId: string | null;
  subCategoryId: string | null;
  description: string | null;
  /** UTC midnight of the calendar date (stored in Firestore as "YYYY-MM-DD"). */
  transactionDate: Date;
  paymentMethodId: string | null;
  incomeSource: string | null;
  importId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/*
 * Documents as stored. Dates are Firestore timestamps (read back with toDate); a transaction's
 * calendar date is a "YYYY-MM-DD" string.
 */
type Stored<T, Omitted extends keyof T> = Omit<T, Omitted | "createdAt" | "updatedAt"> & { createdAt: unknown; updatedAt: unknown };

export type StoredUser = Stored<User, "id"> & { householdId: string | null; memberId: string | null; role: Role | null; joinedAt: unknown };
export type StoredHousehold = Stored<Household, "id">;
export type StoredInvitation = Stored<Invitation, "id" | "expiresAt"> & { expiresAt: unknown };
export type StoredCategory = Stored<Category, "id" | "householdId">;
export type StoredSubCategory = Omit<SubCategory, "id" | "createdAt"> & { createdAt: unknown };
export type StoredPaymentMethod = Stored<PaymentMethod, "id" | "householdId">;
export type StoredBudget = Stored<MonthlyBudget, "id" | "householdId">;
export type StoredTransaction = Stored<Transaction, "id" | "householdId" | "transactionDate"> & { transactionDate: string };
