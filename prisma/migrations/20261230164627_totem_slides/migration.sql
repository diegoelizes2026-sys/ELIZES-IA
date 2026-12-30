-- CreateTable
CREATE TABLE "TotemSlide" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID,
    "title" TEXT,
    "mime" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TotemSlide_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TotemSlide_organizationId_active_idx" ON "TotemSlide"("organizationId", "active");

-- AddForeignKey
ALTER TABLE "TotemSlide" ADD CONSTRAINT "TotemSlide_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
