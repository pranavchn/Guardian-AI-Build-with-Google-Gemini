/**
 * Guardian AI — Gemini Live Voice Agent & Robot Control Platform
 */

import React, { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Gamepad2,
} from 'lucide-react';
import { useRobotControl } from './hooks/useRobotControl.js';
import { useGeminiLive } from './hooks/useGeminiLive.js';
import { Header } from './components/Header.js';
import { GeminiLiveVoiceAgent } from './components/GeminiLiveVoiceAgent.js';
import { CameraView } from './components/CameraView.js';
import { MovementControlPad } from './components/MovementControlPad.js';
import { CameraGalleryModal } from './components/CameraGalleryModal.js';
import { CameraImageRecord } from './types/robot.js';
import type {
  RobotToolExecutionResult,
  ValidatedRobotToolAction,
} from './lib/robotToolValidator.js';

export default function App() {
  const {
    robotId,
    status,
    fastApiHealth,
    images,
    isCapturing,
    activePressedCommand,
    holdToRun,
    setHoldToRun,
    speed,
    servoAngle,
    lastActionStatus,
    sendCommand,
    handleMovementPress,
    handleMovementRelease,
    handleSpeedChange,
    handleServoChange,
    triggerCameraCapture,
    refreshData,
  } = useRobotControl('QD001');

  const handleExecuteGeminiRobotAction = async (
    action: ValidatedRobotToolAction
  ): Promise<RobotToolExecutionResult> => {
    if (action.command === 'CAPTURE_IMAGE') {
      const captureRes = await triggerCameraCapture();
      return {
        ok: captureRes.ok,
        backendAccepted: captureRes.ok,
        physicalExecutionConfirmed: false,
        command: action.command,
        acknowledgement: captureRes.message,
        error: captureRes.ok ? undefined : captureRes.message,
      };
    }

    const cmdRecord = await sendCommand(action.command, {
      speedOverride: action.speed,
      servoOverride: action.servo,
      source: 'AI_NATURAL_LANGUAGE',
    });

    const accepted =
      cmdRecord.status !== 'FAILED' && cmdRecord.ackDetails?.executionStatus !== 'FAILED';
    const details =
      cmdRecord.ackDetails?.details ||
      (accepted
        ? `FastAPI accepted ${action.command}`
        : `Failed to dispatch ${action.command}`);

    return {
      ok: accepted,
      backendAccepted: accepted,
      physicalExecutionConfirmed: false,
      command: action.command,
      speed: action.speed ?? cmdRecord.speed,
      servo: action.servo ?? cmdRecord.servo,
      acknowledgement: details,
      error: accepted ? undefined : details,
    };
  };

  const geminiLive = useGeminiLive({
    robotId,
    onExecuteRobotAction: handleExecuteGeminiRobotAction,
    onRobotCommandExecuted: refreshData,
    onFallbackExecuteCommand: async (cmd, opts) => {
      const isImmediateStop = cmd === 'STOP' || cmd === 'EMERGENCY_STOP';
      if (!isImmediateStop && opts.beepFirst !== false && cmd !== 'BUZZER_4') {
        await sendCommand('BUZZER_4', { source: 'AI_NATURAL_LANGUAGE' });
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      return sendCommand(cmd, {
        speedOverride: opts.speed,
        servoOverride: opts.servo,
        source: 'AI_NATURAL_LANGUAGE',
      });
    },
  });

  const [selectedImage, setSelectedImage] = useState<CameraImageRecord | null>(null);
  const [isAnalyzingVision, setIsAnalyzingVision] = useState<boolean>(false);

  const [isCameraExpanded, setIsCameraExpanded] = useState<boolean>(false);
  const [isManualControlsExpanded, setIsManualControlsExpanded] = useState<boolean>(false);

  const handleTriggerAiAnalysis = async (imageId?: string) => {
    setIsAnalyzingVision(true);
    try {
      const res = await fetch('/api/ai/vision-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageId, robotId }),
      });

      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (selectedImage && selectedImage.imageId === data.imageId) {
          setSelectedImage(data.updatedImage);
        }
        refreshData();
      }
    } catch (err) {
      console.warn('Vision analysis notice:', err);
    } finally {
      setIsAnalyzingVision(false);
    }
  };

  const backendConnected = Boolean(fastApiHealth.connected);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-amber-500/30 selection:text-amber-200">
      {/* 1. Minimal Application Header (Single Source of Connection Status) */}
      <Header
        status={status}
        geminiLiveState={geminiLive.connectionState}
        backendConnected={backendConnected}
      />

      {/* Main Dashboard Layout */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {/* 2. Primary Focus: Gemini Live Voice Agent & Conversation History */}
        <GeminiLiveVoiceAgent
          connectionState={geminiLive.connectionState}
          interactionState={geminiLive.interactionState}
          isMicActive={geminiLive.isMicActive}
          isMicMuted={geminiLive.isMicMuted}
          isUserSpeaking={geminiLive.isUserSpeaking}
          isGeminiSpeaking={geminiLive.isGeminiSpeaking}
          liveUserTranscript={geminiLive.liveUserTranscript}
          liveGeminiTranscript={geminiLive.liveGeminiTranscript}
          detectedLanguage={geminiLive.detectedLanguage}
          responseLatencyMs={geminiLive.responseLatencyMs}
          robotExecutionStatus={geminiLive.robotExecutionStatus}
          errorMessage={geminiLive.errorMessage}
          history={geminiLive.history}
          inputAnalyserRef={geminiLive.inputAnalyserRef}
          outputAnalyserRef={geminiLive.outputAnalyserRef}
          onStartConversation={geminiLive.startConversation}
          onEndConversation={geminiLive.endConversation}
          onToggleMute={geminiLive.toggleMute}
          onSendTextOrCommand={(text) => geminiLive.sendTextOrCommand(text)}
          onClearHistory={geminiLive.clearHistory}
        />

        {/* Compact Secondary Expandable Controls Row (Camera & Manual Controls) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* 3. Compact Robot Camera Section */}
          <section
            aria-label="Robot Camera"
            className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setIsCameraExpanded((prev) => !prev)}
              aria-expanded={isCameraExpanded}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">Robot Camera</h2>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <span className={status?.cameraAvailable ? 'text-emerald-400' : 'text-slate-400'}>
                  {status?.cameraAvailable === undefined
                    ? 'N/A'
                    : status.cameraAvailable
                    ? 'Available'
                    : 'Offline'}
                </span>
                {isCameraExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </div>
            </button>

            {isCameraExpanded && (
              <div className="border-t border-slate-800">
                <CameraView
                  status={status}
                  images={images}
                  isCapturing={isCapturing}
                  onCapture={triggerCameraCapture}
                  onSelectImage={(img) => setSelectedImage(img)}
                  onTriggerAiAnalysis={handleTriggerAiAnalysis}
                  isAnalyzingVision={isAnalyzingVision}
                />
              </div>
            )}
          </section>

          {/* 4. Manual Robot Controls Section */}
          <section
            aria-label="Manual Robot Controls"
            className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setIsManualControlsExpanded((prev) => !prev)}
              aria-expanded={isManualControlsExpanded}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Gamepad2 className="w-4 h-4 text-amber-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100">Manual Robot Controls</h2>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono text-slate-400">
                  {activePressedCommand || status?.currentCommand || 'N/A'}
                </span>
                {isManualControlsExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </div>
            </button>

            {/* Keep mounted so keyboard controls remain continuously active */}
            <div className={isManualControlsExpanded ? 'border-t border-slate-800' : 'hidden'}>
              <MovementControlPad
                status={status}
                speed={speed}
                servoAngle={servoAngle}
                activePressedCommand={activePressedCommand}
                holdToRun={holdToRun}
                onSetHoldToRun={setHoldToRun}
                onPress={handleMovementPress}
                onRelease={handleMovementRelease}
                onSpeedChange={handleSpeedChange}
                onServoChange={handleServoChange}
                lastActionStatus={lastActionStatus}
              />
            </div>
          </section>
        </div>
      </main>

      {/* Camera Lightbox Modal */}
      <CameraGalleryModal
        image={selectedImage}
        onClose={() => setSelectedImage(null)}
        onTriggerAiAnalysis={handleTriggerAiAnalysis}
        isAnalyzing={isAnalyzingVision}
      />
    </div>
  );
}
