/**
 * Guardian AI — Strict Robot Tool Validator & Safety Guard
 * Validates every Gemini Live function call name, command allowlist, speed bounds (1-5),
 * and servo bounds (0-180) before any backend command execution is allowed.
 */

import type { RobotCommandType } from '../types/robot.js';

export const MIN_ROBOT_SPEED = 1;
export const MAX_ROBOT_SPEED = 5;
export const MIN_SERVO_ANGLE = 0;
export const MAX_SERVO_ANGLE = 180;

export const ALLOWED_GEMINI_TOOL_COMMANDS: ReadonlySet<RobotCommandType> = new Set([
  'FORWARD',
  'BACKWARD',
  'LEFT',
  'RIGHT',
  'LEFT_UP',
  'RIGHT_UP',
  'LEFT_DOWN',
  'RIGHT_DOWN',
  'ROTATE_LEFT',
  'ROTATE_RIGHT',
  'STOP',
  'EMERGENCY_STOP',
  'SET_SPEED',
  'SET_SERVO',
  'CAPTURE_IMAGE',
  'BUZZER_1',
  'BUZZER_2',
  'BUZZER_3',
  'BUZZER_4',
  'CAMERA_LED_ON',
  'CAMERA_LED_OFF',
  'MODE_TRACKING',
  'MODE_AVOIDANCE',
  'MODE_FOLLOW',
  'MODE_STANDBY',
]);

export interface ValidatedRobotToolAction {
  toolName: string;
  command: RobotCommandType;
  speed?: number;
  servo?: number;
  isStop: boolean;
  isMovement: boolean;
  summary: string;
}

export type RobotToolValidationResult =
  | { valid: true; action: ValidatedRobotToolAction }
  | { valid: false; error: string; reasonCode: string };

export interface RobotToolExecutionResult {
  ok: boolean;
  backendAccepted: boolean;
  physicalExecutionConfirmed: boolean;
  command: RobotCommandType;
  speed?: number;
  servo?: number;
  acknowledgement: string;
  error?: string;
}

