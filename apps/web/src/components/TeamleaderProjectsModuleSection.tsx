import type { TeamleaderProjectsModule, TeamleaderProjectsModuleResponseBody } from '@swatt/shared-types';
import { useEffect, useState } from 'react';
import { teamleaderApi } from '../api/client';
import { ApiRequestError } from '../auth/AuthContext';

type Choice = 'AUTO' | TeamleaderProjectsModule;

const CHOICES: { value: Choice; label: string; help: string }[] = [
  {
    value: 'PROJECTS_V2',
    label: 'V2 — nieuwe projecten',
    help: 'Uren worden geboekt op een projecttaak (standaard "Werkbon-uren (Uurivo)").',
  },
  {
    value: 'LEGACY',
    label: 'V1 — oude projecten',
    help: 'Uren worden geboekt op een milestone van het project.',
  },
  {
    value: 'AUTO',
    label: 'Automatisch detecteren',
    help: 'De app vraagt aan Teamleader welke module het account gebruikt.',
  },
];

const ACTIVE_LABELS: Record<TeamleaderProjectsModule, string> = {
  LEGACY: 'V1 (oude projecten)',
  PROJECTS_V2: 'V2 (nieuwe projecten)',
};

/**
 * Fase 39 — klantvraag 28/11/2026: "Ik zou ergens een V1 en V2 willen kunnen
 * selecteren in de instellingen van de app." De automatische detectie bleef
 * bestaan als derde keuze.
 */
export function TeamleaderProjectsModuleSection({ onChanged }: { onChanged?: () => void }) {
  const [current, setCurrent] = useState<TeamleaderProjectsModuleResponseBody | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    teamleaderApi.projectsModule
      .get()
      .then(setCurrent)
      .catch((err) => setError(err instanceof ApiRequestError ? err.message : 'Laden van de projectenmodule is mislukt.'));
  }, []);

  async function handleChange(choice: Choice) {
    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      const response = await teamleaderApi.projectsModule.update(choice === 'AUTO' ? null : choice);
      setCurrent(response);
      setSaved(true);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de projectenmodule is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  const selected: Choice = current?.override ?? 'AUTO';

  return (
    <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
      <p className="text-sm text-neutral-400">Projectenmodule in Teamleader</p>
      <p className="mt-1 text-sm text-neutral-300">
        Kies welke projectenmodule jullie Teamleader-account gebruikt. Na een wijziging: klik hieronder op "Synchroniseer
        projecten".
      </p>

      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {saved && <p className="mt-3 text-sm text-emerald-300">Opgeslagen. Synchroniseer nu de projecten opnieuw.</p>}

      {current === null && !error ? (
        <p className="mt-4 text-sm text-neutral-400">Laden...</p>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {CHOICES.map((choice) => (
            <label key={choice.value} className="flex items-start gap-3 text-sm">
              <input
                type="radio"
                name="projects-module"
                checked={selected === choice.value}
                disabled={isSaving}
                onChange={() => void handleChange(choice.value)}
                className="mt-1 h-4 w-4 accent-swatt-gold"
              />
              <span>
                <span className="font-semibold text-white">{choice.label}</span>
                <span className="block text-neutral-400">{choice.help}</span>
              </span>
            </label>
          ))}
          {current?.active && (
            <p className="text-xs text-neutral-500">Nu in gebruik: {ACTIVE_LABELS[current.active]}</p>
          )}
        </div>
      )}
    </section>
  );
}
