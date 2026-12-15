import type { MedicalReport } from '@stelia/contracts';

const sectionLabels: Record<keyof MedicalReport, string> = {
  contexte: 'Contexte de la consultation', bilan_sensoriel: 'Bilan sensoriel', bilan_optomoteur: 'Bilan optomoteur', conclusion: 'Conclusion et suivi',
};
const labels: Record<string, string> = {
  motif_demande: 'Motif de la demande', suivi_ophtalmologique: 'Suivi ophtalmologique', correction_visuelle: 'Correction visuelle', signes_fonctionnels: 'Signes fonctionnels',
  'acuite_visuelle.vision_lointaine.od': 'Acuité visuelle de loin — œil droit', 'acuite_visuelle.vision_lointaine.og': 'Acuité visuelle de loin — œil gauche',
  'acuite_visuelle.vision_proche.od': 'Acuité visuelle de près — œil droit', 'acuite_visuelle.vision_proche.og': 'Acuité visuelle de près — œil gauche', 'acuite_visuelle.correction': 'Correction utilisée pour l’acuité',
  'capacites_fusionnelles.convergence': 'Convergence', 'capacites_fusionnelles.divergence': 'Divergence', 'capacites_fusionnelles.convergence_proche': 'Convergence de près', 'capacites_fusionnelles.divergence_proche': 'Divergence de près', 'capacites_fusionnelles.valeur_brute': 'Capacités fusionnelles — observation brute',
  acuite_stereoscopique: 'Acuité stéréoscopique', conclusion: 'Conclusion du bilan', 'parallellisme.pres': 'Parallélisme de près', 'parallellisme.loin': 'Parallélisme de loin',
  'mesure_angle_prismes.vision_proche': 'Angle aux prismes de près', 'mesure_angle_prismes.vision_lointaine': 'Angle aux prismes de loin', 'mesure_angle_prismes.valeur_brute': 'Angle aux prismes — observation brute',
  motilite: 'Motilité', 'motricite_conjuguee.fixation': 'Fixation', 'motricite_conjuguee.poursuite': 'Poursuite', 'motricite_conjuguee.saccades': 'Saccades', ppc: 'Punctum proximum de convergence',
  synthese_clinique: 'Synthèse clinique', prise_en_charge: 'Prise en charge', recommandations: 'Recommandations', suivi: 'Suivi proposé',
};
interface Field { path: string[]; value: string | null; }
function fields(value: unknown, path: string[] = []): Field[] {
  if (value === null || typeof value === 'string') return [{ path, value }];
  if (typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, nested]) => fields(nested, [...path, key]));
}
export function reportSections(data: MedicalReport) {
  return Object.entries(sectionLabels).map(([section, label]) => {
    const key = section as keyof MedicalReport;
    return {
      key, label,
      fields: fields(data[key]).map((field) => ({
        ...field,
        label: labels[field.path.join('.')] ?? field.path.join(' '),
      })),
    };
  });
}
