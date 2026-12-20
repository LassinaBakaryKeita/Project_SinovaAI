const { prisma } = require("../config/prisma");

// Convertit une durée ISO-8601 (ex: "PT12M30S") en secondes.
function parseDurationToSeconds(isoDuration) {
  if (!isoDuration) return 0;

  const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return 0;

  const hours = parseInt(match[1]) || 0;
  const minutes = parseInt(match[2]) || 0;
  const seconds = parseInt(match[3]) || 0;

  return hours * 3600 + minutes * 60 + seconds;
}

class TrackingService {

  /**
   * Enregistre une recherche effectuée par l'utilisateur (classique ou
   * personnalisée), qu'elle ait abouti ou non — une recherche qui échoue
   * est une donnée tout aussi utile pour entraîner un futur modèle de
   * recommandation.
   */
  async logSearchHistory(userId, motCle, typeRecherche) {
    if (!userId || !motCle?.trim()) return;

    try {
      await prisma.searchHistory.create({
        data: {
          userId,
          motCle: motCle.trim(),
          typeRecherche
        }
      });
    } catch (error) {
      // On ne bloque jamais la réponse principale pour un souci de logging.
      console.error("Erreur lors de l'enregistrement de l'historique de recherche:", error);
    }
  }

  _buildExternalId(source, externalResourceId) {
    return source === "YouTube"
      ? `youtube:${externalResourceId}`
      : `doc:${externalResourceId}`;
  }

  async _upsertRessource({ externalId, titre, description, duree, source, popularity, proprietaire, niveauDifficulte }) {
    return prisma.ressource.upsert({
      where: { externalId },
      update: {
        titre,
        description,
        popularity: popularity ?? 0
      },
      create: {
        externalId,
        titre: titre || "Titre non disponible",
        description: description || "",
        duree: duree || 0,
        source,
        popularity: popularity ?? 0,
        proprietaire: proprietaire || "Inconnu",
        niveauDifficulte: niveauDifficulte || "Tous niveaux"
      }
    });
  }

  /**
   * Appelé quand un utilisateur consulte une vidéo (arrivée sur la page
   * video-detail). Crée/retrouve la Ressource correspondante, met à jour
   * la date de consultation, et marque le feedback de recommandation
   * comme "cliqué".
   */
  async logVideoVisit(userId, videoData) {
    if (!userId || !videoData?.id) return null;

    try {
      const externalId = this._buildExternalId("YouTube", videoData.id);

      const ressource = await this._upsertRessource({
        externalId,
        titre: videoData.title,
        description: videoData.description,
        duree: parseDurationToSeconds(videoData.duration),
        source: "YouTube",
        popularity: videoData.popularity,
        proprietaire: videoData.tag,
        niveauDifficulte: videoData.level
      });

      await prisma.userActivity.upsert({
        where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
        update: { dateConsultation: new Date() },
        create: { userId, ressourceId: ressource.id }
      });

      await prisma.recommendationFeedback.upsert({
        where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
        update: { clique: true },
        create: { userId, ressourceId: ressource.id, clique: true }
      });

      return ressource;
    } catch (error) {
      console.error("Erreur lors de l'enregistrement de la visite vidéo:", error);
      return null;
    }
  }

  /**
   * Enregistre une interaction avec l'assistant IA lié à une ressource vidéo
   * dans la table centralisée `ai_interaction`, tout en incrémentant de façon
   * atomique `user_activity.nombre_question_ia` dans la même transaction.
   *
   * - Préserve le texte exact de la question soumise.
   * - Supporte la concurrence (chaque question = une ligne distincte).
   * - Supporte l'idempotence via `clientRequestId` (évite les doublons).
   * - Ne bloque jamais la réponse IA en cas d'erreur de tracking.
   */
  async logResourceInteraction({
    userId,
    youtubeVideoId,
    videoData = null,
    question,
    response = null,
    sessionId = null,
    metadata = null,
    clientRequestId = null
  }) {
    if (!userId || !youtubeVideoId || typeof question !== "string" || !question.trim()) {
      return null;
    }

    const cleanSessionId = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim().slice(0, 128) : null;
    const cleanClientRequestId = typeof clientRequestId === "string" && clientRequestId.trim()
      ? clientRequestId.trim().slice(0, 128)
      : null;

    try {
      const externalId = this._buildExternalId("YouTube", youtubeVideoId);
      let ressource = await prisma.ressource.findUnique({ where: { externalId } });

      // Si la visite n'a pas encore créé la ressource (ex: requête concurrente),
      // on l'upsert à partir de videoData pour ne perdre aucune question.
      if (!ressource && videoData) {
        ressource = await this._upsertRessource({
          externalId,
          titre: videoData.title,
          description: videoData.description,
          duree: parseDurationToSeconds(videoData.duration),
          source: "YouTube",
          popularity: videoData.popularity,
          proprietaire: videoData.tag || videoData.ownerName,
          niveauDifficulte: videoData.level
        });
      }

      if (!ressource) return null;

      return await prisma.$transaction(async (tx) => {
        if (cleanClientRequestId) {
          const existing = await tx.aiInteraction.findUnique({
            where: { clientRequestId: cleanClientRequestId }
          });
          if (existing) return existing;
        }

        const activity = await tx.userActivity.upsert({
          where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
          update: { dateConsultation: new Date() },
          create: { userId, ressourceId: ressource.id }
        });

        const interaction = await tx.aiInteraction.create({
          data: {
            userId,
            ressourceId: ressource.id,
            userActivityId: activity.id,
            assistantType: "RESOURCE",
            sessionId: cleanSessionId,
            question,
            response: typeof response === "string" ? response : null,
            metadata: metadata && typeof metadata === "object" ? metadata : null,
            clientRequestId: cleanClientRequestId
          }
        });

        await tx.userActivity.update({
          where: { id: activity.id },
          data: { nombreQuestionIA: { increment: 1 } }
        });

        return interaction;
      });
    } catch (error) {
      // Conflit d'unicité sur clientRequestId en cas de double soumission concurrente :
      // la question est déjà enregistrée, on ignore silencieusement sans incrémenter.
      if (error?.code === "P2002" && cleanClientRequestId) {
        return prisma.aiInteraction.findUnique({
          where: { clientRequestId: cleanClientRequestId }
        }).catch(() => null);
      }

      console.error("Erreur lors de l'enregistrement de l'interaction IA ressource:", error);
      return null;
    }
  }

