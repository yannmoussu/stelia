import type { Consultation, MedicalReport, ReviewInput } from '@stelia/contracts';

// Keep the exact source the practitioner saw. A conflict can replace the
// consultation while their local corrections remain on screen.
export type ReportDraft = { data: MedicalReport } & (
  | { source: 'manual' }
  | { source: 'proposal'; proposalId: string }
  | { source: 'amendment'; amendmentOf: string }
);

export function currentProposal(consultation: Consultation): ReportDraft | null {
  const proposal = consultation.reportProposal;
  return proposal ? { data: proposal.data, source: 'proposal', proposalId: proposal.id } : null;
}

export function sourceMatches(draft: ReportDraft, consultation: Consultation, text: string) {
  switch (draft.source) {
    case 'manual': return true;
    case 'proposal': {
      const current = consultation.reportProposal;
      return current?.id === draft.proposalId && current.sourceTranscript === text;
    }
    case 'amendment': {
      const report = consultation.validatedReport;
      return !consultation.reportProposal && report?.id === draft.amendmentOf && report.sourceTranscript === text;
    }
  }
}

export function reviewCommand(draft: ReportDraft, consultation: Consultation, reviewedTranscript: string | null): ReviewInput {
  if (reviewedTranscript !== consultation.transcript) {
    throw new Error('Les observations ont changé depuis votre relecture. Relisez-les avant de valider le compte rendu.');
  }
  if (!sourceMatches(draft, consultation, consultation.transcript)) {
    throw new Error('La version relue a changé. Vérifiez la version actuelle avant de valider.');
  }
  return { ...draft, expectedRevision: consultation.revision };
}
