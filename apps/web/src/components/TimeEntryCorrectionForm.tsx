import type { WorkOrderTimeEntrySummary } from '@swatt/shared-types';
import { useState } from 'react';
import { timeEntriesApi } from '../api/client';
import { ApiRequestError } from '../auth/AuthContext';

/**
 * Fase 39 — klantmelding 26/11/2026: "Ze vergat op 1 dag de pauze in te
 * vullen waardoor ze 8u30 i.p.v. 8u heeft staan. Dit kan niet aangepast of
 * rechtgezet worden." Datum, begin, einde en pauze van één tijdregistratie
 * aanpassen, zolang de werkbon niet ondertekend is (de backend weigert het
 * daarna, business rule 3).
 */
export function TimeEntryCorrectionForm({
  entry,
  onSaved,
  onCancel,
}: {
  entry: WorkOrderTimeEntrySummary;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const started = new Date(entry.startedAt);
  const ended = entry.endedAt ? new Date(entry.endedAt) : started;
  const [date, setDate] = useState(toDateInput(started));
  const [startTime, setStartTime] = useState(toTimeInput(started));
  const [endTime, setEndTime] = useState(toTimeInput(ended));
  const [pauseMinutes, setPauseMinutes] = useState(String(Math.round(entry.pausedSeconds / 60)));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startedAt = combine(date, startTime);
  let endedAt = combine(date, endTime);
  // Over middernacht heen (bv. nachtploeg 22:00 – 06:00): einde valt de dag erna.
  if (startedAt && endedAt && endedAt.getTime() <= startedAt.getTime()) {
    endedAt = new Date(endedAt.getTime() + 24 * 3600 * 1000);
  }
  const pause = Number(pauseMinutes.trim() === '' ? '0' : pauseMinutes);
  const workedSeconds =
    startedAt && endedAt && Number.isFinite(pause) ? (endedAt.getTime() - startedAt.getTime()) / 1000 - pause * 60 : null;

  async function handleSave() {
    if (!startedAt || !endedAt) {
      setError('Vul een geldige datum, begin- en eindtijd in.');
      return;
    }
    if (!Number.isInteger(pause) || pause < 0) {
      setError('Vul de pauze in als een geheel aantal minuten (bv. 30).');
      return;
    }
    if (workedSeconds === null || workedSeconds <= 0) {
      setError('De pauze is langer dan de gewerkte tijd.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await timeEntriesApi.correct(entry.id, {
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        pausedMinutes: pause,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  const inputClass =
    'w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-3 text-base text-white outline-none focus:border-swatt-gold';

  return (
    <div className="mt-2 flex flex-col gap-3 rounded-lg border border-swatt-gold/40 bg-neutral-950 p-4">
      <p className="text-sm font-semibold text-swatt-gold">Uren aanpassen — {entry.employeeDisplayName}</p>
      <label className="text-xs text-neutral-400">
        Datum
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-neutral-400">
          Van
          <input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} className={inputClass} />
        </label>
        <label className="text-xs text-neutral-400">
          Tot
          <input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} className={inputClass} />
        </label>
      </div>
      <label className="text-xs text-neutral-400">
        Pauze (minuten)
        <input
          type="number"
          inputMode="numeric"
          min={0}
          step={5}
          value={pauseMinutes}
          onChange={(event) => setPauseMinutes(event.target.value)}
          className={inputClass}
        />
      </label>
      {workedSeconds !== null && workedSeconds > 0 && (
        <p className="text-sm text-neutral-300">
          Gewerkt: <strong>{formatHm(workedSeconds)}</strong>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded bg-red-950 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={isSaving}
          className="flex-1 rounded-lg bg-swatt-gold px-4 py-3 text-sm font-bold text-swatt-black disabled:opacity-60"
        >
          {isSaving ? 'Bezig...' : 'Opslaan'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="flex-1 rounded-lg border border-neutral-700 px-4 py-3 text-sm font-semibold text-neutral-300"
        >
          Annuleren
        </button>
      </div>
    </div>
  );
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toTimeInput(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Datum + uur in de lokale tijd van het toestel (België) → Date. */
function combine(date: string, time: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})/.exec(time);
  if (!dateMatch || !timeMatch) return null;
  return new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
  );
}

function formatHm(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return `${hours}u${String(minutes).padStart(2, '0')}`;
}
