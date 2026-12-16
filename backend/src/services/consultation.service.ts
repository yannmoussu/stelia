import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ConsultationSchema, MedicalReportSchema, MEDICAL_SCHEMA_VERSION,
  CreateConsultationSchema, UpdateConsultationSchema, SaveTranscriptSchema, ReviewReportSchema,
  type Consultation, type ValidatedReport, ConsultationSummarySchema,
} from '@stelia/contracts';
import { AppError, conflict, notFound } from '../api/errors.js';
import type { ConsultationRepository } from '../repositories/consultation.repository.js';
import { DisabledAIService, GenerationRejected, type AIService } from './ai.service.js';
import type { GenerationBudget } from '../billing/usage.js';

type CreateInput = z.infer<typeof CreateConsultationSchema>;
type UpdateInput = z.infer<typeof UpdateConsultationSchema>;
type TranscriptInput = z.infer<typeof SaveTranscriptSchema>;
type ReviewInput = z.infer<typeof ReviewReportSchema>;
const PositionSchema = ConsultationSummarySchema.pick({ updatedAt: true, id: true });

function decodeCursor(cursor: string) {
  try {
    return PositionSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'Curseur de pagination invalide.');
  }
}

export class ConsultationService {
  private readonly pending = new Map<string, Promise<Consultation>>();

  constructor(
    private readonly repository: ConsultationRepository,
    private readonly ai: AIService,
    private readonly clock: () => Date = () => new Date(),
    private readonly budget?: GenerationBudget,
  ) {}

  async create(ownerId: string, input: CreateInput): Promise<Consultation> {
    const now = this.clock().toISOString();
    const consultation = ConsultationSchema.parse({
      ...input,
      id: randomUUID(), revision: 1, createdAt: now, updatedAt: now,
      status: input.transcript.trim() ? 'in_progress' : 'draft',
      reportProposal: null, validatedReport: null, reportHistory: [],
    });
    return this.repository.create(ownerId, consultation);
  }

  async get(ownerId: string, id: string): Promise<Consultation> {
    const document = await this.repository.findById(ownerId, id);
    if (!document) throw notFound();
    return document;
  }

  revision(ownerId: string, id?: string): number {
    if (!id) return this.repository.listRevision(ownerId);
    const revision = this.repository.revision(ownerId, id);
    if (revision === null) throw notFound();
    return revision;
  }

  async list(ownerId: string, limit?: number, cursor?: string) {
    if (!limit && !cursor) return this.repository.summaries(ownerId);
    const size = limit ?? 30;
    const items = await this.repository.summaries(ownerId, size + 1, cursor ? decodeCursor(cursor) : undefined);
    if (items.length <= size) return { items, nextCursor: null };
    items.pop();
    const { updatedAt, id } = items[items.length - 1]!;
    return { items, nextCursor: Buffer.from(JSON.stringify({ updatedAt, id })).toString('base64url') };
  }

  async update(ownerId: string, id: string, input: UpdateInput): Promise<Consultation> {
    const current = await this.getRevision(ownerId, id, input.expectedRevision);
    const patientChanged = input.patient && (
      input.patient.nom !== current.patient.nom ||
      input.patient.prenom !== current.patient.prenom ||
      input.patient.date_naissance !== current.patient.date_naissance
    );
    const contextChanged = patientChanged ||
      (input.consultationDate !== undefined && input.consultationDate !== current.consultationDate) ||
      (input.consultationType !== undefined && input.consultationType !== current.consultationType);
    if (contextChanged && (current.reportProposal || current.validatedReport)) {
      throw new AppError(409, 'CONTEXT_LOCKED', 'Le patient, la date et le type de consultation sont verrouillés après rédaction d’un compte rendu.');
    }
    const { expectedRevision, ...metadata } = input;
    return this.replace(ownerId, current, expectedRevision, metadata);
  }

  async saveTranscript(ownerId: string, id: string, input: TranscriptInput): Promise<Consultation> {
    const current = await this.getRevision(ownerId, id, input.expectedRevision);
    const changed = input.transcript !== current.transcript;
    return this.replace(ownerId, current, input.expectedRevision, {
      transcript: input.transcript,
      ...(changed ? {
        reportProposal: null,
        status: input.transcript.trim() ? 'in_progress' : 'draft',
      } : {}),
    });
  }

  structure(ownerId: string, id: string, expectedRevision: number): Promise<Consultation> {
    // Share one result across tabs. The durable reservation also guards process restarts.
    const key = `${ownerId}:${id}:${expectedRevision}`;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const operation = this.generate(ownerId, id, expectedRevision).finally(() => this.pending.delete(key));
    this.pending.set(key, operation);
    return operation;
  }

