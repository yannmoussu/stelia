import { createEmptyMedicalReport, type Consultation } from '@stelia/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportValidatedReport } from '../../domain/reportExport';
import { measureConsultation } from '../../features/measure';
import { consultationFixture, consultationId, secondConsultationId, userId } from '../../test/fixtures';
import { ReportExport } from './ReportExport';

vi.mock('../../features/measure', () => ({ measureConsultation: vi.fn() }));

function example() {
  const report = (synthesis: string) => {
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = synthesis;
    data.bilan_sensoriel.acuite_visuelle.vision_lointaine = { od: '7/10', og: '9/10' };
    return data;
  };
  const proposal = {
    id: consultationId, data: report('Proposition à relire'), schemaVersion: '1.0' as const,
    generatedAt: '2026-10-12T10:00:00.000Z', sourceTranscript: 'Texte dicté', sourceRevision: 1,
    provider: 'outil privé', model: 'modèle privé',
  };
  const previous = {
    ...proposal, id: secondConsultationId, data: report('Ancien compte rendu'),
    version: 1, reviewedAt: '2026-10-12T10:10:00.000Z', proposalId: null, amendmentOf: null,
  };
  return consultationFixture({
    notes: 'Note privée', transcript: proposal.sourceTranscript, reportProposal: proposal, reportHistory: [previous],
    validatedReport: {
      ...previous, id: '123e4567-e89b-42d3-a456-426614174005', version: 2, data: report('Texte corrigé <b>relue</b>'),
      originalProposal: report('Proposition originale'), proposalId: proposal.id,
    },
  });
}

function expectOnlyValidated(text: string) {
  expect(text).toContain('Alice Martin');
  expect(text).toContain('Version 2');
  expect(text).toContain('Texte corrigé <b>relue</b>');
  expect(text).toContain('Acuité visuelle de loin — œil droit — 7/10');
  expect(text).toContain('Acuité visuelle de loin — œil gauche — 9/10');
  expect(text).not.toMatch(/Non renseigné|Proposition|Note privée|Texte dicté|Ancien compte rendu|privé/);
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('validated report delivery', () => {
  it('refuses absent or stale versions', () => {
    const outdated: Consultation = { ...example(), transcript: 'Texte modifié' };
    expect(() => exportValidatedReport(consultationFixture())).toThrow();
    expect(() => exportValidatedReport(outdated)).toThrow();
  });

  it('copies just the validated text and records no metric on failure', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error()).mockResolvedValue(undefined);
    render(<ReportExport userId={userId} consultation={example()} />);
    const button = screen.getByRole('button', { name: 'Copier le texte' });
    await user.click(button);
    expect(await screen.findByText(/Copie indisponible/)).toBeTruthy();
    expect(measureConsultation).not.toHaveBeenCalled();
    await user.click(button);
    expect(await screen.findByText('Compte rendu validé copié.')).toBeTruthy();
    expectOnlyValidated(write.mock.calls[1][0]);
    expect(measureConsultation).toHaveBeenCalledExactlyOnceWith(userId, consultationId, 'export');
  });

  it('removes pending print data when the version is hidden or the session locks', () => {
    const { unmount } = render(<ReportExport userId={userId} consultation={example()} />);
    const append = document.body.append.bind(document.body);
    vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      append(...nodes);
      (nodes[0] as HTMLIFrameElement).contentWindow!.print = vi.fn();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Imprimer ou enregistrer en PDF' }));
    expect(document.querySelector('iframe')).toBeTruthy();
    unmount();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('renders the print document as plain text in an isolated frame, including literal markup', () => {
    render(<ReportExport userId={userId} consultation={example()} />);
    const append = document.body.append.bind(document.body);
    let printed = '';
    let markup = false;
    vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      append(...nodes);
      const frame = nodes[0] as HTMLIFrameElement;
      const target = frame.contentWindow!;
      target.print = () => {
        printed = target.document.body.textContent || '';
        markup = Boolean(target.document.body.querySelector('b'));
        target.dispatchEvent(new Event('afterprint'));
      };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Imprimer ou enregistrer en PDF' }));
    expectOnlyValidated(printed);
    expect(markup).toBe(false);
    expect(document.querySelector('iframe')).toBeNull();
    expect(measureConsultation).toHaveBeenCalledExactlyOnceWith(userId, consultationId, 'export');
  });
});
