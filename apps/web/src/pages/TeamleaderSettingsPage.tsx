import type {
  ProjectSyncResponseBody,
  TeamleaderInvoiceDepartmentOption,
  TeamleaderInvoicePaymentTermOption,
  TeamleaderInvoiceTaxRateOption,
  TeamleaderStatusResponseBody,
  TeamleaderUserOption,
} from '@swatt/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { teamleaderApi, usersApi } from '../api/client';
import { ApiRequestError } from '../auth/AuthContext';
import { TeamleaderProjectsModuleSection } from '../components/TeamleaderProjectsModuleSection';

const PROJECTS_MODULE_LABELS: Record<string, string> = {
  LEGACY: 'V1 (oude projecten)',
  PROJECTS_V2: 'V2 (nieuwe projecten)',
};

const STATUS_LABELS: Record<string, string> = {
  CONNECTED: 'Verbonden',
  DISCONNECTED: 'Niet verbonden',
  ERROR: 'Fout',
};

const STATUS_DOTS: Record<string, string> = {
  CONNECTED: '🟢',
  DISCONNECTED: '⚪',
  ERROR: '🔴',
};

/** Mensentaal-versies van de foutcodes die de backend meegeeft via de redirect (zie teamleader.routes.ts). */
const CALLBACK_ERROR_MESSAGES: Record<string, string> = {
  DENIED: 'De koppeling werd geannuleerd of geweigerd in Teamleader.',
  STATE_MISMATCH:
    'De koppelingspoging kon niet geverifieerd worden (verlopen of ongeldige aanvraag). Probeer opnieuw.',
  MISSING_CODE: 'Teamleader gaf geen geldige autorisatiecode terug. Probeer opnieuw.',
  EXCHANGE_FAILED: 'De koppeling met Teamleader is mislukt. Probeer opnieuw of neem contact op met support.',
  HANDOFF_EXPIRED: 'Deze koppelingspoging is verlopen. Klik hieronder opnieuw op "Verbind met Teamleader".',
};

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Admin-scherm "Teamleader-integratie" (Phase 2 van de roadmap). Bewust nog
 * met dezelfde donkere styling als de Phase 1-Home i.p.v. het lichte
 * backoffice-thema uit Stap 5 van het fundamentendocument — er bestaat nog
 * geen bredere backoffice-schil (sidebar/navigatie); dat komt pas wanneer er
 * meerdere backoffice-schermen tegelijk gebouwd worden (vanaf Phase 3+).
 */
