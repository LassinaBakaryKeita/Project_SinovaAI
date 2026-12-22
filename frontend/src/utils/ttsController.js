import {
  detectSpeechLanguage,
  isTtsSupported,
  markdownToSpeechText,
  selectBestVoice,
  splitIntoSpeechChunks
} from './voiceUtils';

/**
 * Contrôleur TTS singleton basé sur window.speechSynthesis.
 * Garantit qu'un seul message est lu à la fois et découpe les textes longs
 * en phrases pour éviter la coupure de Chrome (~15s).
 */
class TtsController {
  constructor() {
    this.activeId = null;
    this.status = 'idle'; // 'idle' | 'playing' | 'paused' | 'finished'
    this.listeners = new Set();
    this.chunks = [];
    this.chunkIndex = 0;
    this.currentLang = 'fr-FR';
    this.onCompleteCallback = null;
    this._runToken = 0;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener({ activeId: this.activeId, status: this.status });
    return () => this.listeners.delete(listener);
  }

  _notify() {
    const snapshot = { activeId: this.activeId, status: this.status };
    for (const fn of this.listeners) {
      fn(snapshot);
    }
  }

  play(messageId, rawMarkdown, { onComplete = null } = {}) {
    if (!isTtsSupported()) return false;

    const cleanText = markdownToSpeechText(rawMarkdown);
    if (!cleanText) return false;

    this.stop({ silent: true });

    this._runToken += 1;
    this.activeId = messageId;
    this.status = 'playing';
    this.currentLang = detectSpeechLanguage(cleanText);
    this.chunks = splitIntoSpeechChunks(cleanText);
    this.chunkIndex = 0;
    this.onCompleteCallback = onComplete;

    this._notify();
    this._speakNextChunk(this._runToken);
    return true;
  }

  _speakNextChunk(token) {
    if (token !== this._runToken) return;
    if (this.chunkIndex >= this.chunks.length) {
      this.status = 'finished';
      this._notify();
      const cb = this.onCompleteCallback;
      this.onCompleteCallback = null;
      if (typeof cb === 'function') cb();
      return;
    }

    const synth = window.speechSynthesis;
    const utterance = new window.SpeechSynthesisUtterance(this.chunks[this.chunkIndex]);
    utterance.lang = this.currentLang;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    const voices = synth.getVoices ? synth.getVoices() : [];
    const bestVoice = selectBestVoice(voices, this.currentLang);
    if (bestVoice) {
      utterance.voice = bestVoice;
    }

    utterance.onend = () => {
      if (token !== this._runToken) return;
      this.chunkIndex += 1;
      this._speakNextChunk(token);
    };

    utterance.onerror = () => {
      if (token !== this._runToken) return;
      this.status = 'idle';
      this.activeId = null;
      this.onCompleteCallback = null;
      this._notify();
    };

    synth.speak(utterance);
  }

  pause() {
    if (!isTtsSupported() || this.status !== 'playing') return;
    window.speechSynthesis.pause();
    this.status = 'paused';
    this._notify();
  }

  resume() {
    if (!isTtsSupported() || this.status !== 'paused') return;
    window.speechSynthesis.resume();
    this.status = 'playing';
    this._notify();
  }

  stop({ silent = false } = {}) {
    this._runToken += 1;
    this.onCompleteCallback = null;
    if (isTtsSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.activeId = null;
    this.status = 'idle';
    this.chunks = [];
    this.chunkIndex = 0;
    if (!silent) {
      this._notify();
    }
  }
}

export const ttsController = new TtsController();
