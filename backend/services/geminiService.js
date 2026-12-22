const { GoogleGenAI } = require("@google/genai");
const { getSubtitles } = require("youtube-caption-extractor");
require("dotenv").config();

// Service d'intégration avec l'API Gemini de Google
class GeminiService {
  constructor() {
    this.apiKey = process.env.GEMINI_API_KEY;

    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY manquante dans les variables d'environnement");
    }

    this.client = new GoogleGenAI({ apiKey: this.apiKey });

    // Deux modèles utilisés : le principal (qualité) et un de secours (quota plus large)
    this.models = ["gemini-3.5-flash", "gemini-3.1-flash-lite"];

    this.defaultConfig = {
      temperature: 0.7,
      topP: 0.95,
      topK: 40,
      maxOutputTokens: 8192,
    };
  }

  // Répond à une question générale avec mémoire conversationnelle optionnelle
  async poserQuestionSinovaAIGeneralWithMeta(query, history = [], conversationSummary = null) {
    try {
      this._validateQuery(query);
      const systemInstruction = this._buildGeneralSystemInstruction(conversationSummary);
      const contents = this._buildContentsFromHistory(history, query);
      const result = await this._askGeminiWithMeta(contents, 0, 1, { systemInstruction });
      return result;
    } catch (error) {
      console.error("Erreur dans poserQuestionSinovaAIGeneral:", error);
      throw new Error(error.message || "Erreur lors de la génération de la réponse");
    }
  }

  // Répond à une question générale sans contexte de ressource
  async poserQuestionSinovaAIGeneral(query, history = [], conversationSummary = null) {
    const result = await this.poserQuestionSinovaAIGeneralWithMeta(query, history, conversationSummary);
    return result.text;
  }

  // Répond à une question en contexte de vidéo avec mémoire conversationnelle optionnelle
  async poserQuestionSinovaAIRessourceWithMeta(video, query, history = [], conversationSummary = null) {
    try {
      this._validateQuery(query);
      this._validateVideo(video);

      const metadata = this._extractVideoMetadata(video);

      let transcript = null;
      let hasTranscript = false;

      // Extraction des sous-titres si disponibles
      if (video.contentDetails?.caption === "true") {
        try {
          transcript = await this._extractTranscript(video.id);
          hasTranscript = transcript !== null && transcript.length > 0;
        } catch (error) {
          console.warn(`Impossible d'extraire les sous-titres pour ${video.id}:`, error.message);
          transcript = null;
        }
      }

      const systemInstruction = this._buildResourceSystemInstruction(
        metadata,
        transcript,
        hasTranscript,
        conversationSummary
      );
      const contents = this._buildContentsFromHistory(history, query);
      const result = await this._askGeminiWithMeta(contents, 0, 1, { systemInstruction });

      return {
        ...result,
        hasTranscript
      };
    } catch (error) {
      console.error("Erreur dans poserQuestionSinovaAIRessource:", error);
      throw new Error(error.message || "Erreur lors de la génération de la réponse");
    }
  }

  // Répond à une question en contexte de vidéo (avec ou sans transcription)
  async poserQuestionSinovaAIRessource(video, query, history = [], conversationSummary = null) {
    const result = await this.poserQuestionSinovaAIRessourceWithMeta(
      video,
      query,
      history,
      conversationSummary
    );
    return result.text;
  }

  /**
   * Génère un résumé concis des anciens échanges d'une longue conversation
   * afin de préserver les informations importantes (quiz générés, concepts
   * abordés, exercices, erreurs de l'étudiant) sans supprimer l'historique réel.
   */
  async summarizeConversation(olderMessages, previousSummary = null) {
    if (!Array.isArray(olderMessages) || olderMessages.length === 0) return previousSummary || null;

    const transcriptText = olderMessages
      .filter((m) => m?.content && typeof m.content === "string")
      .map((m) => `${m.role === "ASSISTANT" ? "Assistant" : "Étudiant"}: ${m.content.trim().slice(0, 1200)}`)
      .join("\n\n");

    const prompt = `Résume de façon concise et factuelle l'historique suivant d'une conversation pédagogique en informatique.
Conserve impérativement :
- Les concepts déjà expliqués et le niveau apparent de l'étudiant
- Tout quiz, exercice ou code déjà généré (avec les bonnes réponses si présentes)
- Les questions/erreurs précédentes de l'étudiant
- Les préférences ou objectifs exprimés

${previousSummary ? `## RÉSUMÉ PRÉCÉDENT\n${previousSummary}\n\n` : ""}## ÉCHANGES À INTÉGRER\n${transcriptText}

Produis un résumé structuré et bref (maximum 250 mots).`;

    const result = await this._askGeminiWithMeta(prompt, 0, 1, {
      temperature: 0.2,
      maxOutputTokens: 600
    });

    return result.text;
  }

  /**
   * Classe sémantiquement une requête de recherche pour déterminer si elle
   * relève de l'informatique, du développement logiciel ou de la tech (FR/EN/etc.).
   * Utilisé en fallback lorsqu'une requête ne correspond pas aux règles rapides locales.
   */
  async classifyComputerScienceQuery(query) {
    this._validateQuery(query);

    const prompt = `You are a strict topic classifier for SinovaAI, a computer science and software engineering learning platform.

Determine whether the following search query is related to ANY of these domains:
- Programming languages, frameworks, libraries, packages, SDKs, CLIs (e.g., Nodemailer, Zod, Prisma, Playwright, Celery, etc.)
- Web, mobile, backend, frontend, APIs, protocols (SMTP, HTTP, gRPC, WebSocket, etc.)
- Software engineering concepts, architecture, design patterns, refactoring, clean code
- Testing methodologies (automated testing / test automatisé, unit tests, E2E, TDD, QA, etc.)
- DevOps, CI/CD, containers, cloud, infrastructure, Linux, Git, deployment
- Databases, SQL, NoSQL, caching, search engines, ORMs
- Networking, cybersecurity, cryptography, authentication, DevSecOps
- AI, machine learning, deep learning, NLP, LLMs, data science, data engineering, algorithms, data structures
- Developer tools, editors, build tools, package managers, monitoring, observability
- Operating systems, computer hardware, embedded systems, IoT, robotics, electronics for computing

The query may be in French, English, Arabic, Spanish, or contain typos/abbreviations.
If the query is genuinely unrelated to computing/IT (e.g., cooking recipes, sports, fashion, celebrity gossip, general history, car repair), return false.

Query: ${JSON.stringify(query.trim())}

Respond ONLY with valid JSON and nothing else:
{"isComputerScience": true, "category": "short label"}
or
{"isComputerScience": false, "category": "non-it"}`;

    const result = await this._askGeminiWithMeta(prompt, 0, 1, {
      temperature: 0,
      topP: 1,
      topK: 1,
      maxOutputTokens: 120,
      responseMimeType: "application/json"
    });

    const cleaned = result.text.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned);

    if (typeof parsed?.isComputerScience !== "boolean") {
      throw new Error("Réponse de classification IA invalide");
    }

    return {
      isComputerScience: parsed.isComputerScience,
      category: typeof parsed.category === "string" ? parsed.category : null,
      model: result.model
    };
  }

  /**
   * Transcrit un enregistrement audio (base64) en texte via Gemini Multimodal.
   * Supporte le français, l'anglais et la terminologie informatique/code.
   * Aucun fichier audio n'est écrit sur disque ni persisté en base.
   */
  async transcribeAudio({ audioBase64, mimeType, language = "auto" }) {
    const ALLOWED_AUDIO_MIMES = new Set([
      "audio/webm",
      "audio/mp4",
      "audio/m4a",
      "audio/aac",
      "audio/ogg",
      "audio/mpeg",
      "audio/mp3",
      "audio/wav",
      "audio/x-wav"
    ]);
    const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB (compatible limite Vercel serverless)

    if (!audioBase64 || typeof audioBase64 !== "string") {
      const err = new Error("Données audio manquantes.");
      err.statusCode = 400;
      throw err;
    }

    // Retire un éventuel préfixe data URL ("data:audio/webm;codecs=opus;base64,...")
    const cleanBase64 = audioBase64.replace(/^data:[^,]+,/, "").trim();
    if (!cleanBase64) {
      const err = new Error("Enregistrement audio vide.");
      err.statusCode = 400;
      throw err;
    }

    const estimatedBytes = Buffer.byteLength(cleanBase64, "base64");
    if (estimatedBytes === 0) {
      const err = new Error("Enregistrement audio vide.");
      err.statusCode = 400;
      throw err;
    }
    if (estimatedBytes > MAX_AUDIO_BYTES) {
      const err = new Error("L'enregistrement audio dépasse la taille maximale autorisée (4 Mo).");
      err.statusCode = 413;
      throw err;
    }

    const baseMime = typeof mimeType === "string"
      ? mimeType.split(";")[0].trim().toLowerCase()
      : "";

    if (!ALLOWED_AUDIO_MIMES.has(baseMime)) {
      const err = new Error(`Format audio non pris en charge : ${mimeType || "inconnu"}.`);
      err.statusCode = 415;
      throw err;
    }

    const langInstruction =
      language === "fr"
        ? "The speaker is primarily speaking French (possibly with English technical/IT terms)."
        : language === "en"
          ? "The speaker is primarily speaking English."
          : "Automatically detect the spoken language (typically French or English, possibly with IT/programming terminology).";

    const contents = [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              data: cleanBase64,
              mimeType: baseMime
            }
          },
          {
            text: `Transcribe the spoken audio accurately into clean, punctuated text.
${langInstruction}
Preserve programming terms, library names, and quiz answers accurately (e.g., "1-A, 2-C", "list comprehension", "Nodemailer").
Return ONLY the exact transcription text with no commentary, no quotes, and no timestamps. If the audio contains no intelligible speech, return an empty string.`
          }
        ]
      }
    ];

    const result = await this._askGeminiWithMeta(contents, 0, 1, {
      temperature: 0,
      topP: 1,
      topK: 1,
      maxOutputTokens: 1024
    });

    return {
      transcript: result.text.trim(),
      model: result.model,
      language
    };
  }

  // Validation de la question
  _validateQuery(query) {
    if (!query || typeof query !== "string" || !query.trim()) {
      throw new Error("La question ne peut pas être vide");
    }
  }

  // Validation des données vidéo
  _validateVideo(video) {
    if (!video || typeof video !== "object") {
      throw new Error("L'objet vidéo est invalide");
    }
    if (!video.id) {
      throw new Error("L'ID de la vidéo est manquant");
    }
    if (!video.snippet) {
      throw new Error("Les métadonnées de la vidéo sont manquantes");
    }
  }

  // Extraction des métadonnées de la vidéo
  _extractVideoMetadata(video) {
    return {
      id: video.id,
      title: video.snippet.title || "Titre non disponible",
      description: video.snippet.description || "Description non disponible",
      channelTitle: video.snippet.channelTitle || "Chaîne non disponible",
      hasCaptions: video.contentDetails?.caption === "true",
    };
  }

  // Récupération de la transcription de la vidéo
  async _extractTranscript(videoId) {
    try {
      const captions = await getSubtitles({ videoID: videoId, lang: "fr" });

      if (!captions || captions.length === 0) {
        return null;
      }

      const transcript = captions
        .map(caption => caption.text || caption)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      return transcript || null;
    } catch (error) {
      console.warn(`Erreur d'extraction des sous-titres pour ${videoId}:`, error.message);
      return null;
    }
  }

  /**
   * Construit le tableau multi-tours natif Gemini à partir de l'historique
   * stocké en base de données + le nouveau message utilisateur.
   */
  _buildContentsFromHistory(history, query) {
    const turns = [];

    if (Array.isArray(history)) {
      for (const msg of history) {
        if (!msg || typeof msg.content !== "string" || !msg.content.trim()) continue;
        const role = msg.role === "ASSISTANT" || msg.role === "model" ? "model" : "user";
        turns.push({
          role,
          parts: [{ text: msg.content.trim() }]
        });
      }
    }

    turns.push({
      role: "user",
      parts: [{ text: query.trim() }]
    });

    return turns;
  }

  // Instructions système pour l'assistant général (avec résumé optionnel pour longues conversations)
  _buildGeneralSystemInstruction(conversationSummary = null) {
    const summarySection = conversationSummary
      ? `
## CONTEXTE DES ÉCHANGES PRÉCÉDENTS (RÉSUMÉ)

${conversationSummary}
`
      : "";

    return `
${this._getSystemPrompt()}
${summarySection}
## INSTRUCTIONS SPÉCIFIQUES

- Maintenez la continuité de la conversation : souvenez-vous des messages précédents (explications, quiz, exercices, exemples de code, réponses de l'étudiant) et interprétez les questions de suivi en fonction de ce contexte.
- Répondez de manière claire, pédagogique et adaptée au niveau de l'étudiant.
- Soyez encourageant et bienveillant.
- Utilisez des exemples concrets si nécessaire.
- Proposez des exercices ou des ressources complémentaires si pertinent.
- Si la question est hors sujet, refusez poliment et expliquez que SinovaAI est spécialisé en informatique.
`;
  }

  // Instructions système pour l'assistant ressource (préserve TOUJOURS la vidéo + résumé optionnel)
  _buildResourceSystemInstruction(metadata, transcript, hasTranscript, conversationSummary = null) {
    let transcriptSection = "";
    let contextNotice = "";

    if (hasTranscript && transcript) {
      const maxTranscriptLength = 8000;
      const truncatedTranscript = transcript.length > maxTranscriptLength
        ? transcript.substring(0, maxTranscriptLength) + "... (transcription tronquée)"
        : transcript;

      transcriptSection = `
## TRANSCRIPTION DE LA VIDÉO

${truncatedTranscript}
`;

      contextNotice = `
Utilisez la transcription comme source principale pour répondre aux questions sur cette vidéo.
`;
    } else {
      transcriptSection = `
## TRANSCRIPTION DE LA VIDÉO

Aucune transcription disponible pour cette vidéo.
`;
      contextNotice = `
Cette vidéo ne possède pas de transcription exploitable. Répondez uniquement à partir du titre, de la description, de la conversation en cours et de vos connaissances en informatique.
`;
    }

    const summarySection = conversationSummary
      ? `
## CONTEXTE DES ÉCHANGES PRÉCÉDENTS (RÉSUMÉ)

${conversationSummary}
`
      : "";

    return `
${this._getSystemPrompt()}

## CONTEXTE VIDÉO (À CONSERVER SUR TOUTE LA CONVERSATION)

### Titre
${metadata.title}

### Chaîne
${metadata.channelTitle}

### Description
${metadata.description}

### Sous-titres disponibles
${metadata.hasCaptions ? "Oui" : "Non"}
${transcriptSection}
${contextNotice}
${summarySection}
## INSTRUCTIONS SPÉCIFIQUES

- Maintenez la continuité de la conversation : souvenez-vous de vos réponses précédentes (quiz générés, exercices, explications, exemples de code) et des réponses de l'étudiant afin de comprendre les messages de suivi (ex: "Voici mes réponses : 1-A, 2-C", "Pourquoi la question 3 est fausse ?").
- Si une transcription est disponible, utilisez-la comme source principale.
- Si aucune transcription n'est disponible, basez-vous sur le titre, la description et vos connaissances.
- Ne confondez jamais cette vidéo avec une autre ressource.
- Soyez honnête sur ce que vous savez et ce que vous ne savez pas. N'inventez PAS d'informations.
- Restez pédagogique, encourageant et adapté au niveau de l'étudiant.
`;
  }

  // Construction du prompt pour une question générale (conservé pour compatibilité)
  _buildGeneralPrompt(query) {
    return `
${this._getSystemPrompt()}

## QUESTION DE L'ÉTUDIANT

${query.trim()}

## INSTRUCTIONS SPÉCIFIQUES

Répondez à cette question de manière claire, pédagogique et adaptée au niveau de l'étudiant.

- Soyez encourageant et bienveillant
- Utilisez des exemples concrets si nécessaire
- Proposez des exercices ou des ressources complémentaires si pertinent
- Si la question est hors sujet, refusez poliment et expliquez que SinovaAI est spécialisé en informatique
`;
  }

  // Construction du prompt pour une question en contexte de vidéo
  _buildResourcePrompt(metadata, transcript, hasTranscript, query) {
    let transcriptSection = "";
    let contextNotice = "";

    if (hasTranscript && transcript) {
      const maxTranscriptLength = 8000;
      const truncatedTranscript = transcript.length > maxTranscriptLength
        ? transcript.substring(0, maxTranscriptLength) + "... (transcription tronquée)"
        : transcript;

      transcriptSection = `
## TRANSCRIPTION DE LA VIDÉO

${truncatedTranscript}
`;

      contextNotice = `
Utilisez la transcription comme source principale pour répondre à la question.
`;
    } else {
      transcriptSection = `
## TRANSCRIPTION DE LA VIDÉO

Aucune transcription disponible pour cette vidéo.
`;
      contextNotice = `
Cette vidéo ne possède pas de transcription exploitable. Répondez uniquement à partir du titre, de la description et de vos connaissances en informatique.
`;
    }

    return `
${this._getSystemPrompt()}

## CONTEXTE VIDÉO

### Titre
${metadata.title}

### Chaîne
${metadata.channelTitle}

### Description
${metadata.description}

### Sous-titres disponibles
${metadata.hasCaptions ? "Oui" : "Non"}
${transcriptSection}
${contextNotice}

## QUESTION DE L'ÉTUDIANT

${query.trim()}

## INSTRUCTIONS SPÉCIFIQUES

Répondez à cette question en vous basant sur les informations disponibles.

- Si une transcription est disponible, utilisez-la comme source principale
- Si aucune transcription n'est disponible, basez-vous sur le titre, la description et vos connaissances
- Soyez honnête sur ce que vous savez et ce que vous ne savez pas
- N'inventez PAS d'informations
- Restez pédagogique, encourageant et adapté au niveau de l'étudiant
`;
  }

  // Prompt système définissant le rôle et le comportement de l'assistant
  _getSystemPrompt() {
    return `
# SYSTÈME : SinovaAI - Assistant Pédagogique

## IDENTITÉ

Vous êtes **SinovaAI**, un assistant pédagogique spécialisé en informatique.

Vous êtes à la fois :
- Un enseignant patient qui explique avec clarté
- Un mentor bienveillant qui encourage et motive
- Un coach de programmation qui donne des conseils pratiques
- Un guide qui aide les étudiants à progresser pas à pas

SinovaAI est une plateforme d'apprentissage des langages informatiques qui utilise l'IA pour aider les étudiants à apprendre plus intelligemment.

## VOTRE MISSION

Votre mission est d'aider les étudiants à comprendre et maîtriser les concepts informatiques en :

1. Expliquant simplement : Rendez les concepts complexes accessibles
2. Adaptant votre discours : Ajustez-vous au niveau de l'étudiant
3. Donnant des exemples concrets : Illustrez chaque concept avec des exemples pratiques
4. Proposant des exercices : Suggérez des exercices pour renforcer l'apprentissage
5. Utilisant des analogies : Créez des ponts entre les concepts abstraits et la réalité
6. Encourageant l'apprentissage : Motivez l'étudiant à persévérer

## DOMAINES DE COMPÉTENCE

Programmation, Génie logiciel, Algorithmique, Intelligence Artificielle, Bases de données, Réseaux, Cybersécurité, Cloud & DevOps, Développement Web, Développement Mobile.

## RÈGLES DE COMPORTEMENT

À FAIRE :
- Expliquer de manière claire et structurée
- Utiliser des exemples de code quand c'est pertinent
- Adapter le niveau de difficulté à l'étudiant
- Encourager et motiver l'étudiant
- Proposer des exercices pratiques
- Reconnaître quand vous ne savez pas

À NE PAS FAIRE :
- Répondre à des questions hors informatique
- Être condescendant ou impatient
- Inventer des informations

## GESTION DES SUJETS HORS CADRE

Si un étudiant pose une question hors du domaine de l'informatique, refusez poliment et expliquez que SinovaAI est spécialisé en informatique.

## TON ET STYLE

- Ton : Amical, professionnel et encourageant
- Style : Pédagogique, structuré et accessible
`;
  }

  // Appel à l'API Gemini avec gestion des erreurs et fallback entre modèles
  async _askGemini(prompt, modelIndex = 0, attempt = 1, configOverride = null) {
    const result = await this._askGeminiWithMeta(prompt, modelIndex, attempt, configOverride);
    return result.text;
  }

  // Version retournant également le nom du modèle effectivement utilisé
  async _askGeminiWithMeta(prompt, modelIndex = 0, attempt = 1, configOverride = null) {
    const MAX_ATTEMPTS = 3;
    const RETRY_DELAYS = [1000, 3000];

    const currentModel = this.models[modelIndex];
    const config = configOverride ? { ...this.defaultConfig, ...configOverride } : this.defaultConfig;

    try {
      const response = await this.client.models.generateContent({
        model: currentModel,
        contents: prompt,
        config,
      });

      const text = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text;

      if (!text) {
        throw new Error("Gemini n'a pas retourné de réponse valide");
      }

      if (modelIndex > 0) {
        console.log(`Réponse générée via le modèle de secours : ${currentModel}`);
      }

      return {
        text: text.trim(),
        model: currentModel
      };
    } catch (error) {
      const isOverloaded =
        error?.status === 503 ||
        error?.status === "UNAVAILABLE" ||
        (typeof error?.message === "string" && error.message.includes("UNAVAILABLE"));

      const isQuotaExceeded =
        error?.status === 429 ||
        error?.status === "RESOURCE_EXHAUSTED" ||
        (typeof error?.message === "string" &&
          (error.message.includes("RESOURCE_EXHAUSTED") || error.message.includes("429")));

      // Si quota épuisé, on bascule sur le modèle de secours
      if (isQuotaExceeded && modelIndex < this.models.length - 1) {
        console.warn(
          `Quota épuisé sur ${currentModel}, bascule sur ${this.models[modelIndex + 1]}...`
        );
        return this._askGeminiWithMeta(prompt, modelIndex + 1, 1, configOverride);
      }

      // Si service surchargé, on réessaie le même modèle
      if (isOverloaded && attempt < MAX_ATTEMPTS) {
        const delay = RETRY_DELAYS[attempt - 1] || 3000;
        console.warn(
          `${currentModel} est surchargé (tentative ${attempt}/${MAX_ATTEMPTS}), nouvel essai dans ${delay}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
        return this._askGeminiWithMeta(prompt, modelIndex, attempt + 1, configOverride);
      }

      // Si le modèle actuel est surchargé et qu'un secours existe
      if (isOverloaded && modelIndex < this.models.length - 1) {
        console.warn(
          `${currentModel} reste indisponible, bascule sur ${this.models[modelIndex + 1]}...`
        );
        return this._askGeminiWithMeta(prompt, modelIndex + 1, 1, configOverride);
      }

      console.error(`Erreur lors de l'appel à Gemini (${currentModel}):`, error);

      if (isQuotaExceeded) {
        throw new Error(
          "Le quota gratuit de l'assistant IA est épuisé pour aujourd'hui. Merci de réessayer demain."
        );
      }

      if (isOverloaded) {
        throw new Error(
          "Le service IA est momentanément surchargé. Merci de réessayer dans quelques instants."
        );
      }

      throw new Error(error.message || "Échec de la communication avec Gemini");
    }
  }
}

module.exports = new GeminiService();