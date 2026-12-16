import { CONSULTATION_TYPE_LABELS, patientDisplayName, type Consultation } from './index.js';
import { reportSections } from './reportSections.js';
export { reportSections };

const date = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('fr-FR');

// Deliberate allowlist. Never serialize the whole consultation or report metadata.
export function exportValidatedReport(consultation: Consultation) {
  const { validatedReport: report, patient, consultationDate, consultationType } = consultation;
  if (!report || report.sourceTranscript !== consultation.transcript) {
    throw new Error('Un compte rendu validé pour ces observations est requis.');
  }
  const header = [
    `Patient • ${patientDisplayName(patient)}`,
    ...(patient.date_naissance ? [`Date de naissance • ${date(patient.date_naissance)}`] : []),
    `${CONSULTATION_TYPE_LABELS[consultationType]} du ${date(consultationDate)}`,
    `Version ${report.version} validée le ${new Date(report.reviewedAt).toLocaleString('fr-FR', { timeZone:'Europe/Paris' })}`,
  ];
  const sections = reportSections(report.data).map(({ label, fields }) => ({
    label,
    lines: fields.filter(({ value }) => value?.trim()).map(({ label, value }) => `${label} — ${value}`),
  })).filter(({ lines }) => lines.length > 0);
  return { title: 'Compte rendu orthoptique', header, sections };
}

export function asText(report: ReturnType<typeof exportValidatedReport>): string {
  return [
    report.title, report.header.join('\n'),
    ...report.sections.map(({ label, lines }) => [label, ...lines].join('\n')),
  ].join('\n\n');
}
