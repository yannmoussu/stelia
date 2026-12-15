import { MedicalReportSchema, type MedicalReport } from '@stelia/contracts';

import { reportSections } from '../../domain/reportSections';

function setValue(value: unknown, path: string[], next: string | null): unknown {
  if (path.length === 0) return next;
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Record<string, unknown>;
  return { ...record, [path[0]!]: setValue(record[path[0]!], path.slice(1), next) };
}
interface Props { data: MedicalReport; onChange?: (data: MedicalReport) => void; disabled?: boolean; idPrefix: string; }
export function MedicalReportEditor({ data, onChange, disabled, idPrefix }: Props) {
  return <div className="space-y-5">{reportSections(data).map(({ key: section, label, fields }) => {
    return <details key={section} open={section === 'conclusion'} className="border border-slate-200 rounded-xl bg-white/70 p-4">
      <summary className="font-semibold cursor-pointer text-gray-800">{label}</summary>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">{fields.map((field) => {
        const fullPath = [section, ...field.path];
        const id = `${idPrefix}-${fullPath.join('-')}`;
        const fieldLabel = field.label;
        return <div key={id} className="flex flex-col gap-1">{onChange ? <label htmlFor={id} className="text-xs font-medium text-gray-600">{fieldLabel}</label> : <span className="text-xs font-medium text-gray-600">{fieldLabel}</span>}
          {onChange ? <textarea autoComplete="off" spellCheck={false} id={id} value={field.value || ''} maxLength={4000} disabled={disabled} onChange={(event) => onChange(MedicalReportSchema.parse(setValue(data, fullPath, event.target.value || null)))} rows={2} placeholder="Non renseigné" className="w-full bg-white/80 border border-slate-300 rounded-lg px-3 py-2 text-base sm:text-sm" /> : <p id={id} className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{field.value || 'Non renseigné'}</p>}
        </div>;
      })}</div>
    </details>;
  })}</div>;
}
