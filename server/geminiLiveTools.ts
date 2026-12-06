/**
 * Guardian AI — Gemini Live Structured Robot Function Declarations
 * Defines the validated tool schema exposed to Gemini Live for voice-controlled robotics.
 */

import { type FunctionDeclaration, Type } from '@google/genai';

export const ROBOT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'stop_robot',
    description:
      'Immediately stop all robot motors. Highest safety priority. Call immediately for stop, halt, freeze, brake, ruko, thamba, band karo, or emergency stop in any language.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emergency: {
          type: Type.BOOLEAN,
          description:
            'Set true only when the user explicitly asks for an emergency stop; otherwise false for immediate standard stop.',
        },
      },
    },
  },
  {
    name: 'move_forward',
    description:
      'Move the physical robot forward. Use for forward, ahead, straight, advance, aage chalo, samne jao, or pudhe chala.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        speed: {
          type: Type.INTEGER,
          description:
            'Optional motor speed integer from 1 to 5 (1 = very slow/crawl/dheere, 2 = slow, 3 = normal/medium, 4 = fast, 5 = max/tez).',
        },
      },
    },
  },
  {
    name: 'move_backward',
    description:
      'Move the physical robot backward in reverse. Use for backward, back, reverse, peeche chalo, or mage chala.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        speed: {
          type: Type.INTEGER,
          description: 'Optional motor speed integer from 1 (slowest) to 5 (fastest).',
        },
      },
    },
  },
  {
    name: 'turn_left',
    description:
      'Turn or steer the robot chassis to the left. Use for turn left, go left, baaye mudo, or davi kade vala.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        speed: {
          type: Type.INTEGER,
          description: 'Optional motor speed integer from 1 to 5.',
        },
      },
    },
  },
  {
    name: 'turn_right',
    description:
      'Turn or steer the robot chassis to the right. Use for turn right, go right, daaye mudo, or ujvi kade vala.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        speed: {
          type: Type.INTEGER,
          description: 'Optional motor speed integer from 1 to 5.',
        },
      },
    },
  },
  {
    name: 'rotate_robot',
    description:
      'Spin or rotate the robot in place counter-clockwise (LEFT) or clockwise (RIGHT).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          enum: ['LEFT', 'RIGHT'],
          description: 'LEFT for counter-clockwise (anticlockwise), RIGHT for clockwise rotation.',
        },
        speed: {
          type: Type.INTEGER,
          description: 'Optional motor speed integer from 1 to 5.',
        },
      },
      required: ['direction'],
    },
  },
  {
    name: 'move_diagonal',
    description: 'Move the robot diagonally in one of the four diagonal chassis directions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          enum: ['LEFT_UP', 'RIGHT_UP', 'LEFT_DOWN', 'RIGHT_DOWN'],
          description: 'Diagonal direction vector.',
        },
        speed: {
          type: Type.INTEGER,
          description: 'Optional motor speed integer from 1 to 5.',
        },
      },
      required: ['direction'],
    },
  },
  {
    name: 'set_speed',
    description:
      'Set the robot cruising motor speed level (integer 1 to 5) without issuing a directional drive command.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        speed: {
          type: Type.INTEGER,
          description: 'Target speed level integer between 1 (slowest) and 5 (fastest).',
        },
      },
      required: ['speed'],
    },
  },
  {
    name: 'set_camera_servo',
    description:
      'Pan the robot camera servo to an angle between 0 and 180 degrees (90 = center, 45 = look left, 135 = look right).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        angle: {
          type: Type.INTEGER,
          description: 'Target camera pan angle in degrees, strictly between 0 and 180.',
        },
      },
      required: ['angle'],
    },
  },
  {
    name: 'control_camera_led',
    description: 'Turn the robot onboard camera flash LED light ON or OFF.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        enabled: {
          type: Type.BOOLEAN,
          description: 'true to switch camera LED ON, false to switch it OFF.',
        },
      },
      required: ['enabled'],
    },
  },
  {
    name: 'sound_buzzer',
    description: 'Sound the robot horn or buzzer alert tone (tones 1 to 4).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tone: {
          type: Type.INTEGER,
          description: 'Optional buzzer tone integer from 1 to 4 (default 1).',
        },
      },
    },
  },
  {
    name: 'set_robot_mode',
    description:
      'Switch the robot hardware operating mode (TRACKING, AVOIDANCE, FOLLOW, or STANDBY).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          enum: ['TRACKING', 'AVOIDANCE', 'FOLLOW', 'STANDBY'],
          description: 'Target operating mode for the robot hardware.',
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'capture_camera_image',
    description: 'Trigger the robot ESP32-CAM to capture a still snapshot image.',
  },
];
