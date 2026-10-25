const { PrismaClient } = require("@prisma/client");

// Singleton Prisma : évite d'ouvrir trop de connexions
// entre les invocations serverless Vercel (cold starts).
const globalForPrisma = global;
const prisma = globalForPrisma.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

async function connectDB() {
    try {
        await prisma.$connect();
        console.log("PostgreSQL connected successfully.");
    } catch (error) {
        // en serverless il tue toute la fonction Vercel
        // et provoque le FUNCTION_INVOCATION_FAILED (500).
        console.error("Database connection failed :", error.message);
        throw error;
    }
}

module.exports = { prisma, connectDB };