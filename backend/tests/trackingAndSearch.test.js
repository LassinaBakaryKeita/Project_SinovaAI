const test = require("node:test");
const assert = require("node:assert/strict");

// Mock minimal env so GeminiService initializes without calling real network APIs
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || "test-key";

const { prisma } = require("../config/prisma");
const TrackingService = require("../services/trackingService");
const GeminiService = require("../services/geminiService");
const RecommendationService = require("../services/recommendationService");

/**
 * Crée un mock Prisma en mémoire simulant les tables `ressource`,
 * `user_activity` et `ai_interaction` avec support transactionnel basique.
 */
function createInMemoryPrismaMock() {
    let nextRessourceId = 1;
    let nextActivityId = 1;
    let nextInteractionId = 1;

    const ressources = new Map(); // externalId -> row
    const activities = new Map(); // `${userId}:${ressourceId}` -> row
    const interactions = []; // array of rows
    const clientRequestIds = new Set();

    const mock = {
        ressource: {
            async findUnique({ where }) {
                return ressources.get(where.externalId) || null;
            },
            async upsert({ where, update, create }) {
                const existing = ressources.get(where.externalId);
                if (existing) {
                    const updated = { ...existing, ...update };
                    ressources.set(where.externalId, updated);
                    return updated;
                }
                const created = { id: nextRessourceId++, ...create };
                ressources.set(where.externalId, created);
                return created;
            }
        },
        userActivity: {
            async upsert({ where, update, create }) {
                const key = `${where.userId_ressourceId.userId}:${where.userId_ressourceId.ressourceId}`;
                const existing = activities.get(key);
                if (existing) {
                    const updated = { ...existing, ...update };
                    activities.set(key, updated);
                    return updated;
                }
                const created = {
                    id: nextActivityId++,
                    userId: create.userId,
                    ressourceId: create.ressourceId,
                    dateConsultation: new Date(),
                    tempsPasse: 0,
                    nombreQuestionIA: 0
                };
                activities.set(key, created);
                return created;
            },
            async update({ where, data }) {
                let target = null;
                if (where.id !== undefined) {
                    for (const row of activities.values()) {
                        if (row.id === where.id) {
                            target = row;
                            break;
                        }
                    }
                } else if (where.userId_ressourceId) {
                    const key = `${where.userId_ressourceId.userId}:${where.userId_ressourceId.ressourceId}`;
                    target = activities.get(key) || null;
                }
                if (!target) throw new Error("UserActivity not found");
                if (data.nombreQuestionIA?.increment !== undefined) {
                    target.nombreQuestionIA += data.nombreQuestionIA.increment;
                }
                return target;
            }
        },
        aiInteraction: {
            async findUnique({ where }) {
                if (where.clientRequestId) {
                    return interactions.find((r) => r.clientRequestId === where.clientRequestId) || null;
                }
                return null;
            },
            async create({ data }) {
                if (data.clientRequestId && clientRequestIds.has(data.clientRequestId)) {
                    const err = new Error("Unique constraint failed on client_request_id");
                    err.code = "P2002";
                    throw err;
                }
                if (data.clientRequestId) clientRequestIds.add(data.clientRequestId);
                const row = {
                    id: nextInteractionId++,
                    ...data,
                    createdAt: new Date()
                };
                interactions.push(row);
                return row;
            }
        },
        async $transaction(fn) {
            return fn(mock);
        },
        _state: { ressources, activities, interactions }
    };

    return mock;
}

function patchPrisma(mock) {
    const originals = {
        ressource: prisma.ressource,
        userActivity: prisma.userActivity,
        aiInteraction: prisma.aiInteraction,
        $transaction: prisma.$transaction,
        technology: prisma.technology
    };

    prisma.ressource = mock.ressource;
    prisma.userActivity = mock.userActivity;
    prisma.aiInteraction = mock.aiInteraction;
    prisma.$transaction = mock.$transaction;
    if (mock.technology) prisma.technology = mock.technology;

    return () => {
        prisma.ressource = originals.ressource;
        prisma.userActivity = originals.userActivity;
        prisma.aiInteraction = originals.aiInteraction;
        prisma.$transaction = originals.$transaction;
        prisma.technology = originals.technology;
    };
}

test("records 10 exact resource AI questions and keeps nombre_question_ia consistent", async () => {
    const mock = createInMemoryPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const videoData = {
            id: "vid123",
            title: "Python for Beginners",
            description: "Learn Python basics",
            duration: "PT15M0S",
            tag: "PythonChannel",
            level: "Débutant",
            popularity: 85
        };

        const questions = [
            "I didn't understand lists",
            "How do list comprehensions work?",
            "What is the difference between a list and a tuple?",
            "Can a list contain dictionaries?",
            "Why did append return None?",
            "How do I reverse a list in place?",
            "What is slicing syntax?",
            "How to copy a list without mutating the original?",
            "When should I use a set instead of a list?",
            "Give me a quick exercise on lists."
        ];

        // Envoi concurrent des 10 questions
        await Promise.all(
            questions.map((q, i) =>
                TrackingService.logResourceInteraction({
                    userId: 42,
                    youtubeVideoId: "vid123",
                    videoData,
                    question: q,
                    response: `Answer ${i + 1}`,
                    sessionId: "sess-python-1",
                    metadata: { model: "gemini-3.5-flash", hasTranscript: true },
                    clientRequestId: `req-${i + 1}`
                })
            )
        );

        const stored = mock._state.interactions;
        assert.equal(stored.length, 10);
        assert.deepEqual(
            stored.map((r) => r.question).sort(),
            [...questions].sort()
        );
        assert.ok(stored.every((r) => r.assistantType === "RESOURCE"));
        assert.ok(stored.every((r) => r.userId === 42));
        assert.ok(stored.every((r) => r.sessionId === "sess-python-1"));
        assert.ok(stored.every((r) => r.createdAt instanceof Date));

        const activity = [...mock._state.activities.values()][0];
        assert.equal(activity.nombreQuestionIA, 10);
    } finally {
        restore();
    }
});

