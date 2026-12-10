-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "importId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_householdId_importId_key" ON "Transaction"("householdId", "importId");