function parseStrictInteger(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Number.isInteger(value) ? value : null;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function validateOptionalSpeed(
  args: Record<string, unknown>
): { ok: true; speed?: number } | { ok: false; error: string } {
  if (args.speed === undefined || args.speed === null) {
    return { ok: true, speed: undefined };
  }
  const parsed = parseStrictInteger(args.speed);
  if (parsed === null || parsed < MIN_ROBOT_SPEED || parsed > MAX_ROBOT_SPEED) {
    return {
      ok: false,
      error: `Invalid speed "${String(args.speed)}". Speed must be an integer between ${MIN_ROBOT_SPEED} and ${MAX_ROBOT_SPEED}.`,
    };
  }
  return { ok: true, speed: parsed };
}

export function isStopToolName(toolName?: string): boolean {
  return toolName === 'stop_robot';
}

export function formatToolCallSummary(
  toolName: string,
  args?: Record<string, unknown>
): string {
  if (!args || Object.keys(args).length === 0) {
    return `${toolName}()`;
  }
  const serialized = Object.entries(args)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(', ');
  return `${toolName}(${serialized})`;
}

export function validateRobotToolCall(
  rawToolName: string | undefined,
  rawArgs: unknown
): RobotToolValidationResult {
  const toolName = (rawToolName || '').trim();
  const args: Record<string, unknown> =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};

  if (!toolName) {
    return {
      valid: false,
      reasonCode: 'MISSING_TOOL_NAME',
      error: 'Tool call is missing a function name.',
    };
  }

  let command: RobotCommandType;
  let speed: number | undefined;
  let servo: number | undefined;
  let isStop = false;
  let isMovement = false;
  let summary = '';

  switch (toolName) {
    case 'stop_robot': {
      const emergency = args.emergency === true;
      command = emergency ? 'EMERGENCY_STOP' : 'STOP';
      isStop = true;
      summary = emergency ? 'Emergency stop all motors' : 'Stop all robot motors immediately';
      break;
    }

    case 'move_forward':
    case 'move_backward':
    case 'turn_left':
    case 'turn_right': {
      const speedCheck = validateOptionalSpeed(args);
      if (!speedCheck.ok) {
        return { valid: false, reasonCode: 'INVALID_SPEED', error: speedCheck.error };
      }
      speed = speedCheck.speed;
      command =
        toolName === 'move_forward'
          ? 'FORWARD'
          : toolName === 'move_backward'
          ? 'BACKWARD'
          : toolName === 'turn_left'
          ? 'LEFT'
          : 'RIGHT';
      isMovement = true;
      summary = `${command}${speed !== undefined ? ` (Speed ${speed})` : ''}`;
      break;
    }

    case 'rotate_robot': {
      const dir = String(args.direction ?? '').trim().toUpperCase();
      if (dir !== 'LEFT' && dir !== 'RIGHT' && dir !== 'ANTICLOCKWISE' && dir !== 'CLOCKWISE') {
        return {
          valid: false,
          reasonCode: 'INVALID_DIRECTION',
          error: `Invalid rotation direction "${String(args.direction)}". Expected LEFT or RIGHT.`,
        };
      }
      const speedCheck = validateOptionalSpeed(args);
      if (!speedCheck.ok) {
        return { valid: false, reasonCode: 'INVALID_SPEED', error: speedCheck.error };
      }
      speed = speedCheck.speed;
      command = dir === 'LEFT' || dir === 'ANTICLOCKWISE' ? 'ROTATE_LEFT' : 'ROTATE_RIGHT';
      isMovement = true;
      summary = `${command}${speed !== undefined ? ` (Speed ${speed})` : ''}`;
      break;
    }

    case 'move_diagonal': {
      const dir = String(args.direction ?? '').trim().toUpperCase();
      if (
        dir !== 'LEFT_UP' &&
        dir !== 'RIGHT_UP' &&
        dir !== 'LEFT_DOWN' &&
        dir !== 'RIGHT_DOWN'
      ) {
        return {
          valid: false,
          reasonCode: 'INVALID_DIRECTION',
          error: `Invalid diagonal direction "${String(args.direction)}". Expected LEFT_UP, RIGHT_UP, LEFT_DOWN, or RIGHT_DOWN.`,
        };
      }
      const speedCheck = validateOptionalSpeed(args);
      if (!speedCheck.ok) {
        return { valid: false, reasonCode: 'INVALID_SPEED', error: speedCheck.error };
      }
      speed = speedCheck.speed;
      command = dir as RobotCommandType;
      isMovement = true;
      summary = `${command}${speed !== undefined ? ` (Speed ${speed})` : ''}`;
      break;
    }

    case 'set_speed': {
      const parsedSpeed = parseStrictInteger(args.speed);
      if (
        parsedSpeed === null ||
        parsedSpeed < MIN_ROBOT_SPEED ||
        parsedSpeed > MAX_ROBOT_SPEED
      ) {
        return {
          valid: false,
          reasonCode: 'INVALID_SPEED',
          error: `Invalid speed "${String(args.speed)}". Speed must be an integer between ${MIN_ROBOT_SPEED} and ${MAX_ROBOT_SPEED}.`,
        };
      }
      command = 'SET_SPEED';
      speed = parsedSpeed;
      summary = `SET_SPEED (Level ${speed})`;
      break;
    }

    case 'set_camera_servo': {
      const parsedAngle = parseStrictInteger(args.angle);
      if (
        parsedAngle === null ||
        parsedAngle < MIN_SERVO_ANGLE ||
        parsedAngle > MAX_SERVO_ANGLE
      ) {
        return {
          valid: false,
          reasonCode: 'INVALID_SERVO_ANGLE',
          error: `Invalid servo angle "${String(args.angle)}". Angle must be an integer between ${MIN_SERVO_ANGLE} and ${MAX_SERVO_ANGLE} degrees.`,
        };
      }
      command = 'SET_SERVO';
      servo = parsedAngle;
      summary = `SET_SERVO (${servo}°)`;
      break;
    }

    case 'control_camera_led': {
      if (typeof args.enabled !== 'boolean') {
        return {
          valid: false,
          reasonCode: 'INVALID_PARAMETER',
          error: 'Parameter "enabled" must be a boolean (true or false).',
        };
      }
      command = args.enabled ? 'CAMERA_LED_ON' : 'CAMERA_LED_OFF';
      summary = command;
      break;
    }

    case 'sound_buzzer': {
      const tone = args.tone === undefined || args.tone === null ? 1 : parseStrictInteger(args.tone);
      if (tone === null || tone < 1 || tone > 4) {
        return {
          valid: false,
          reasonCode: 'INVALID_TONE',
          error: `Invalid buzzer tone "${String(args.tone)}". Tone must be an integer from 1 to 4.`,
        };
      }
      command = `BUZZER_${tone}` as RobotCommandType;
      summary = command;
      break;
    }

    case 'set_robot_mode': {
      const mode = String(args.mode ?? '').trim().toUpperCase();
      if (
        mode !== 'TRACKING' &&
        mode !== 'AVOIDANCE' &&
        mode !== 'FOLLOW' &&
        mode !== 'STANDBY'
      ) {
        return {
          valid: false,
          reasonCode: 'INVALID_MODE',
          error: `Unsupported robot mode "${String(args.mode)}". Allowed: TRACKING, AVOIDANCE, FOLLOW, STANDBY.`,
        };
      }
      command = `MODE_${mode}` as RobotCommandType;
      summary = command;
      break;
    }

    case 'capture_camera_image': {
      command = 'CAPTURE_IMAGE';
      summary = 'CAPTURE_IMAGE';
      break;
    }

    default:
      return {
        valid: false,
        reasonCode: 'UNSUPPORTED_COMMAND',
        error: `Command "${toolName}" is unsupported and cannot be executed on the robot.`,
      };
  }

  if (!ALLOWED_GEMINI_TOOL_COMMANDS.has(command)) {
    return {
      valid: false,
      reasonCode: 'DISALLOWED_COMMAND',
      error: `Mapped command "${command}" is not authorized for execution.`,
    };
  }

  return {
    valid: true,
    action: {
      toolName,
      command,
      speed,
      servo,
      isStop,
      isMovement,
      summary,
    },
  };
}