export function TeamleaderSettingsPage() {
  const [status, setStatus] = useState<TeamleaderStatusResponseBody | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isSyncingProjects, setIsSyncingProjects] = useState(false);
  const [syncResult, setSyncResult] = useState<ProjectSyncResponseBody | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // Phase 9 — instelling voor automatische milestone-aanmaak (sectie 14).
  const [teamleaderUsers, setTeamleaderUsers] = useState<TeamleaderUserOption[] | null>(null);
  const [defaultMilestoneUserId, setDefaultMilestoneUserId] = useState<string | null>(null);
  const [isSavingMilestoneSetting, setIsSavingMilestoneSetting] = useState(false);
  const [milestoneSettingError, setMilestoneSettingError] = useState<string | null>(null);
  const [milestoneSettingSaved, setMilestoneSettingSaved] = useState(false);

  // Phase 10b — sectie 17: de vier vaste keuzes voor "Maak conceptfactuur in Teamleader" (invoices.draft).
  const [departments, setDepartments] = useState<TeamleaderInvoiceDepartmentOption[] | null>(null);
  const [paymentTerms, setPaymentTerms] = useState<TeamleaderInvoicePaymentTermOption[] | null>(null);
  const [taxRates, setTaxRates] = useState<TeamleaderInvoiceTaxRateOption[] | null>(null);
  const [invoiceDepartmentId, setInvoiceDepartmentId] = useState<string | null>(null);
  const [invoiceTaxRateId, setInvoiceTaxRateId] = useState<string | null>(null);
  const [invoicePaymentTermValue, setInvoicePaymentTermValue] = useState<string | null>(null);
  const [isSavingInvoiceSettings, setIsSavingInvoiceSettings] = useState(false);
  const [invoiceSettingsError, setInvoiceSettingsError] = useState<string | null>(null);
  const [invoiceSettingsSaved, setInvoiceSettingsSaved] = useState(false);

  const callbackError = searchParams.get('teamleaderError');
  const justConnected = searchParams.get('teamleaderConnected') === '1';

  const loadStatus = useCallback(async () => {
    try {
      const response = await teamleaderApi.status();
      setStatus(response);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiRequestError ? err.message : 'Kon de Teamleader-status niet ophalen.');
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (status?.status !== 'CONNECTED') return;
    teamleaderApi.settings
      .get()
      .then((response) => {
        setDefaultMilestoneUserId(response.defaultMilestoneResponsibleTeamleaderUserId);
        setInvoiceDepartmentId(response.invoiceDepartmentId);
        setInvoiceTaxRateId(response.invoiceTaxRateId);
        setInvoicePaymentTermValue(
          response.invoicePaymentTermType && response.invoicePaymentTermDays !== null
            ? `${response.invoicePaymentTermType}:${response.invoicePaymentTermDays}`
            : null,
        );
      })
      .catch(() => {
        // Best-effort — de rest van de pagina blijft bruikbaar zonder deze instelling geladen te hebben.
      });
    usersApi
      .teamleaderUsers()
      .then((response) => setTeamleaderUsers(response.users))
      .catch(() => setTeamleaderUsers([]));
    teamleaderApi
      .invoiceOptions()
      .then((response) => {
        setDepartments(response.departments);
        setPaymentTerms(response.paymentTerms);
      })
      .catch(() => {
        setDepartments([]);
        setPaymentTerms([]);
      });
  }, [status?.status]);

  // Phase 10b — taxRates.list is filterbaar op department_id: pas opnieuw ophalen zodra een departement gekozen is (of wijzigt).
  useEffect(() => {
    if (status?.status !== 'CONNECTED' || !invoiceDepartmentId) {
      setTaxRates(null);
      return;
    }
    teamleaderApi
      .invoiceOptions(invoiceDepartmentId)
      .then((response) => setTaxRates(response.taxRates))
      .catch(() => setTaxRates([]));
  }, [status?.status, invoiceDepartmentId]);

  // De backend accepteert steeds het volledige instellingenobject (zelfde
  // patroon als UpdateCompanySettingsBody) — elke save-actie hieronder stuurt
  // dus de huidige waarde van ALLE vijf velden mee, niet enkel het net
  // gewijzigde veld.
  function currentPaymentTerm(): { invoicePaymentTermType: string | null; invoicePaymentTermDays: number | null } {
    if (!invoicePaymentTermValue) return { invoicePaymentTermType: null, invoicePaymentTermDays: null };
    const [type, days] = invoicePaymentTermValue.split(':');
    return { invoicePaymentTermType: type ?? null, invoicePaymentTermDays: days ? Number(days) : null };
  }

  async function handleSaveMilestoneSetting(userId: string) {
    setIsSavingMilestoneSetting(true);
    setMilestoneSettingError(null);
    setMilestoneSettingSaved(false);
    try {
      const response = await teamleaderApi.settings.update({
        defaultMilestoneResponsibleTeamleaderUserId: userId || null,
        invoiceDepartmentId,
        invoiceTaxRateId,
        ...currentPaymentTerm(),
      });
      setDefaultMilestoneUserId(response.defaultMilestoneResponsibleTeamleaderUserId);
      setMilestoneSettingSaved(true);
    } catch (err) {
      setMilestoneSettingError(err instanceof ApiRequestError ? err.message : 'Opslaan van de instelling is mislukt.');
    } finally {
      setIsSavingMilestoneSetting(false);
    }
  }

  async function handleSaveInvoiceSettings() {
    setIsSavingInvoiceSettings(true);
    setInvoiceSettingsError(null);
    setInvoiceSettingsSaved(false);
    try {
      const response = await teamleaderApi.settings.update({
        defaultMilestoneResponsibleTeamleaderUserId: defaultMilestoneUserId,
        invoiceDepartmentId,
        invoiceTaxRateId,
        ...currentPaymentTerm(),
      });
      setInvoiceDepartmentId(response.invoiceDepartmentId);
      setInvoiceTaxRateId(response.invoiceTaxRateId);
      setInvoicePaymentTermValue(
        response.invoicePaymentTermType && response.invoicePaymentTermDays !== null
          ? `${response.invoicePaymentTermType}:${response.invoicePaymentTermDays}`
          : null,
      );
      setInvoiceSettingsSaved(true);
    } catch (err) {
      setInvoiceSettingsError(err instanceof ApiRequestError ? err.message : 'Opslaan van de facturatie-instellingen is mislukt.');
    } finally {
      setIsSavingInvoiceSettings(false);
    }
  }

  useEffect(() => {
    // Query-params opruimen zodat een herlaadbeurt de melding niet blijft herhalen.
    if (callbackError || justConnected) {
      const next = new URLSearchParams(searchParams);
      next.delete('teamleaderError');
      next.delete('teamleaderConnected');
      setSearchParams(next, { replace: true });
    }
    // Enkel bij het inladen van de pagina uitvoeren — niet bij elke wijziging van searchParams zelf.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnect = async () => {
    setIsConnecting(true);
    setLoadError(null);
    try {
      // Navigeert bij succes de hele pagina weg (zie teamleaderApi.connect) —
      // isConnecting hoeft dan niet meer teruggezet te worden.
      await teamleaderApi.connect();
    } catch (err) {
      setLoadError(err instanceof ApiRequestError ? err.message : 'Verbinden met Teamleader is mislukt. Probeer opnieuw.');
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm('Weet je zeker dat je de Teamleader-koppeling wil verbreken?')) return;
    setIsDisconnecting(true);
    try {
      await teamleaderApi.disconnect();
      await loadStatus();
    } catch (err) {
      setLoadError(err instanceof ApiRequestError ? err.message : 'Verbreken van de koppeling is mislukt.');
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleSyncProjects = async () => {
    setIsSyncingProjects(true);
    setSyncError(null);
    try {
      const result = await teamleaderApi.syncProjects();
      setSyncResult(result);
    } catch (err) {
      setSyncError(err instanceof ApiRequestError ? err.message : 'Synchroniseren van projecten is mislukt.');
    } finally {
      setIsSyncingProjects(false);
    }
  };

  return (
    <main className="min-h-screen bg-swatt-black px-6 py-10 text-white">
      <header className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Teamleader-integratie</h1>
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-swatt-gold">Instellingen</p>
        </div>
        <Link to="/" className="text-sm text-neutral-400 underline">
          Terug
        </Link>
      </header>

      {justConnected && (
        <p className="mb-4 rounded-lg border border-emerald-800 bg-emerald-950 px-4 py-3 text-sm text-emerald-300">
          Teamleader is succesvol gekoppeld.
        </p>
      )}
      {callbackError && (
        <p className="mb-4 rounded-lg border border-red-800 bg-red-950 px-4 py-3 text-sm text-red-300">
          {CALLBACK_ERROR_MESSAGES[callbackError] ?? 'Er ging iets mis bij het koppelen met Teamleader.'}
        </p>
      )}
      {loadError && (
        <p className="mb-4 rounded-lg border border-red-800 bg-red-950 px-4 py-3 text-sm text-red-300">
          {loadError}
        </p>
      )}

      <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-5">
        <p className="text-sm text-neutral-400">Status</p>
        <p className="mt-1 text-lg font-semibold">
          {status ? `${STATUS_DOTS[status.status] ?? ''} ${STATUS_LABELS[status.status] ?? status.status}` : 'Laden...'}
        </p>

        {status?.status === 'ERROR' && status.lastError && (
          <p className="mt-2 text-sm text-red-300">{status.lastError}</p>
        )}

        {status?.status === 'CONNECTED' && (
          <dl className="mt-4 space-y-1 text-sm text-neutral-400">
            <div className="flex justify-between">
              <dt>Gekoppeld sinds</dt>
              <dd>{formatDateTime(status.connectedAt)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Token geldig tot</dt>
              <dd>{formatDateTime(status.tokenExpiresAt)}</dd>
            </div>
          </dl>
        )}
      </section>

      {status?.status === 'CONNECTED' && <TeamleaderProjectsModuleSection />}

      {status?.status === 'CONNECTED' && (
        <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
          <p className="text-sm text-neutral-400">Projecten</p>
          <p className="mt-1 text-sm text-neutral-300">
            Haalt klanten en projecten op uit Teamleader zodat medewerkers eraan gekoppeld kunnen worden (zie{' '}
            <Link to="/backoffice/medewerkers" className="underline">
              Medewerkers
            </Link>
            ).
          </p>

          {syncError && <p className="mt-3 text-sm text-red-300">{syncError}</p>}
          {syncResult && (
            <p className="mt-3 text-sm text-emerald-300">
              Klaar — {PROJECTS_MODULE_LABELS[syncResult.module] ?? syncResult.module}: {syncResult.syncedCount}{' '}
              project(en) gesynchroniseerd, {syncResult.archivedCount} gearchiveerd
              {syncResult.skippedWithoutCustomerCount > 0 &&
                `, ${syncResult.skippedWithoutCustomerCount} overgeslagen (geen klant gekoppeld in Teamleader)`}
              .
            </p>
          )}

          <button
            type="button"
            onClick={() => void handleSyncProjects()}
            disabled={isSyncingProjects}
            className="mt-4 rounded-lg border border-neutral-700 px-4 py-3 text-sm font-semibold text-neutral-200 active:bg-neutral-800 disabled:opacity-50"
          >
            {isSyncingProjects ? 'Bezig met synchroniseren...' : 'Synchroniseer projecten'}
          </button>
        </section>
      )}

      {status?.status === 'CONNECTED' && (
        <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
          <p className="text-sm text-neutral-400">Automatische milestone-aanmaak (enkel V1)</p>
          <p className="mt-1 text-sm text-neutral-300">
            Wanneer een project (zie{' '}
            <Link to="/backoffice/projecten" className="underline">
              Projecten
            </Link>
            ) geen werkbon-uren-milestone gekozen heeft, maakt de app er automatisch één aan in Teamleader — dit
            vereist een verantwoordelijke Teamleader-gebruiker (verplicht veld bij <code>milestones.create</code>).
          </p>

          {milestoneSettingError && <p className="mt-3 text-sm text-red-300">{milestoneSettingError}</p>}
          {milestoneSettingSaved && <p className="mt-3 text-sm text-emerald-300">Instelling opgeslagen.</p>}

          {teamleaderUsers === null ? (
            <p className="mt-4 text-sm text-neutral-400">Gebruikers laden...</p>
          ) : (
            <select
              value={defaultMilestoneUserId ?? ''}
              disabled={isSavingMilestoneSetting}
              onChange={(event) => void handleSaveMilestoneSetting(event.target.value)}
              className="mt-4 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-4 py-3 text-sm text-white outline-none focus:border-swatt-gold"
            >
              <option value="">Geen verantwoordelijke ingesteld (automatische aanmaak niet mogelijk)</option>
              {teamleaderUsers.map((teamleaderUser) => (
                <option key={teamleaderUser.id} value={teamleaderUser.id}>
                  {teamleaderUser.displayName}
                </option>
              ))}
            </select>
          )}
        </section>
      )}

      {status?.status === 'CONNECTED' && (
        <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5">
          <p className="text-sm text-neutral-400">Facturatie-instellingen</p>
          <p className="mt-1 text-sm text-neutral-300">
            Nodig voor "Maak conceptfactuur in Teamleader" op de{' '}
            <Link to="/backoffice/facturatie" className="underline">
              Facturatie
            </Link>
            -pagina — Teamleader vraagt deze drie gegevens verplicht bij elke conceptfactuur.
          </p>

          {invoiceSettingsError && <p className="mt-3 text-sm text-red-300">{invoiceSettingsError}</p>}
          {invoiceSettingsSaved && <p className="mt-3 text-sm text-emerald-300">Facturatie-instellingen opgeslagen.</p>}

          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="mb-1 block text-sm text-neutral-400">Departement</span>
              {departments === null ? (
                <p className="text-sm text-neutral-400">Departementen laden...</p>
              ) : (
                <select
                  value={invoiceDepartmentId ?? ''}
                  disabled={isSavingInvoiceSettings}
                  onChange={(event) => {
                    setInvoiceDepartmentId(event.target.value || null);
                    setInvoiceTaxRateId(null); // een ander departement heeft andere btw-tarieven — vorige keuze is niet meer geldig.
                  }}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-4 py-3 text-sm text-white outline-none focus:border-swatt-gold"
                >
                  <option value="">Geen departement gekozen</option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              )}
            </label>

            <label className="block">
              <span className="mb-1 block text-sm text-neutral-400">Btw-tarief</span>
              {!invoiceDepartmentId ? (
                <p className="text-sm text-neutral-500">Kies eerst een departement.</p>
              ) : taxRates === null ? (
                <p className="text-sm text-neutral-400">Btw-tarieven laden...</p>
              ) : (
                <select
                  value={invoiceTaxRateId ?? ''}
                  disabled={isSavingInvoiceSettings}
                  onChange={(event) => setInvoiceTaxRateId(event.target.value || null)}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-4 py-3 text-sm text-white outline-none focus:border-swatt-gold"
                >
                  <option value="">Geen btw-tarief gekozen</option>
                  {taxRates.map((taxRate) => (
                    <option key={taxRate.id} value={taxRate.id}>
                      {taxRate.label}
                    </option>
                  ))}
                </select>
              )}
            </label>

            <label className="block">
              <span className="mb-1 block text-sm text-neutral-400">Betalingstermijn</span>
              {paymentTerms === null ? (
                <p className="text-sm text-neutral-400">Betalingstermijnen laden...</p>
              ) : (
                <select
                  value={invoicePaymentTermValue ?? ''}
                  disabled={isSavingInvoiceSettings}
                  onChange={(event) => setInvoicePaymentTermValue(event.target.value || null)}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-4 py-3 text-sm text-white outline-none focus:border-swatt-gold"
                >
                  <option value="">Geen betalingstermijn gekozen</option>
                  {paymentTerms.map((term) => (
                    <option key={`${term.type}:${term.days}`} value={`${term.type}:${term.days}`}>
                      {term.label}
                      {term.isDefault ? ' (standaard)' : ''}
                    </option>
                  ))}
                </select>
              )}
            </label>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveInvoiceSettings()}
            disabled={isSavingInvoiceSettings}
            className="mt-4 rounded-lg border border-neutral-700 px-4 py-3 text-sm font-semibold text-neutral-200 active:bg-neutral-800 disabled:opacity-50"
          >
            {isSavingInvoiceSettings ? 'Bezig met opslaan...' : 'Facturatie-instellingen opslaan'}
          </button>
        </section>
      )}

      <div className="mt-6 flex flex-col gap-3">
        {status?.status !== 'CONNECTED' ? (
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={isConnecting}
            className="rounded-lg bg-swatt-gold px-4 py-4 text-center text-base font-semibold text-swatt-black active:opacity-80 disabled:opacity-50"
          >
            {isConnecting ? 'Bezig...' : 'Verbind met Teamleader'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleDisconnect()}
            disabled={isDisconnecting}
            className="rounded-lg border border-neutral-700 px-4 py-4 text-base font-semibold text-neutral-200 active:bg-neutral-900 disabled:opacity-50"
          >
            {isDisconnecting ? 'Bezig...' : 'Verbinding verbreken'}
          </button>
        )}
      </div>
    </main>
  );
}
