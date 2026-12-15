interface TranscriptBoxProps {
  text: string;
  onChange: (text: string) => void;
  disabled?: boolean;
}

export function TranscriptBox({ text, onChange, disabled }: TranscriptBoxProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="consultation-transcript" className="font-medium text-gray-800">Observations et transcription</label>
      <textarea
        id="consultation-transcript"
        value={text}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        rows={10}
        autoComplete="off"
        spellCheck={false}
        className="w-full p-3 border border-slate-300 bg-white/75 rounded-xl focus:border-brand-blue leading-relaxed"
        placeholder="Saisissez ou dictez les observations…"
      />
      <p className="text-xs text-slate-600">Vous pouvez corriger le texte à tout moment. Seul le texte de ce champ est sauvegardé.</p>
    </div>
  );
}
