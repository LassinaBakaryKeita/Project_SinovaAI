const GeminiService = require("../services/geminiService");

const MAX_DURATION_SECONDS = 120;

// POST /api/user/voice/transcribe
module.exports.transcribeVoice = async (req, res) => {
    try {
        const { audioBase64, mimeType, language = "auto", durationSeconds } = req.body || {};

        if (durationSeconds !== undefined && durationSeconds !== null) {
            const parsedDuration = Number(durationSeconds);
            if (!Number.isFinite(parsedDuration) || parsedDuration < 0) {
                return res.status(400).json({
                    message: "Durée audio invalide."
                });
            }
            if (parsedDuration > MAX_DURATION_SECONDS) {
                return res.status(400).json({
                    message: `L'enregistrement dépasse la durée maximale (${MAX_DURATION_SECONDS} secondes).`
                });
            }
        }

        const allowedLanguages = new Set(["auto", "fr", "en"]);
        const safeLanguage = allowedLanguages.has(language) ? language : "auto";

        const result = await GeminiService.transcribeAudio({
            audioBase64,
            mimeType,
            language: safeLanguage
        });

        if (!result.transcript) {
            return res.status(422).json({
                message: "Aucune parole intelligible n'a été détectée dans l'enregistrement."
            });
        }

        return res.status(200).json({
            transcript: result.transcript,
            language: result.language,
            model: result.model
        });
    } catch (error) {
        console.error("Erreur transcribeVoice:", error);
        const status = error.statusCode || 500;
        return res.status(status).json({
            message: error.message || "Erreur lors de la transcription vocale."
        });
    }
};
