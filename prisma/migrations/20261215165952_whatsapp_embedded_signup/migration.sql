-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "contactName" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'CLOUD_API';

-- AlterTable
ALTER TABLE "WhatsAppNumber" ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "connectedAt" TIMESTAMPTZ,
ADD COLUMN     "connectedById" UUID,
ADD COLUMN     "connectionMethod" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "contactsSyncRequestId" TEXT,
ADD COLUMN     "contactsSyncStatus" TEXT,
ADD COLUMN     "disconnectReason" TEXT,
ADD COLUMN     "disconnectedAt" TIMESTAMPTZ,
ADD COLUMN     "historyProgress" INTEGER,
ADD COLUMN     "historySyncRequestId" TEXT,
ADD COLUMN     "historySyncStatus" TEXT,
ADD COLUMN     "isOnBizApp" BOOLEAN,
ADD COLUMN     "lastSyncAt" TIMESTAMPTZ,
ADD COLUMN     "platformType" TEXT,
ADD COLUMN     "tokenExpiresAt" TIMESTAMPTZ,
ADD COLUMN     "wabaName" TEXT;
