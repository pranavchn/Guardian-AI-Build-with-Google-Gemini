/**
 * Guardian AI — Gemini Live Ephemeral Token Service
 * Generates short-lived, single-use ephemeral tokens on the server using @google/genai
 * so GEMINI_API_KEY never leaves the backend.
 */

import express, { type Request, type Response } from 'express';
import { GoogleGenAI, Modality } from '@google/genai';
import { ROBOT_FUNCTION_DECLARATIONS } from './geminiLiveTools.ts';

export const GUARDIAN_LIVE_SYSTEM_INSTRUCTION =
  'You are Guardian AI, an intelligent voice-controlled physical AI robot assistant.\n' +
  'Speak naturally, warmly, and concisely for real-time voice interaction.\n' +
  'Understand English, Hindi, Marathi and Hinglish seamlessly, and automatically respond in the same language the user speaks.\n' +
  'Do not require users to speak rigid keywords.\n' +
  '\n' +
  'DECIDING WHEN TO ACT:\n' +
  '- For casual conversation, greetings, questions, or explanations that do not ask to move or operate the robot, reply conversationally WITHOUT calling any robot tool.\n' +
  '- When the user asks to move, stop, turn, rotate, adjust speed, pan the camera servo, toggle the camera LED, sound the buzzer, switch modes, or capture a camera photo, invoke the appropriate robot tool(s).\n' +
  '- For multi-step instructions (such as "turn left and then move forward"), execute the required robot tools in exact sequential order.\n' +
  '\n' +
  'SAFETY & ACCURATE REPORTING:\n' +
  '- STOP HAS HIGHEST PRIORITY: For any stop, halt, freeze, emergency, ruko, thamba, or band karo instruction, call stop_robot immediately.\n' +
  '- Speed must stay strictly between 1 (slowest/crawl) and 5 (fastest). Map "slowly"/"dheere"/"halu" to speed 1 or 2, normal to 3, and "fast"/"tez" to 4 or 5.\n' +
  '- Camera servo angle must stay strictly between 0 and 180 degrees (90 = center, 45 = left, 135 = right).\n' +
  '- NEVER claim a robot action succeeded before receiving the tool response.\n' +
  '- Wait for the tool response and accurately distinguish backend acceptance from confirmed physical motor execution: when backendAccepted is true and physicalExecutionConfirmed is false, state clearly that the command was accepted/queued by the robot backend without inventing unverified physical sensor confirmation.\n' +
  '- If a tool response returns ok: false (validation rejection or backend error), clearly inform the user in their language that the action did not execute and explain why.';

export const PREFERRED_LIVE_MODELS = ['gemini-4-live', 'gemini-3.8-live'] as const;

let cachedVerifiedModel: { model: string; checkedAt: number } | null = null;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

function getConfiguredApiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return apiKey;
}

function createServerLiveClient(apiKey: string, apiVersion: 'v1alpha' | 'v1beta'): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isModelUnavailableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    /NOT_FOUND|404|not found|not supported|unknown model|invalid model/i.test(message)
  );
}

/**
 * Verifies whether gemini-4-live is available for the configured project,
 * falling back to gemini-3.8-live if unavailable.
 */
