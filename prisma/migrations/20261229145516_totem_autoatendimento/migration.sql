-- AlterEnum
ALTER TYPE "AppointmentSource" ADD VALUE 'TOTEM';

-- AlterEnum
ALTER TYPE "Provider" ADD VALUE 'MERCADOPAGO';

-- CreateTable
CREATE TABLE "TotemDevice" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT,
    "pairingCodeHash" TEXT,
    "pairingExpiresAt" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMPTZ,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TotemDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TotemPayment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "deviceId" UUID,
    "invoiceCode" TEXT NOT NULL,
    "clientName" TEXT,
    "amountCents" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "externalReference" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "mpOrderId" TEXT,
    "mpStatus" TEXT,
    "mpStatusDetail" TEXT,
    "mpPaymentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CRIADO',
    "invoiceStatus" TEXT NOT NULL DEFAULT 'PENDENTE',
    "invoiceError" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "TotemPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TotemRequest" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "deviceId" UUID,
    "kind" TEXT NOT NULL,
    "appointmentCode" TEXT NOT NULL,
    "clientName" TEXT,
    "clientPhone" TEXT NOT NULL,
    "scheduledFor" TEXT,
    "professional" TEXT,
    "service" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "resolvedAt" TIMESTAMPTZ,
    "resolvedById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TotemRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TotemDevice_tokenHash_key" ON "TotemDevice"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "TotemDevice_pairingCodeHash_key" ON "TotemDevice"("pairingCodeHash");

-- CreateIndex
CREATE UNIQUE INDEX "TotemPayment_externalReference_key" ON "TotemPayment"("externalReference");

-- CreateIndex
CREATE UNIQUE INDEX "TotemPayment_idempotencyKey_key" ON "TotemPayment"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "TotemPayment_mpOrderId_key" ON "TotemPayment"("mpOrderId");

-- CreateIndex
CREATE INDEX "TotemPayment_unitId_createdAt_idx" ON "TotemPayment"("unitId", "createdAt");

-- CreateIndex
CREATE INDEX "TotemPayment_invoiceCode_idx" ON "TotemPayment"("invoiceCode");

-- CreateIndex
CREATE INDEX "TotemRequest_unitId_status_createdAt_idx" ON "TotemRequest"("unitId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TotemRequest_appointmentCode_kind_idx" ON "TotemRequest"("appointmentCode", "kind");

-- AddForeignKey
ALTER TABLE "TotemDevice" ADD CONSTRAINT "TotemDevice_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TotemPayment" ADD CONSTRAINT "TotemPayment_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TotemPayment" ADD CONSTRAINT "TotemPayment_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "TotemDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TotemRequest" ADD CONSTRAINT "TotemRequest_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TotemRequest" ADD CONSTRAINT "TotemRequest_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "TotemDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
