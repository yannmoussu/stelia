import {
  ConsultationSchema, ConsultationPageSchema, SyncVersionSchema,
  type CreateConsultationInput, type UpdateConsultationInput, type SaveTranscriptInput, type ReviewInput,
} from '@stelia/contracts';
import { request, requestPdf, requestWithoutResponse } from './http';

const consultationPath = (id: string) => `/consultations/${encodeURIComponent(id)}`;

// Bind every request to the account that owns this screen. Cookies can change in
// another tab before the browser delivers the corresponding login notification.
function context(userId: string, signal?: AbortSignal) {
  return { headers: { 'X-Stelia-User': userId }, signal };
}

export const consultationService = {
  async revision(userId: string, signal: AbortSignal, id?: string) {
    const path = id ? '/sync/' + encodeURIComponent(id) : '/sync';
    const result = await request(path, SyncVersionSchema, { ...context(userId, signal), timeoutMs: 6000 });
    return result.revision;
  },
  getConsultations(userId: string, cursor: string | null, signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: '30' });
    if (cursor) query.set('cursor', cursor);
    return request(`/consultations?${query}`, ConsultationPageSchema, context(userId, signal));
  },
  getConsultation: (id: string, userId: string, signal?: AbortSignal) =>
    request(consultationPath(id), ConsultationSchema, context(userId, signal)),
  createConsultation: (data: CreateConsultationInput, userId: string, signal?: AbortSignal) =>
    request('/consultations', ConsultationSchema, { ...context(userId, signal), method: 'POST', body: JSON.stringify(data) }),
  updateConsultation: (id: string, data: UpdateConsultationInput, userId: string, signal?: AbortSignal) =>
    request(consultationPath(id), ConsultationSchema, { ...context(userId, signal), method: 'PATCH', body: JSON.stringify(data) }),
  saveTranscript: (id: string, data: SaveTranscriptInput, userId: string, signal?: AbortSignal) =>
    request(`${consultationPath(id)}/transcript`, ConsultationSchema, { ...context(userId, signal), method: 'POST', body: JSON.stringify(data) }),
  structure: (id: string, expectedRevision: number, userId: string, signal?: AbortSignal) =>
    request(`${consultationPath(id)}/structure`, ConsultationSchema, { ...context(userId, signal), method: 'POST', body: JSON.stringify({ expectedRevision }), timeoutMs: 120_000 }),
  review: (id: string, data: ReviewInput, userId: string, signal?: AbortSignal) =>
    request(`${consultationPath(id)}/review`, ConsultationSchema, { ...context(userId, signal), method: 'POST', body: JSON.stringify(data) }),
  downloadPdf: (id: string, expectedRevision: number, userId: string, signal: AbortSignal) =>
    requestPdf(consultationPath(id) + '/pdf', { ...context(userId, signal), method:'POST', body:JSON.stringify({expectedRevision}) }),
  deleteConsultation: (id: string, expectedRevision: number, userId: string, signal?: AbortSignal) =>
    requestWithoutResponse(consultationPath(id), { ...context(userId, signal), method: 'DELETE', body: JSON.stringify({ expectedRevision }) }),
};
