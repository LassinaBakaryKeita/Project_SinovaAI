const { prisma } = require("../config/prisma");

const DEFAULT_TITLE = "Nouvelle conversation";
const MAX_TITLE_LENGTH = 72;
const DEFAULT_CONTEXT_WINDOW = 20;
const SUMMARY_TRIGGER_THRESHOLD = 28;
const SUMMARY_KEEP_RECENT = 16;

function parseDurationToSeconds(isoDuration) {
    if (!isoDuration || typeof isoDuration !== "string") return 0;
    const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    if (!match) return 0;
    const hours = parseInt(match[1], 10) || 0;
    const minutes = parseInt(match[2], 10) || 0;
    const seconds = parseInt(match[3], 10) || 0;
    return hours * 3600 + minutes * 60 + seconds;
}

class ConversationService {
    /**
     * Génère un titre concis à partir du premier message utilisateur.
     */
    generateTitle(text) {
        if (!text || typeof text !== "string") return DEFAULT_TITLE;
        const firstLine = text
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);
        if (!firstLine) return DEFAULT_TITLE;

        const cleaned = firstLine.replace(/\s+/g, " ").trim();
        if (cleaned.length <= MAX_TITLE_LENGTH) return cleaned;
        return cleaned.slice(0, MAX_TITLE_LENGTH - 1).trimEnd() + "…";
    }

    _buildYoutubeExternalId(youtubeVideoId) {
        return `youtube:${youtubeVideoId}`;
    }

    async _ensureRessource(youtubeVideoId, videoData = null) {
        const externalId = this._buildYoutubeExternalId(youtubeVideoId);
        let ressource = await prisma.ressource.findUnique({ where: { externalId } });

        if (!ressource && videoData) {
            ressource = await prisma.ressource.upsert({
                where: { externalId },
                update: {
                    titre: videoData.title || undefined,
                    description: videoData.description || undefined,
                    popularity: videoData.popularity ?? 0
                },
                create: {
                    externalId,
                    titre: videoData.title || "Titre non disponible",
                    description: videoData.description || "",
                    duree: parseDurationToSeconds(videoData.duration),
                    source: "YouTube",
                    popularity: videoData.popularity ?? 0,
                    proprietaire: videoData.tag || videoData.ownerName || "Inconnu",
                    niveauDifficulte: videoData.level || "Tous niveaux"
                }
            });
        }

        return ressource;
    }

    /**
     * Liste paginée des conversations appartenant strictement à `userId`.
     * Filtrable par `assistantType` ("GENERAL" | "RESOURCE") et `youtubeVideoId`.
     */
    async listConversations({
        userId,
        assistantType = "GENERAL",
        youtubeVideoId = null,
        limit = 30,
        offset = 0
    }) {
        if (!userId) return { conversations: [], total: 0 };

        const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);
        const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);

        const where = {
            userId,
            assistantType
        };

        if (assistantType === "RESOURCE" && youtubeVideoId) {
            const externalId = this._buildYoutubeExternalId(youtubeVideoId);
            const ressource = await prisma.ressource.findUnique({
                where: { externalId },
                select: { id: true }
            });
            if (!ressource) {
                return { conversations: [], total: 0 };
            }
            where.ressourceId = ressource.id;
        }

        const [rows, total] = await Promise.all([
            prisma.aiConversation.findMany({
                where,
                orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
                take: safeLimit,
                skip: safeOffset,
                select: {
                    id: true,
                    assistantType: true,
                    ressourceId: true,
                    title: true,
                    createdAt: true,
                    updatedAt: true,
                    ressource: {
                        select: {
                            externalId: true,
                            titre: true
                        }
                    },
                    messages: {
                        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                        take: 1,
                        select: {
                            role: true,
                            content: true,
                            createdAt: true
                        }
                    },
                    _count: {
                        select: { messages: true }
                    }
                }
            }),
            prisma.aiConversation.count({ where })
        ]);

        const conversations = rows.map((row) => {
            const lastMsg = row.messages?.[0] || null;
            return {
                id: row.id,
                assistantType: row.assistantType,
                ressourceId: row.ressourceId,
                videoId: row.ressource?.externalId?.startsWith("youtube:")
                    ? row.ressource.externalId.slice("youtube:".length)
                    : null,
                resourceTitle: row.ressource?.titre || null,
                title: row.title,
                createdAt: row.createdAt,
                updatedAt: row.updatedAt,
                messageCount: row._count?.messages ?? 0,
                lastMessagePreview: lastMsg
                    ? lastMsg.content.replace(/\s+/g, " ").trim().slice(0, 110)
                    : null,
                lastMessageRole: lastMsg?.role || null
            };
        });

        return { conversations, total };
    }

    /**
     * Récupère une conversation et ses messages en ordre chronologique,
     * en vérifiant strictement la propriété (`userId`).
     */
    async getConversationWithMessages({ userId, conversationId, limit = 100, offset = 0 }) {
        const id = parseInt(conversationId, 10);
        if (!userId || !Number.isInteger(id) || id <= 0) return null;

        const conversation = await prisma.aiConversation.findFirst({
            where: { id, userId },
            select: {
                id: true,
                userId: true,
                assistantType: true,
                ressourceId: true,
                title: true,
                summary: true,
                createdAt: true,
                updatedAt: true,
                ressource: {
                    select: {
                        externalId: true,
                        titre: true
                    }
                }
            }
        });

        if (!conversation) return null;

        const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 300);
        const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);

        const [messages, totalMessages] = await Promise.all([
            prisma.aiMessage.findMany({
                where: { conversationId: conversation.id },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                take: safeLimit,
                skip: safeOffset,
                select: {
                    id: true,
                    role: true,
                    content: true,
                    metadata: true,
                    createdAt: true
                }
            }),
            prisma.aiMessage.count({ where: { conversationId: conversation.id } })
        ]);

        return {
            id: conversation.id,
            assistantType: conversation.assistantType,
            ressourceId: conversation.ressourceId,
            videoId: conversation.ressource?.externalId?.startsWith("youtube:")
                ? conversation.ressource.externalId.slice("youtube:".length)
                : null,
            resourceTitle: conversation.ressource?.titre || null,
            title: conversation.title,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
            totalMessages,
            messages
        };
    }

    /**
     * Crée explicitement une nouvelle conversation pour `userId`.
     */
    async createConversation({
        userId,
        assistantType = "GENERAL",
        youtubeVideoId = null,
        videoData = null,
        title = null
    }) {
        if (!userId) return null;

        let ressourceId = null;
        if (assistantType === "RESOURCE") {
            if (!youtubeVideoId) {
                throw new Error("youtubeVideoId requis pour une conversation liée à une ressource.");
            }
            const ressource = await this._ensureRessource(youtubeVideoId, videoData);
            if (!ressource) {
                throw new Error("Ressource introuvable pour créer la conversation.");
            }
            ressourceId = ressource.id;
        }

        const cleanTitle = typeof title === "string" && title.trim()
            ? this.generateTitle(title)
            : DEFAULT_TITLE;

        return prisma.aiConversation.create({
            data: {
                userId,
                assistantType,
                ressourceId,
                title: cleanTitle
            },
            select: {
                id: true,
                assistantType: true,
                ressourceId: true,
                title: true,
                summary: true,
                createdAt: true,
                updatedAt: true
            }
        });
    }

    /**
     * Résout une conversation existante (avec vérification stricte d'ownership
     * ET de correspondance ressource/type) ou en crée une nouvelle si aucun ID
     * n'est fourni.
     */
    async resolveOrCreateConversation({
        userId,
        conversationId = null,
        assistantType = "GENERAL",
        youtubeVideoId = null,
        videoData = null,
        firstMessage = null
    }) {
        if (!userId) return null;

        if (conversationId !== null && conversationId !== undefined && conversationId !== "") {
            const id = parseInt(conversationId, 10);
            if (!Number.isInteger(id) || id <= 0) {
                const err = new Error("Identifiant de conversation invalide.");
                err.statusCode = 400;
                throw err;
            }

            const existing = await prisma.aiConversation.findFirst({
                where: {
                    id,
                    userId,
                    assistantType
                },
                select: {
                    id: true,
                    userId: true,
                    assistantType: true,
                    ressourceId: true,
                    title: true,
                    summary: true,
                    ressource: {
                        select: { externalId: true }
                    }
                }
            });

            if (!existing) {
                const err = new Error("Conversation introuvable ou accès refusé.");
                err.statusCode = 404;
                throw err;
            }

            // Empêche tout mélange de contexte entre deux vidéos différentes
            if (assistantType === "RESOURCE" && youtubeVideoId) {
                const expectedExternalId = this._buildYoutubeExternalId(youtubeVideoId);
                if (existing.ressource?.externalId !== expectedExternalId) {
                    const err = new Error("Cette conversation n'appartient pas à cette ressource.");
                    err.statusCode = 403;
                    throw err;
                }
            }

            return existing;
        }

        const initialTitle = firstMessage ? this.generateTitle(firstMessage) : DEFAULT_TITLE;
        return this.createConversation({
            userId,
            assistantType,
            youtubeVideoId,
            videoData,
            title: initialTitle
        });
    }

    /**
     * Charge la fenêtre récente de messages (ordre chronologique) pour construire
     * le contexte transmis au modèle IA.
     */
    async getContextMessages(conversationId, maxRecentMessages = DEFAULT_CONTEXT_WINDOW) {
        if (!conversationId) return [];

        const recentDesc = await prisma.aiMessage.findMany({
            where: {
                conversationId,
                role: { in: ["USER", "ASSISTANT"] }
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: maxRecentMessages,
            select: {
                id: true,
                role: true,
                content: true,
                createdAt: true
            }
        });

        return recentDesc.reverse();
    }

    /**
     * Enregistre de manière transactionnelle la paire (USER, ASSISTANT),
     * met à jour `updatedAt` et génère le titre si la conversation avait encore
     * le titre par défaut.
     *
     * Idempotent via `clientRequestId` sur le message utilisateur.
     */
    async persistExchange({
        conversationId,
        userContent,
        assistantContent,
        metadata = null,
        clientRequestId = null
    }) {
        if (!conversationId || typeof userContent !== "string" || typeof assistantContent !== "string") {
            return null;
        }

        const cleanClientRequestId = typeof clientRequestId === "string" && clientRequestId.trim()
            ? clientRequestId.trim().slice(0, 128)
            : null;

        try {
            return await prisma.$transaction(async (tx) => {
                if (cleanClientRequestId) {
                    const existingUserMsg = await tx.aiMessage.findUnique({
                        where: { clientRequestId: cleanClientRequestId }
                    });
                    if (existingUserMsg) {
                        const conv = await tx.aiConversation.findUnique({
                            where: { id: conversationId },
                            select: { id: true, title: true, updatedAt: true }
                        });
                        return { deduplicated: true, conversation: conv, userMessage: existingUserMsg };
                    }
                }

                const conversation = await tx.aiConversation.findUnique({
                    where: { id: conversationId },
                    select: { id: true, title: true }
                });
                if (!conversation) return null;

                const userMessage = await tx.aiMessage.create({
                    data: {
                        conversationId,
                        role: "USER",
                        content: userContent,
                        clientRequestId: cleanClientRequestId
                    }
                });

                const assistantMessage = await tx.aiMessage.create({
                    data: {
                        conversationId,
                        role: "ASSISTANT",
                        content: assistantContent,
                        metadata: metadata && typeof metadata === "object" ? metadata : null
                    }
                });

                const shouldUpdateTitle = !conversation.title || conversation.title === DEFAULT_TITLE;
                const updatedConversation = await tx.aiConversation.update({
                    where: { id: conversationId },
                    data: {
                        updatedAt: new Date(),
                        ...(shouldUpdateTitle ? { title: this.generateTitle(userContent) } : {})
                    },
                    select: {
                        id: true,
                        title: true,
                        updatedAt: true
                    }
                });

                return {
                    deduplicated: false,
                    conversation: updatedConversation,
                    userMessage,
                    assistantMessage
                };
            });
        } catch (error) {
            if (error?.code === "P2002" && cleanClientRequestId) {
                return { deduplicated: true };
            }
            console.error("Erreur lors de la persistance de l'échange IA:", error);
            return null;
        }
    }

    /**
     * Renomme une conversation après vérification d'ownership.
     */
    async renameConversation({ userId, conversationId, title }) {
        const id = parseInt(conversationId, 10);
        if (!userId || !Number.isInteger(id) || id <= 0) return null;

        const cleanTitle = this.generateTitle(title);
        const existing = await prisma.aiConversation.findFirst({
            where: { id, userId },
            select: { id: true }
        });
        if (!existing) return null;

        return prisma.aiConversation.update({
            where: { id },
            data: { title: cleanTitle },
            select: {
                id: true,
                title: true,
                assistantType: true,
                updatedAt: true
            }
        });
    }

    /**
     * Supprime une conversation (et ses messages par cascade) après
     * vérification stricte d'ownership.
     */
    async deleteConversation({ userId, conversationId }) {
        const id = parseInt(conversationId, 10);
        if (!userId || !Number.isInteger(id) || id <= 0) return false;

        const result = await prisma.aiConversation.deleteMany({
            where: { id, userId }
        });

        return result.count > 0;
    }

    /**
     * Si la conversation dépasse SUMMARY_TRIGGER_THRESHOLD messages, génère un
     * résumé glissant des anciens messages (en dehors de la fenêtre récente) pour
     * préserver le contexte long terme sans supprimer les messages d'origine.
     */
    async maybeUpdateSummary({ conversationId, summarizeFn }) {
        if (!conversationId || typeof summarizeFn !== "function") return;

        try {
            const total = await prisma.aiMessage.count({ where: { conversationId } });
            if (total < SUMMARY_TRIGGER_THRESHOLD) return;

            const conversation = await prisma.aiConversation.findUnique({
                where: { id: conversationId },
                select: { id: true, summary: true }
            });
            if (!conversation) return;

            const olderCount = total - SUMMARY_KEEP_RECENT;
            if (olderCount <= 0) return;

            const olderMessages = await prisma.aiMessage.findMany({
                where: { conversationId },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                take: olderCount,
                select: { role: true, content: true }
            });

            if (olderMessages.length === 0) return;

            const summary = await summarizeFn(olderMessages, conversation.summary);
            if (summary && typeof summary === "string" && summary.trim()) {
                await prisma.aiConversation.update({
                    where: { id: conversationId },
                    data: { summary: summary.trim() }
                });
            }
        } catch (error) {
            console.warn("Impossible de mettre à jour le résumé de conversation:", error.message);
        }
    }
}

module.exports = new ConversationService();
