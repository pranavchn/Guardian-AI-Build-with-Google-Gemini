/**
 * Guardian AI — Real-Time Gemini Live Audio-to-Audio Hook
 * Connects via short-lived ephemeral tokens minted on the server (/api/gemini-live/token)
 * using the official @google/genai SDK over bidirectional WebSocket.
 * Streams 16kHz 16-bit mono PCM mic input and plays back native Gemini PCM audio chunks
 * using dynamic MIME sample-rate metadata, gapless scheduling, and barge-in interruption handling.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { RobotCommandType } from '../types/robot.js';
import {
  formatToolCallSummary,
  isStopToolName,
  RobotToolExecutionResult,
  ValidatedRobotToolAction,
  validateRobotToolCall,
} from '../lib/robotToolValidator.js';

export type GeminiLiveConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export type VoiceAgentInteractionState =
  | 'disconnected'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'executing'
  | 'speaking'
  | 'error';

export interface ConversationEntry {
  id: string;
  role: 'user' | 'gemini' | 'tool_call' | 'tool_result' | 'system_error';
  text: string;
  timestamp: string;
  toolName?: string;
  command?: string;
  ok?: boolean;
  details?: string;
}

interface UseGeminiLiveOptions {
  robotId: string;
  onExecuteRobotAction?: (
    action: ValidatedRobotToolAction
  ) => Promise<RobotToolExecutionResult>;
  onRobotCommandExecuted?: () => void;
  onFallbackExecuteCommand?: (
    command: RobotCommandType,
    options: { speed?: number; servo?: number; source: 'AI_NATURAL_LANGUAGE'; beepFirst?: boolean }
  ) => Promise<unknown> | void;
}

interface EphemeralTokenResponse {
  token: string;
  model: string;
  apiVersion: 'v1alpha' | 'v1beta';
  expiresAt: string;
  newSessionExpireAt: string;
  uses: number;
  inputAudioMimeType?: string;
  outputSampleRate?: number;
  error?: string;
  message?: string;
}

const TARGET_INPUT_SAMPLE_RATE = 16000;

function detectLanguageFromText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'N/A';

  // Devanagari script: distinguish Marathi vs Hindi when markers appear
  if (/[\u0900-\u097F]/.test(trimmed)) {
    if (/(आहे|नाही|तुम्ही|मला|काय|कसे|मराठी|करतो|करते|होते|झाले)/.test(trimmed)) {
      return 'Marathi';
    }
    return 'Hindi';
  }

  if (/[\u0B80-\u0BFF]/.test(trimmed)) return 'Tamil';
  if (/[\u0C00-\u0C7F]/.test(trimmed)) return 'Telugu';
  if (/[\u0980-\u09FF]/.test(trimmed)) return 'Bengali';
  if (/[\u0600-\u06FF]/.test(trimmed)) return 'Arabic';
  if (/[\u0400-\u04FF]/.test(trimmed)) return 'Russian';
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(trimmed)) return 'Japanese';
  if (/[\uAC00-\uD7AF]/.test(trimmed)) return 'Korean';
  if (/[\u4E00-\u9FFF]/.test(trimmed)) return 'Chinese';
  if (/[ñáéíóúü¿¡]/i.test(trimmed)) return 'Spanish';
  if (/[àâçéèêëîïôûùüÿœ]/i.test(trimmed)) return 'French';
  if (/[äöüß]/i.test(trimmed)) return 'German';

  // Detect Hinglish in Latin script when common Hindi/Hinglish tokens appear
  if (
    /\b(kya|kaise|kaisa|kaisi|hai|hain|nahi|karo|aap|tum|main|hum|mera|meri|chalo|accha|achha|acha|theek|thik|batao|samjho|shukriya|namaste|dhanyawad|bhai|yaar|madad)\b/i.test(
      trimmed
    )
  ) {
    return 'Hinglish';
  }

  if (/[a-zA-Z]/.test(trimmed)) return 'English';
  return 'N/A';
}

function resampleFloat32(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const idx0 = Math.floor(srcIndex);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = srcIndex - idx0;
    output[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }
  return output;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  if (float32.length === 0) return '';
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const sample = Number.isFinite(float32[i]) ? float32[i] : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    const pcm = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, pcm, true); // Explicit little-endian 16-bit PCM
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToPcm16Float32(base64: string): Float32Array {
  if (!base64) return new Float32Array(0);
  const binary = atob(base64);
  const byteLength = binary.length;
  if (byteLength < 2) return new Float32Array(0);
  const sampleCount = Math.floor(byteLength / 2);
  const bytes = new Uint8Array(sampleCount * 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768; // Little-endian 16-bit PCM
  }
  return float32;
}

function parseSampleRateFromMime(mimeType?: string, defaultRate = 24000): number {
  if (!mimeType) return defaultRate;
  const match = mimeType.match(/rate\s*=\s*(\d+)/i);
  if (match) {
    const rate = parseInt(match[1], 10);
    if (Number.isFinite(rate) && rate >= 8000 && rate <= 96000) {
      return rate;
    }
  }
  return defaultRate;
}

export function useGeminiLive({
  robotId,
  onExecuteRobotAction,
  onRobotCommandExecuted,
  onFallbackExecuteCommand,
}: UseGeminiLiveOptions) {
  const [connectionState, setConnectionState] = useState<GeminiLiveConnectionState>('disconnected');
  const [interactionState, setInteractionState] = useState<VoiceAgentInteractionState>('disconnected');
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [isMicActive, setIsMicActive] = useState<boolean>(false);
  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState<boolean>(false);
  const [isGeminiSpeaking, setIsGeminiSpeaking] = useState<boolean>(false);
  const [liveUserTranscript, setLiveUserTranscript] = useState<string>('');
  const [liveGeminiTranscript, setLiveGeminiTranscript] = useState<string>('');
  const [detectedLanguage, setDetectedLanguage] = useState<string>('N/A');
  const [responseLatencyMs, setResponseLatencyMs] = useState<number | null>(null);
  const [robotExecutionStatus, setRobotExecutionStatus] = useState<string>('N/A');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<ConversationEntry[]>([]);

  const sessionRef = useRef<Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null>(null);
  const isSessionActiveRef = useRef<boolean>(false);
  const isClosingManuallyRef = useRef<boolean>(false);
  const defaultOutputRateRef = useRef<number>(24000);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);

  const isMicMutedRef = useRef<boolean>(false);
  const isGeminiSpeakingRef = useRef<boolean>(false);
  const turnStartTimestampRef = useRef<number | null>(null);
  const awaitingFirstAudioRef = useRef<boolean>(false);
  const userTranscriptBufferRef = useRef<string>('');
  const geminiTranscriptBufferRef = useRef<string>('');
  const speechSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userSpokeRecentlyRef = useRef<boolean>(false);
  const bargeInFramesRef = useRef<number>(0);

  // Refs for sequential tool execution, STOP priority preemption, and avoiding stale closures
  const onExecuteRobotActionRef = useRef(onExecuteRobotAction);
  const onRobotCommandExecutedRef = useRef(onRobotCommandExecuted);
  const stopPriorityEpochRef = useRef<number>(0);
  const cancelledToolCallIdsRef = useRef<Set<string>>(new Set());
  const toolQueueRef = useRef<Promise<void>>(Promise.resolve());
  const sleepAbortResolversRef = useRef<Set<() => void>>(new Set());

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  useEffect(() => {
    onExecuteRobotActionRef.current = onExecuteRobotAction;
  }, [onExecuteRobotAction]);

  useEffect(() => {
    onRobotCommandExecutedRef.current = onRobotCommandExecuted;
  }, [onRobotCommandExecuted]);

  const appendHistory = useCallback((entry: Omit<ConversationEntry, 'id' | 'timestamp'>) => {
    const item: ConversationEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    setHistory((prev) => [...prev, item]);
  }, []);

  const flushUserTranscript = useCallback(() => {
    const text = userTranscriptBufferRef.current.trim();
    if (text) {
      appendHistory({ role: 'user', text });
      userTranscriptBufferRef.current = '';
      setLiveUserTranscript('');
    }
  }, [appendHistory]);

  const flushGeminiTranscript = useCallback(() => {
    const text = geminiTranscriptBufferRef.current.trim();
    if (text) {
      appendHistory({ role: 'gemini', text });
      geminiTranscriptBufferRef.current = '';
      setLiveGeminiTranscript('');
    }
  }, [appendHistory]);

  const stopPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    });
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    isGeminiSpeakingRef.current = false;
    setIsGeminiSpeaking(false);
  }, []);

  const abortPendingSequenceWaits = useCallback(() => {
    sleepAbortResolversRef.current.forEach((resolve) => resolve());
    sleepAbortResolversRef.current.clear();
  }, []);

  const abortablePause = useCallback((ms: number): Promise<void> => {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        sleepAbortResolversRef.current.delete(done);
        resolve();
      };
      sleepAbortResolversRef.current.add(done);
      timer = setTimeout(done, ms);
    });
  }, []);

  const cleanupResources = useCallback(() => {
    stopPriorityEpochRef.current += 1;
    abortPendingSequenceWaits();
    cancelledToolCallIdsRef.current.clear();

    if (speechSilenceTimerRef.current) {
      clearTimeout(speechSilenceTimerRef.current);
      speechSilenceTimerRef.current = null;
    }

    stopPlayback();

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      });
      mediaStreamRef.current = null;
    }

    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }

    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }

    inputAnalyserRef.current = null;
    outputAnalyserRef.current = null;
    userSpokeRecentlyRef.current = false;
    bargeInFramesRef.current = 0;
    setIsMicActive(false);
    setIsUserSpeaking(false);
  }, [abortPendingSequenceWaits, stopPlayback]);

  const executeSingleToolCall = useCallback(
    async (call: {
      id?: string;
      name?: string;
      args?: Record<string, unknown>;
    }): Promise<{
      id: string;
      name: string;
      response: Record<string, unknown>;
      ok: boolean;
      isMovement: boolean;
    }> => {
      const callId = call.id || `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const callName = (call.name || '').trim() || 'unknown';
      const argsObj =
        call.args && typeof call.args === 'object' && !Array.isArray(call.args)
          ? call.args
          : {};

      appendHistory({
        role: 'tool_call',
        toolName: callName,
        text: formatToolCallSummary(callName, argsObj),
      });

      const validation = validateRobotToolCall(callName, argsObj);
      if (!validation.valid) {
        setRobotExecutionStatus(`Rejected: ${validation.error}`);
        appendHistory({
          role: 'tool_result',
          ok: false,
          text: validation.error,
        });
        return {
          id: callId,
          name: callName,
          ok: false,
          isMovement: false,
          response: {
            ok: false,
            validated: false,
            rejected: true,
            reasonCode: validation.reasonCode,
            error: validation.error,
          },
        };
      }

      const { action } = validation;
      const executor = onExecuteRobotActionRef.current;
      if (!executor) {
        const msg = 'Robot command executor is not connected.';
        setRobotExecutionStatus(`Failed: ${msg}`);
        appendHistory({
          role: 'tool_result',
          ok: false,
          command: action.command,
          text: msg,
        });
        return {
          id: callId,
          name: callName,
          ok: false,
          isMovement: action.isMovement,
          response: {
            ok: false,
            backendAccepted: false,
            physicalExecutionConfirmed: false,
            command: action.command,
            error: msg,
          },
        };
      }

      setInteractionState('executing');
      setRobotExecutionStatus(`Executing ${action.summary}...`);

      try {
        const execResult = await executor(action);
        if (execResult.ok && execResult.backendAccepted) {
          setRobotExecutionStatus(`${action.command} · Backend Accepted`);
          appendHistory({
            role: 'tool_result',
            ok: true,
            command: action.command,
            text: `${execResult.acknowledgement} (Backend accepted; physical motor completion not independently verified by hardware telemetry)`,
          });
          onRobotCommandExecutedRef.current?.();
          return {
            id: callId,
            name: callName,
            ok: true,
            isMovement: action.isMovement,
            response: {
              ok: true,
              backendAccepted: true,
              physicalExecutionConfirmed: execResult.physicalExecutionConfirmed,
              command: execResult.command,
              speed: execResult.speed,
              servo: execResult.servo,
              acknowledgement: execResult.acknowledgement,
              note: 'Command accepted and queued by the backend for the robot controller. Physical hardware execution is not independently confirmed.',
            },
          };
        }

        const errMsg =
          execResult.error ||
          execResult.acknowledgement ||
          `Backend rejected ${action.command}.`;
        setRobotExecutionStatus(`${action.command} · Backend Failed`);
        appendHistory({
          role: 'tool_result',
          ok: false,
          command: action.command,
          text: errMsg,
        });
        return {
          id: callId,
          name: callName,
          ok: false,
          isMovement: action.isMovement,
          response: {
            ok: false,
            backendAccepted: false,
            physicalExecutionConfirmed: false,
            command: action.command,
            error: errMsg,
          },
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Robot execution failed';
        setRobotExecutionStatus(`${action.command} · Backend Failed`);
        appendHistory({
          role: 'tool_result',
          ok: false,
          command: action.command,
          text: errMsg,
        });
        return {
          id: callId,
          name: callName,
          ok: false,
          isMovement: action.isMovement,
          response: {
            ok: false,
            backendAccepted: false,
            physicalExecutionConfirmed: false,
            command: action.command,
            error: errMsg,
          },
        };
      }
    },
    [appendHistory]
  );

  const handleIncomingToolCalls = useCallback(
    (
      session: Awaited<ReturnType<GoogleGenAI['live']['connect']>>,
      functionCalls: Array<{
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
      }>
    ) => {
      if (!functionCalls || functionCalls.length === 0) return;

      flushUserTranscript();

      const hasStopCall = functionCalls.some((c) => isStopToolName(c.name));

      // Highest safety priority: STOP preempts all queued movement sequences immediately
      if (hasStopCall) {
        stopPriorityEpochRef.current += 1;
        abortPendingSequenceWaits();

        const stopCalls = functionCalls.filter((c) => isStopToolName(c.name));
        const nonStopCalls = functionCalls.filter((c) => !isStopToolName(c.name));

        void (async () => {
          const functionResponses: Array<{
            id: string;
            name: string;
            response: Record<string, unknown>;
          }> = [];

          for (const stopCall of stopCalls) {
            const res = await executeSingleToolCall(stopCall);
            functionResponses.push({
              id: res.id,
              name: res.name,
              response: res.response,
            });
          }

          for (const skippedCall of nonStopCalls) {
            const skippedId =
              skippedCall.id || `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const skippedName = (skippedCall.name || '').trim() || 'unknown';
            functionResponses.push({
              id: skippedId,
              name: skippedName,
              response: {
                ok: false,
                cancelled: true,
                reason: 'Cancelled by higher-priority stop_robot command.',
              },
            });
          }

          if (isSessionActiveRef.current && sessionRef.current === session) {
            try {
              session.sendToolResponse({ functionResponses });
              if (!isGeminiSpeakingRef.current) {
                setInteractionState('thinking');
              }
            } catch (err) {
              console.warn('[Gemini Live] sendToolResponse (STOP) error:', err);
            }
          }
        })();

        return;
      }

      const batchEpoch = stopPriorityEpochRef.current;

      toolQueueRef.current = toolQueueRef.current.then(async () => {
        const functionResponses: Array<{
          id: string;
          name: string;
          response: Record<string, unknown>;
        }> = [];
        let priorStepFailed = false;

        for (let i = 0; i < functionCalls.length; i++) {
          const call = functionCalls[i];
          const callId = call.id || `call-${Date.now()}-${i}`;
          const callName = (call.name || '').trim() || 'unknown';

          const isCancelled =
            !isSessionActiveRef.current ||
            isClosingManuallyRef.current ||
            stopPriorityEpochRef.current !== batchEpoch ||
            (call.id ? cancelledToolCallIdsRef.current.has(call.id) : false);

          if (isCancelled) {
            functionResponses.push({
              id: callId,
              name: callName,
              response: {
                ok: false,
                cancelled: true,
                reason: 'Action cancelled due to STOP interruption or session state change.',
              },
            });
            continue;
          }

          if (priorStepFailed) {
            functionResponses.push({
              id: callId,
              name: callName,
              response: {
                ok: false,
                cancelled: true,
                reason: 'Skipped sequential step because the preceding robot command did not succeed.',
              },
            });
            continue;
          }

          const res = await executeSingleToolCall(call);
          functionResponses.push({
            id: res.id,
            name: res.name,
            response: res.response,
          });

          if (!res.ok) {
            priorStepFailed = true;
            continue;
          }

          // Brief abortable gap between sequential movement commands so they execute in clean order
          if (i < functionCalls.length - 1 && res.isMovement) {
            await abortablePause(350);
          }
        }

        if (isSessionActiveRef.current && sessionRef.current === session) {
          try {
            session.sendToolResponse({ functionResponses });
            if (!isGeminiSpeakingRef.current) {
              setInteractionState('thinking');
            }
          } catch (err) {
            console.warn('[Gemini Live] sendToolResponse error:', err);
          }
        }
      });
    },
    [abortPendingSequenceWaits, abortablePause, executeSingleToolCall, flushUserTranscript]
  );

  const playPcmChunk = useCallback((base64Audio: string, mimeType?: string) => {
    const ctx = outputAudioCtxRef.current;
    const analyser = outputAnalyserRef.current;
    if (!ctx || !analyser || ctx.state === 'closed') return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const float32 = base64ToPcm16Float32(base64Audio);
    if (float32.length === 0) return;

    const sampleRate = parseSampleRateFromMime(mimeType, defaultOutputRateRef.current);
    const audioBuffer = ctx.createBuffer(1, float32.length, sampleRate);
    audioBuffer.copyToChannel(new Float32Array(float32), 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(analyser);

    const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    isGeminiSpeakingRef.current = true;
    setIsGeminiSpeaking(true);
    setInteractionState('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      try {
        source.disconnect();
      } catch {
        // Ignore
      }
      if (activeSourcesRef.current.size === 0) {
        isGeminiSpeakingRef.current = false;
        setIsGeminiSpeaking(false);
        if (isSessionActiveRef.current) {
          setInteractionState('listening');
        }
      }
    };
  }, []);

  const endConversation = useCallback(() => {
    isClosingManuallyRef.current = true;
    isSessionActiveRef.current = false;

    flushUserTranscript();
    flushGeminiTranscript();

    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch {
        // Ignore close errors
      }
      sessionRef.current = null;
    }

    cleanupResources();
    turnStartTimestampRef.current = null;
    awaitingFirstAudioRef.current = false;
    setActiveModel(null);
    setConnectionState('disconnected');
    setInteractionState('disconnected');
    setIsMicMuted(false);
  }, [cleanupResources, flushGeminiTranscript, flushUserTranscript]);

  const startConversation = useCallback(async () => {
    if (
      isSessionActiveRef.current ||
      connectionState === 'connecting' ||
      connectionState === 'connected'
    ) {
      return;
    }

    isClosingManuallyRef.current = false;
    isSessionActiveRef.current = true;
    setErrorMessage(null);
    setConnectionState('connecting');
    setInteractionState('connecting');

    try {
      // 1. Check browser media support and capture microphone inside user gesture
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone audio capture is not supported in this browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: TARGET_INPUT_SAMPLE_RATE,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (!isSessionActiveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputCtx;
      outputAudioCtxRef.current = outputCtx;

      if (inputCtx.state === 'suspended') {
        await inputCtx.resume().catch(() => {});
      }
      if (outputCtx.state === 'suspended') {
        await outputCtx.resume().catch(() => {});
      }

      const inputAnalyser = inputCtx.createAnalyser();
      inputAnalyser.fftSize = 128;
      inputAnalyser.smoothingTimeConstant = 0.72;
      inputAnalyserRef.current = inputAnalyser;

      const outputAnalyser = outputCtx.createAnalyser();
      outputAnalyser.fftSize = 128;
      outputAnalyser.smoothingTimeConstant = 0.72;
      outputAnalyser.connect(outputCtx.destination);
      outputAnalyserRef.current = outputAnalyser;

      // 2. Request short-lived single-use ephemeral token from server
      const tokenRes = await fetch('/api/gemini-live/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      const tokenData = (await tokenRes.json().catch(() => null)) as EphemeralTokenResponse | null;
      if (!tokenRes.ok || !tokenData?.token) {
        throw new Error(
          tokenData?.message ||
            `Failed to mint ephemeral Gemini Live token (HTTP ${tokenRes.status}).`
        );
      }

      if (!isSessionActiveRef.current) {
        cleanupResources();
        return;
      }

      defaultOutputRateRef.current = tokenData.outputSampleRate || 24000;
      setActiveModel(tokenData.model);

      // 3. Connect directly to Gemini Live API over bidirectional WebSocket using ephemeral token
      const liveClient = new GoogleGenAI({
        apiKey: tokenData.token,
        apiVersion: tokenData.apiVersion || 'v1alpha',
      });

      const session = await liveClient.live.connect({
        model: tokenData.model,
        config: {
          responseModalities: [Modality.AUDIO],
        },
        callbacks: {
          onopen: () => {
            if (!isSessionActiveRef.current) return;
            setConnectionState('connected');
            setInteractionState('listening');
            setIsMicActive(true);
          },
          onmessage: (message: LiveServerMessage) => {
            if (!isSessionActiveRef.current) return;

            if (message.toolCallCancellation?.ids?.length) {
              for (const cancelledId of message.toolCallCancellation.ids) {
                cancelledToolCallIdsRef.current.add(cancelledId);
              }
              stopPriorityEpochRef.current += 1;
              abortPendingSequenceWaits();
            }

            if (message.toolCall?.functionCalls?.length && sessionRef.current) {
              handleIncomingToolCalls(sessionRef.current, message.toolCall.functionCalls);
            }

            const content = message.serverContent as
              | (LiveServerMessage['serverContent'] & {
                  interimInputTranscription?: { text?: string };
                })
              | undefined;

            // Interim user speech transcription
            if (content?.interimInputTranscription?.text) {
              const interim = content.interimInputTranscription.text;
              setLiveUserTranscript(interim);
              const lang = detectLanguageFromText(interim);
              if (lang !== 'N/A') setDetectedLanguage(lang);
            }

            // Final/incremental user speech transcription from Gemini Live API
            if (content?.inputTranscription?.text) {
              if (geminiTranscriptBufferRef.current.trim()) {
                flushGeminiTranscript();
              }
              userTranscriptBufferRef.current = (
                userTranscriptBufferRef.current +
                ' ' +
                content.inputTranscription.text
              ).trim();
              setLiveUserTranscript(userTranscriptBufferRef.current);

              const lang = detectLanguageFromText(userTranscriptBufferRef.current);
              if (lang !== 'N/A') setDetectedLanguage(lang);

              if (!awaitingFirstAudioRef.current) {
                turnStartTimestampRef.current = performance.now();
                awaitingFirstAudioRef.current = true;
              }
              if (!isGeminiSpeakingRef.current) {
                setInteractionState('thinking');
              }
            }

            // Gemini spoken output transcription
            if (content?.outputTranscription?.text) {
              if (userTranscriptBufferRef.current.trim()) {
                flushUserTranscript();
              }
              geminiTranscriptBufferRef.current += content.outputTranscription.text;
              setLiveGeminiTranscript(geminiTranscriptBufferRef.current);

              const outLang = detectLanguageFromText(geminiTranscriptBufferRef.current);
              if (outLang !== 'N/A') setDetectedLanguage(outLang);
            }

            // Native Gemini audio chunks (read actual MIME/sample-rate metadata)
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                if (userTranscriptBufferRef.current.trim()) {
                  flushUserTranscript();
                }

                if (awaitingFirstAudioRef.current && turnStartTimestampRef.current !== null) {
                  const latency = Math.max(
                    1,
                    Math.round(performance.now() - turnStartTimestampRef.current)
                  );
                  setResponseLatencyMs(latency);
                  turnStartTimestampRef.current = null;
                  awaitingFirstAudioRef.current = false;
                }

                playPcmChunk(part.inlineData.data, part.inlineData.mimeType);
              }
            }

            // Barge-in interruption reported by Gemini Live API
            if (content?.interrupted) {
              stopPlayback();
              flushGeminiTranscript();
              awaitingFirstAudioRef.current = false;
              if (isSessionActiveRef.current) {
                setInteractionState('listening');
              }
            }

            if (content?.turnComplete) {
              flushUserTranscript();
              flushGeminiTranscript();
              awaitingFirstAudioRef.current = false;
              if (!isGeminiSpeakingRef.current && isSessionActiveRef.current) {
                setInteractionState('listening');
              }
            }
          },
          onerror: (event: unknown) => {
            const rawMsg =
              event && typeof event === 'object' && 'message' in event
                ? String((event as { message: unknown }).message)
                : 'Gemini Live connection error.';
            const authHint = /auth|token|expired|permission|401|403/i.test(rawMsg)
              ? 'Session token expired or authentication failed. Click Start Conversation to reconnect.'
              : rawMsg;

            isSessionActiveRef.current = false;
            sessionRef.current = null;
            setErrorMessage(authHint);
            appendHistory({ role: 'system_error', text: authHint });
            setConnectionState('error');
            setInteractionState('error');
            cleanupResources();
          },
          onclose: (event: unknown) => {
            if (isClosingManuallyRef.current) return;

            const code =
              event && typeof event === 'object' && 'code' in event
                ? Number((event as { code: unknown }).code)
                : undefined;
            const reason =
              event && typeof event === 'object' && 'reason' in event
                ? String((event as { reason: unknown }).reason)
                : '';

            isSessionActiveRef.current = false;
            sessionRef.current = null;
            flushUserTranscript();
            flushGeminiTranscript();
            cleanupResources();

            // Abnormal close (e.g., token expiry, auth error, network drop)
            if (code && code !== 1000 && code !== 1005) {
              const msg = /token|expire|auth|key|unauth/i.test(reason)
                ? `Session authentication expired (${reason}). Click Start Conversation to reconnect.`
                : reason || `Gemini Live connection closed unexpectedly (code ${code}).`;
              setErrorMessage(msg);
              setConnectionState('error');
              setInteractionState('error');
            } else {
              setConnectionState('disconnected');
              setInteractionState('disconnected');
            }
          },
        },
      });

      if (!isSessionActiveRef.current) {
        try {
          session.close();
        } catch {
          // Ignore
        }
        cleanupResources();
        return;
      }

      sessionRef.current = session;

      // Mark connected if onopen already fired synchronously before promise resolved
      setConnectionState('connected');
      setInteractionState('listening');
      setIsMicActive(true);

      // 4. Attach continuous microphone capture pipeline (16kHz 16-bit mono PCM)
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(inputAnalyser);
      inputAnalyser.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);
      processorRef.current = processor;

      const actualSampleRate = inputCtx.sampleRate;

      processor.onaudioprocess = (e) => {
        const activeSession = sessionRef.current;
        if (!activeSession || !isSessionActiveRef.current || isMicMutedRef.current) {
          setIsUserSpeaking(false);
          return;
        }

        const rawChannel = e.inputBuffer.getChannelData(0);
        if (!rawChannel || rawChannel.length === 0) return;

        // Calculate RMS energy for visual mic indicator, barge-in detection, and latency start timing
        let sumSq = 0;
        for (let i = 0; i < rawChannel.length; i++) {
          const v = rawChannel[i];
          if (Number.isFinite(v)) {
            sumSq += v * v;
          }
        }
        const rms = Math.sqrt(sumSq / rawChannel.length);
        const speakingNow = rms > 0.015;

        // Immediate local barge-in: if Gemini is currently speaking and user speaks clearly,
        // stop queued playback immediately while Gemini processes the interruption.
        if (isGeminiSpeakingRef.current && rms > 0.04) {
          bargeInFramesRef.current += 1;
          if (bargeInFramesRef.current >= 2) {
            stopPlayback();
            flushGeminiTranscript();
            setInteractionState('listening');
          }
        } else {
          bargeInFramesRef.current = 0;
        }

        if (speakingNow) {
          setIsUserSpeaking(true);
          userSpokeRecentlyRef.current = true;
          if (speechSilenceTimerRef.current) {
            clearTimeout(speechSilenceTimerRef.current);
            speechSilenceTimerRef.current = null;
          }
        } else {
          setIsUserSpeaking(false);
          if (userSpokeRecentlyRef.current && !speechSilenceTimerRef.current) {
            speechSilenceTimerRef.current = setTimeout(() => {
              userSpokeRecentlyRef.current = false;
              speechSilenceTimerRef.current = null;
              turnStartTimestampRef.current = performance.now();
              awaitingFirstAudioRef.current = true;
              if (!isGeminiSpeakingRef.current && isSessionActiveRef.current) {
                setInteractionState('thinking');
              }
            }, 350);
          }
        }

        const pcmFloat =
          actualSampleRate !== TARGET_INPUT_SAMPLE_RATE
            ? resampleFloat32(rawChannel, actualSampleRate, TARGET_INPUT_SAMPLE_RATE)
            : rawChannel;

        const base64Pcm = float32ToPcm16Base64(pcmFloat);
        if (!base64Pcm) return;

        try {
          activeSession.sendRealtimeInput({
            audio: {
              data: base64Pcm,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // Ignore send attempt if socket closed mid-frame
        }
      };
    } catch (err) {
      isSessionActiveRef.current = false;
      sessionRef.current = null;
      const rawMessage = err instanceof Error ? err.message : 'Unable to start Gemini Live audio session.';
      const friendlyMessage = /Permission denied|NotAllowedError/i.test(rawMessage)
        ? 'Microphone permission denied. Please allow microphone access and try again.'
        : /NotFoundError|Requested device not found/i.test(rawMessage)
        ? 'No microphone device found. Connect a microphone and try again.'
        : rawMessage;

      setErrorMessage(friendlyMessage);
      setConnectionState('error');
      setInteractionState('error');
      cleanupResources();
    }
  }, [
    abortPendingSequenceWaits,
    appendHistory,
    cleanupResources,
    connectionState,
    flushGeminiTranscript,
    flushUserTranscript,
    handleIncomingToolCalls,
    playPcmChunk,
    stopPlayback,
  ]);

  // Send text into active Gemini Live session OR fall back to existing /api/ai/command pipeline when disconnected
  const sendTextOrCommand = useCallback(
    async (rawInput: string, options?: { beepFirst?: boolean; instantDispatch?: boolean }) => {
      const text = rawInput.trim();
      if (!text) return;

      const lang = detectLanguageFromText(text);
      if (lang !== 'N/A') setDetectedLanguage(lang);

      // If Gemini Live session is active, send text directly into the Live conversation
      if (sessionRef.current && isSessionActiveRef.current) {
        appendHistory({ role: 'user', text });
        turnStartTimestampRef.current = performance.now();
        awaitingFirstAudioRef.current = true;
        setInteractionState('thinking');
        try {
          sessionRef.current.sendRealtimeInput({ text });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to send message to Gemini Live';
          setErrorMessage(msg);
          appendHistory({ role: 'system_error', text: msg });
        }
        return;
      }

      // Otherwise preserve existing /api/ai/command natural language translation & FastAPI execution
      appendHistory({ role: 'user', text });
      const start = performance.now();
      setRobotExecutionStatus('Translating natural language command...');

      try {
        const res = await fetch('/api/ai/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: text, robotId, executeImmediately: false }),
        });

        const latency = Math.max(1, Math.round(performance.now() - start));
        setResponseLatencyMs(latency);

        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          const data = await res.json();
          const translation = data.translation;

          if (translation?.valid && translation?.commandType && translation?.safetyPassed) {
            appendHistory({
              role: 'tool_call',
              text: `Natural Language -> ${translation.commandType}${translation.speed ? ` (Speed ${translation.speed})` : ''}${translation.servo !== undefined ? ` (Servo ${translation.servo}°)` : ''}`,
              toolName: 'ai_command_translator',
            });

            if (options?.instantDispatch !== false && onFallbackExecuteCommand) {
              setRobotExecutionStatus(`Executing ${translation.commandType}...`);
              const cmdResult = (await onFallbackExecuteCommand(translation.commandType, {
                speed: translation.speed,
                servo: translation.servo,
                source: 'AI_NATURAL_LANGUAGE',
                beepFirst: options?.beepFirst,
              })) as { status?: string; ackDetails?: { details?: string } } | undefined;

              const succeeded = !cmdResult || cmdResult.status !== 'FAILED';
              if (succeeded) {
                const resultMsg =
                  cmdResult?.ackDetails?.details ||
                  `Backend accepted ${translation.commandType} (${translation.intentSummary})`;
                setRobotExecutionStatus(`${translation.commandType} · Backend Accepted`);
                appendHistory({
                  role: 'tool_result',
                  text: resultMsg,
                  command: translation.commandType,
                  ok: true,
                  details: translation.intentSummary,
                });
                appendHistory({
                  role: 'gemini',
                  text: `${translation.intentSummary}. Backend accepted ${translation.commandType}.`,
                });
              } else {
                const failMsg =
                  cmdResult?.ackDetails?.details ||
                  `Backend failed to accept ${translation.commandType}.`;
                setRobotExecutionStatus(`${translation.commandType} · Backend Failed`);
                appendHistory({
                  role: 'tool_result',
                  text: failMsg,
                  command: translation.commandType,
                  ok: false,
                });
                appendHistory({
                  role: 'gemini',
                  text: `Could not execute ${translation.commandType}: ${failMsg}`,
                });
              }
            } else {
              appendHistory({
                role: 'gemini',
                text: `${translation.intentSummary} (Validated: ${translation.commandType}).`,
              });
            }
          } else {
            setRobotExecutionStatus(translation?.safetyReason || 'Unrecognized command');
            appendHistory({
              role: 'gemini',
              text: translation?.intentSummary || 'Could not match instruction to a robot command.',
            });
          }
        } else {
          setRobotExecutionStatus('Command translation error');
          appendHistory({
            role: 'system_error',
            text: `AI command endpoint returned HTTP ${res.status}`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        setRobotExecutionStatus(`Failed: ${msg}`);
        appendHistory({ role: 'system_error', text: msg });
      }
    },
    [appendHistory, onFallbackExecuteCommand, robotId]
  );

  const toggleMute = useCallback(() => {
    setIsMicMuted((prev) => !prev);
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    userTranscriptBufferRef.current = '';
    geminiTranscriptBufferRef.current = '';
    setLiveUserTranscript('');
    setLiveGeminiTranscript('');
  }, []);

  // Ensure proper cleanup on unmount or browser tab closure
  useEffect(() => {
    const handleUnload = () => {
      if (sessionRef.current) {
        try {
          sessionRef.current.close();
        } catch {
          // Ignore
        }
        sessionRef.current = null;
      }
      isSessionActiveRef.current = false;
      cleanupResources();
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      handleUnload();
    };
  }, [cleanupResources]);

  return {
    connectionState,
    interactionState,
    activeModel,
    isMicActive,
    isMicMuted,
    isUserSpeaking,
    isGeminiSpeaking,
    liveUserTranscript,
    liveGeminiTranscript,
    detectedLanguage,
    responseLatencyMs,
    robotExecutionStatus,
    errorMessage,
    history,
    inputAnalyserRef,
    outputAnalyserRef,
    startConversation,
    endConversation,
    toggleMute,
    sendTextOrCommand,
    clearHistory,
    setRobotExecutionStatus,
  };
}
