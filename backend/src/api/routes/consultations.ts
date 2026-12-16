import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CreateConsultationSchema, UpdateConsultationSchema, SaveTranscriptSchema,
  StructureTranscriptSchema, ReviewReportSchema, RevisionSchema,
} from '@stelia/contracts';
import { exportValidatedReport } from '@stelia/contracts/report';
import { AppError, conflict } from '../errors.js';
import { renderReport } from '../../services/report-pdf.js';
import type { AuthService } from '../../auth/auth.service.js';
import type { ConsultationService } from '../../services/consultation.service.js';

const ParamsSchema = z.strictObject({ id: z.uuid() });
const ListSchema = z.strictObject({
  limit: z.string().regex(/^(?:[1-9]\d?|100)$/).transform(Number).optional(),
  cursor: z.string().min(1).max(256).optional(),
});
type IdRoute = { Params: { id: string } };

export async function consultationRoutes(
  app: FastifyInstance,
  service: ConsultationService,
  auth: AuthService,
) {
  app.decorateRequest('consultationOwner', '');
  app.addHook('preHandler', async (request) => {
    const creating = request.method === 'POST' && request.routeOptions.url === '/api/consultations';
    // A cookie may have changed in another tab. The header only asserts identity.
    const user = auth.expectedUser(request, creating || request.routeOptions.url?.endsWith('/pdf'));
    request.setDecorator('consultationOwner', user.id);
  });
  const ownerId = (request: Parameters<AuthService['authenticate']>[0]) => request.getDecorator<string>('consultationOwner');
  app.get('/api/consultations', (request) => {
    const { limit, cursor } = ListSchema.parse(request.query);
    return service.list(ownerId(request), limit, cursor);
  });
  app.post('/api/consultations', async (request, reply) => {
    const consultation = await service.create(ownerId(request), CreateConsultationSchema.parse(request.body));
    return reply.code(201).send(consultation);
  });
  app.get<IdRoute>('/api/consultations/:id', (request) => {
    const { id } = ParamsSchema.parse(request.params);
    return service.get(ownerId(request), id);
  });
  app.patch<IdRoute>('/api/consultations/:id', (request) => {
    const { id } = ParamsSchema.parse(request.params);
    return service.update(ownerId(request), id, UpdateConsultationSchema.parse(request.body));
  });
  app.post<IdRoute>('/api/consultations/:id/transcript', (request) => {
    const { id } = ParamsSchema.parse(request.params);
    return service.saveTranscript(ownerId(request), id, SaveTranscriptSchema.parse(request.body));
  });
  app.post<IdRoute>('/api/consultations/:id/structure', (request) => {
    const { id } = ParamsSchema.parse(request.params);
    const { expectedRevision } = StructureTranscriptSchema.parse(request.body);
    return service.structure(ownerId(request), id, expectedRevision);
  });
  app.post<IdRoute>('/api/consultations/:id/review', (request) => {
    const { id } = ParamsSchema.parse(request.params);
    return service.review(ownerId(request), id, ReviewReportSchema.parse(request.body));
  });
  app.post<IdRoute>('/api/consultations/:id/pdf', async (request, reply) => {
    const { id } = ParamsSchema.parse(request.params);
    const { expectedRevision } = RevisionSchema.parse(request.body);
    const owner = ownerId(request);
    const document = await service.get(owner, id);
    if (document.revision !== expectedRevision) throw conflict();
    if (!document.validatedReport || document.validatedReport.sourceTranscript !== document.transcript) {
      throw new AppError(409, 'NO_CURRENT_REPORT', 'Validez le compte rendu pour les observations actuelles avant de télécharger le PDF.');
    }
    const body = await renderReport(exportValidatedReport(document));
    if (service.revision(owner, id) !== expectedRevision) throw conflict();
    return reply.type('application/pdf').header('Content-Disposition', 'attachment; filename="compte-rendu.pdf"').send(body);
  });
  app.delete<IdRoute>('/api/consultations/:id', async (request, reply) => {
    const { id } = ParamsSchema.parse(request.params);
    const { expectedRevision } = RevisionSchema.parse(request.body);
    await service.delete(ownerId(request), id, expectedRevision);
    return reply.code(204).send();
  });
}
