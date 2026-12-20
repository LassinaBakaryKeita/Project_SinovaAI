const test = require("node:test");
const assert = require("node:assert/strict");

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || "test-key";

const { prisma } = require("../config/prisma");
const ConversationService = require("../services/conversationService");
const GeminiService = require("../services/geminiService");

function createConversationPrismaMock() {
    let nextResId = 1;
    let nextConvId = 1;
    let nextMsgId = 1;

    const ressources = new Map(); // externalId -> row
    const conversations = new Map(); // id -> row
    const messages = []; // array of rows
    const msgClientIds = new Set();

    const mock = {
        ressource: {
            async findUnique({ where }) {
                if (where.externalId) return ressources.get(where.externalId) || null;
                return null;
            },
            async upsert({ where, update, create }) {
                const existing = ressources.get(where.externalId);
                if (existing) {
                    const updated = { ...existing, ...update };
                    ressources.set(where.externalId, updated);
                    return updated;
                }
                const created = { id: nextResId++, ...create };
                ressources.set(where.externalId, created);
                return created;
            }
        },
        aiConversation: {
            async create({ data }) {
                const now = new Date();
                const row = {
                    id: nextConvId++,
                    userId: data.userId,
                    assistantType: data.assistantType,
                    ressourceId: data.ressourceId ?? null,
                    title: data.title || "Nouvelle conversation",
                    summary: data.summary ?? null,
                    createdAt: now,
                    updatedAt: now
                };
                conversations.set(row.id, row);
                return row;
            },
            async findUnique({ where }) {
                return conversations.get(where.id) || null;
            },
            async findFirst({ where }) {
                for (const row of conversations.values()) {
                    if (where.id !== undefined && row.id !== where.id) continue;
                    if (where.userId !== undefined && row.userId !== where.userId) continue;
                    if (where.assistantType !== undefined && row.assistantType !== where.assistantType) continue;
                    const res = [...ressources.values()].find((r) => r.id === row.ressourceId) || null;
                    return { ...row, ressource: res };
                }
                return null;
            },
            async findMany({ where, take = 30, skip = 0 }) {
                const filtered = [...conversations.values()]
                    .filter((row) => {
                        if (where.userId !== undefined && row.userId !== where.userId) return false;
                        if (where.assistantType !== undefined && row.assistantType !== where.assistantType) return false;
                        if (where.ressourceId !== undefined && row.ressourceId !== where.ressourceId) return false;
                        return true;
                    })
                    .sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id)
                    .slice(skip, skip + take);

                return filtered.map((row) => {
                    const convMsgs = messages
                        .filter((m) => m.conversationId === row.id)
                        .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
                    const res = [...ressources.values()].find((r) => r.id === row.ressourceId) || null;
                    return {
                        ...row,
                        ressource: res,
                        messages: convMsgs.slice(0, 1),
                        _count: { messages: convMsgs.length }
                    };
                });
            },
            async count({ where }) {
                return [...conversations.values()].filter((row) => {
                    if (where.userId !== undefined && row.userId !== where.userId) return false;
                    if (where.assistantType !== undefined && row.assistantType !== where.assistantType) return false;
                    if (where.ressourceId !== undefined && row.ressourceId !== where.ressourceId) return false;
                    return true;
                }).length;
            },
            async update({ where, data }) {
                const existing = conversations.get(where.id);
                if (!existing) throw new Error("Conversation not found");
                const updated = { ...existing, ...data };
                conversations.set(where.id, updated);
                return updated;
            },
            async deleteMany({ where }) {
                let count = 0;
                for (const [id, row] of conversations.entries()) {
                    if (row.id === where.id && row.userId === where.userId) {
                        conversations.delete(id);
                        // Cascade delete messages
                        for (let i = messages.length - 1; i >= 0; i--) {
                            if (messages[i].conversationId === id) {
                                const removed = messages.splice(i, 1)[0];
                                if (removed.clientRequestId) msgClientIds.delete(removed.clientRequestId);
                            }
                        }
                        count++;
                    }
                }
                return { count };
            }
        },
        aiMessage: {
            async findUnique({ where }) {
                if (where.clientRequestId) {
                    return messages.find((m) => m.clientRequestId === where.clientRequestId) || null;
                }
                return null;
            },
            async create({ data }) {
                if (data.clientRequestId && msgClientIds.has(data.clientRequestId)) {
                    const err = new Error("Unique constraint failed");
                    err.code = "P2002";
                    throw err;
                }
                if (data.clientRequestId) msgClientIds.add(data.clientRequestId);
                const row = {
                    id: nextMsgId++,
                    conversationId: data.conversationId,
                    role: data.role,
                    content: data.content,
                    metadata: data.metadata ?? null,
                    clientRequestId: data.clientRequestId ?? null,
                    createdAt: new Date(Date.now() + nextMsgId)
                };
                messages.push(row);
                return row;
            },
            async findMany({ where, orderBy, take = 100, skip = 0 }) {
                let filtered = messages.filter((m) => {
                    if (where.conversationId !== undefined && m.conversationId !== where.conversationId) return false;
                    if (where.role?.in && !where.role.in.includes(m.role)) return false;
                    return true;
                });

                const isDesc = orderBy?.[0]?.createdAt === "desc";
                filtered.sort((a, b) => (isDesc ? b.id - a.id : a.id - b.id));
                return filtered.slice(skip, skip + take);
            },
            async count({ where }) {
                return messages.filter((m) => m.conversationId === where.conversationId).length;
            }
        },
        async $transaction(fn) {
            return fn(mock);
        },
        _state: { ressources, conversations, messages }
    };

    return mock;
}

