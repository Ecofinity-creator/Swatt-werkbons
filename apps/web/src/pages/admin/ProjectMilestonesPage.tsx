import type { MilestoneSummary, ProjectSummary, ProjectTaskSummary } from '@swatt/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { projectsApi } from '../../api/client';
import { ApiRequestError, useAuth } from '../../auth/AuthContext';

/**
 * Backoffice-scherm "Projecten" — Phase 9's "flexibele" milestone-strategie
 * (zie MilestoneSyncService en de projectoverdracht-notitie over waarom dit
 * nodig is: `timeTracking.add` vereist een legacy-`milestone` als subject,
 * niet het project zelf). Een supervisor kiest hier per project welke
 * (al-gesynchroniseerde) milestone de werkbon-uren moet ontvangen.
 *
 * Zonder expliciete keuze valt een project terug op automatische aanmaak van
 * een "Werkbon-uren (Uurivo)"-milestone bij de eerste sync (zie
 * resolveOrCreateTeamleaderMilestoneId) — enkel mogelijk wanneer een admin
 * bij Instellingen → Teamleader-integratie een default-verantwoordelijke
 * heeft ingesteld.
 */
export function ProjectMilestonesPage() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [search, setSearch] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<ProjectSummary | null>(null);

  const loadProjects = useCallback(async () => {
    try {
      const response = await projectsApi.list(search || undefined);
      setProjects(response.projects);
      // Na een wijziging (bv. de facturatie-toggle hieronder) is een reeds
      // aangeklikt project in de lijst mogelijk stale — hersynchroniseren
      // zodat het rechterpaneel meteen de bijgewerkte waarde toont, i.p.v.
      // pas na opnieuw aanklikken.
      setSelectedProject((current) =>
        current ? (response.projects.find((project) => project.id === current.id) ?? current) : current,
      );
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof ApiRequestError ? err.message : 'Kon de projectenlijst niet ophalen.');
    }
  }, [search]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  return (
    <main className="min-h-screen bg-neutral-50 px-6 py-10 text-neutral-900">
      <header className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Projecten</h1>
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-swatt-gold-dark">Backoffice — projecten</p>
        </div>
        <Link to="/" className="text-sm text-neutral-500 underline">
          Terug
        </Link>
      </header>

      {errorMessage && (
        <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {errorMessage}
        </p>
      )}

      <input
        type="text"
        placeholder="Zoek op klant, project, nummer of adres..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-4 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          {!projects && !errorMessage && <p className="p-4 text-sm text-neutral-500">Laden...</p>}
          {projects?.length === 0 && (
            <p className="p-4 text-sm text-neutral-500">
              Geen gesynchroniseerde projecten gevonden. Synchroniseer eerst via Instellingen → Teamleader-integratie.
            </p>
          )}
          <ul className="divide-y divide-neutral-100">
            {projects?.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  onClick={() => setSelectedProject(project)}
                  className={`block w-full px-4 py-3 text-left text-sm ${
                    selectedProject?.id === project.id ? 'bg-swatt-gold/10' : 'hover:bg-neutral-50'
                  }`}
                >
                  <span className="font-medium">{project.customerName}</span>
                  <span className="text-neutral-500"> — {project.name}</span>
                  {project.projectNumber && <span className="text-neutral-400"> (#{project.projectNumber})</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-6">
          {selectedProject ? (
            <>
              <InvoicingPanel key={`invoicing-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <HourlyRatePanel key={`hourly-rate-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <OvertimeSettingsPanel key={`overtime-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <SigningModePanel key={`signing-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <KmPricingPanel key={`km-pricing-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <WorkLocationPanel key={`work-location-${selectedProject.id}`} project={selectedProject} onUpdated={loadProjects} />
              <KmDistancePanel key={`km-${selectedProject.id}`} project={selectedProject} />
              {selectedProject.teamleaderModule === 'PROJECTS_V2' ? (
                <ProjectTaskPanel key={selectedProject.id} project={selectedProject} />
              ) : (
                <MilestonePanel key={selectedProject.id} project={selectedProject} />
              )}
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-neutral-300 p-5 text-sm text-neutral-500">
              Kies links een project om de instellingen te beheren.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

/**
 * Phase 12, deel C (sectie 3 van de projectbrief): "facturatie uitschakelen
 * per project — enkel nacalculatie". Bewust ADMIN-only (net als de backend-
 * route, zie project.routes.ts): dit raakt of een project ooit in het
 * Facturatie-overzicht (InvoicingPage.tsx, Phase 10) kan verschijnen — een
 * SUPERVISOR ziet dit paneel dus niet, in tegenstelling tot het
 * milestone-paneel hieronder.
 */
function InvoicingPanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const { user: currentUser } = useAuth();
  // Klantvraag 7/10/2026: ook supervisors (alles behalve admins aanmaken en instellingen).
  const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPERVISOR';
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleToggle(invoicingEnabled: boolean) {
    setIsSaving(true);
    setError(null);
    try {
      await projectsApi.invoicing.update(project.id, invoicingEnabled);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de facturatie-instelling is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!isAdmin) return null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Facturatie</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={project.invoicingEnabled}
          disabled={isSaving}
          onChange={(e) => void handleToggle(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-swatt-gold"
        />
        <span>
          <span className="font-medium">Facturatie via deze app</span>
          <br />
          <span className="text-neutral-500">
            {project.invoicingEnabled
              ? 'Werkbonnen van dit project stromen door naar het Facturatie-overzicht zodra ze gesynchroniseerd zijn.'
              : 'Uren en werkbonnen worden nog steeds naar Teamleader gesynchroniseerd voor nacalculatie, maar dit project verschijnt niet in het Facturatie-overzicht.'}
          </span>
        </span>
      </label>
    </section>
  );
}

/**
 * Phase 12, deel A (sectie 1 van de projectbrief): "Overuren boven 8u/dag" of
 * "Overuren boven [x]u/week" — de daadwerkelijke drempel geldt per project,
 * los van de koppelingsinstelling (overtimeApplies/premiumType, zie
 * UserDetailPage.tsx) die enkel bepaalt óf overuren voor een bepaalde
 * medewerker meetelt. Bewust ADMIN-only, zelfde reden als InvoicingPanel
 * hierboven: financiële impact op zowel klantfactuur als
 * personeelsuitbetaling (Phase 12, deel E).
 */
/**
 * Klantvraag 10/9/2026 — "de verkoopprijs per uur voor een technieker staat
 * nu bij de technieker, maar moet verhuizen naar het project, omdat het
 * afhankelijk is per project." Vervangt het vroegere uurtarief-veld bij
 * "Medewerkers" (zie UserDetailPage.tsx) als bron voor de
 * Teamleader-conceptfactuur (zie TeamleaderInvoiceService). Bewust
 * ADMIN-only, zelfde reden als InvoicingPanel/OvertimeSettingsPanel
 * hieronder: rechtstreekse financiële impact op de klantfactuur. Leeg =
 * nog niet ingesteld — een admin kan het tarief dan nog eenmalig invullen
 * bij het aanmaken van een factuur zelf (zie InvoicingPage.tsx).
 */
function HourlyRatePanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const { user: currentUser } = useAuth();
  // Klantvraag 7/10/2026: ook supervisors (alles behalve admins aanmaken en instellingen).
  const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPERVISOR';
  const [rateInput, setRateInput] = useState(project.hourlyRateCents !== null ? (project.hourlyRateCents / 100).toFixed(2) : '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setRateInput(project.hourlyRateCents !== null ? (project.hourlyRateCents / 100).toFixed(2) : '');
  }, [project]);

  async function save() {
    const trimmed = rateInput.trim().replace(',', '.');
    let hourlyRateCents: number | null = null;
    if (trimmed !== '') {
      const parsed = Number(trimmed);
      if (Number.isNaN(parsed) || parsed <= 0) {
        setError('Vul een geldig bedrag in (bv. 65,00), of laat leeg om het tarief te wissen.');
        return;
      }
      hourlyRateCents = Math.round(parsed * 100);
    }

    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      await projectsApi.hourlyRate.update(project.id, { hourlyRateCents });
      setSaved(true);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van het uurtarief is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!isAdmin) return null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Verkoopprijs</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {saved && <p className="mb-3 text-sm text-emerald-700">Uurtarief opgeslagen.</p>}

      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          Uurtarief €
          <input
            type="text"
            inputMode="decimal"
            value={rateInput}
            onChange={(e) => setRateInput(e.target.value)}
            onBlur={() => void save()}
            placeholder="Niet ingesteld"
            disabled={isSaving}
            className="w-24 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
          />
        </label>
      </div>
      <p className="mt-3 text-xs text-neutral-500">
        Standaard uurtarief voor conceptfacturen in Teamleader — geldt voor alle technici die op dit project werken.
        Toeslagen (overuren/ploegenwerk/nachtwerk) worden hieronder apart ingesteld en gelden met hetzelfde
        percentage op dit tarief.
      </p>
    </section>
  );
}

/**
 * Fase 12-herziening: volledige toeslagregeling per project — drempel
 * ("Overuren boven 8u/dag" of "Overuren boven [x]u/week"), of
 * overuren/ploegenwerk/nachtwerk van toepassing is, en de percentages zelf.
 * Geldt sinds deze herziening UNIFORM voor iedereen die op dit project werkt
 * — "de medewerker/onderaannemer wordt uitbetaald volgens de afspraken met
 * de klant" was de expliciete reden om dit hier te consolideren i.p.v.
 * verspreid over Employee/ProjectAssignment (zie RateCalculationService).
 */
function OvertimeSettingsPanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const { user: currentUser } = useAuth();
  // Klantvraag 7/10/2026: ook supervisors (alles behalve admins aanmaken en instellingen).
  const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPERVISOR';
  const [thresholdType, setThresholdType] = useState<'DAILY' | 'WEEKLY'>(project.overtimeThresholdType);
  const [weeklyHoursInput, setWeeklyHoursInput] = useState(String(project.overtimeWeeklyThresholdHours ?? 39));
  const [overtimeApplies, setOvertimeApplies] = useState(project.overtimeApplies);
  const [premiumType, setPremiumType] = useState(project.premiumType);
  const [overtimeRateInput, setOvertimeRateInput] = useState(String(project.overtimeRatePercent));
  const [shiftWorkRateInput, setShiftWorkRateInput] = useState(String(project.shiftWorkRatePercent));
  const [nightWorkRateInput, setNightWorkRateInput] = useState(String(project.nightWorkRatePercent));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setThresholdType(project.overtimeThresholdType);
    setWeeklyHoursInput(String(project.overtimeWeeklyThresholdHours ?? 39));
    setOvertimeApplies(project.overtimeApplies);
    setPremiumType(project.premiumType);
    setOvertimeRateInput(String(project.overtimeRatePercent));
    setShiftWorkRateInput(String(project.shiftWorkRatePercent));
    setNightWorkRateInput(String(project.nightWorkRatePercent));
  }, [project]);

  async function save(overrides: Partial<{ thresholdType: 'DAILY' | 'WEEKLY'; overtimeApplies: boolean; premiumType: 'NONE' | 'SHIFT_WORK' | 'NIGHT_WORK' }> = {}) {
    const effectiveThresholdType = overrides.thresholdType ?? thresholdType;
    const effectiveOvertimeApplies = overrides.overtimeApplies ?? overtimeApplies;
    const effectivePremiumType = overrides.premiumType ?? premiumType;

    const parsePercent = (value: string) => {
      const n = Number(value.trim());
      return Number.isInteger(n) && n >= 100 && n <= 500 ? n : null;
    };
    const overtimeRatePercent = parsePercent(overtimeRateInput);
    const shiftWorkRatePercent = parsePercent(shiftWorkRateInput);
    const nightWorkRatePercent = parsePercent(nightWorkRateInput);
    if (overtimeRatePercent === null || shiftWorkRatePercent === null || nightWorkRatePercent === null) {
      setError('Vul voor elk percentage een geheel getal tussen 100 en 500 in.');
      return;
    }

    let overtimeWeeklyThresholdHours: number | null = null;
    if (effectiveThresholdType === 'WEEKLY') {
      const hours = Number(weeklyHoursInput.trim().replace(',', '.'));
      if (!Number.isFinite(hours) || hours <= 0) {
        setError('Vul een geldig aantal uren per week in (bv. 39).');
        return;
      }
      overtimeWeeklyThresholdHours = hours;
    }

    setIsSaving(true);
    setError(null);
    try {
      await projectsApi.overtimeSettings.update(project.id, {
        overtimeThresholdType: effectiveThresholdType,
        overtimeWeeklyThresholdHours,
        overtimeApplies: effectiveOvertimeApplies,
        premiumType: effectivePremiumType,
        overtimeRatePercent,
        shiftWorkRatePercent,
        nightWorkRatePercent,
      });
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de overurenregeling is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!isAdmin) return null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Toeslagen &amp; overurenregeling</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}. Geldt voor iedereen die op dit project werkt (afspraak met de klant),
        geen aparte instelling per medewerker.
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <div className="mb-4 flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={overtimeApplies}
            disabled={isSaving}
            onChange={(e) => {
              setOvertimeApplies(e.target.checked);
              void save({ overtimeApplies: e.target.checked });
            }}
            className="h-4 w-4 accent-swatt-gold"
          />
          Overuren van toepassing
        </label>
      </div>

      <div className="mb-4 flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`overtime-threshold-${project.id}`}
            checked={thresholdType === 'DAILY'}
            disabled={isSaving}
            onChange={() => {
              setThresholdType('DAILY');
              void save({ thresholdType: 'DAILY' });
            }}
            className="h-4 w-4 accent-swatt-gold"
          />
          Overuren boven 8u/dag
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`overtime-threshold-${project.id}`}
            checked={thresholdType === 'WEEKLY'}
            disabled={isSaving}
            onChange={() => {
              setThresholdType('WEEKLY');
              void save({ thresholdType: 'WEEKLY' });
            }}
            className="h-4 w-4 accent-swatt-gold"
          />
          Overuren boven
          <input
            type="text"
            inputMode="decimal"
            value={weeklyHoursInput}
            onChange={(e) => setWeeklyHoursInput(e.target.value)}
            onBlur={() => thresholdType === 'WEEKLY' && void save()}
            disabled={isSaving || thresholdType !== 'WEEKLY'}
            className="w-16 rounded-lg border border-neutral-300 bg-white px-2 py-1 text-sm outline-none focus:border-swatt-gold disabled:bg-neutral-100"
          />
          u/week
        </label>
      </div>

      <div className="mb-4 flex flex-col gap-2 text-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Ploegenwerk / nachtwerk (sluiten elkaar uit)</p>
        {(['NONE', 'SHIFT_WORK', 'NIGHT_WORK'] as const).map((option) => (
          <label key={option} className="flex items-center gap-2">
            <input
              type="radio"
              name={`premium-type-${project.id}`}
              checked={premiumType === option}
              disabled={isSaving}
              onChange={() => {
                setPremiumType(option);
                void save({ premiumType: option });
              }}
              className="h-4 w-4 accent-swatt-gold"
            />
            {option === 'NONE' ? 'Geen toeslag' : option === 'SHIFT_WORK' ? 'Ploegenwerk' : 'Nachtwerk'}
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm text-neutral-600">
          Overuren
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              inputMode="numeric"
              value={overtimeRateInput}
              onChange={(e) => setOvertimeRateInput(e.target.value)}
              onBlur={() => void save()}
              disabled={isSaving}
              className="w-20 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
            <span>%</span>
          </div>
        </label>
        <label className="text-sm text-neutral-600">
          Ploegenwerk
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              inputMode="numeric"
              value={shiftWorkRateInput}
              onChange={(e) => setShiftWorkRateInput(e.target.value)}
              onBlur={() => void save()}
              disabled={isSaving}
              className="w-20 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
            <span>%</span>
          </div>
        </label>
        <label className="text-sm text-neutral-600">
          Nachtwerk
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              inputMode="numeric"
              value={nightWorkRateInput}
              onChange={(e) => setNightWorkRateInput(e.target.value)}
              onBlur={() => void save()}
              disabled={isSaving}
              className="w-20 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
            <span>%</span>
          </div>
        </label>
        <button
          type="button"
          onClick={() => void save()}
          disabled={isSaving}
          className="rounded-lg bg-swatt-gold-dark px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {isSaving ? 'Bezig...' : 'Opslaan'}
        </button>
      </div>
    </section>
  );
}

/**
 * Phase 12, deel B (sectie 2): "Ondertekening per werkbon" (default) of
 * "Ondertekening per week" — bepaalt of een technieker op dit project na elke
 * werkbon apart laat tekenen, of via "Week aftekenen" alle openstaande
 * werkbonnen van de lopende week in één keer (zie WeeklyApprovalService).
 * Zichtbaar voor SUPERVISOR+ (net als het milestone-paneel hieronder) — geen
 * financiële impact zoals de twee panelen hierboven, dus geen ADMIN-only.
 */
function SigningModePanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(signingMode: 'PER_WORK_ORDER' | 'WEEKLY') {
    setIsSaving(true);
    setError(null);
    try {
      await projectsApi.signingMode.update(project.id, signingMode);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de ondertekeningsmodus is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Ondertekening</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`signing-mode-${project.id}`}
            checked={project.signingMode === 'PER_WORK_ORDER'}
            disabled={isSaving}
            onChange={() => void handleChange('PER_WORK_ORDER')}
            className="h-4 w-4 accent-swatt-gold"
          />
          Ondertekening per werkbon
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`signing-mode-${project.id}`}
            checked={project.signingMode === 'WEEKLY'}
            disabled={isSaving}
            onChange={() => void handleChange('WEEKLY')}
            className="h-4 w-4 accent-swatt-gold"
          />
          Ondertekening per week
        </label>
      </div>
    </section>
  );
}

/**
 * Fase 39 — Projects V2 kent geen milestones (daar gaf "Milestones ophalen"
 * een 403). De werkbon-uren gaan naar een projecttaak: een bestaande taak
 * kiezen, of niets kiezen — dan zoekt of maakt de sync zelf de taak
 * "Werkbon-uren (Uurivo)".
 */
function ProjectTaskPanel({ project }: { project: ProjectSummary }) {
  const [tasks, setTasks] = useState<ProjectTaskSummary[] | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedTaskTitle, setSelectedTaskTitle] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function handleSync() {
    setIsSyncing(true);
    setError(null);
    setSaved(false);
    try {
      const response = await projectsApi.tasks.sync(project.id);
      setTasks(response.tasks);
      setSelectedTaskId(response.selectedTaskTeamleaderId);
      setSelectedTaskTitle(response.selectedTaskTitle);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Ophalen van de taken is mislukt.');
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleSelect(teamleaderTaskId: string | null) {
    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      const response = await projectsApi.tasks.select(project.id, teamleaderTaskId);
      setSelectedTaskId(response.selectedTaskTeamleaderId);
      setSelectedTaskTitle(response.selectedTaskTitle);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de keuze is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Werkbon-uren-taak (V2)</h2>
      <p className="mb-1 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>
      <p className="mb-4 text-sm text-neutral-500">
        Op welke taak in Teamleader komen de uren van ondertekende werkbonnen?
        {selectedTaskTitle && tasks === null && <> Nu: <strong>{selectedTaskTitle}</strong>.</>}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {saved && <p className="mb-3 text-sm text-emerald-700">Keuze opgeslagen.</p>}

      <button
        type="button"
        onClick={() => void handleSync()}
        disabled={isSyncing}
        className="mb-4 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-60"
      >
        {isSyncing ? 'Bezig...' : tasks === null ? 'Taken ophalen uit Teamleader' : 'Opnieuw ophalen'}
      </button>

      {tasks !== null && (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="project-task"
              checked={selectedTaskId === null}
              disabled={isSaving}
              onChange={() => void handleSelect(null)}
              className="h-4 w-4 accent-swatt-gold"
            />
            Geen keuze (taak "Werkbon-uren (Uurivo)" gebruiken of automatisch aanmaken)
          </label>
          {tasks.length === 0 && <p className="text-sm text-neutral-500">Dit project heeft nog geen taken in Teamleader.</p>}
          {tasks.map((task) => (
            <label key={task.teamleaderId} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="project-task"
                checked={selectedTaskId === task.teamleaderId}
                disabled={isSaving}
                onChange={() => void handleSelect(task.teamleaderId)}
                className="h-4 w-4 accent-swatt-gold"
              />
              {task.title}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

function MilestonePanel({ project }: { project: ProjectSummary }) {
  const [milestones, setMilestones] = useState<MilestoneSummary[] | null>(null);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function handleSync() {
    setIsSyncing(true);
    setError(null);
    setSaved(false);
    try {
      const response = await projectsApi.milestones.sync(project.id);
      setMilestones(response.milestones);
      setSelectedMilestoneId(response.selectedMilestoneId);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Ophalen van de milestones is mislukt.');
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleSelect(milestoneId: string | null) {
    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      const response = await projectsApi.milestones.select(project.id, milestoneId);
      setSelectedMilestoneId(response.selectedMilestoneId);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de keuze is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Werkbon-uren-milestone</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {saved && <p className="mb-3 text-sm text-emerald-700">Keuze opgeslagen.</p>}

      <button
        type="button"
        onClick={() => void handleSync()}
        disabled={isSyncing}
        className="mb-4 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-60"
      >
        {isSyncing ? 'Bezig...' : milestones === null ? 'Milestones ophalen uit Teamleader' : 'Opnieuw ophalen'}
      </button>

      {milestones !== null && (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="milestone"
              checked={selectedMilestoneId === null}
              disabled={isSaving}
              onChange={() => void handleSelect(null)}
              className="h-4 w-4 accent-swatt-gold"
            />
            Geen keuze (automatisch aanmaken bij de eerste sync)
          </label>
          {milestones.length === 0 && (
            <p className="text-sm text-neutral-500">Dit project heeft nog geen milestones in Teamleader.</p>
          )}
          {milestones.map((milestone) => (
            <label key={milestone.id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="milestone"
                checked={selectedMilestoneId === milestone.id}
                disabled={isSaving}
                onChange={() => void handleSelect(milestone.id)}
                className="h-4 w-4 accent-swatt-gold"
              />
              {milestone.name}
              {milestone.dueOn && <span className="text-neutral-400"> (t.e.m. {milestone.dueOn})</span>}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Klantvraag 10/9/2026 — verplaatsingsvergoeding per project i.p.v. één vlak
 * tarief voor het hele bedrijf (zie CompanySettingsPage.tsx, veld nu
 * verwijderd): vaste prijs voor de eerste `kmFlatFeeThresholdKm` km
 * heen-en-terug, daarboven `kmRateAboveCentsPerKm` per extra km. Lege vaste
 * prijs = km-vergoeding uitgeschakeld voor dit project (zelfde uit-stand-
 * conventie als vroeger bij CompanySettings.kmRateCents). Bewust ADMIN-only,
 * zelfde reden als InvoicingPanel/OvertimeSettingsPanel hierboven: rechtstreekse
 * financiële impact op de klantfactuur.
 */
function KmPricingPanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const { user: currentUser } = useAuth();
  // Klantvraag 7/10/2026: ook supervisors (alles behalve admins aanmaken en instellingen).
  const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPERVISOR';
  const [thresholdInput, setThresholdInput] = useState(String(project.kmFlatFeeThresholdKm));
  const [flatFeeInput, setFlatFeeInput] = useState(
    project.kmFlatFeeCents !== null ? (project.kmFlatFeeCents / 100).toFixed(2) : '',
  );
  const [rateAboveInput, setRateAboveInput] = useState((project.kmRateAboveCentsPerKm / 100).toFixed(2));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setThresholdInput(String(project.kmFlatFeeThresholdKm));
    setFlatFeeInput(project.kmFlatFeeCents !== null ? (project.kmFlatFeeCents / 100).toFixed(2) : '');
    setRateAboveInput((project.kmRateAboveCentsPerKm / 100).toFixed(2));
  }, [project]);

  async function save() {
    const threshold = Number(thresholdInput.trim());
    if (!Number.isInteger(threshold) || threshold < 1) {
      setError('Vul voor "Eerste x km" een geheel getal in van minstens 1.');
      return;
    }

    const trimmedFlatFee = flatFeeInput.trim().replace(',', '.');
    let kmFlatFeeCents: number | null = null;
    if (trimmedFlatFee !== '') {
      const parsedFlatFee = Number(trimmedFlatFee);
      if (Number.isNaN(parsedFlatFee) || parsedFlatFee < 0) {
        setError('Vul voor "Vaste prijs" een geldig bedrag in (bv. 35,00), of laat leeg om de km-vergoeding voor dit project uit te schakelen.');
        return;
      }
      kmFlatFeeCents = Math.round(parsedFlatFee * 100);
    }

    const trimmedRateAbove = rateAboveInput.trim().replace(',', '.');
    const parsedRateAbove = Number(trimmedRateAbove);
    if (Number.isNaN(parsedRateAbove) || parsedRateAbove < 0) {
      setError('Vul voor "Tarief per km daarboven" een geldig bedrag in (bv. 0,80).');
      return;
    }
    const kmRateAboveCentsPerKm = Math.round(parsedRateAbove * 100);

    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      await projectsApi.kmSettings.update(project.id, {
        kmFlatFeeThresholdKm: threshold,
        kmFlatFeeCents,
        kmRateAboveCentsPerKm,
      });
      setSaved(true);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de kilometervergoeding is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!isAdmin) return null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Kilometervergoeding</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {saved && <p className="mb-3 text-sm text-emerald-700">Kilometervergoeding opgeslagen.</p>}

      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm text-neutral-600">
          Eerste
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              inputMode="numeric"
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              onBlur={() => void save()}
              disabled={isSaving}
              className="w-16 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
            <span>km h/t</span>
          </div>
        </label>
        <label className="text-sm text-neutral-600">
          Vaste prijs
          <div className="mt-1 flex items-center gap-1">
            <span>€</span>
            <input
              type="text"
              inputMode="decimal"
              value={flatFeeInput}
              onChange={(e) => setFlatFeeInput(e.target.value)}
              onBlur={() => void save()}
              placeholder="Uitgeschakeld"
              disabled={isSaving}
              className="w-24 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
          </div>
        </label>
        <label className="text-sm text-neutral-600">
          Tarief per km daarboven
          <div className="mt-1 flex items-center gap-1">
            <span>€</span>
            <input
              type="text"
              inputMode="decimal"
              value={rateAboveInput}
              onChange={(e) => setRateAboveInput(e.target.value)}
              onBlur={() => void save()}
              disabled={isSaving}
              className="w-20 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
            />
            <span>/km</span>
          </div>
        </label>
      </div>
      <p className="mt-3 text-xs text-neutral-500">
        Leeg bij "Vaste prijs" = km-vergoeding uitgeschakeld voor dit project. Drempel geldt op de heen-en-
        terug-afstand (zie Kilometerafstand hieronder).
      </p>
    </section>
  );
}

/**
 * Klantvraag 20/9/2026 — "de plaats van tewerkstelling ontbreekt nog op de
 * hoofding van elke week, [...] moet kunnen ingesteld worden in het project
 * door de supervisor. default wordt door de app al het klantadres ingevuld
 * wat meestal ook juist is." Bewust SUPERVISOR+ (net als SigningModePanel/
 * MilestonePanel), geen isAdmin-check zoals bij HourlyRatePanel/KmPricingPanel
 * hierboven: dit raakt geen bedrag, enkel een adresvermelding op de
 * Teamleader-conceptfactuur (zie sectionTitle() in
 * teamleader-invoice.service.ts). Leeg input-veld = override wissen (valt
 * terug op project.address, getoond als placeholder wanneer nog niet
 * ingesteld).
 */
function WorkLocationPanel({ project, onUpdated }: { project: ProjectSummary; onUpdated: () => void }) {
  const [locationInput, setLocationInput] = useState(project.workLocationAddress ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setLocationInput(project.workLocationAddress ?? '');
  }, [project]);

  async function save() {
    const trimmed = locationInput.trim();
    setIsSaving(true);
    setError(null);
    setSaved(false);
    try {
      await projectsApi.workLocation.update(project.id, { workLocationAddress: trimmed === '' ? null : trimmed });
      setSaved(true);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Opslaan van de plaats van tewerkstelling is mislukt.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Plaats van tewerkstelling</h2>
      <p className="mb-4 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {saved && <p className="mb-3 text-sm text-emerald-700">Plaats van tewerkstelling opgeslagen.</p>}

      <input
        type="text"
        value={locationInput}
        onChange={(e) => setLocationInput(e.target.value)}
        onBlur={() => void save()}
        placeholder={project.address ?? 'Onbekend — nog geen klantadres gesynchroniseerd'}
        disabled={isSaving}
        className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-swatt-gold"
      />
      <p className="mt-3 text-xs text-neutral-500">
        Verschijnt op de hoofding van elke week op de Teamleader-conceptfactuur. Leeg = gebruik het klantadres
        (hierboven als voorbeeldtekst getoond); vul dit enkel in wanneer de werkelijke werf een ander adres heeft dan
        het klantadres.
      </p>
    </section>
  );
}

/**
 * Phase 12, deel D (sectie 5): read-only weergave van de berekende km-afstand
 * — géén bedrag getoond, enkel het aantal kilometer (business rule 11: het
 * tarief/bedrag blijft uitsluitend zichtbaar bij de klantfactuur zelf, admin-
 * only). Daarom bewust geen aparte rolcheck zoals bij InvoicingPanel/
 * OvertimeSettingsPanel hierboven — SUPERVISOR mag dit gewoon zien.
 */
function KmDistancePanel({ project }: { project: ProjectSummary }) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-neutral-500">Kilometerafstand</h2>
      <p className="mb-3 text-sm text-neutral-500">
        {project.customerName} — {project.name}
      </p>
      {project.kmDistanceOneWayMeters !== null ? (
        <p className="text-sm text-neutral-700">
          {(project.kmDistanceOneWayMeters / 1000).toFixed(1)} km enkel, ~{((project.kmDistanceOneWayMeters * 2) / 1000).toFixed(1)} km
          heen-terug
        </p>
      ) : (
        <p className="text-sm text-neutral-400">
          Nog niet berekend — dit gebeurt automatisch zodra het adres bekend is en de km-vergoeding is ingesteld
          (Instellingen).
        </p>
      )}
    </section>
  );
}
