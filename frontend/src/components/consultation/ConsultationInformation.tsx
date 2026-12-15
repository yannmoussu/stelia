import { CONSULTATION_TYPE_LABELS } from '@stelia/contracts';

export interface ConsultationFormValues {
  nom: string;
  prenom: string;
  date_naissance: string;
  consultationDate: string;
  consultationType: string;
  notes: string;
}
interface ConsultationInformationProps {
  values: ConsultationFormValues;
  errors: Partial<Record<keyof ConsultationFormValues, string>>;
  onChange: (name: keyof ConsultationFormValues, value: string) => void;
  disabled: boolean;
}
export function ConsultationInformation({ values, errors, onChange, disabled }: ConsultationInformationProps) {
  const field = (key: keyof ConsultationFormValues, label: string, type = 'text', required = false) => (
    <div className="flex flex-col min-w-0 gap-1.5">
      <label htmlFor={`create-${key}`} className="text-sm font-medium text-gray-700">{label}{required ? ' *' : ''}</label>
      <input id={`create-${key}`} type={type} required={required} autoComplete="off" value={values[key]} onChange={(event) => onChange(key, event.target.value)} disabled={disabled} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `error-${key}` : undefined} className="w-full min-w-0 px-3 py-2.5 bg-white/70 border border-slate-300 rounded-xl focus:border-brand-blue" />
      {errors[key] && <p id={`error-${key}`} role="alert" className="text-sm text-red-700">{errors[key]}</p>}
    </div>
  );
  return (
    <div className="flex flex-col gap-6">
      <h2 className="font-semibold text-gray-900 border-b border-gray-100 pb-2">Informations sur la consultation</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {field('nom', 'Nom du patient', 'text', true)}
        {field('prenom', 'Prénom du patient')}
        {field('date_naissance', 'Date de naissance', 'date')}
        {field('consultationDate', 'Date de consultation', 'date', true)}
        <div className="flex flex-col min-w-0 gap-1.5 md:col-span-2">
          <label htmlFor="create-consultationType" className="text-sm font-medium text-gray-700">Type de consultation *</label>
          <select id="create-consultationType" required value={values.consultationType} onChange={(event) => onChange('consultationType', event.target.value)} disabled={disabled} aria-invalid={Boolean(errors.consultationType)} aria-describedby={errors.consultationType ? 'error-consultationType' : undefined} className="w-full min-w-0 px-3 py-2.5 bg-white/70 border border-slate-300 rounded-xl focus:border-brand-blue">
            <option value="">Sélectionnez…</option>
            {Object.entries(CONSULTATION_TYPE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
          {errors.consultationType && <p id="error-consultationType" role="alert" className="text-sm text-red-700">{errors.consultationType}</p>}
        </div>
        <div className="flex flex-col min-w-0 gap-1.5 md:col-span-2">
          <label htmlFor="create-notes" className="text-sm font-medium text-gray-700">Notes initiales</label>
          <textarea id="create-notes" autoComplete="off" spellCheck={false} value={values.notes} onChange={(event) => onChange('notes', event.target.value)} disabled={disabled} aria-invalid={Boolean(errors.notes)} aria-describedby={errors.notes ? 'error-notes' : undefined} className="w-full min-w-0 px-3 py-2.5 bg-white/70 border border-slate-300 rounded-xl focus:border-brand-blue h-24" />
          {errors.notes && <p id="error-notes" role="alert" className="text-sm text-red-700">{errors.notes}</p>}
        </div>
      </div>
    </div>
  );
}
