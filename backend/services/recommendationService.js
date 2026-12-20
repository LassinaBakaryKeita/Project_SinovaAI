const { prisma } = require("../config/prisma");
const DocumentationService = require("./documentationService");
const GeminiService = require("./geminiService");

// Cache borné en mémoire pour les classifications sémantiques IA afin d'éviter
// des appels Gemini répétés pour la même requête.
const CLASSIFICATION_CACHE_MAX = 500;
const classificationCache = new Map();

function normalizeText(text) {
    if (!text || typeof text !== "string") return "";
    return text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/['’]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(normalizedQuery, rawTerm) {
    const term = normalizeText(rawTerm);
    if (!term) return false;

    // Utilise des frontières de mot adaptées aux caractères techniques (+, #, /, .)
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:$|[^a-z0-9])`, "i");
    return pattern.test(normalizedQuery);
}

function getCachedClassification(key) {
    if (!classificationCache.has(key)) return null;
    const value = classificationCache.get(key);
    // Rafraîchit l'ordre LRU
    classificationCache.delete(key);
    classificationCache.set(key, value);
    return value;
}

function setCachedClassification(key, value) {
    if (classificationCache.size >= CLASSIFICATION_CACHE_MAX) {
        const oldestKey = classificationCache.keys().next().value;
        classificationCache.delete(oldestKey);
    }
    classificationCache.set(key, value);
}

// Taxonomie locale bilingue (EN/FR) par domaine fondamental pour un filtrage rapide
// avant de recourir au classifieur sémantique IA (qui couvre les librairies/outils
// spécifiques et formulations variées).
const CS_TAXONOMY = [
    // Structures de données & algorithmique
    "array", "tableau", "list", "liste", "tuple", "dictionary", "dictionnaire",
    "map", "set", "stack", "pile", "queue", "file", "tree", "arbre",
    "binary tree", "graph", "graphe", "linked list", "hash table", "hashmap",
    "algorithm", "algorithme", "algorithmique", "sorting", "tri", "search",
    "binary search", "recursion", "recursivite", "dynamic programming",
    "programmation dynamique", "greedy", "backtracking", "complexity", "big o",

    // Programmation & paradigmes
    "class", "classe", "object", "objet", "oop", "poo", "interface",
    "inheritance", "heritage", "encapsulation", "polymorphism", "polymorphisme",
    "abstraction", "variable", "constant", "constante", "function", "fonction",
    "method", "methode", "parameter", "argument", "loop", "boucle",
    "exception", "thread", "process", "processus", "pointer", "pointeur",
    "reference", "memory", "memoire", "compiler", "compilateur",
    "interpreter", "interpreteur", "syntax", "syntaxe", "runtime",
    "debugging", "debug", "debogage", "bug", "callback", "promise",
    "async", "await", "closure", "event loop", "concurrency", "concurrence",
    "functional programming", "programmation fonctionnelle", "generics",

    // Web, Backend, APIs & bibliothèques
    "html", "css", "dom", "frontend", "front-end", "backend", "back-end",
    "fullstack", "full-stack", "web", "mobile", "api", "rest", "restful",
    "graphql", "grpc", "soap", "websocket", "webhook", "http", "https",
    "json", "xml", "yaml", "cookie", "session", "jwt", "oauth", "openid",
    "sso", "cors", "csrf", "xss", "middleware", "orm", "odm", "sdk", "cli",
    "npm", "npx", "yarn", "pnpm", "pip", "maven", "gradle", "composer", "cargo",
    "package", "library", "librairie", "bibliotheque", "framework", "module",
    "plugin", "smtp", "imap", "email api", "mail server", "envoi email",
    "envoi d email", "send email", "mail", "microservice", "microservices",
    "serverless", "graphql", "ssr", "ssg", "spa", "pwa", "seo technique",

    // Tests & qualité logicielle
    "test", "tests", "testing", "tester", "unit test", "test unitaire",
    "tests unitaires", "integration test", "test d integration",
    "tests d integration", "functional test", "test fonctionnel",
    "e2e", "end to end", "end-to-end", "automated test", "automated testing",
    "test automatise", "tests automatises", "automatisation des tests",
    "test automation", "tdd", "bdd", "qa", "quality assurance",
    "assurance qualite", "mock", "mocking", "stub", "spy", "assertion",
    "coverage", "couverture de code", "load testing", "test de charge",
    "stress testing", "regression testing", "test de regression",
    "smoke test", "sanity test", "penetration testing", "test d intrusion",

    // Bases de données
    "database", "base de donnees", "bases de donnees", "bdd", "sgbd", "dbms",
    "sql", "nosql", "acid", "transaction", "index", "indexing", "query",
    "requete", "join", "jointure", "primary key", "cle primaire",
    "foreign key", "cle etrangere", "migration", "schema", "replication",
    "sharding", "normalization", "normalisation", "caching", "cache",

    // DevOps, CI/CD, Cloud & Systèmes
    "devops", "devsecops", "ci/cd", "cicd", "continuous integration",
    "integration continue", "continuous deployment", "deploiement continu",
    "deploiement", "deployment", "pipeline", "container", "conteneur",
    "virtual machine", "machine virtuelle", "vm", "cloud", "iac",
    "infrastructure as code", "orchestration", "monitoring", "observability",
    "observabilite", "logging", "tracing", "linux", "unix", "bash", "shell",
    "powershell", "git", "github", "gitlab", "bitbucket", "version control",
    "gestion de version", "server", "serveur", "nginx", "apache", "proxy",
    "reverse proxy", "load balancer",

    // IA, Machine Learning & Data
    "machine learning", "deep learning", "artificial intelligence",
    "intelligence artificielle", "neural network", "reseau de neurones",
    "computer vision", "vision par ordinateur", "nlp", "llm", "transformer",
    "embedding", "embeddings", "token", "prompt engineering", "rag",
    "fine tuning", "fine-tuning", "data science", "data analysis",
    "data analytics", "data engineering", "big data", "etl", "elt",
    "feature engineering", "classification", "regression", "clustering",
    "reinforcement learning", "apprentissage supervise",
    "apprentissage non supervise", "apprentissage automatique",

    // Cybersécurité & Réseaux
    "cybersecurity", "cybersecurite", "securite informatique",
    "ethical hacking", "hacking", "encryption", "chiffrement",
    "cryptography", "cryptographie", "firewall", "pare-feu", "vpn",
    "network", "reseau", "reseaux", "tcp", "udp", "dns", "ip", "ipv4",
    "ipv6", "socket", "port", "tls", "ssl", "zero trust", "owasp",
    "authentication", "authentification", "authorization", "autorisation",
    "rbac", "vulnerability", "vulnerabilite",

    // Génie logiciel & architecture
    "uml", "merise", "design pattern", "design patterns", "patron de conception",
    "patrons de conception", "architecture", "architecture logicielle",
    "software architecture", "clean architecture", "hexagonal architecture",
    "mvc", "mvvm", "solid", "dry", "kiss", "yagni", "refactoring",
    "refacto", "clean code", "code review", "revue de code", "agile",
    "scrum", "kanban", "software engineering", "genie logiciel",
    "programmation", "programming", "developpement", "development",
    "informatique", "computer science", "logiciel", "software", "code",
    "coding", "dev", "developer", "developpeur",

    // Multilingue (ES/AR déjà supportés)
    "programacion", "desarrollo", "informatica",
    "برمجة", "البرمجة", "الذكاء الاصطناعي",
    "تعلم الآلة", "علوم البيانات",
    "difference between", "difference entre", "versus", "vs"
];

/**
 * Vérifie si une requête appartient au domaine de l'informatique
 * Pipeline en 3 niveaux :
 *   1. Table `Technology` en base de données (nom & slug, insensible aux accents)
 *   2. Taxonomie locale bilingue (EN/FR) à frontières de mots
 *   3. Classifieur sémantique IA (Gemini) avec cache en mémoire pour les
 *      librairies, outils, packages et formulations non listés localement.
 *
 * @param {string} query - La requête de recherche
 * @returns {Promise<Object>} - { isValid: boolean, message: string, source?: string, category?: string|null }
 */
async function isComputerScienceQuery(query) {
    if (!query || !query.trim()) {
        return { isValid: false, message: "Veuillez saisir un sujet de recherche." };
    }

    const rawQuery = query.trim();
    const normalizedQuery = normalizeText(rawQuery);

    if (!normalizedQuery) {
        return { isValid: false, message: "Veuillez saisir un sujet de recherche." };
    }

    // Niveau 1 : Vérification dans la base de données des technologies
    try {
        const technologies = await prisma.technology.findMany({
            select: { name: true, slug: true }
        });

        const technologyFound = technologies.some((technology) =>
            containsTerm(normalizedQuery, technology.name) ||
            containsTerm(normalizedQuery, technology.slug)
        );

        if (technologyFound) {
            return { isValid: true, message: "Technologie trouvée.", source: "database" };
        }
    } catch (error) {
        console.error("Erreur lors de la vérification des technologies:", error);
    }

    // Niveau 2 : Vérification dans la taxonomie locale normalisée (EN/FR)
    const conceptFound = CS_TAXONOMY.some((concept) =>
        containsTerm(normalizedQuery, concept)
    );

    if (conceptFound) {
        return { isValid: true, message: "Concept informatique trouvé.", source: "taxonomy" };
    }

    // Niveau 3 : Classification sémantique via Gemini (avec cache en mémoire)
    const cached = getCachedClassification(normalizedQuery);
    if (cached !== null) {
        if (cached.isComputerScience) {
            return {
                isValid: true,
                message: "Sujet informatique identifié.",
                source: "ai-cache",
                category: cached.category
            };
        }

        return {
            isValid: false,
            source: "ai-cache",
            message: `"${rawQuery}" n'est pas un sujet lié à l'informatique. SinovaAI se concentre sur les technologies informatiques comme : Python, JavaScript, React, Machine Learning, etc.`
        };
    }

    try {
        const aiResult = await GeminiService.classifyComputerScienceQuery(rawQuery);
        setCachedClassification(normalizedQuery, {
            isComputerScience: aiResult.isComputerScience,
            category: aiResult.category
        });

        if (aiResult.isComputerScience) {
            return {
                isValid: true,
                message: "Sujet informatique identifié.",
                source: "ai",
                category: aiResult.category
            };
        }

        return {
            isValid: false,
            source: "ai",
            message: `"${rawQuery}" n'est pas un sujet lié à l'informatique. SinovaAI se concentre sur les technologies informatiques comme : Python, JavaScript, React, Machine Learning, etc.`
        };
    } catch (error) {
        // Si le service IA est indisponible (quota, réseau), on log l'erreur
        // sans rejeter silencieusement des requêtes potentiellement valides.
        console.warn("Fallback de classification IA indisponible:", error.message);
        return {
            isValid: false,
            source: "unavailable",
            message: `"${rawQuery}" n'a pas pu être validé comme un sujet informatique pour le moment. Essayez un mot-clé technique plus précis (ex: Python, JavaScript, React, Machine Learning, etc.).`
        };
    }
}

