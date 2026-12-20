-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM');

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "assistant_type" "AssistantType" NOT NULL,
    "ressource_id" INTEGER,
    "title" TEXT NOT NULL DEFAULT 'Nouvelle conversation',
    "summary" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_messages" (
    "id" SERIAL NOT NULL,
    "conversation_id" INTEGER NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "metadata" JSONB,
    "client_request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_conversations_user_id_assistant_type_updated_at_idx" ON "ai_conversations"("user_id", "assistant_type", "updated_at");

-- CreateIndex
CREATE INDEX "ai_conversations_user_id_ressource_id_assistant_type_update_idx" ON "ai_conversations"("user_id", "ressource_id", "assistant_type", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_messages_client_request_id_key" ON "ai_messages"("client_request_id");

-- CreateIndex
CREATE INDEX "ai_messages_conversation_id_created_at_id_idx" ON "ai_messages"("conversation_id", "created_at", "id");

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_ressource_id_fkey" FOREIGN KEY ("ressource_id") REFERENCES "ressource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
