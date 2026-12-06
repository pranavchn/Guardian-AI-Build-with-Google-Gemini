/**
 * Guardian AI — Gemini Live Audio-to-Audio WebSocket Bridge
 * Optional server-side WebSocket bridge supporting ephemeral token auth or server key,
 * model resolution (gemini-4-live -> gemini-3.8-live), automatic VAD, and native audio-to-audio
 * without robot function calling in this milestone.
 */

import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
} from '@google/genai';
import type { IncomingMessage, Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GUARDIAN_LIVE_SYSTEM_INSTRUCTION,
  resolveAvailableLiveModel,
} from './geminiLiveToken.ts';
import { ROBOT_FUNCTION_DECLARATIONS } from './geminiLiveTools.ts';

let liveAiInstance: GoogleGenAI | null = null;

function getLiveAiClient(ephemeralToken?: string): GoogleGenAI {
  if (ephemeralToken) {
    return new GoogleGenAI({
      apiKey: ephemeralToken,
      apiVersion: 'v1alpha',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!liveAiInstance) {
    liveAiInstance = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return liveAiInstance;
}

export function setupGeminiLiveWebSocket(httpServer: Server, _port: number): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
    const urlPath = (request.url || '').split('?')[0];
    if (urlPath === '/ws/gemini-live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', async (clientWs: WebSocket, request: IncomingMessage) => {
    const reqUrl = new URL(request.url || '/ws/gemini-live', 'http://localhost');
    const voiceName = reqUrl.searchParams.get('voice') || 'Zephyr';
    const ephemeralToken = reqUrl.searchParams.get('token') || undefined;

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!ephemeralToken && (!apiKey || apiKey === 'MY_GEMINI_API_KEY')) {
      safeSend({
        type: 'error',
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      clientWs.close(1008, 'Missing GEMINI_API_KEY');
      return;
    }

    let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosed = false;

    try {
      const liveAi = getLiveAiClient(ephemeralToken);
      const model = reqUrl.searchParams.get('model') ||
        (apiKey ? await resolveAvailableLiveModel(apiKey) : 'gemini-4-live');

      session = await liveAi.live.connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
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
        },
        callbacks: {
          onopen: () => {
            safeSend({ type: 'connected', model });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent as (LiveServerMessage['serverContent'] & {
              interimInputTranscription?: { text?: string };
            }) | undefined;

            if (content?.interimInputTranscription?.text) {
              safeSend({
                type: 'interim_input_transcript',
                text: content.interimInputTranscription.text,
              });
            }

            if (content?.inputTranscription?.text) {
              safeSend({
                type: 'input_transcript',
                text: content.inputTranscription.text,
              });
            }

            if (content?.outputTranscription?.text) {
              safeSend({
                type: 'output_transcript',
                text: content.outputTranscription.text,
              });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSend({
                  type: 'audio',
                  data: part.inlineData.data,
                  mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                });
              }
            }

            if (content?.interrupted) {
              safeSend({ type: 'interrupted' });
            }

            if (content?.turnComplete) {
              safeSend({ type: 'turn_complete' });
            }
          },
          onerror: (event: unknown) => {
            const msg =
              event && typeof event === 'object' && 'message' in event
                ? String((event as { message: unknown }).message)
                : 'Gemini Live connection error';
            safeSend({ type: 'error', error: msg });
          },
          onclose: (event: unknown) => {
            if (!isClosed) {
              const reason =
                event && typeof event === 'object' && 'reason' in event
                  ? String((event as { reason: unknown }).reason)
                  : '';
              safeSend({ type: 'disconnected', reason });
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.close();
              }
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to Gemini Live';
      safeSend({ type: 'error', error: msg });
      clientWs.close(1011, 'Gemini Live connect failed');
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || isClosed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          data?: string;
          mimeType?: string;
          text?: string;
        };

        if (msg.type === 'audio' || msg.audio) {
          const audioBase64 = msg.data || msg.audio;
          if (audioBase64) {
            session.sendRealtimeInput({
              audio: {
                data: audioBase64,
                mimeType: msg.mimeType || 'audio/pcm;rate=16000',
              },
            });
          }
        } else if (msg.type === 'text' && msg.text) {
          session.sendRealtimeInput({
            text: msg.text,
          });
        }
      } catch (err) {
        console.warn('[Gemini Live] Client message parse error:', err);
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      if (session) {
        try {
          session.close();
        } catch {
          // Ignore close errors
        }
        session = null;
      }
    });
  });
}
