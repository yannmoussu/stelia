import type { Consultation, ConsultationSummary } from '@stelia/contracts';

export type MutationResult =
  | { kind: 'updated'; consultation: Consultation }
  | { kind: 'conflict' }
  | { kind: 'missing' };
export type DeleteResult = 'deleted' | 'conflict' | 'missing';
export type ListPosition = Pick<ConsultationSummary, 'updatedAt' | 'id'>;

/** Every operation requires an owner; identity and revisions never come from user patches. */
export interface ConsultationRepository {
  create(ownerId: string, consultation: Consultation): Promise<Consultation>;
  findById(ownerId: string, id: string): Promise<Consultation | null>;
  revision(ownerId: string, id: string): number | null;
  listRevision(ownerId: string): number;
  summaries(ownerId: string, limit?: number, before?: ListPosition): Promise<ConsultationSummary[]>;
  replace(ownerId: string, id: string, expectedRevision: number, consultation: Consultation): Promise<MutationResult>;
  delete(ownerId: string, id: string, expectedRevision: number): Promise<DeleteResult>;
}
