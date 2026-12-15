import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createEmptyMedicalReport } from '@stelia/contracts';
import { calendarMonth, UsageLedger } from '../src/billing/usage.js';
import { SqliteConsultationRepository, SqliteStorage } from '../src/repositories/sqlite.js';
import { ConsultationService } from '../src/services/consultation.service.js';

// Synthetic fidelity check only. A structurally valid response can invert the eyes.
it('preserves human corrections, distances, units, negation and absence separately from the original output', async () => {
  const transcript = 'De loin OD 7/10, OG 5/10. De près OD C2, OG C3. PPC 8 cm. Pas de diplopie.';
  const extraction = createEmptyMedicalReport();
  extraction.bilan_sensoriel.acuite_visuelle.vision_lointaine = { od: '5/10', og: '7/10' };
  extraction.bilan_sensoriel.acuite_visuelle.vision_proche = { od: 'C2', og: 'C3' };
  extraction.bilan_optomoteur.ppc = '8 cm';
  extraction.contexte.signes_fonctionnels = 'Pas de diplopie';
  const structureTranscript = vi.fn(async () => extraction);
  const store = new SqliteStorage(':memory:');
  const owner = randomUUID();
  try {
    const ledger = new UsageLedger(store.database, (_, now) => ({ active: true, ...calendarMonth(now) }), {
      generations: 1, minutes: 0,
    });
    const repository = new SqliteConsultationRepository(store);
    const service = new ConsultationService(repository, {
      provider: 'simulation', model: 'test', structureTranscript,
    }, undefined, ledger);
    const document = await service.create(owner, {
      patient: { nom: 'Simulation', prenom: null, date_naissance: null },
      consultationDate: '2026-10-12', consultationType: 'assessment', notes: 'Note privée', transcript,
    });
    const proposed = await service.structure(owner, document.id, document.revision);
    expect(structureTranscript).toHaveBeenCalledWith(transcript, expect.any(String));
    expect(proposed.validatedReport).toBeNull();
    const proposal = proposed.reportProposal!;
    const corrected = structuredClone(proposal.data);
    corrected.bilan_sensoriel.acuite_visuelle.vision_lointaine = { od: '7/10', og: '5/10' };
    corrected.conclusion.synthese_clinique = 'Exemple fictif corrigé';
    await service.review(owner, document.id, {
      expectedRevision: proposed.revision, source: 'proposal', proposalId: proposal.id, data: corrected,
    });
    const saved = await repository.findById(owner, document.id);
    expect(saved?.reportProposal).toBeNull();
    expect(saved?.validatedReport?.originalProposal).toEqual(extraction);
    expect(saved?.validatedReport?.data).toEqual(corrected);
    expect(saved?.validatedReport?.data.bilan_sensoriel.acuite_visuelle.vision_proche).toEqual({ od: 'C2', og: 'C3' });
    expect(saved?.validatedReport?.data.bilan_optomoteur.ppc).toBe('8 cm');
    expect(saved?.validatedReport?.data.contexte.signes_fonctionnels).toBe('Pas de diplopie');
    expect(saved?.validatedReport?.data.bilan_sensoriel.acuite_stereoscopique).toBeNull();
  } finally { store.close(); }
});