test("deduplicates concurrent duplicate clientRequestId without double-incrementing", async () => {
    const mock = createInMemoryPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const videoData = { id: "vidDup", title: "Node.js", description: "Intro", duration: "PT5M" };

        await Promise.all([
            TrackingService.logResourceInteraction({
                userId: 7,
                youtubeVideoId: "vidDup",
                videoData,
                question: "What is the event loop?",
                response: "It processes callbacks.",
                clientRequestId: "dup-key-1"
            }),
            TrackingService.logResourceInteraction({
                userId: 7,
                youtubeVideoId: "vidDup",
                videoData,
                question: "What is the event loop?",
                response: "It processes callbacks.",
                clientRequestId: "dup-key-1"
            })
        ]);

        assert.equal(mock._state.interactions.length, 1);
        const activity = [...mock._state.activities.values()][0];
        assert.equal(activity.nombreQuestionIA, 1);
    } finally {
        restore();
    }
});

test("records general AI assistant interactions with idempotency and ignores anonymous calls", async () => {
    const mock = createInMemoryPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const anonResult = await TrackingService.logGeneralInteraction({
            userId: undefined,
            question: "Should not be stored"
        });
        assert.equal(anonResult, null);
        assert.equal(mock._state.interactions.length, 0);

        await TrackingService.logGeneralInteraction({
            userId: 99,
            question: "Explain SOLID principles",
            response: "SOLID stands for...",
            sessionId: "gen-session-1",
            metadata: { model: "gemini-3.5-flash" },
            clientRequestId: "gen-req-1"
        });

        // Rejeu idempotent
        await TrackingService.logGeneralInteraction({
            userId: 99,
            question: "Explain SOLID principles",
            response: "SOLID stands for...",
            sessionId: "gen-session-1",
            metadata: { model: "gemini-3.5-flash" },
            clientRequestId: "gen-req-1"
        });

        assert.equal(mock._state.interactions.length, 1);
        const row = mock._state.interactions[0];
        assert.equal(row.assistantType, "GENERAL");
        assert.equal(row.userId, 99);
        assert.equal(row.ressourceId, null);
        assert.equal(row.userActivityId, null);
        assert.equal(row.question, "Explain SOLID principles");
        assert.equal(row.response, "SOLID stands for...");
        assert.equal(row.sessionId, "gen-session-1");
        assert.deepEqual(row.metadata, { model: "gemini-3.5-flash" });
    } finally {
        restore();
    }
});

test("search classification handles French/English CS terms, libraries via AI fallback, cache, and off-topic queries", async () => {
    const mock = createInMemoryPrismaMock();
    mock.technology = {
        async findMany() {
            return [
                { name: "Python", slug: "python" },
                { name: "JavaScript", slug: "javascript" },
                { name: "Node.js", slug: "nodejs" }
            ];
        }
    };
    const restore = patchPrisma(mock);

    const originalClassify = GeminiService.classifyComputerScienceQuery;
    let aiCalls = 0;
    GeminiService.classifyComputerScienceQuery = async (q) => {
        aiCalls++;
        const lower = q.toLowerCase();
        if (lower.includes("nodemailer") || lower.includes("playwright")) {
            return { isComputerScience: true, category: "library", model: "gemini-3.5-flash" };
        }
        return { isComputerScience: false, category: "non-it", model: "gemini-3.5-flash" };
    };

    try {
        // Taxonomie locale (accents normalisés)
        const automatedFr = await RecommendationService.isComputerScienceQuery("test automatisé");
        assert.equal(automatedFr.isValid, true);
        assert.equal(automatedFr.source, "taxonomy");

        const automatedNoAccent = await RecommendationService.isComputerScienceQuery("tests automatises");
        assert.equal(automatedNoAccent.isValid, true);

        const secFr = await RecommendationService.isComputerScienceQuery("sécurité réseau");
        assert.equal(secFr.isValid, true);

        // Fallback sémantique IA pour librairie non présente en DB ni en taxonomie
        const nodemailer1 = await RecommendationService.isComputerScienceQuery("Nodemailer");
        assert.equal(nodemailer1.isValid, true);
        assert.equal(nodemailer1.source, "ai");
        assert.equal(aiCalls, 1);

        // Vérification du cache (pas de nouvel appel Gemini)
        const nodemailer2 = await RecommendationService.isComputerScienceQuery("nodemailer");
        assert.equal(nodemailer2.isValid, true);
        assert.equal(nodemailer2.source, "ai-cache");
        assert.equal(aiCalls, 1);

        // Requête hors sujet : doit être rejetée avec le message explicatif
        const cooking = await RecommendationService.isComputerScienceQuery("recette de couscous");
        assert.equal(cooking.isValid, false);
        assert.match(cooking.message, /n'est pas un sujet lié à l'informatique/i);

        // Vérification des frontières de mot : "capital" ne doit pas matcher "api"
        const capital = await RecommendationService.isComputerScienceQuery("capital");
        assert.equal(capital.isValid, false);
        assert.equal(capital.source, "ai");
    } finally {
        GeminiService.classifyComputerScienceQuery = originalClassify;
        restore();
    }
});
