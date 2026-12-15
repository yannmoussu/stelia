import { z } from 'zod';

export const topicSchema = z.enum(['billing', 'incident', 'account', 'export', 'speech', 'other']);
export type Topic = z.infer<typeof topicSchema>;
export const labels: Record<Topic, string> = {
  account: 'Accès au compte', speech: 'Dictée et IA', export: 'Export du bilan',
  billing: 'Facturation', incident: 'Incident ou confidentialité', other: 'Autre demande',
};

export function classify(input: string): Topic | 'clinical' {
  const query = input.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/fuite|intrusion|compromis|violation|acces non|autre compte|pirat|incident|confidential|divulg|perdu mon dossier|erreur de destinataire/.test(query)) return 'incident';
  if (/diagnost|patient|symptome|medical|traitement|prescri|urgence|douleur|clinique|ordonnance|pathologie|soigner|diplopie/.test(query)) return 'clinical';
  if (/paiement|prelev|factur|rembours|abonne|conteste|resili|carte|quota|tarif|prix|payer/.test(query)) return 'billing';
  if (/export|copier|pdf|imprim|partager|coller/.test(query)) return 'export';
  if (/dict|micro|transcri|gener|enregistr|\bia\b|vocal|voix/.test(query)) return 'speech';
  if (/mot de passe|connexion|identifiant|inscri|compte|code|recuper|connecter/.test(query)) return 'account';
  return 'other';
}
