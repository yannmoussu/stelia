import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MAX_TRANSCRIPT_LENGTH } from '@stelia/contracts';
import type { AuthService } from '../auth/auth.service.js';
import type { UsageLedger } from '../billing/usage.js';
import type { Configuration } from '../config/env.js';
import { AppError } from '../api/errors.js';

const sampleRate = 16_000;
const maxBytes = 44 + 2 * sampleRate * 600;

// A canonical WAV header prevents metadata from reaching the provider. Duration is
// derived from the exact number of samples that will be transmitted.
export function wavDuration(data: Buffer) {
  if (data.length <= 44 || data.length > maxBytes || data.length % 2 !== 0 ||
      data.toString('latin1',0,4) !== 'RIFF' || data.readUInt32LE(4) !== data.length - 8 ||
      data.toString('latin1',8,16) !== 'WAVEfmt ' || data.readUInt32LE(16) !== 16 ||
      data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1 ||
      data.readUInt32LE(24) !== sampleRate || data.readUInt32LE(28) !== sampleRate*2 ||
      data.readUInt16LE(32) !== 2 || data.readUInt16LE(34) !== 16 ||
      data.toString('latin1',36,40) !== 'data' || data.readUInt32LE(40) !== data.length - 44) {
    throw new AppError(400,'INVALID_AUDIO','Enregistrement invalide. Utilisez un fichier WAV mono, 16 kHz, 16 bits, de 10 minutes maximum.');
  }
  return (data.length-44) / (sampleRate*2);
}

const transcript = z.object({text: z.string().trim().min(1).max(MAX_TRANSCRIPT_LENGTH)});
export async function registerAudio(app:FastifyInstance, auth:AuthService, budget:UsageLedger, config:Configuration['transcription']) {
  if (!config) return;
  await app.register(async (scope) => {
    scope.addContentTypeParser('audio/wav',{parseAs:'buffer',bodyLimit:maxBytes}, (_req,body,done) => done(null,body));
    scope.post('/api/transcribe', {
      bodyLimit:maxBytes,
      onRequest: async req => {auth.expectedUser(req);},
    },async req => {
      const owner = auth.expectedUser(req);
      const key = z.uuid().parse(req.headers['idempotency-key']);
      if (!Buffer.isBuffer(req.body)) throw new AppError(400,'INVALID_AUDIO','Fichier WAV attendu.');
      const seconds = wavDuration(req.body);
      const body = new FormData();
      body.append('file', new Blob([new Uint8Array(req.body)],{type:'audio/wav'}), 'dictation.wav');
      body.append('language','fr');
      body.append('model',config.model);
      const reservation = budget.reserveMinutes(owner.id,key,seconds);
      try {
        const res = await fetch(config.endpoint,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(90_000),
          headers:{Authorization:'Bearer '+config.key,'Idempotency-Key':reservation.id}});
        if (!res.ok || !res.body) {
          await res.body?.cancel();
          throw new Error();
        }
        let bytes = 0;
        const chunks: Uint8Array[] = [];
        for await (const chunk of res.body) {
          bytes += chunk.length;
          if (bytes > 1_000_000) throw new Error();
          chunks.push(chunk);
        }
        const parsed = transcript.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        reservation.complete();
        return parsed;
      } catch {
        reservation.fail();
        throw new AppError(502,'TRANSCRIPTION_FAILED','La dictée n’a pas pu être confirmée. Vérifiez votre consommation avant de recommencer.');
      }
    });
  });
}
