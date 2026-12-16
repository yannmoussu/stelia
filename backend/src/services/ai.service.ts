import { medicalReportJsonSchema } from '@stelia/contracts';
import { requestAIJson } from './ai-http.js';
import { AppError } from '../api/errors.js';

/** A provider explicitly refused the request before generation. No automatic retry. */
export class GenerationRejected extends AppError {}

export interface AIService {
  readonly provider: string;
  readonly model: string;
  /** Untrusted until validated by the consultation service. */
  structureTranscript(transcript: string, operationId?: string): Promise<unknown>;
}

export class DisabledAIService implements AIService {
  readonly provider = 'disabled';
  readonly model = 'disabled';
  async structureTranscript(): Promise<never> {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'Le service IA n’est pas configuré.');
  }
}

/** An explicit JSON HTTP provider contract keeps the clinical model vendor-independent. */
export class HttpAIService implements AIService {
  readonly provider: string;
  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs = 30_000,
  ) {
    const url = new URL(endpoint);
    if (url.username || url.password || url.hash) throw new Error('AI_ENDPOINT ne peut pas contenir d’identifiants ou de fragment.');
    if (!model.trim() || model.length > 200 || url.hostname.length > 100) throw new Error('Configuration du fournisseur IA invalide.');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
      throw new Error('AI_ENDPOINT doit utiliser HTTPS (HTTP autorisé uniquement sur localhost).');
    }
    this.provider = url.hostname;
  }
  async structureTranscript(transcript: string, operationId?: string): Promise<unknown> {
    return requestAIJson(this.endpoint, {
      headers: { Authorization: `Bearer ${this.apiKey}`, ...(operationId && { 'Idempotency-Key': operationId }) },
      body: { transcript, model: this.model, schema: medicalReportJsonSchema },
      timeoutMs: this.timeoutMs,
    });
  }
}