function patchPrisma(mock) {
    const originals = {
        ressource: prisma.ressource,
        aiConversation: prisma.aiConversation,
        aiMessage: prisma.aiMessage,
        $transaction: prisma.$transaction
    };

    prisma.ressource = mock.ressource;
    prisma.aiConversation = mock.aiConversation;
    prisma.aiMessage = mock.aiMessage;
    prisma.$transaction = mock.$transaction;

    return () => {
        prisma.ressource = originals.ressource;
        prisma.aiConversation = originals.aiConversation;
        prisma.aiMessage = originals.aiMessage;
        prisma.$transaction = originals.$transaction;
    };
}

test("Omsi conversation persists multi-turn history, auto-titles, and isolates independent conversations", async () => {
    const mock = createConversationPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const conv1 = await ConversationService.resolveOrCreateConversation({
            userId: 1,
            assistantType: "GENERAL",
            firstMessage: "Generate a quiz about Python lists."
        });

        assert.equal(conv1.title, "Generate a quiz about Python lists.");

        await ConversationService.persistExchange({
            conversationId: conv1.id,
            userContent: "Generate a quiz about Python lists.",
            assistantContent: "Q1: ... Q2: ... Q3: ...",
            clientRequestId: "c1-m1"
        });

        await ConversationService.persistExchange({
            conversationId: conv1.id,
            userContent: "Here are my answers: 1-A, 2-C, 3-B",
            assistantContent: "1-A correct, 2-C correct, 3-B incorrect because...",
            clientRequestId: "c1-m2"
        });

        // Idempotence : le rejeu ne duplique pas
        const dup = await ConversationService.persistExchange({
            conversationId: conv1.id,
            userContent: "Here are my answers: 1-A, 2-C, 3-B",
            assistantContent: "Should not duplicate",
            clientRequestId: "c1-m2"
        });
        assert.equal(dup.deduplicated, true);

        const loaded1 = await ConversationService.getConversationWithMessages({
            userId: 1,
            conversationId: conv1.id
        });
        assert.equal(loaded1.messages.length, 4);
        assert.equal(loaded1.messages[0].role, "USER");
        assert.equal(loaded1.messages[1].role, "ASSISTANT");
        assert.equal(loaded1.messages[2].content, "Here are my answers: 1-A, 2-C, 3-B");

        // Nouvelle conversation indépendante
        const conv2 = await ConversationService.resolveOrCreateConversation({
            userId: 1,
            assistantType: "GENERAL",
            firstMessage: "Explain Docker networking."
        });
        assert.notEqual(conv2.id, conv1.id);
        const ctx2 = await ConversationService.getContextMessages(conv2.id);
        assert.equal(ctx2.length, 0);
    } finally {
        restore();
    }
});

