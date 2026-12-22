import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from '../../api/axiosClient';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MessageSpeakerButton, VoiceInputButton } from '../voice/VoiceControls';
import { VoiceConversationBar } from '../voice/VoiceConversationBar';
import './ChatMainSection.css';

const QUICK_PROMPTS = [
  {
    label: 'Apprendre Python de zéro',
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <path
          d="M9 1.5c-1.6 0-2.9.3-3.7.8-.8.5-1 1.1-1 1.6v1.8h4.8v.6H4.8c-1.4 0-2.5.6-3 1.6-.6 1.1-.6 2.5 0 3.6.5 1 1.4 1.6 2.5 1.6h1.4V11h0c0-1.4 1.1-2.5 2.5-2.5h4.4c1.1 0 1.9-.8 1.9-1.9V4.4c0-.6-.2-1.1-1-1.6-.8-.5-2.1-.8-3.7-.8H9z"
          fill="#3776AB"
        />
        <path
          d="M9 16.5c1.6 0 2.9-.3 3.7-.8.8-.5 1-1.1 1-1.6v-1.8H8.9V11.7h4.3c1.4 0 2.5-.6 3-1.6.6-1.1.6-2.5 0-3.6-.5-1-1.4-1.6-2.5-1.6h-1.4V6h0c0 1.4-1.1 2.5-2.5 2.5H5.4c-1.1 0-1.9.8-1.9 1.9v2.2c0 .6.2 1.1 1 1.6.8.5 2.1.8 3.7.8H9z"
          fill="#FFD43B"
        />
      </svg>
    ),
  },
  {
    label: 'Créer une API avec Django',
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <circle cx="9" cy="9" r="2" stroke="#9698b4" strokeWidth="1.4" />
        <path
          d="M9 1.5v2.1M9 14.4v2.1M16.5 9h-2.1M3.6 9H1.5M14.1 3.9l-1.5 1.5M5.4 12.6l-1.5 1.5M14.1 14.1l-1.5-1.5M5.4 5.4L3.9 3.9"
          stroke="#9698b4"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    label: 'Introduction au Machine Learning',
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <rect x="2" y="9" width="3" height="7" rx="1" fill="#35E4FD" />
        <rect x="7.5" y="5" width="3" height="11" rx="1" fill="#EE634E" />
        <rect x="13" y="2" width="3" height="14" rx="1" fill="#a78bfa" />
      </svg>
    ),
  },
  {
    label: 'Roadmap développeur Full-Stack',
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <rect x="2" y="2" width="14" height="14" rx="2" stroke="#35E4FD" strokeWidth="1.4" />
        <path d="M5.5 11.5L8 8.5l2 1.8 2.5-3.3" stroke="#35E4FD" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
];

const INITIAL_MESSAGE = {
  role: 'assistant',
  text:
    "Bonjour ! Je suis Omsi, l'Assistant IA de SinovaAI. Quelle technologie souhaitez-vous apprendre aujourd'hui ? Je garde le contexte de notre discussion pour répondre à vos questions de suivi et corriger vos exercices.",
};

