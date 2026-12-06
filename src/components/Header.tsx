/**
 * Guardian AI — Minimal Application Header
 * Displays logo, application name, and real-time connection status for
 * Robot, Gemini Live, and Backend.
 */

import React from 'react';
import { RobotStatus } from '../types/robot.js';
import { GeminiLiveConnectionState } from '../hooks/useGeminiLive.js';

interface HeaderProps {
  status: RobotStatus | null;
  geminiLiveState: GeminiLiveConnectionState;
  backendConnected: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  status,
  geminiLiveState,
  backendConnected,
}) => {
  const robotConnected = Boolean(status?.online);

  const geminiLabel =
    geminiLiveState === 'connected'
      ? 'Connected'
      : geminiLiveState === 'connecting'
      ? 'Connecting'
      : 'Disconnected';

  const geminiTextColor =
    geminiLiveState === 'connected'
      ? 'text-emerald-400'
      : geminiLiveState === 'connecting'
      ? 'text-amber-400'
      : 'text-slate-400';

  const geminiDotColor =
    geminiLiveState === 'connected'
      ? 'bg-emerald-400'
      : geminiLiveState === 'connecting'
      ? 'bg-amber-400'
      : 'bg-slate-600';

  return (
    <header className="border-b border-slate-800/80 bg-slate-950/95 backdrop-blur sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
        {/* Brand Logo & Application Name */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="h-9 px-2 py-1 bg-white rounded-lg flex items-center justify-center shrink-0">
            <img
              src="/Images/Guardian%20AI%20Logo.png"
              alt="Guardian AI"
              className="h-6 w-auto object-contain"
            />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            Guardian AI
          </span>
        </div>

        {/* Real-time Connection Status */}
        <div className="flex items-center gap-4 sm:gap-6 text-xs font-medium overflow-x-auto">
          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                robotConnected ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            <span className="text-slate-400">Robot:</span>
            <span className={robotConnected ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
              {robotConnected ? 'Connected' : 'Disconnected'}
            </span>
          </div>

          <span className="text-slate-800 hidden sm:inline" aria-hidden="true">
            ·
          </span>

          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span className={`w-1.5 h-1.5 rounded-full ${geminiDotColor}`} />
            <span className="text-slate-400">Gemini Live API:</span>
            <span className={`${geminiTextColor} font-semibold`}>{geminiLabel}</span>
          </div>

          <span className="text-slate-800 hidden sm:inline" aria-hidden="true">
            ·
          </span>

          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                backendConnected ? 'bg-emerald-400' : 'bg-rose-500'
              }`}
            />
            <span className="text-slate-400">FastAPI:</span>
            <span className={backendConnected ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {backendConnected ? 'Connected' : 'Disconnected'}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
};