test("enforces strict user ownership and resource isolation on conversations", async () => {
    const mock = createConversationPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const resConv = await ConversationService.resolveOrCreateConversation({
            userId: 10,
            assistantType: "RESOURCE",
            youtubeVideoId: "videoA",
            videoData: { title: "Python Video A", description: "Desc A", duration: "PT10M" },
            firstMessage: "Explain lists"
        });

        // User 20 cannot read, rename, or delete User 10's conversation
        const stolen = await ConversationService.getConversationWithMessages({
            userId: 20,
            conversationId: resConv.id
        });
        assert.equal(stolen, null);

        const renamed = await ConversationService.renameConversation({
            userId: 20,
            conversationId: resConv.id,
            title: "Hacked"
        });
        assert.equal(renamed, null);

        const deletedByOther = await ConversationService.deleteConversation({
            userId: 20,
            conversationId: resConv.id
        });
        assert.equal(deletedByOther, false);

        // Cannot reuse Video A's conversation under Video B
        await assert.rejects(
            () => ConversationService.resolveOrCreateConversation({
                userId: 10,
                conversationId: resConv.id,
                assistantType: "RESOURCE",
                youtubeVideoId: "videoB",
                videoData: { title: "Other Video B", description: "Desc B" }
            }),
            (err) => err.statusCode === 403
        );

        // Owner deletion cascades messages cleanly
        await ConversationService.persistExchange({
            conversationId: resConv.id,
            userContent: "Explain lists",
            assistantContent: "Lists are mutable sequences."
        });
        assert.equal(mock._state.messages.length, 2);

        const deletedByOwner = await ConversationService.deleteConversation({
            userId: 10,
            conversationId: resConv.id
        });
        assert.equal(deletedByOwner, true);
        assert.equal(mock._state.messages.length, 0);
    } finally {
        restore();
    }
});

test("limits context window to most recent N messages in chronological order without deleting history", async () => {
    const mock = createConversationPrismaMock();
    const restore = patchPrisma(mock);

    try {
        const conv = await ConversationService.createConversation({
            userId: 5,
            assistantType: "GENERAL",
            title: "Long discussion"
        });

        for (let i = 1; i <= 15; i++) {
            await ConversationService.persistExchange({
                conversationId: conv.id,
                userContent: `Question ${i}`,
                assistantContent: `Answer ${i}`
            });
        }

        // 30 messages stored in DB
        assert.equal(mock._state.messages.length, 30);

        // Context window of 6 returns the last 3 turns (Question 13..15) in chronological order
        const window = await ConversationService.getContextMessages(conv.id, 6);
        assert.equal(window.length, 6);
        assert.equal(window[0].content, "Question 13");
        assert.equal(window[5].content, "Answer 15");
    } finally {
        restore();
    }
});

test("GeminiService builds native multi-turn contents and preserves resource context in systemInstruction", () => {
    const history = [
        { role: "USER", content: "Generate a quiz on Python lists." },
        { role: "ASSISTANT", content: "1. What is len([1,2,3])? A) 2 B) 3" }
    ];

    const contents = GeminiService._buildContentsFromHistory(history, "Here is my answer: 1-B");
    assert.equal(contents.length, 3);
    assert.deepEqual(contents[0], { role: "user", parts: [{ text: "Generate a quiz on Python lists." }] });
    assert.deepEqual(contents[1], { role: "model", parts: [{ text: "1. What is len([1,2,3])? A) 2 B) 3" }] });
    assert.deepEqual(contents[2], { role: "user", parts: [{ text: "Here is my answer: 1-B" }] });

    const sysInst = GeminiService._buildResourceSystemInstruction(
        {
            id: "vid1",
            title: "Python Lists Tutorial",
            channelTitle: "CodeLab",
            description: "Complete guide to Python lists",
            hasCaptions: true
        },
        "In this video we cover append, pop, and slicing.",
        true,
        "Student previously understood indexing."
    );

    assert.match(sysInst, /Python Lists Tutorial/);
    assert.match(sysInst, /append, pop, and slicing/);
    assert.match(sysInst, /Student previously understood indexing/);
});