/**
 * Calcule le score d'engagement pur d'une vidéo (vues, likes, commentaires),
 * SANS tenir compte d'une éventuelle requête de recherche. Utilisé quand on
 * affiche une vidéo isolément (page détail), hors contexte de recherche.
 * @param {Object} video - Objet vidéo YouTube (avec statistics)
 * @returns {number} - Score entre 0 et 1
 */
function calculateEngagementScore(video) {
    try {
        const { statistics } = video;

        if (!statistics) {
            return 0;
        }

        const viewCount = parseInt(statistics.viewCount) || 0;
        const likeCount = parseInt(statistics.likeCount) || 0;
        const commentCount = parseInt(statistics.commentCount) || 0;

        const totalEngagement = viewCount + likeCount + commentCount;
        if (totalEngagement === 0) {
            return 0;
        }

        const likeRatio = viewCount > 0 ? likeCount / viewCount : 0;
        const commentRatio = viewCount > 0 ? commentCount / viewCount : 0;

        let score = 0;
        score += Math.min(viewCount / 1000000, 1) * 0.5;
        score += Math.min(likeRatio * 10, 1) * 0.3;
        score += Math.min(commentRatio * 20, 1) * 0.2;

        if (viewCount < 100) {
            score *= 0.5;
        }

        if (likeRatio > 0.05) {
            score *= 1.1;
        }

        return Math.min(Math.max(score, 0), 1);

    } catch (error) {
        console.error("Erreur lors du calcul du score d'engagement:", error);
        return 0;
    }
}