export async function resolveAvailableLiveModel(apiKey: string): Promise<string> {
  if (cachedVerifiedModel && Date.now() - cachedVerifiedModel.checkedAt < MODEL_CACHE_TTL_MS) {
    return cachedVerifiedModel.model;
  }

  const probeClient = createServerLiveClient(apiKey, 'v1beta');
  let lastError: unknown = null;

  for (const candidate of PREFERRED_LIVE_MODELS) {
    try {
      await probeClient.models.get({ model: candidate });
      cachedVerifiedModel = { model: candidate, checkedAt: Date.now() };
      return candidate;
    } catch (err) {
      lastError = err;
      if (isModelUnavailableError(err)) {
        console.warn(`[Gemini Live] Model ${candidate} unavailable, checking fallback...`);
        continue;
      }
      // If error is non-404 (e.g. transient or models.get restricted), test live handshake below
      break;
    }
  }

  // Fallback probe via live.connect handshake if models.get wasn't definitive
  for (const candidate of PREFERRED_LIVE_MODELS) {
    let probeSession: Awaited<ReturnType<typeof probeClient.live.connect>> | null = null;
    try {
      let opened = false;
      let closeError: string | null = null;

      probeSession = await new Promise<Awaited<ReturnType<typeof probeClient.live.connect>>>(
        (resolve, reject) => {
          let settled = false;
          const timeout = setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error(`Timeout probing ${candidate}`));
            }
          }, 4000);

          probeClient.live
            .connect({
              model: candidate,
              config: {
                responseModalities: [Modality.AUDIO],
              },
              callbacks: {
                onopen: () => {
                  opened = true;
                },
                onmessage: () => {},
                onerror: (ev: unknown) => {
                  const msg =
                    ev && typeof ev === 'object' && 'message' in ev
                      ? String((ev as { message: unknown }).message)
                      : 'Probe error';
                  closeError = msg;
                },
                onclose: (ev: unknown) => {
                  const reason =
                    ev && typeof ev === 'object' && 'reason' in ev
                      ? String((ev as { reason: unknown }).reason)
                      : '';
                  if (reason) closeError = reason;
                },
              },
            })
            .then((sess) => {
              clearTimeout(timeout);
              if (!settled) {
                settled = true;
                if (!opened && closeError && isModelUnavailableError(closeError)) {
                  reject(new Error(closeError));
                } else {
                  resolve(sess);
                }
              }
            })
            .catch((err) => {
              clearTimeout(timeout);
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
        }
      );

      try {
        probeSession.close();
      } catch {
        // Ignore close cleanup error
      }

      cachedVerifiedModel = { model: candidate, checkedAt: Date.now() };
      return candidate;
    } catch (err) {
      lastError = err;
      if (probeSession) {
        try {
          probeSession.close();
        } catch {
          // Ignore
        }
      }
      if (isModelUnavailableError(err)) {
        console.warn(`[Gemini Live] Live probe rejected ${candidate}, trying next fallback.`);
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Neither gemini-4-live nor gemini-3.8-live is available for this API key.');
}

export const geminiLiveRouter = express.Router();

// POST /api/gemini-live/token
// Mints a short-lived, single-use ephemeral token with liveConnectConstraints.
geminiLiveRouter.post('/token', async (_req: Request, res: Response) => {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY_MISSING',
      message: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  try {
    const model = await resolveAvailableLiveModel(apiKey);

    const now = Date.now();
    const expireTime = new Date(now + 15 * 60 * 1000).toISOString(); // 15 min max session window
    const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString(); // 2 min to open WebSocket

    const liveConfig = {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: 'Zephyr',
          },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
        },
      },
      tools: [{ functionDeclarations: ROBOT_FUNCTION_DECLARATIONS }],
      systemInstruction: GUARDIAN_LIVE_SYSTEM_INSTRUCTION,
    };

    // Google GenAI Ephemeral Tokens API uses v1alpha (fallback to v1beta if needed)
    let tokenResponse: { name?: string } | null = null;
    let tokenApiVersion: 'v1alpha' | 'v1beta' = 'v1alpha';
    let tokenError: unknown = null;

    for (const apiVersion of ['v1alpha', 'v1beta'] as const) {
      try {
        const client = createServerLiveClient(apiKey, apiVersion);
        const created = await client.authTokens.create({
          config: {
            uses: 1,
            expireTime,
            newSessionExpireTime,
            liveConnectConstraints: {
              model,
              config: liveConfig,
            },
          },
        });
        if (created?.name) {
          tokenResponse = created;
          tokenApiVersion = apiVersion;
          break;
        }
      } catch (err) {
        tokenError = err;
        console.warn(
          `[Gemini Live] authTokens.create (${apiVersion}) failed:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    if (!tokenResponse?.name) {
      const errMessage =
        tokenError instanceof Error
          ? tokenError.message
          : 'Failed to mint ephemeral Gemini Live token.';
      res.status(502).json({
        error: 'EPHEMERAL_TOKEN_FAILED',
        message: errMessage,
      });
      return;
    }

    res.json({
      token: tokenResponse.name,
      model,
      apiVersion: tokenApiVersion,
      expiresAt: expireTime,
      newSessionExpireAt: newSessionExpireTime,
      uses: 1,
      inputAudioMimeType: 'audio/pcm;rate=16000',
      outputSampleRate: 24000,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to initialize Gemini Live token';
    res.status(500).json({
      error: 'GEMINI_LIVE_INIT_FAILED',
      message,
    });
  }
});