  /**
   * Enregistre une interaction avec l'assistant IA généraliste dans la table
   * centralisée `ai_interaction`.
   */
  async logGeneralInteraction({
    userId,
    question,
    response = null,
    sessionId = null,
    metadata = null,
    clientRequestId = null
  }) {
    if (!userId || typeof question !== "string" || !question.trim()) {
      return null;
    }

    const cleanSessionId = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim().slice(0, 128) : null;
    const cleanClientRequestId = typeof clientRequestId === "string" && clientRequestId.trim()
      ? clientRequestId.trim().slice(0, 128)
      : null;

    try {
      if (cleanClientRequestId) {
        const existing = await prisma.aiInteraction.findUnique({
          where: { clientRequestId: cleanClientRequestId }
        });
        if (existing) return existing;
      }

      return await prisma.aiInteraction.create({
        data: {
          userId,
          ressourceId: null,
          userActivityId: null,
          assistantType: "GENERAL",
          sessionId: cleanSessionId,
          question,
          response: typeof response === "string" ? response : null,
          metadata: metadata && typeof metadata === "object" ? metadata : null,
          clientRequestId: cleanClientRequestId
        }
      });
    } catch (error) {
      if (error?.code === "P2002" && cleanClientRequestId) {
        return prisma.aiInteraction.findUnique({
          where: { clientRequestId: cleanClientRequestId }
        }).catch(() => null);
      }

      console.error("Erreur lors de l'enregistrement de l'interaction IA générale:", error);
      return null;
    }
  }

  /**
   * Conservé pour compatibilité descendante : incrémente uniquement le
   * compteur de questions posées pour une vidéo donnée.
   */
  async incrementQuestionCount(userId, youtubeVideoId) {
    if (!userId || !youtubeVideoId) return;

    try {
      const externalId = this._buildExternalId("YouTube", youtubeVideoId);
      const ressource = await prisma.ressource.findUnique({ where: { externalId } });
      if (!ressource) return;

      await prisma.userActivity.update({
        where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
        data: { nombreQuestionIA: { increment: 1 } }
      });
    } catch (error) {
      console.error("Erreur lors de l'incrémentation du nombre de questions IA:", error);
    }
  }

  /**
   * Ajoute du temps de visionnage (en secondes) à une vidéo pour un
   * utilisateur donné. Additionne au temps déjà enregistré (n'écrase pas).
   */
  async addWatchTime(userId, youtubeVideoId, secondsSpent) {
    const roundedSeconds = Math.round(secondsSpent);
    if (!userId || !youtubeVideoId || !roundedSeconds || roundedSeconds <= 0) return;

    try {
      const externalId = this._buildExternalId("YouTube", youtubeVideoId);
      const ressource = await prisma.ressource.findUnique({ where: { externalId } });
      if (!ressource) return;

      await prisma.userActivity.update({
        where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
        data: { tempsPasse: { increment: roundedSeconds } }
      });

      await prisma.recommendationFeedback.update({
        where: { userId_ressourceId: { userId, ressourceId: ressource.id } },
        data: { tempsVisionnage: { increment: roundedSeconds } }
      });
    } catch (error) {
      console.error("Erreur lors de l'enregistrement du temps de visionnage:", error);
    }
  }
}

module.exports = new TrackingService();