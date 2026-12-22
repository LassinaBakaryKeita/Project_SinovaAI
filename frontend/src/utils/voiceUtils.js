/**
 * Utilitaires audio & voix partagés entre Omsi et l'assistant ressource.
 */

export function isVoiceRecordingSupported() {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof window.MediaRecorder !== 'undefined'
  );
}

export function isTtsSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function pickSupportedRecordingMimeType() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
    return null;
  }

  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg'
  ];

  if (typeof window.MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }

  for (const type of candidates) {
    if (window.MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }

  return '';
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Impossible de lire l'enregistrement audio."));
    reader.readAsDataURL(blob);
  });
}

export function detectSpeechLanguage(text) {
  if (!text || typeof text !== 'string') return 'fr-FR';
  const sample = ` ${text.toLowerCase()} `;

  const frenchMarkers = [
    ' le ', ' la ', ' les ', ' de ', ' des ', ' une ', ' est ', ' sont ',
    ' pour ', ' avec ', ' dans ', ' sur ', ' pas ', ' que ', ' qui ',
    ' vous ', ' nous ', ' cette ', ' bonjour ', ' voici ', ' exemple ',
    'é', 'è', 'ê', 'à', 'ù', 'ç'
  ];
  const englishMarkers = [
    ' the ', ' is ', ' are ', ' you ', ' with ', ' for ', ' that ', ' this ',
    ' from ', ' have ', ' your ', ' will ', ' can ', ' here ', ' example '
  ];

  let frScore = 0;
  let enScore = 0;

  for (const m of frenchMarkers) {
    if (sample.includes(m)) frScore++;
  }
  for (const m of englishMarkers) {
    if (sample.includes(m)) enScore++;
  }

  return enScore > frScore ? 'en-US' : 'fr-FR';
}

export function markdownToSpeechText(markdown) {
  if (!markdown || typeof markdown !== 'string') return '';

  const lang = detectSpeechLanguage(markdown);
  const codeNotice = lang.startsWith('en')
    ? ' Code example shown on screen. '
    : " Exemple de code affiché à l'écran. ";

  return markdown
    // Remplace les blocs de code multi-lignes par une annonce brève
    .replace(/```[\s\S]*?```/g, codeNotice)
    // Garde le texte lisible des liens [label](url) -> label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Retire le code inline backticks tout en gardant le mot
    .replace(/`([^`]+)`/g, '$1')
    // Retire les titres Markdown (#, ##, ...)
    .replace(/^#{1,6}\s+/gm, '')
    // Retire les marqueurs de listes et citations
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    // Retire gras/italique/barré
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    // Nettoie les séparateurs de tableaux et lignes horizontales
    .replace(/\|/g, ', ')
    .replace(/^[-: ]+$/gm, '')
    // Compacte les espaces
    .replace(/\s+/g, ' ')
    .trim();
}

export function selectBestVoice(voices, langCode) {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const prefix = (langCode || 'fr-FR').split('-')[0].toLowerCase();

  const matching = voices.filter((v) => v.lang?.toLowerCase().startsWith(prefix));
  if (matching.length === 0) return null;

  // Préfère les voix naturelles (Google / Microsoft / Apple Enhanced)
  const preferred = matching.find((v) =>
    /natural|google|denise|henri|thomas|amelie|samantha|daniel|neural/i.test(v.name)
  );

  return preferred || matching[0];
}

export function splitIntoSpeechChunks(text, maxLen = 220) {
  if (!text) return [];
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
  const chunks = [];
  let current = '';

  for (const s of sentences) {
    if ((current + s).length > maxLen && current.trim()) {
      chunks.push(current.trim());
      current = s;
    } else {
      current += s;
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
}

export function formatRecordingTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