// Pointeur local uniquement vers la conversation active (les messages sont
// désormais persistés côté serveur en base de données PostgreSQL).
const ACTIVE_CONVERSATION_KEY = 'sinovaai_active_general_conversation_id';

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatConversationDate(isoDate) {
  if (!isoDate) return '';
  try {
    const date = new Date(isoDate);
    const now = new Date();
    const diffMs = now - date;
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "À l'instant";
    if (diffMin < 60) return `Il y a ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `Il y a ${diffHours} h`;
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
  } catch {
    return '';
  }
}

export default function ChatMainSection() {
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [isMessagesLoading, setIsMessagesLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState('auto');
  const [voiceModeActive, setVoiceModeActive] = useState(false);
  const [voiceInputStatus, setVoiceInputStatus] = useState('idle');

  const scrollRef = useRef(null);
  const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

  // Auto-scroll vers le bas
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const persistActivePointer = (id) => {
    try {
      if (id) {
        localStorage.setItem(ACTIVE_CONVERSATION_KEY, String(id));
      } else {
        localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
      }
    } catch {
      // ignore storage errors
    }
  };

  const fetchConversationMessages = useCallback(async (conversationId) => {
    setIsMessagesLoading(true);
    setError(null);
    try {
      const response = await axios.get(`${BASE_URL}/api/user/conversations/${conversationId}`);
      const loaded = Array.isArray(response.data?.messages) ? response.data.messages : [];
      const formatted = loaded.map((m) => ({
        id: m.id,
        role: m.role === 'USER' ? 'user' : 'assistant',
        text: m.content
      }));

      setActiveConversationId(conversationId);
      persistActivePointer(conversationId);
      setMessages(formatted.length > 0 ? formatted : [INITIAL_MESSAGE]);
      setSidebarOpen(false);
    } catch (err) {
      console.error("Erreur lors du chargement de la conversation:", err);
      setError("Impossible de charger cette conversation. Veuillez réessayer.");
    } finally {
      setIsMessagesLoading(false);
    }
  }, [BASE_URL]);

  const fetchConversations = useCallback(async ({ restoreActive = false } = {}) => {
    setIsHistoryLoading(true);
    try {
      const response = await axios.get(`${BASE_URL}/api/user/conversations`, {
        params: { assistantType: 'GENERAL', limit: 50 }
      });
      const list = Array.isArray(response.data?.conversations) ? response.data.conversations : [];
      setConversations(list);

      if (restoreActive) {
        let savedId = null;
        try {
          const raw = localStorage.getItem(ACTIVE_CONVERSATION_KEY);
          if (raw) savedId = parseInt(raw, 10);
        } catch {
          savedId = null;
        }

        if (savedId && list.some((c) => c.id === savedId)) {
          await fetchConversationMessages(savedId);
        }
      }
    } catch (err) {
      console.error("Erreur lors du chargement de l'historique:", err);
      setError("Impossible de charger l'historique des conversations.");
    } finally {
      setIsHistoryLoading(false);
    }
  }, [BASE_URL, fetchConversationMessages]);

  useEffect(() => {
    fetchConversations({ restoreActive: true });
  }, [fetchConversations]);

  const handleNewConversation = () => {
    setActiveConversationId(null);
    persistActivePointer(null);
    setMessages([INITIAL_MESSAGE]);
    setInput('');
    setError(null);
    setPendingDeleteId(null);
    setSidebarOpen(false);
  };

  const handleDeleteConversation = async (conversationId) => {
    try {
      setError(null);
      await axios.delete(`${BASE_URL}/api/user/conversations/${conversationId}`);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      setPendingDeleteId(null);

      if (activeConversationId === conversationId) {
        handleNewConversation();
      }
    } catch (err) {
      console.error("Erreur lors de la suppression de la conversation:", err);
      setError("Impossible de supprimer cette conversation.");
    }
  };

  const send = async (text) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;

    const currentConvId = activeConversationId;
    const optimisticUserMsg = { role: 'user', text: trimmed };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput('');
    setError(null);
    setIsLoading(true);

    try {
      const response = await axios.post(
        `${BASE_URL}/api/user/poserQuestionAssistantSinovaAIGeneral`,
        {
          query: trimmed,
          conversationId: currentConvId || undefined,
          clientRequestId: generateId()
        },
        {
          headers: {
            'Content-Type': 'application/json'
          }
        }
      );

      const assistantReply = response.data.message ||
        "Je n'ai pas pu traiter votre question. Veuillez réessayer.";

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: assistantReply
        }
      ]);

      const returnedConvId = response.data.conversationId || currentConvId;
      if (returnedConvId) {
        setActiveConversationId(returnedConvId);
        persistActivePointer(returnedConvId);
      }

      // Rafraîchit la liste d'historique (nouveau titre, aperçu et date)
      fetchConversations({ restoreActive: false });
      return assistantReply;

    } catch (err) {
      console.error("Erreur lors de l'appel à l'assistant:", err);

      let errorMessage = "Désolé, une erreur est survenue. Veuillez réessayer plus tard.";

      if (err.response) {
        errorMessage = err.response.data?.message || errorMessage;
        if (err.response.status === 500) {
          errorMessage = "Le serveur rencontre un problème. Veuillez réessayer plus tard.";
        }
      } else if (err.request) {
        errorMessage = "Impossible de contacter le serveur. Vérifiez votre connexion.";
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: errorMessage
        }
      ]);

      setError(errorMessage);
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !isLoading) {
      send(input);
    }
  };

  const isFreshConversation = messages.length === 1 && !activeConversationId;

  return (
    <div className="chat-layout">
      {/* Overlay mobile */}
      {sidebarOpen && (
        <div
          className="chat-sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar historique */}
      <aside className={`chat-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="chat-sidebar-top">
          <button
            type="button"
            className="chat-new-btn"
            onClick={handleNewConversation}
            disabled={isLoading}
          >
            <span>+</span> Nouvelle conversation
          </button>
          <button
            type="button"
            className="chat-sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Fermer l'historique"
          >
            ✕
          </button>
        </div>

        <div className="chat-sidebar-label">Historique</div>

        <div className="chat-history-list">
          {isHistoryLoading && conversations.length === 0 ? (
            <div className="chat-history-empty">Chargement…</div>
          ) : conversations.length === 0 ? (
            <div className="chat-history-empty">
              Aucune conversation enregistrée pour le moment.
            </div>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={`chat-history-item ${activeConversationId === conv.id ? 'active' : ''}`}
              >
                <button
                  type="button"
                  className="chat-history-item-btn"
                  onClick={() => fetchConversationMessages(conv.id)}
                  disabled={isMessagesLoading || isLoading}
                >
                  <span className="chat-history-title">{conv.title}</span>
                  {conv.lastMessagePreview && (
                    <span className="chat-history-preview">{conv.lastMessagePreview}</span>
                  )}
                  <span className="chat-history-meta">{formatConversationDate(conv.updatedAt)}</span>
                </button>

                {pendingDeleteId === conv.id ? (
                  <div className="chat-delete-confirm">
                    <button
                      type="button"
                      className="chat-confirm-yes"
                      onClick={() => handleDeleteConversation(conv.id)}
                    >
                      Suppr.
                    </button>
                    <button
                      type="button"
                      className="chat-confirm-no"
                      onClick={() => setPendingDeleteId(null)}
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="chat-history-delete"
                    title="Supprimer la conversation"
                    aria-label="Supprimer la conversation"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDeleteId(conv.id);
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6M14 11v6" />
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Colonne principale */}
      <div className="chat-main">
        <div className="chat-mobile-bar">
          <button
            type="button"
            className="chat-history-toggle"
            onClick={() => setSidebarOpen(true)}
          >
            ☰ Historique
          </button>
          <button
            type="button"
            className="chat-mobile-new"
            onClick={handleNewConversation}
          >
            + Nouveau
          </button>
        </div>

        <div className="chat-main-header">
          <div className="chat-main-icon">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
              <path d="M13 2l2.2 6.8L22 11l-6.8 2.2L13 20l-2.2-6.8L4 11l6.8-2.2L13 2z" fill="rgb(238,99,78)" />
            </svg>
          </div>

          <h1 className="chat-main-title">
            Assistant IA <span>Sinova</span>
          </h1>

          <p className="chat-main-subtitle">
            Votre guide personnel avec mémoire conversationnelle persistante
          </p>
        </div>

        {error && (
          <div className="chat-error-banner" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Fermer">✕</button>
          </div>
        )}

        {isFreshConversation && (
          <div className="chat-quick-prompts">
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p.label}
                className="chat-quick-prompt-btn"
                type="button"
                onClick={() => send(p.label)}
                disabled={isLoading}
              >
                <span className="chat-quick-prompt-label">{p.label}</span>
                <span className="chat-quick-prompt-icon">{p.icon}</span>
              </button>
            ))}
          </div>
        )}

        <div className="chat-zone" ref={scrollRef}>
          {isMessagesLoading ? (
            <div className="chat-messages-loading">Chargement de la conversation…</div>
          ) : (
            messages.map((m, i) => (
              <div key={m.id ?? i} className={`chat-message-row ${m.role}`}>
                {m.role === 'assistant' && (
                  <div className="chat-bubble-avatar">
                    <svg width="15" height="15" viewBox="0 0 26 26" fill="none">
                      <path d="M13 2l2.2 6.8L22 11l-6.8 2.2L13 20l-2.2-6.8L4 11l6.8-2.2L13 2z" fill="rgb(238,99,78)" />
                    </svg>
                  </div>
                )}
                <div className={`chat-bubble ${m.role}`}>
                  {m.role === 'assistant' ? (
                    <>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {m.text}
                      </ReactMarkdown>
                      <MessageSpeakerButton
                        messageId={m.id ?? `omsi-${i}`}
                        text={m.text}
                      />
                    </>
                  ) : (
                    m.text
                  )}
                </div>
              </div>
            ))
          )}

          {isLoading && (
            <div className="chat-message-row assistant">
              <div className="chat-bubble-avatar">
                <svg width="15" height="15" viewBox="0 0 26 26" fill="none">
                  <path d="M13 2l2.2 6.8L22 11l-6.8 2.2L13 20l-2.2-6.8L4 11l6.8-2.2L13 2z" fill="rgb(238,99,78)" />
                </svg>
              </div>
              <div className="chat-bubble assistant loading">
                <span className="typing-dots">
                  <span>•</span>
                  <span>•</span>
                  <span>•</span>
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="voice-toolbar-row">
          <select
            className="voice-lang-select"
            value={voiceLanguage}
            onChange={(e) => setVoiceLanguage(e.target.value)}
            aria-label="Langue de reconnaissance vocale"
            disabled={voiceModeActive}
          >
            <option value="auto">Voix : Auto (FR / EN)</option>
            <option value="fr">Voix : Français</option>
            <option value="en">Voix : English</option>
          </select>

          <button
            type="button"
            className={`voice-mode-btn ${voiceModeActive ? 'active' : ''}`}
            onClick={() => setVoiceModeActive((v) => !v)}
            disabled={isMessagesLoading}
          >
            <span>🎙</span>
            <span>{voiceModeActive ? 'Quitter le mode vocal' : 'Mode conversation vocale'}</span>
          </button>
        </div>

        <VoiceConversationBar
          active={voiceModeActive}
          baseUrl={BASE_URL}
          language={voiceLanguage}
          onSendVoiceMessage={send}
          onStop={() => setVoiceModeActive(false)}
        />

        <div className="chat-input-row">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Posez votre question ou dictez au micro..."
            className="chat-input"
            disabled={isLoading || isMessagesLoading || voiceModeActive}
          />
          <VoiceInputButton
            baseUrl={BASE_URL}
            language={voiceLanguage}
            disabled={isLoading || isMessagesLoading || voiceModeActive}
            onTranscribed={(transcript) =>
              setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript))
            }
            onError={(msg) => setError(msg)}
            onStateChange={setVoiceInputStatus}
          />
          <button
            className="chat-send-btn"
            type="button"
            aria-label="Envoyer"
            onClick={() => send(input)}
            disabled={isLoading || isMessagesLoading || voiceInputStatus !== 'idle' || voiceModeActive || !input.trim()}
          >
            {isLoading ? (
              <span className="send-spinner">⏳</span>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M3 9h12M10 5l4 4-4 4" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
