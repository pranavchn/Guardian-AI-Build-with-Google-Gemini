/**
 * Smart Rakshak — Camera & Optical Telemetry View
 * ESP32-CAM OV2640 Live Stream & Snapshot Analysis Viewport
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Sparkles,
  Maximize2,
  RefreshCw,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Radio,
  Image as ImageIcon,
  WifiOff,
} from 'lucide-react';
import { CameraImageRecord, RobotStatus } from '../types/robot.js';

interface CameraViewProps {
  status: RobotStatus | null;
  images: CameraImageRecord[];
  isCapturing: boolean;
  onCapture: () => void;
  onSelectImage: (image: CameraImageRecord) => void;
  onTriggerAiAnalysis: (imageId?: string) => Promise<void>;
  isAnalyzingVision: boolean;
}

const FASTAPI_STREAM_URL = 'https://robotfastapicommunication-8789951438.asia-south1.run.app/camera/stream';
const FASTAPI_LATEST_JPG = 'https://robotfastapicommunication-8789951438.asia-south1.run.app/camera/latest.jpg';

export const CameraView: React.FC<CameraViewProps> = ({
  status,
  images,
  isCapturing,
  onCapture,
  onSelectImage,
  onTriggerAiAnalysis,
  isAnalyzingVision,
}) => {
  const [hudActive, setHudActive] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'LIVE' | 'SNAPSHOT'>('LIVE');
  const [isStreamOnline, setIsStreamOnline] = useState<boolean>(false);
  const [streamKey, setStreamKey] = useState<number>(Date.now());
  const [isCapturingFrame, setIsCapturingFrame] = useState<boolean>(false);

  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const latestImage = images[0] || null;

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  // Reconnection watchdog for live stream
  const handleStreamError = () => {
    setIsStreamOnline(false);
    if (!reconnectTimeoutRef.current) {
      reconnectTimeoutRef.current = setTimeout(() => {
        reconnectTimeoutRef.current = null;
        setStreamKey(Date.now());
      }, 4000);
    }
  };

  const handleStreamLoad = () => {
    setIsStreamOnline(true);
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
  };

  const manualReconnect = () => {
    setIsStreamOnline(false);
    setStreamKey(Date.now());
  };

  useEffect(() => {
    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
    };
  }, []);

  // Capture current live frame from FastAPI into the gallery history
  const handleCaptureCurrentFrame = async () => {
    setIsCapturingFrame(true);
    try {
      const res = await fetch(FASTAPI_LATEST_JPG, { cache: 'no-store' });
      if (res.ok) {
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64data = reader.result as string;
          try {
            await fetch('/api/device/camera/upload', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Device-Token': 'SET_YOUR_DEVICE_AUTH_TOKEN_HERE',
                'X-Device-ID': 'QD001',
              },
              body: JSON.stringify({
                imageBase64: base64data,
                contentType: 'image/jpeg',
              }),
            });
          } catch {
            // Non-critical if offline
          }
          onCapture();
        };
        reader.readAsDataURL(blob);
      } else {
        onCapture();
      }
    } catch {
      onCapture();
    } finally {
      setTimeout(() => setIsCapturingFrame(false), 600);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col h-full">
      {/* Header Bar with Live/Snapshot Controls */}
      <div className="px-3.5 py-2.5 border-b border-slate-800 bg-slate-950/60 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Camera className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-200">Robot Optical Feed</h2>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {/* View Mode Toggle: Live vs Snapshot */}
          <div className="flex bg-slate-900 border border-slate-700/80 rounded p-0.5 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setViewMode('LIVE')}
              className={`px-2 py-0.5 rounded transition-colors flex items-center gap-1 cursor-pointer ${
                viewMode === 'LIVE'
                  ? 'bg-sky-600 text-white font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Radio className="w-3 h-3" />
              Live
            </button>
            <button
              type="button"
              onClick={() => setViewMode('SNAPSHOT')}
              className={`px-2 py-0.5 rounded transition-colors flex items-center gap-1 cursor-pointer ${
                viewMode === 'SNAPSHOT'
                  ? 'bg-amber-600 text-white font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ImageIcon className="w-3 h-3" />
              Gallery
            </button>
          </div>

          {/* HUD Toggle */}
          <button
            type="button"
            onClick={() => setHudActive(!hudActive)}
            className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
              hudActive
                ? 'bg-sky-950/90 border-sky-700 text-sky-300'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            HUD {hudActive ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Main Viewport Container */}
      <div className="relative aspect-[4/3] bg-slate-950 flex items-center justify-center overflow-hidden group">
        {viewMode === 'LIVE' ? (
          <>
            {/* Live MJPEG Stream from FastAPI */}
            <img
              key={streamKey}
              src={`${FASTAPI_STREAM_URL}?t=${streamKey}`}
              alt="ESP32-CAM Live Stream via FastAPI"
              onLoad={handleStreamLoad}
              onError={handleStreamError}
              className={`w-full h-full object-cover select-none transition-opacity duration-300 ${
                isStreamOnline ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Offline / Reconnecting Fallback Screen */}
            {!isStreamOnline && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-400 bg-slate-950/95 space-y-2.5 z-10">
                <WifiOff className="w-9 h-9 text-amber-400/80 animate-pulse" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-200">Awaiting Live Camera Stream</p>
                  <p className="text-[11px] text-slate-500 max-w-xs leading-relaxed">
                    Connecting to ESP32-CAM stream via Cloud Run FastAPI. Ensure the robot is connected to Wi-Fi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={manualReconnect}
                  className="px-3 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded text-[11px] font-mono flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry Connection
                </button>
              </div>
            )}
          </>
        ) : (
          /* Snapshot Gallery View */
          latestImage ? (
            <img
              src={latestImage.url}
              alt="ESP32-CAM captured frame"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover select-none"
            />
          ) : (
            <div className="flex flex-col items-center justify-center p-6 text-center text-slate-500">
              <Camera className="w-10 h-10 mb-2 opacity-40 text-slate-400" />
              <p className="text-xs font-medium text-slate-400">No snapshot recorded yet</p>
              <p className="text-[11px] text-slate-600 mt-1">
                Click "Capture Image" below to take a snapshot from the live camera.
              </p>
            </div>
          )
        )}

        {/* Optical HUD Overlay */}
        {hudActive && (
          <div className="absolute inset-0 pointer-events-none p-3 flex flex-col justify-between font-mono text-[10px] text-sky-400 select-none z-20">
            {/* Top HUD */}
            <div className="flex items-center justify-between bg-slate-950/70 p-1.5 rounded border border-sky-900/50 backdrop-blur-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    viewMode === 'LIVE' && isStreamOnline
                      ? 'bg-rose-500'
                      : 'bg-emerald-400'
                  }`}
                />
                <span className="font-bold">
                  {viewMode === 'LIVE' ? (isStreamOnline ? 'LIVE STREAM' : 'OFFLINE') : 'SNAPSHOT VIEW'}
                </span>
                <span>·</span>
                <span>ESP32-CAM</span>
              </div>
              <div className="flex items-center gap-2 text-slate-300 tabular-nums">
                <span>BAT: {status?.batteryLevel !== undefined ? `${status.batteryLevel}%` : 'N/A'}</span>
                <span>·</span>
                <span>SERVO: {status?.servoAngle !== undefined ? `${status.servoAngle}°` : 'N/A'}</span>
              </div>
            </div>

            {/* Center Reticle */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="relative w-28 h-28 border border-sky-500/20 rounded-full flex items-center justify-center">
                <div className="w-2 h-2 rounded-full border border-sky-400/80 bg-sky-400/20" />
                <div className="absolute top-0 bottom-0 left-1/2 w-[1px] bg-sky-500/30 -translate-x-1/2" />
                <div className="absolute left-0 right-0 top-1/2 h-[1px] bg-sky-500/30 -translate-y-1/2" />
              </div>
            </div>

            {/* Bottom HUD */}
            <div className="flex items-center justify-between bg-slate-950/70 p-1.5 rounded border border-sky-900/50 backdrop-blur-xs">
              <span>SOURCE: {viewMode === 'LIVE' ? 'Cloud Run HTTPS Relay' : (latestImage?.captureSource || 'Gallery')}</span>
              <span>FEED: {viewMode === 'LIVE' ? (isStreamOnline ? 'ONLINE' : 'CONNECTING') : formatDate(latestImage?.createdAt)}</span>
            </div>
          </div>
        )}

        {/* Floating Expand Button */}
        {latestImage && viewMode === 'SNAPSHOT' && (
          <button
            type="button"
            onClick={() => onSelectImage(latestImage)}
            className="absolute bottom-3 right-3 p-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-lg transition-opacity opacity-0 group-hover:opacity-100 cursor-pointer shadow-md z-30"
            title="Inspect full image in gallery lightbox"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Action Controls */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/40 flex items-center gap-2">
        <button
          type="button"
          onClick={handleCaptureCurrentFrame}
          disabled={isCapturing || isCapturingFrame}
          className="flex-1 flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-100 bg-sky-600 hover:bg-sky-500 active:bg-sky-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
        >
          <Camera className={`w-3.5 h-3.5 ${isCapturing || isCapturingFrame ? 'animate-spin' : ''}`} />
          <span>{isCapturing || isCapturingFrame ? 'Saving Snapshot...' : 'Capture Image'}</span>
        </button>

        <button
          type="button"
          onClick={() => onTriggerAiAnalysis(latestImage?.imageId)}
          disabled={!latestImage || isAnalyzingVision}
          className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-200 bg-amber-950/70 hover:bg-amber-900/80 active:bg-amber-900 border border-amber-600/40 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
          title="Run Gemini multimodal computer vision on this frame"
        >
          <Sparkles className={`w-3.5 h-3.5 ${isAnalyzingVision ? 'animate-spin' : 'text-amber-400'}`} />
          <span>{isAnalyzingVision ? 'Scanning...' : 'AI Vision Scan'}</span>
        </button>
      </div>

      {/* AI Vision Analysis Output Card */}
      {latestImage?.aiAnalysis && (
        <div className="mx-3 my-2 p-2.5 bg-slate-950/80 border border-slate-800 rounded-lg text-xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-300 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-amber-400" />
              Gemini Vision Assessment
            </span>
            <div className="flex items-center gap-1 font-mono text-[11px]">
              {latestImage.aiAnalysis.isSafeToAdvance ? (
                <span className="text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Path Clear
                </span>
              ) : (
                <span className="text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> Obstacle
                </span>
              )}
            </div>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            {latestImage.aiAnalysis.summary}
          </p>
          {latestImage.aiAnalysis.detectedObstacles.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {latestImage.aiAnalysis.detectedObstacles.map((obs, idx) => (
                <span
                  key={idx}
                  className="px-1.5 py-0.5 bg-slate-800 text-slate-300 rounded text-[10px] font-mono"
                >
                  {obs}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Capture History Thumbnails Strip */}
      <div className="px-3 pb-3 mt-auto">
        <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
          <span className="flex items-center gap-1 text-[11px]">
            <Layers className="w-3 h-3 text-slate-500" />
            Recent Captures ({images.length})
          </span>
          <span className="text-[10px] text-slate-500 font-mono">Click to view</span>
        </div>

        {images.length > 0 ? (
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
            {images.slice(0, 6).map((img) => (
              <button
                key={img.imageId}
                type="button"
                onClick={() => {
                  onSelectImage(img);
                  setViewMode('SNAPSHOT');
                }}
                className="shrink-0 w-14 h-11 rounded border border-slate-800 hover:border-sky-500 overflow-hidden relative group cursor-pointer"
              >
                <img
                  src={img.url}
                  alt="Thumbnail"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0 inset-x-0 bg-slate-950/80 text-[8px] font-mono text-slate-300 text-center truncate px-0.5">
                  {formatDate(img.createdAt)}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="py-2 text-center text-[11px] text-slate-600">No images recorded</div>
        )}
      </div>
    </div>
  );
};
