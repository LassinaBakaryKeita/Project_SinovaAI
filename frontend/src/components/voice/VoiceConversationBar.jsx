import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from '../../api/axiosClient';
import {
  blobToBase64,
  formatRecordingTime,
  isTtsSupported,
  isVoiceRecordingSupported,
  pickSupportedRecordingMimeType
} from '../../utils/voiceUtils';
import { ttsController } from '../../utils/ttsController';

const MAX_TURN_SECONDS = 60;

/**
 * Mode conversation vocale mains-libres (Phase 2) :
 * Cycle : listening -> processing (STT) -> generating (AI) -> speaking (TTS) -> listening
 */
export function VoiceConversationBar({
  active,
  baseUrl,
  language = 'auto',
  onSendVoiceMessage,
  onStop
}) {
  const [phase, setPhase] = useState('listening'); // 'listening' | 'processing' | 'generating' | 'speaking' | 'paused' | 'error'
  const [elapsed, setElapsed] = useState(0);
  const [errorMsg, setErrorMsg] = useState(null);

  const activeRef = useRef(active);
  const phaseRef = useRef(phase);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const elapsedRef = useRef(0);
  const discardRef = useRef(false);

  activeRef.current = active;
  phaseRef.current = phase;

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startListening = useCallback(async () => {
    if (!activeRef.current) return;
    if (!isVoiceRecordingSupported()) {
      setPhase('error');
      setErrorMsg("Microphone non pris en charge par ce navigateur.");
      return;
    }

    cleanupMedia();
    discardRef.current = false;
    setErrorMsg(null);
    setElapsed(0);
    elapsedRef.current = 0;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!activeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = pickSupportedRecordingMimeType();
      const recorder = mimeType
        ? new window.MediaRecorder(stream, { mimeType })
        : new window.MediaRecorder(stream);

      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const shouldDiscard = discardRef.current;
        const durationSeconds = elapsedRef.current;
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const recorded = [...chunksRef.current];

        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }

        if (shouldDiscard || !activeRef.current || recorded.length === 0) {
          return;
        }

        setPhase('processing');
        try {
          const blob = new Blob(recorded, { type: finalMime });
          const audioBase64 = await blobToBase64(blob);
          const sttRes = await axios.post(`${baseUrl}/api/user/voice/transcribe`, {
            audioBase64,
            mimeType: finalMime,
            language,
            durationSeconds
          });

          const transcript = sttRes.data?.transcript?.trim();
          if (!transcript) {
            setPhase('error');
            setErrorMsg("Aucune parole détectée. Cliquez sur Reprendre.");
            return;
          }

          if (!activeRef.current) return;

          setPhase('generating');
          const replyText = await onSendVoiceMessage(transcript);

          if (!activeRef.current) return;

          if (replyText && isTtsSupported()) {
            setPhase('speaking');
            ttsController.play(`voice-mode-${Date.now()}`, replyText, {
              onComplete: () => {
                if (activeRef.current && phaseRef.current === 'speaking') {
                  startListening();
                }
              }
            });
          } else {
            startListening();
          }
        } catch (err) {
          if (!activeRef.current) return;
          setPhase('error');
          setErrorMsg(err.response?.data?.message || err.message || "Erreur lors de l'échange vocal.");
        }
      };

      recorder.start(250);
      setPhase('listening');
      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setElapsed(elapsedRef.current);
        if (elapsedRef.current >= MAX_TURN_SECONDS && recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      }, 1000);
    } catch (err) {
      setPhase('error');
      setErrorMsg(
        err?.name === 'NotAllowedError'
          ? "Accès au microphone refusé."
          : "Impossible d'accéder au microphone."
      );
    }
  }, [baseUrl, cleanupMedia, language, onSendVoiceMessage]);

  useEffect(() => {
    if (active) {
      startListening();
    } else {
      discardRef.current = true;
      cleanupMedia();
      ttsController.stop();
    }
    return () => {
      discardRef.current = true;
      cleanupMedia();
    };
  }, [active, cleanupMedia, startListening]);

  if (!active) return null;

  const handleSendTurn = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      discardRef.current = false;
      recorderRef.current.stop();
    }
  };

  const handlePause = () => {
    if (phase === 'listening') {
      discardRef.current = true;
      cleanupMedia();
      setPhase('paused');
    } else if (phase === 'speaking') {
      ttsController.pause();
      setPhase('paused');
    }
  };

  const handleResume = () => {
    if (ttsController.status === 'paused') {
      ttsController.resume();
      setPhase('speaking');
    } else {
      startListening();
    }
  };

  const handleStopAll = () => {
    discardRef.current = true;
    cleanupMedia();
    ttsController.stop();
    onStop();
  };

  const labels = {
    listening: `À l'écoute… (${formatRecordingTime(elapsed)})`,
    processing: 'Transcription en cours…',
    generating: "Réflexion de l'assistant…",
    speaking: 'Lecture de la réponse…',
    paused: 'Conversation vocale en pause',
    error: errorMsg || 'Erreur vocale'
  };

  return (
    <div className="voice-mode-banner" role="status">
      <div className="voice-mode-state">
        {phase === 'listening' && <span className="voice-rec-dot" />}
        <span>{labels[phase]}</span>
      </div>

      <div className="voice-mode-actions">
        {phase === 'listening' && (
          <button type="button" onClick={handleSendTurn}>
            Envoyer
          </button>
        )}
        {(phase === 'listening' || phase === 'speaking') && (
          <button type="button" onClick={handlePause}>
            Pause
          </button>
        )}
        {(phase === 'paused' || phase === 'error') && (
          <button type="button" onClick={handleResume}>
            Reprendre
          </button>
        )}
        <button type="button" className="stop" onClick={handleStopAll}>
          Arrêter
        </button>
      </div>
    </div>
  );
}
