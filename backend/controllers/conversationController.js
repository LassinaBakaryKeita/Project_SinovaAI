const ConversationService = require("../services/conversationService");

function normalizeAssistantType(rawType) {
    if (!rawType) return "GENERAL";
    const upper = String(rawType).trim().toUpperCase();
    if (upper === "GENERAL" || upper === "RESOURCE") return upper;
    return null;
}

// GET /api/user/conversations?assistantType=GENERAL|RESOURCE&videoId=...&limit=30&offset=0
module.exports.listConversations = async (req, res) => {
    try {
        const assistantType = normalizeAssistantType(req.query.assistantType);
        if (!assistantType) {
            return res.status(400).json({
                message: "Type d'assistant invalide (attendu : GENERAL ou RESOURCE)."
            });
        }

        const videoId = req.query.videoId ? String(req.query.videoId).trim() : null;
        const limit = req.query.limit ? parseInt(req.query.limit, 10) : 30;
        const offset = req.query.offset ? parseInt(req.query.offset, 10) : 0;

        const result = await ConversationService.listConversations({
            userId: req.userId,
            assistantType,
            youtubeVideoId: videoId,
            limit,
            offset
        });

        return res.status(200).json(result);
    } catch (error) {
        console.error("Erreur listConversations:", error);
        return res.status(500).json({
            message: "Erreur lors de la récupération des conversations."
        });
    }
};

// POST /api/user/conversations
module.exports.createConversation = async (req, res) => {
    try {
        const assistantType = normalizeAssistantType(req.body?.assistantType);
        if (!assistantType) {
            return res.status(400).json({
                message: "Type d'assistant invalide (attendu : GENERAL ou RESOURCE)."
            });
        }

        const { videoId, videoData, title } = req.body || {};

        if (assistantType === "RESOURCE" && !videoId) {
            return res.status(400).json({
                message: "videoId est requis pour créer une conversation de ressource."
            });
        }

        const conversation = await ConversationService.createConversation({
            userId: req.userId,
            assistantType,
            youtubeVideoId: videoId || null,
            videoData: videoData || null,
            title: title || null
        });

        return res.status(201).json(conversation);
    } catch (error) {
        console.error("Erreur createConversation:", error);
        return res.status(500).json({
            message: error.message || "Erreur lors de la création de la conversation."
        });
    }
};

// GET /api/user/conversations/:id
module.exports.getConversation = async (req, res) => {
    try {
        const conversationId = parseInt(req.params.id, 10);
        if (!Number.isInteger(conversationId) || conversationId <= 0) {
            return res.status(400).json({
                message: "Identifiant de conversation invalide."
            });
        }

        const limit = req.query.limit ? parseInt(req.query.limit, 10) : 100;
        const offset = req.query.offset ? parseInt(req.query.offset, 10) : 0;

        const conversation = await ConversationService.getConversationWithMessages({
            userId: req.userId,
            conversationId,
            limit,
            offset
        });

        if (!conversation) {
            return res.status(404).json({
                message: "Conversation introuvable."
            });
        }

        return res.status(200).json(conversation);
    } catch (error) {
        console.error("Erreur getConversation:", error);
        return res.status(500).json({
            message: "Erreur lors de la récupération de la conversation."
        });
    }
};

// PATCH /api/user/conversations/:id
module.exports.renameConversation = async (req, res) => {
    try {
        const conversationId = parseInt(req.params.id, 10);
        const { title } = req.body || {};

        if (!Number.isInteger(conversationId) || conversationId <= 0) {
            return res.status(400).json({
                message: "Identifiant de conversation invalide."
            });
        }

        if (!title || typeof title !== "string" || !title.trim()) {
            return res.status(400).json({
                message: "Le nouveau titre ne peut pas être vide."
            });
        }

        const updated = await ConversationService.renameConversation({
            userId: req.userId,
            conversationId,
            title
        });

        if (!updated) {
            return res.status(404).json({
                message: "Conversation introuvable."
            });
        }

        return res.status(200).json(updated);
    } catch (error) {
        console.error("Erreur renameConversation:", error);
        return res.status(500).json({
            message: "Erreur lors du renommage de la conversation."
        });
    }
};

// DELETE /api/user/conversations/:id
module.exports.deleteConversation = async (req, res) => {
    try {
        const conversationId = parseInt(req.params.id, 10);
        if (!Number.isInteger(conversationId) || conversationId <= 0) {
            return res.status(400).json({
                message: "Identifiant de conversation invalide."
            });
        }

        const deleted = await ConversationService.deleteConversation({
            userId: req.userId,
            conversationId
        });

        if (!deleted) {
            return res.status(404).json({
                message: "Conversation introuvable."
            });
        }

        return res.status(200).json({
            message: "Conversation supprimée avec succès.",
            deletedId: conversationId
        });
    } catch (error) {
        console.error("Erreur deleteConversation:", error);
        return res.status(500).json({
            message: "Erreur lors de la suppression de la conversation."
        });
    }
};