  private async generate(ownerId: string, id: string, expectedRevision: number): Promise<Consultation> {
    const snapshot = await this.getRevision(ownerId, id, expectedRevision);
    if (!snapshot.transcript.trim()) throw new AppError(400, 'EMPTY_TRANSCRIPT', 'Enregistrez une transcription avant de générer une proposition.');
    if (this.ai instanceof DisabledAIService) return this.ai.structureTranscript();
    if (!this.budget) throw new AppError(503, 'BUDGET_UNAVAILABLE', 'Le suivi de consommation est indisponible.');
    const reservation = this.budget.reserve(ownerId, id, expectedRevision);
    let data;
    try {
      const output = await this.ai.structureTranscript(snapshot.transcript, reservation.id);
      const result = MedicalReportSchema.safeParse(output);
      if (!result.success) throw new AppError(502, 'AI_INVALID_RESPONSE', 'La réponse IA ne respecte pas le schéma médical.');
      data = result.data;
    } catch (error) {
      // A known refusal may be retried by the user. Preserve ambiguous charges for reconciliation.
      if (error instanceof GenerationRejected) reservation.release();
      else reservation.fail();
      if (error instanceof AppError) throw error;
      throw new AppError(502, 'AI_UNAVAILABLE', 'Le service IA est indisponible.');
    }
    // A provider may bill a valid response even when the subsequent revision check fails.
    reservation.complete();
    return this.replace(ownerId, snapshot, expectedRevision, {
      status: 'in_progress',
      reportProposal: {
        id: randomUUID(),
        schemaVersion: MEDICAL_SCHEMA_VERSION,
        data,
        sourceTranscript: snapshot.transcript,
        sourceRevision: snapshot.revision,
        generatedAt: this.clock().toISOString(),
        provider: this.ai.provider,
        model: this.ai.model,
      },
    });
  }

  async review(ownerId: string, id: string, input: ReviewInput): Promise<Consultation> {
    const current = await this.getRevision(ownerId, id, input.expectedRevision);
    if (!input.data.conclusion.synthese_clinique?.trim()) {
      throw new AppError(400, 'INCOMPLETE_REPORT', 'Complétez la synthèse clinique avant validation.');
    }
    const now = this.clock().toISOString();
    const previous = current.validatedReport;
    let validatedReport: ValidatedReport = {
      id: randomUUID(),
      version: (previous?.version ?? 0) + 1,
      proposalId: null,
      amendmentOf: null,
      schemaVersion: MEDICAL_SCHEMA_VERSION,
      sourceTranscript: current.transcript,
      sourceRevision: current.revision,
      generatedAt: now,
      provider: 'manual', model: 'human',
      data: input.data,
      reviewedAt: now,
    };
    if (input.source === 'proposal') {
      const proposal = current.reportProposal;
      if (!proposal || proposal.id !== input.proposalId || proposal.sourceTranscript !== current.transcript) {
        throw new AppError(409, 'STALE_PROPOSAL', 'La proposition a changé. Vérifiez la nouvelle proposition ou reprenez vos corrections manuellement.');
      }
      validatedReport = {
        ...validatedReport, ...proposal, id: validatedReport.id, data: input.data,
        proposalId: proposal.id, originalProposal: proposal.data,
      };
    }
    if (input.source === 'amendment') {
      if (!previous || previous.id !== input.amendmentOf || previous.sourceTranscript !== current.transcript || current.reportProposal) {
        throw new AppError(409, 'STALE_AMENDMENT', 'Le compte rendu ou les observations ont changé. Vérifiez la dernière version.');
      }
      validatedReport.amendmentOf = previous.id;
    }
    return this.replace(ownerId, current, input.expectedRevision, {
      status: 'completed',
      validatedReport,
      reportProposal: null,
      reportHistory: previous ? [...current.reportHistory, previous] : current.reportHistory,
    });
  }

  async delete(ownerId: string, id: string, expectedRevision: number): Promise<void> {
    const result = await this.repository.delete(ownerId, id, expectedRevision);
    if (result === 'missing') throw notFound();
    if (result === 'conflict') throw conflict();
  }

  private async getRevision(ownerId: string, id: string, revision: number): Promise<Consultation> {
    const current = await this.get(ownerId, id);
    if (current.revision !== revision) throw conflict();
    return current;
  }

  private async replace(
    ownerId: string, current: Consultation, expectedRevision: number, changes: Partial<Consultation>,
  ): Promise<Consultation> {
    const nextPatient = changes.patient ?? current.patient;
    const nextDate = changes.consultationDate ?? current.consultationDate;
    if (nextPatient.date_naissance && nextPatient.date_naissance > nextDate) {
      throw new AppError(400, 'INVALID_PATIENT_DATE', 'La naissance doit précéder la consultation.');
    }
    const next = ConsultationSchema.parse({
      ...current, ...changes,
      id: current.id, createdAt: current.createdAt,
      revision: expectedRevision + 1,
      updatedAt: this.clock().toISOString(),
    });
    const result = await this.repository.replace(ownerId, current.id, expectedRevision, next);
    if (result.kind === 'missing') throw notFound();
    if (result.kind === 'conflict') throw conflict();
    return result.consultation;
  }
}
