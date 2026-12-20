-- CreateEnum
CREATE TYPE "AssistantType" AS ENUM ('GENERAL', 'RESOURCE');

-- CreateTable
CREATE TABLE "ai_interaction" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "ressource_id" INTEGER,
    "user_activity_id" INTEGER,
    "assistant_type" "AssistantType" NOT NULL,
    "session_id" TEXT,
    "question" TEXT NOT NULL,
    "response" TEXT,
    "metadata" JSONB,
    "client_request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_interaction_client_request_id_key" ON "ai_interaction"("client_request_id");

-- CreateIndex
CREATE INDEX "ai_interaction_user_id_created_at_idx" ON "ai_interaction"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_interaction_user_id_ressource_id_assistant_type_idx" ON "ai_interaction"("user_id", "ressource_id", "assistant_type");

-- CreateIndex
CREATE INDEX "ai_interaction_assistant_type_created_at_idx" ON "ai_interaction"("assistant_type", "created_at");

-- CreateIndex
CREATE INDEX "ai_interaction_session_id_idx" ON "ai_interaction"("session_id");

-- AddForeignKey
ALTER TABLE "ai_interaction" ADD CONSTRAINT "ai_interaction_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_interaction" ADD CONSTRAINT "ai_interaction_ressource_id_fkey" FOREIGN KEY ("ressource_id") REFERENCES "ressource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_interaction" ADD CONSTRAINT "ai_interaction_user_activity_id_fkey" FOREIGN KEY ("user_activity_id") REFERENCES "user_activity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