/**
 * Calcule le score SES (Sinova Engagement Score) — engagement + bonus de
 * pertinence si le titre/la description contient la requête de recherche.
 * Utilisé lors du classement des résultats de recherche.
 */
function calculateSES(video, query) {
    try {
        const { snippet } = video;

        let score = calculateEngagementScore(video);
        if (score === 0) return 0;

        const titleMatch = snippet?.title?.toLowerCase().includes(query.toLowerCase());
        const descMatch = snippet?.description?.toLowerCase().includes(query.toLowerCase());

        if (titleMatch || descMatch) {
            score *= 1.1;
        }

        return Math.min(Math.max(score, 0), 1);

    } catch (error) {
        console.error("Erreur lors du calcul SES:", error);
        return 0;
    }
}

/**
 * Calcule le score de pertinence d'une vidéo par rapport à une requête
 */
function calculatePertinence(video, query) {
    try {
        if (!video || !video.snippet) {
            return 0;
        }

        const { title, description } = video.snippet;
        const normalizedQuery = query.toLowerCase().trim();
        const normalizedTitle = title?.toLowerCase() || '';
        const normalizedDescription = description?.toLowerCase() || '';

        const queryWords = normalizedQuery.split(/\s+/).filter(word => word.length > 2);

        if (queryWords.length === 0) {
            return 0.5;
        }

        let titleMatches = 0;
        let descriptionMatches = 0;

        for (const word of queryWords) {
            if (normalizedTitle.includes(word)) {
                titleMatches++;
            }
            if (normalizedDescription.includes(word)) {
                descriptionMatches++;
            }
        }

        const titleScore = queryWords.length > 0 ? titleMatches / queryWords.length : 0;
        const descScore = queryWords.length > 0 ? descriptionMatches / queryWords.length : 0;

        let score = (titleScore * 0.7) + (descScore * 0.3);

        if (normalizedTitle.includes(normalizedQuery)) {
            score += 0.3;
        }

        if (normalizedDescription.includes(normalizedQuery)) {
            score += 0.1;
        }

        return Math.min(Math.max(score, 0), 1);

    } catch (error) {
        console.error("Erreur lors du calcul de pertinence:", error);
        return 0;
    }
}

