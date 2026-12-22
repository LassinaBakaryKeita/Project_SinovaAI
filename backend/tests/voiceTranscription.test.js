const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || "test-key";

const GeminiService = require("../services/geminiService");
const voiceController = require("../controllers/voiceController");

function createMockRes() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
}

test("transcribeAudio validates missing audio, unsupported mimeType, and oversized payload", async () => {
    await assert.rejects(
        () => GeminiService.transcribeAudio({ audioBase64: "", mimeType: "audio/webm" }),
        (err) => err.statusCode === 400
    );

    const sampleBase64 = Buffer.from("fake-audio-bytes").toString("base64");

    await assert.rejects(
        () => GeminiService.transcribeAudio({ audioBase64: sampleBase64, mimeType: "application/exe" }),
        (err) => err.statusCode === 415
    );

    // > 4 MB payload rejected with 413
    const hugeBase64 = Buffer.alloc(4 * 1024 * 1024 + 64, 1).toString("base64");
    await assert.rejects(
        () => GeminiService.transcribeAudio({ audioBase64: hugeBase64, mimeType: "audio/webm" }),
        (err) => err.statusCode === 413
    );
});

test("transcribeAudio normalizes data URL + codecs and returns clean transcript", async () => {
    const originalAsk = GeminiService._askGeminiWithMeta;
    let capturedContents = null;

    GeminiService._askGeminiWithMeta = async (contents) => {
        capturedContents = contents;
        return {
            text: "Explique-moi la différence entre une pile et une file.",
            model: "gemini-3.5-flash"
        };
    };

    try {
        const audioPayload = Buffer.from("webm-opus-audio").toString("base64");
        const result = await GeminiService.transcribeAudio({
            audioBase64: `data:audio/webm;codecs=opus;base64,${audioPayload}`,
            mimeType: "audio/webm;codecs=opus",
            language: "fr"
        });

        assert.equal(result.transcript, "Explique-moi la différence entre une pile et une file.");
        assert.equal(result.model, "gemini-3.5-flash");
        assert.equal(result.language, "fr");
        assert.equal(capturedContents[0].parts[0].inlineData.mimeType, "audio/webm");
        assert.equal(capturedContents[0].parts[0].inlineData.data, audioPayload);
    } finally {
        GeminiService._askGeminiWithMeta = originalAsk;
    }
});

test("voiceController enforces duration limits and handles empty speech gracefully", async () => {
    const resTooLong = createMockRes();
    await voiceController.transcribeVoice(
        {
            body: {
                audioBase64: "AAAA",
                mimeType: "audio/webm",
                durationSeconds: 300
            }
        },
        resTooLong
    );
    assert.equal(resTooLong.statusCode, 400);

    const originalTranscribe = GeminiService.transcribeAudio;
    GeminiService.transcribeAudio = async () => ({ transcript: "", model: "gemini-3.5-flash", language: "auto" });

    try {
        const resSilent = createMockRes();
        await voiceController.transcribeVoice(
            {
                body: {
                    audioBase64: "AAAA",
                    mimeType: "audio/webm",
                    durationSeconds: 3
                }
            },
            resSilent
        );
        assert.equal(resSilent.statusCode, 422);
    } finally {
        GeminiService.transcribeAudio = originalTranscribe;
    }
});
