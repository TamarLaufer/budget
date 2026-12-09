-- CreateTable
CREATE TABLE "BudgetRollover" (
    "householdId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BudgetRollover_pkey" PRIMARY KEY ("householdId","year","month")
);

-- AddForeignKey
ALTER TABLE "BudgetRollover" ADD CONSTRAINT "BudgetRollover_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Domain check (not expressible in Prisma)
ALTER TABLE "BudgetRollover" ADD CONSTRAINT "BudgetRollover_month_range" CHECK ("month" BETWEEN 1 AND 12);