/**
 * Classe les vidéos par score combiné (SES + Pertinence)
 */
function rankVideos(videos, query) {
    if (!Array.isArray(videos) || videos.length === 0) {
        return [];
    }

    try {
        const ranked = videos.map(video => {
            const sesScore = calculateSES(video, query);
            const pertinenceScore = calculatePertinence(video, query);
            const sinovaScore = (pertinenceScore * 0.6) + (sesScore * 0.4);

            return {
                video,
                sesScore,
                pertinenceScore,
                sinovaScore: Math.min(Math.max(sinovaScore, 0), 1)
            };
        });

        return ranked.sort((a, b) => b.sinovaScore - a.sinovaScore);

    } catch (error) {
        console.error("Erreur lors du classement des vidéos:", error);
        return [];
    }
}

/**
 * Personnalise la recherche en fonction des préférences utilisateur
 */
async function personalizeSearch(
    query,
    level,
    objectives,
    styles,
    availability,
    language
) {
    if (!query || !query.trim()) {
        return {
            youtubeQuery: '',
            documentationQuery: '',
            searchYoutube: false,
            searchDocumentation: false,
            isValidComputerScience: false,
            hasDocumentation: false,
            technologies: [],
            error: 'Veuillez saisir un sujet de recherche.'
        };
    }

    const trimmedQuery = query.trim();

    // Vérification si le sujet est en informatique
    const csCheck = await isComputerScienceQuery(trimmedQuery);
    const isValidComputerScience = csCheck.isValid;

    if (!isValidComputerScience) {
        return {
            youtubeQuery: '',
            documentationQuery: '',
            searchYoutube: false,
            searchDocumentation: false,
            isValidComputerScience: false,
            hasDocumentation: false,
            technologies: [],
            error: csCheck.message || `"${trimmedQuery}" n'est pas un sujet lié à l'informatique.`
        };
    }

    // Recherche des technologies correspondantes
    const technologies = await DocumentationService.findTechnology(trimmedQuery);
    const hasDocumentation = technologies.length > 0;

    // Construction de la requête YouTube avec les filtres
    let youtubeQuery = trimmedQuery;

    if (objectives && Array.isArray(objectives) && objectives.length > 0) {
        const objectiveKeywords = {
            'Backend': 'backend programming',
            'Frontend': 'frontend development',
            'Data Science': 'data science',
            'IA': 'machine learning artificial intelligence',
            'Mobile': 'mobile development'
        };

        const objectiveTerms = objectives
            .map(obj => objectiveKeywords[obj] || obj)
            .filter(Boolean)
            .join(' ');

        if (objectiveTerms) {
            youtubeQuery += ` ${objectiveTerms}`;
        }
    }

    if (level) {
        const levelMap = {
            'Débutant': 'beginner tutorial',
            'Intermédiaire': 'intermediate tutorial',
            'Avancé': 'advanced tutorial'
        };
        youtubeQuery += ` ${levelMap[level] || level}`;
    }

    if (language === 'Français') {
        youtubeQuery += ' french';
    } else if (language === 'English') {
        youtubeQuery += ' english';
    }

    const stylesArray = Array.isArray(styles) ? styles : [];

    const searchYoutube = stylesArray.some(style =>
        style === 'Vidéos' || style === 'Mixte' || style === 'Videos'
    );
    const searchDocumentation = stylesArray.some(style =>
        style === 'Documentation' || style === 'Mixte'
    );

    return {
        youtubeQuery: youtubeQuery.trim(),
        documentationQuery: trimmedQuery,
        searchYoutube: searchYoutube,
        searchDocumentation: searchDocumentation,
        isValidComputerScience: true,
        hasDocumentation: hasDocumentation,
        technologies: technologies,
        error: null
    };
}

module.exports = {
    isComputerScienceQuery,
    calculateEngagementScore, 
    calculateSES,
    calculatePertinence,
    rankVideos,
    personalizeSearch
};