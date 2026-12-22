import React, { useEffect, useRef, useState } from 'react';
import axios from '../../api/axiosClient';
import {
  blobToBase64,
  formatRecordingTime,
  isTtsSupported,
  isVoiceRecordingSupported,
  pickSupportedRecordingMimeType
} from '../../utils/voiceUtils';
import { ttsController } from '../../utils/ttsController';
import './VoiceControls.css';

const MAX_RECORDING_SECONDS = 90;

const MicIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" y1="19" x2="12" y2="23" />
    <line x1="8" y1="23" x2="16" y2="23" />
  </svg>
);

const SpeakerIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

/**
 * Bouton d'enregistrement vocal (Speech-to-Text) réutilisable dans la barre
 * de saisie d'Omsi et de l'assistant ressource.
 */
export function VoiceInputButton({
  baseUrl,
  language = 'auto',
  disabled = false,
  onTranscribed,
  onError,
  onStateChange,
  compact = false
}) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'recording' | 'transcribing'
  const [elapsed, setElapsed] = useState(0);

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const cancelledRef = useRef(false);
  const elapsedRef = useRef(0);

  const supported = isVoiceRecordingSupported();

  const cleanupStream = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (typeof onStateChange === 'function') {
      onStateChange(status);
    }
  }, [status, onStateChange]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupStream();
    };
  }, []);

  const startRecording = async () => {
    if (!supported) {
      onError?.("L'enregistrement vocal n'est pas pris en charge par ce navigateur.");
      return;
    }
    if (disabled || status !== 'idle') return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;
      elapsedRef.current = 0;
      setElapsed(0);

      const mimeType = pickSupportedRecordingMimeType();
      const recorder = mimeType
        ? new window.MediaRecorder(stream, { mimeType })
        : new window.MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelledRef.current;
        const durationSeconds = elapsedRef.current;
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const recordedChunks = [...chunksRef.current];

        cleanupStream();

        if (wasCancelled || recordedChunks.length === 0) {
          setStatus('idle');
          return;
        }

        setStatus('transcribing');
        try {
          const blob = new Blob(recordedChunks, { type: finalMime });
          if (blob.size < 200) {
            onError?.("Enregistrement trop court. Veuillez parler plus clairement.");
            setStatus('idle');
            return;
          }

          const audioBase64 = await blobToBase64(blob);
          const response = await axios.post(`${baseUrl}/api/user/voice/transcribe`, {
            audioBase64,
            mimeType: finalMime,
            language,
            durationSeconds
          });

          const transcript = response.data?.transcript?.trim();
          if (transcript) {
            onTranscribed?.(transcript);
          } else {
            onError?.("Aucune parole détectée dans l'audio.");
          }
        } catch (err) {
          const msg = err.response?.data?.message || "Échec de la transcription vocale. Vous pouvez toujours taper votre message.";
          onError?.(msg);
        } finally {
          setStatus('idle');
        }
      };

      recorder.start(250);
      setStatus('recording');

      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setElapsed(elapsedRef.current);
        if (elapsedRef.current >= MAX_RECORDING_SECONDS) {
          stopAndTranscribe();
        }
      }, 1000);
    } catch (err) {
      cleanupStream();
      setStatus('idle');
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        onError?.("Accès au microphone refusé. Autorisez le micro dans votre navigateur pour utiliser la voix.");
      } else if (err?.name === 'NotFoundError') {
        onError?.("Aucun microphone détecté sur cet appareil.");
      } else {
        onError?.("Impossible d'accéder au microphone.");
      }
    }
  };

  const stopAndTranscribe = () => {
    cancelledRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupStream();
      setStatus('idle');
    }
  };

  if (!supported) {
    return (
      <button
        type="button"
        className={`voice-mic-btn unsupported ${compact ? 'compact' : ''}`}
        disabled
        title="Microphone non pris en charge par ce navigateur"
        aria-label="Microphone non pris en charge"
      >
        <MicIcon />
      </button>
    );
  }

  if (status === 'recording') {
    return (
      <div className={`voice-recording-pill ${compact ? 'compact' : ''}`}>
        <span className="voice-rec-dot" />
        <span className="voice-rec-timer">{formatRecordingTime(elapsed)}</span>
        <button
          type="button"
          className="voice-rec-stop"
          onClick={stopAndTranscribe}
          title="Terminer et transcrire"
          aria-label="Terminer et transcrire"
        >
          ✓
        </button>
        <button
          type="button"
          className="voice-rec-cancel"
          onClick={cancelRecording}
          title="Annuler l'enregistrement"
          aria-label="Annuler l'enregistrement"
        >
          ✕
        </button>
      </div>
    );
  }

  if (status === 'transcribing') {
    return (
      <div className={`voice-transcribing-pill ${compact ? 'compact' : ''}`}>
        <span className="voice-spinner" />
        {!compact && <span>Transcription…</span>}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`voice-mic-btn ${compact ? 'compact' : ''}`}
      onClick={startRecording}
      disabled={disabled}
      title="Dicter un message au microphone"
      aria-label="Dicter un message au microphone"
    >
      <MicIcon />
    </button>
  );
}

/**
 * Contrôle de lecture audio (Text-to-Speech) attaché à chaque réponse IA.
 * Supporte Lecture, Pause, Reprise, Arrêt et Relecture.
 */
export function MessageSpeakerButton({ messageId, text }) {
  const [ttsState, setTtsState] = useState({ activeId: null, status: 'idle' });
  const supported = isTtsSupported();

  useEffect(() => {
    return ttsController.subscribe(setTtsState);
  }, []);

  if (!supported || !text?.trim()) return null;

  const isActive = ttsState.activeId === messageId;
  const status = isActive ? ttsState.status : 'idle';

  const handlePrimaryClick = () => {
    if (!isActive || status === 'idle' || status === 'finished') {
      ttsController.play(messageId, text);
    } else if (status === 'playing') {
      ttsController.pause();
    } else if (status === 'paused') {
      ttsController.resume();
    }
  };

  return (
    <div className="voice-tts-controls">
      <button
        type="button"
        className={`voice-tts-btn ${isActive && (status === 'playing' || status === 'paused') ? 'active' : ''}`}
        onClick={handlePrimaryClick}
        title={
          status === 'playing'
            ? 'Mettre en pause'
            : status === 'paused'
              ? 'Reprendre la lecture'
              : status === 'finished'
                ? 'Réécouter la réponse'
                : 'Écouter la réponse'
        }
        aria-label="Contrôle audio de la réponse"
      >
        <SpeakerIcon />
        <span>
          {status === 'playing'
            ? 'Pause'
            : status === 'paused'
              ? 'Reprendre'
              : status === 'finished'
                ? 'Réécouter'
                : 'Écouter'}
        </span>
      </button>

      {isActive && (status === 'playing' || status === 'paused') && (
        <button
          type="button"
          className="voice-tts-stop"
          onClick={() => ttsController.stop()}
          title="Arrêter la lecture"
          aria-label="Arrêter la lecture"
        >
          ■
        </button>
      )}
    </div>
  );
}
