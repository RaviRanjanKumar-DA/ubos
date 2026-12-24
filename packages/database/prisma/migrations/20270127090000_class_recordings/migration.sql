-- 8.16: a live class recorded on Zoom goes into its course by itself.
-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "recordingPackageId" TEXT,
ADD COLUMN     "recordingReview" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "RecordingRoom" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "review" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordingRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassRecording" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ownerId" TEXT,
    "workspaceId" TEXT,
    "packageId" TEXT,
    "eventId" TEXT,
    "videoId" TEXT,
    "externalId" TEXT NOT NULL,
    "meetingUuid" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "fileBytes" BIGINT NOT NULL DEFAULT 0,
    "copiedBytes" BIGINT NOT NULL DEFAULT 0,
    "sourceEnc" TEXT,
    "review" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeatAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "ClassRecording_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecordingRoom_tenantId_meetingId_key" ON "RecordingRoom"("tenantId", "meetingId");

-- CreateIndex
CREATE INDEX "ClassRecording_status_nextAttemptAt_idx" ON "ClassRecording"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ClassRecording_tenantId_workspaceId_startedAt_idx" ON "ClassRecording"("tenantId", "workspaceId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClassRecording_tenantId_externalId_key" ON "ClassRecording"("tenantId", "externalId");

-- AddForeignKey
ALTER TABLE "RecordingRoom" ADD CONSTRAINT "RecordingRoom_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['RecordingRoom', 'ClassRecording']) AS t;
