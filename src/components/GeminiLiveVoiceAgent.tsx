/**
 * Guardian AI — Live Voice Agent (Primary Focus)
 * Real-Time Gemini Live Audio-to-Audio Conversation Interface with
 * audio-reactive canvas waveform, live transcript, latency telemetry,
 * robot function execution status, and conversation history.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Volume2,
  Trash2,
  AlertCircle,
  Terminal,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import {
  ConversationEntry,
  GeminiLiveConnectionState,
  VoiceAgentInteractionState,
} from '../hooks/useGeminiLive.js';

interface GeminiLiveVoiceAgentProps {
  connectionState: GeminiLiveConnectionState;
  interactionState: VoiceAgentInteractionState;
  isMicActive: boolean;
  isMicMuted: boolean;
  isUserSpeaking: boolean;
  isGeminiSpeaking: boolean;
  liveUserTranscript: string;
  liveGeminiTranscript: string;
  detectedLanguage: string;
  responseLatencyMs: number | null;
  robotExecutionStatus: string;
  errorMessage: string | null;
  history: ConversationEntry[];
  inputAnalyserRef: React.RefObject<AnalyserNode | null>;
  outputAnalyserRef: React.RefObject<AnalyserNode | null>;
  onStartConversation: () => void;
  onEndConversation: () => void;
  onToggleMute: () => void;
  onSendTextOrCommand: (text: string) => void;
  onClearHistory: () => void;
}

export const GeminiLiveVoiceAgent: React.FC<GeminiLiveVoiceAgentProps> = ({
  connectionState,
  interactionState,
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
  onStartConversation,
  onEndConversation,
  onToggleMute,
  onSendTextOrCommand,
  onClearHistory,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyEndRef = useRef<HTMLDivElement | null>(null);
  const [textInput, setTextInput] = useState<string>('');
  const [isWebSpeechListening, setIsWebSpeechListening] = useState<boolean>(false);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);

  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting';

  // Auto-scroll conversation history when new messages arrive
  useEffect(() => {
    historyEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [history, liveUserTranscript, liveGeminiTranscript]);

  // Real audio-reactive waveform canvas driven strictly by Web Audio AnalyserNodes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number | null = null;

    const renderFrame = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const targetW = Math.floor(rect.width * dpr);
        const targetH = Math.floor(rect.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      }

      const width = canvas.width;
      const height = canvas.height;
      const centerY = height / 2;

      ctx.clearRect(0, 0, width, height);

      // Center hairline baseline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.beginPath();
      ctx.moveTo(0, centerY);
      ctx.lineTo(width, centerY);
      ctx.stroke();

      const activeAnalyser =
        isGeminiSpeaking && outputAnalyserRef.current
          ? outputAnalyserRef.current
          : isConnected && isMicActive && !isMicMuted && inputAnalyserRef.current
          ? inputAnalyserRef.current
          : null;

      if (!activeAnalyser) {
        // Static resting state — never simulate fake waveform activity
        return;
      }

      const bufferLength = activeAnalyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      activeAnalyser.getByteFrequencyData(dataArray);

      const barCount = Math.min(44, bufferLength);
      const totalGap = width * 0.35;
      const barWidth = Math.max(2 * dpr, (width - totalGap) / barCount);
      const step = (width - barWidth * barCount) / Math.max(1, barCount - 1);

      const strokeColor = isGeminiSpeaking
        ? 'rgba(56, 189, 248, 0.92)' // Sky cyan when Gemini speaks
        : isUserSpeaking
        ? 'rgba(245, 158, 11, 0.95)' // Warm amber when user speaks
        : 'rgba(148, 163, 184, 0.35)'; // Subtle neutral when mic open & quiet

      ctx.fillStyle = strokeColor;

      for (let i = 0; i < barCount; i++) {
        // Mirror around center for balanced aesthetic
        const dataIndex = Math.floor((i / barCount) * (bufferLength * 0.75));
        const normalized = dataArray[dataIndex] / 255;
        const amplitude = Math.max(2 * dpr, normalized * (height * 0.42));
        const x = i * (barWidth + step);

        const radius = Math.min(barWidth / 2, 3 * dpr);
        const y = centerY - amplitude;
        const barH = amplitude * 2;

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, radius);
        ctx.fill();
      }

      animationFrameId = requestAnimationFrame(renderFrame);
    };

    renderFrame();

    return () => {
      if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
      }
    };
  }, [
    isConnected,
    isMicActive,
    isMicMuted,
    isUserSpeaking,
    isGeminiSpeaking,
    inputAnalyserRef,
    outputAnalyserRef,
  ]);

  // Exact required interaction state label
  const getInteractionLabel = (): string => {
    switch (interactionState) {
      case 'connecting':
        return 'Connecting to Gemini Live...';
      case 'listening':
        return 'Listening...';
      case 'thinking':
        return 'Thinking...';
      case 'speaking':
        return 'Gemini is responding...';
      case 'executing':
        return robotExecutionStatus && robotExecutionStatus !== 'N/A'
          ? `Executing robot action: ${robotExecutionStatus}`
          : 'Executing robot action...';
      case 'error':
        return 'Connection error';
      case 'disconnected':
      default:
        return 'Ready to start conversation';
    }
  };

  // Web Speech fallback button when Gemini Live is disconnected (preserves existing browser speech command capability)
  const handleWebSpeechToggle = () => {
    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: any }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setSpeechNotice('Browser speech recognition is unavailable. Use Start Conversation or type below.');
      return;
    }

    if (isWebSpeechListening) {
      setIsWebSpeechListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsWebSpeechListening(true);
        setSpeechNotice(null);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setIsWebSpeechListening(false);
        onSendTextOrCommand(transcript);
      };

      recognition.onerror = () => {
        setIsWebSpeechListening(false);
        setSpeechNotice('Could not capture browser speech. Type or start Gemini Live.');
      };

      recognition.onend = () => {
        setIsWebSpeechListening(false);
      };

      recognition.start();
    } catch {
      setIsWebSpeechListening(false);
    }
  };

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    onSendTextOrCommand(textInput);
    setTextInput('');
  };

  const activeTranscript = isGeminiSpeaking && liveGeminiTranscript
    ? liveGeminiTranscript
    : liveUserTranscript || liveGeminiTranscript || '';

  return (
    <section
      aria-label="Guardian AI - Live Voice Agent"
      className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[480px] lg:min-h-[56vh]"
    >
      {/* Left 7 Columns: Real-Time Audio Agent Core */}
      <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
        {/* Top Row: Title & Interaction State */}
        <div className="pb-4 border-b border-slate-800/80">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
            Guardian AI - Live Voice Agent
          </h1>
          <p className="text-sm text-slate-300 mt-1 font-medium">
            {getInteractionLabel()}
          </p>
        </div>

        {/* Error Alert (real server/mic error only) */}
        {errorMessage && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Center: Audio-Reactive Waveform & Live Activity Indicators */}
        <div className="my-auto py-5 space-y-5">
          {/* Mic & Gemini Speaking Indicators */}
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2">
              {isMicActive && !isMicMuted ? (
                <Mic
                  className={`w-4 h-4 ${
                    isUserSpeaking ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                />
              ) : (
                <MicOff className="w-4 h-4 text-slate-500" />
              )}
              <span className="text-slate-400">Microphone:</span>
              <span
                className={
                  isMicActive && !isMicMuted
                    ? isUserSpeaking
                      ? 'text-amber-400 font-semibold'
                      : 'text-emerald-400 font-semibold'
                    : isMicMuted
                    ? 'text-amber-300 font-semibold'
                    : 'text-slate-500'
                }
              >
                {!isMicActive
                  ? 'Inactive'
                  : isMicMuted
                  ? 'Muted'
                  : isUserSpeaking
                  ? 'Voice Detected'
                  : 'Listening'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Volume2
                className={`w-4 h-4 ${
                  isGeminiSpeaking ? 'text-sky-400' : 'text-slate-500'
                }`}
              />
              <span className="text-slate-400">Gemini Audio:</span>
              <span className={isGeminiSpeaking ? 'text-sky-400 font-semibold' : 'text-slate-500'}>
                {isGeminiSpeaking ? 'Speaking' : 'Idle'}
              </span>
            </div>
          </div>

          {/* Large Audio Waveform Canvas */}
          <div className="relative h-36 sm:h-40 w-full bg-slate-950/70 border border-slate-800/80 rounded-xl overflow-hidden flex items-center justify-center px-4">
            <canvas
              ref={canvasRef}
              className="w-full h-full block"
              aria-label="Real-time voice activity waveform"
            />
          </div>

          {/* Live Conversation Transcript (shown when session active or transcript present) */}
          {(isConnected || activeTranscript) && (
            <div className="min-h-[2.75rem] flex flex-col justify-center">
              <div className="text-[11px] font-medium text-slate-400 mb-1">
                Live Transcript
              </div>
              <p className="text-sm text-slate-200 leading-relaxed line-clamp-2">
                {activeTranscript || (
                  <span className="text-slate-500">Listening for speech...</span>
                )}
              </p>
            </div>
          )}

          {/* Primary Action Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onStartConversation}
              disabled={isConnected || isConnecting}
              className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <PhoneCall className="w-4 h-4" />
              <span>
                {isConnecting ? 'Connecting...' : 'Start Conversation'}
              </span>
            </button>

            <button
              type="button"
              onClick={onEndConversation}
              disabled={!isConnected && !isConnecting}
              className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-slate-800 hover:bg-rose-950 hover:text-rose-200 hover:border-rose-700 text-slate-200 border border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <PhoneOff className="w-4 h-4" />
              <span>End Conversation</span>
            </button>

            {isConnected && (
              <button
                type="button"
                onClick={onToggleMute}
                className={`px-4 py-2.5 rounded-lg text-sm font-medium border transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
                  isMicMuted
                    ? 'bg-amber-950/60 border-amber-700 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-slate-100'
                }`}
              >
                {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{isMicMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Bottom Telemetry Metrics Strip (Real Values or N/A) */}
        <div className="pt-4 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-slate-400 block">Detected Language</span>
            <span className="font-mono font-semibold text-slate-100 mt-0.5 block">
              {detectedLanguage || 'N/A'}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block">Response Latency</span>
            <span className="font-mono font-semibold tabular-nums text-slate-100 mt-0.5 block">
              {responseLatencyMs !== null ? `${responseLatencyMs} ms` : 'N/A'}
            </span>
          </div>

          <div>
            <span className="text-slate-400 block">Robot Action Execution</span>
            <span className="font-mono font-semibold text-sky-400 mt-0.5 block truncate" title={robotExecutionStatus}>
              {robotExecutionStatus || 'N/A'}
            </span>
          </div>
        </div>
      </div>

      {/* Right 5 Columns: Conversation History & Text / Speech Fallback */}
      <div className="lg:col-span-5 flex flex-col bg-slate-950/40 max-h-[520px] lg:h-[56vh] lg:min-h-[500px] lg:max-h-[620px]">
        {/* Conversation Header */}
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-200">
            Conversation History
          </h2>
          {history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1 transition-colors cursor-pointer"
              title="Clear conversation history"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {/* Scrollable Messages List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {history.length === 0 && !liveUserTranscript && !liveGeminiTranscript ? (
            <div className="h-full min-h-[220px] flex items-center justify-center text-center px-4">
              <p className="text-xs text-slate-500">
                No conversation history yet.
              </p>
            </div>
          ) : (
            <>
              {history.map((entry) => {
                if (entry.role === 'user') {
                  return (
                    <div key={entry.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-xl px-3.5 py-2.5 bg-amber-500/15 border border-amber-500/30 text-slate-100">
                        <div className="flex items-center justify-between gap-3 text-[11px] text-amber-300/90 mb-1">
                          <span className="font-semibold">You</span>
                          <span className="font-mono tabular-nums text-slate-400">{entry.timestamp}</span>
                        </div>
                        <p className="text-xs sm:text-sm leading-relaxed">{entry.text}</p>
                      </div>
                    </div>
                  );
                }

                if (entry.role === 'gemini') {
                  return (
                    <div key={entry.id} className="flex justify-start">
                      <div className="max-w-[88%] rounded-xl px-3.5 py-2.5 bg-slate-900 border border-slate-800 text-slate-100">
                        <div className="flex items-center justify-between gap-3 text-[11px] text-sky-400 mb-1">
                          <span className="font-semibold">Gemini</span>
                          <span className="font-mono tabular-nums text-slate-500">{entry.timestamp}</span>
                        </div>
                        <p className="text-xs sm:text-sm leading-relaxed text-slate-200">{entry.text}</p>
                      </div>
                    </div>
                  );
                }

                if (entry.role === 'tool_call') {
                  return (
                    <div
                      key={entry.id}
                      className="text-xs font-mono text-slate-300 bg-slate-900/60 border border-slate-800/80 rounded-lg px-3 py-2 flex items-start gap-2"
                    >
                      <Terminal className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <span className="text-slate-400">Robot Function Call: </span>
                        <span className="text-amber-300 break-all">{entry.text}</span>
                      </div>
                      <span className="text-slate-500 tabular-nums shrink-0">{entry.timestamp}</span>
                    </div>
                  );
                }

                if (entry.role === 'tool_result') {
                  return (
                    <div
                      key={entry.id}
                      className={`text-xs font-mono rounded-lg px-3 py-2 border flex items-start gap-2 ${
                        entry.ok
                          ? 'bg-emerald-950/25 border-emerald-800/50 text-emerald-300'
                          : 'bg-rose-950/25 border-rose-800/50 text-rose-300'
                      }`}
                    >
                      {entry.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="text-slate-400">Backend Result: </span>
                        <span className="break-words">{entry.text}</span>
                      </div>
                      <span className="text-slate-500 tabular-nums shrink-0">{entry.timestamp}</span>
                    </div>
                  );
                }

                return (
                  <div
                    key={entry.id}
                    className="text-xs text-rose-300 bg-rose-950/30 border border-rose-800/50 rounded-lg px-3 py-2 flex items-center gap-2"
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>{entry.text}</span>
                  </div>
                );
              })}

              {/* Streaming in-progress turn preview */}
              {liveUserTranscript && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-xl px-3.5 py-2 bg-amber-500/10 border border-amber-500/20 text-slate-300 text-xs sm:text-sm">
                    <span className="text-[11px] font-semibold text-amber-300 block mb-0.5">You (Live)</span>
                    {liveUserTranscript}
                  </div>
                </div>
              )}

              {liveGeminiTranscript && (
                <div className="flex justify-start">
                  <div className="max-w-[88%] rounded-xl px-3.5 py-2 bg-slate-900/70 border border-slate-800 text-slate-300 text-xs sm:text-sm">
                    <span className="text-[11px] font-semibold text-sky-400 block mb-0.5">Gemini (Live)</span>
                    {liveGeminiTranscript}
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={historyEndRef} />
        </div>

        {/* Preserved Natural Language Text & Web Speech Command Input */}
        <div className="p-3.5 border-t border-slate-800/80 bg-slate-950/60">
          {speechNotice && (
            <p className="text-[11px] text-amber-400 mb-2">{speechNotice}</p>
          )}
          <form onSubmit={handleSubmitText} className="flex items-center gap-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                isConnected
                  ? 'Send a message to Gemini Live...'
                  : 'Type a robot command (e.g. "move forward", "stop")...'
              }
              className="flex-1 bg-slate-900 border border-slate-800 focus:border-sky-500 rounded-lg px-3 py-2 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            {!isConnected && (
              <button
                type="button"
                onClick={handleWebSpeechToggle}
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                  isWebSpeechListening
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
                title="Speak natural language command"
              >
                {isWebSpeechListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}
            <button
              type="submit"
              disabled={!textInput.trim()}
              className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
};
