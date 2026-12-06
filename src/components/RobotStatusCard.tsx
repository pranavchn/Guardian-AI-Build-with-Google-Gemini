/**
 * Smart Rakshak — Robot Status & Telemetry Card
 * Displays real physical status from Firestore robots collection
 */

import React from 'react';
import {
  Activity,
  BatteryCharging,
  Wifi,
  Cpu,
  Clock,
  Radio,
  Server,
  AlertCircle,
  CheckCircle,
} from 'lucide-react';
import { FirestoreConnectionInfo, RobotCommand, RobotStatus, SystemModeConfig } from '../types/robot.js';

interface RobotStatusCardProps {
  status: RobotStatus | null;
  config: SystemModeConfig;
  firestoreInfo?: FirestoreConnectionInfo;
  pendingCommands: RobotCommand[];
  lastCommand: RobotCommand | null;
  fastApiConnected?: boolean;
}

export const RobotStatusCard: React.FC<RobotStatusCardProps> = ({
  status,
  lastCommand,
  fastApiConnected,
}) => {
  const battery = status?.batteryLevel;

  const getCommandStatusBadge = (statusType?: string) => {
    switch (statusType) {
      case 'PENDING':
        return <span className="text-amber-400 font-semibold font-mono">PENDING</span>;
      case 'EXECUTING':
        return <span className="text-sky-400 font-semibold font-mono">EXECUTING</span>;
      case 'COMPLETED':
        return <span className="text-emerald-400 font-semibold font-mono">COMPLETED</span>;
      case 'FAILED':
        return <span className="text-rose-400 font-semibold font-mono">FAILED</span>;
      case 'EXPIRED':
        return <span className="text-slate-400 font-semibold font-mono">EXPIRED</span>;
      case 'CANCELLED':
        return <span className="text-rose-300 font-semibold font-mono">CANCELLED</span>;
      default:
        return <span className="text-slate-500 font-mono">IDLE</span>;
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
      {/* Title */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-100">Hardware Diagnostics</h2>
        </div>
        <div className="text-right text-[11px] font-mono text-slate-400">
          <span>{status?.robotId || 'N/A'}</span>
        </div>
      </div>

      {/* Main Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Battery */}
        <div className="bg-slate-950/70 p-3 rounded-lg border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="flex items-center gap-1.5">
              <BatteryCharging className="w-3.5 h-3.5 text-amber-400" />
              Battery
            </span>
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-100">
            {battery !== undefined ? `${battery}%` : 'N/A'}
          </div>
        </div>

        {/* Wi-Fi RSSI */}
        <div className="bg-slate-950/70 p-3 rounded-lg border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5 text-sky-400" />
              Wi-Fi RSSI
            </span>
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-100">
            {status?.rssi !== undefined ? `${status.rssi} dBm` : 'N/A'}
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
            IP: {status?.ipAddress || 'Unknown'}
          </div>
        </div>

        {/* ESP32 Free Heap */}
        <div className="bg-slate-950/70 p-3 rounded-lg border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-indigo-400" />
              Free SRAM
            </span>
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-100">
            {status?.freeHeap !== undefined ? `${(status.freeHeap / 1024).toFixed(1)} KB` : 'N/A'}
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
            FW: {status?.firmwareVersion || 'Unknown'}
          </div>
        </div>

        {/* FastAPI Backend Status */}
        <div className="bg-slate-950/70 p-3 rounded-lg border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-emerald-400" />
              FastAPI
            </span>
          </div>
          <div
            className={`text-lg font-bold font-mono ${
              fastApiConnected ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {fastApiConnected ? 'CONNECTED' : 'DISCONNECTED'}
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5 tabular-nums">
            Commands: {status?.totalCommandsExecuted ?? 0}
          </div>
        </div>
      </div>

      {/* Last Command Pipeline Status */}
      <div className="bg-slate-950/80 p-3 rounded-lg border border-slate-800 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-300">Last Dispatched Command</span>
          {getCommandStatusBadge(lastCommand?.status)}
        </div>

        {lastCommand ? (
          <div className="space-y-1 font-mono text-xs">
            <div className="flex items-center justify-between text-slate-300">
              <span className="text-amber-400 font-bold">{lastCommand.command}</span>
              <span className="text-slate-400 text-[11px] tabular-nums">
                {new Date(lastCommand.createdAt).toLocaleTimeString([], {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </div>
            {lastCommand.ackDetails?.details && (
              <div className="text-[11px] text-slate-400">
                {lastCommand.ackDetails.details}
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-slate-500 font-mono py-1">
            No command dispatched yet
          </div>
        )}
      </div>
    </div>
  );
};
