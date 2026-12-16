import { AppError } from '../api/errors.js';

interface RequestOptions {
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  rejection?: (status: number) => AppError;
}

/** Never forward a key on a redirect, retry an ambiguous operation or expose a provider error body. */
export async function requestAIJson(endpoint: string, options: RequestOptions): Promise<unknown> {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...options.headers },
      body: JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw options.rejection?.(response.status) ??
        new AppError(502, 'AI_UNAVAILABLE', 'Le service IA n’a pas pu générer la proposition.');
    }
    if (!response.body) throw new AppError(502, 'AI_INVALID_RESPONSE', 'Le service IA a retourné une réponse vide.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 1_000_000) {
          await reader.cancel();
          throw new AppError(502, 'AI_INVALID_RESPONSE', 'La réponse IA est trop volumineuse.');
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new AppError(504, 'AI_TIMEOUT', 'Le service IA a dépassé le délai autorisé.');
    }
    throw new AppError(502, 'AI_UNAVAILABLE', 'Le service IA est indisponible ou a retourné une réponse invalide.');
  }
}
