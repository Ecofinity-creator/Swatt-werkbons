import type {
  ProjectTasksResponseBody,
  SelectProjectTaskResponseBody,
  TeamleaderProjectsModule,
  TeamleaderProjectsModuleResponseBody,
  ActiveTimeEntryResponseBody,
  AddWorkOrderPhotoBody,
  ApiErrorBody,
  CompanySettingsResponseBody,
  PublicBrandingResponseBody,
  CreateInvoiceBatchBody,
  CreateInvoiceBatchResponseBody,
  CreateManualTimeEntryBody,
  ListGeneralTimeEntriesResponseBody,
  StartGeneralTimeEntryBody,
  CreateTeamleaderDraftInvoiceResponseBody,
  CreateUserBody,
  CreateUserResponseBody,
  CustomerPortalMeResponseBody,
  DashboardTodayResponseBody,
  HoursExportOverviewResponseBody,
  MarkHoursExportedBody,
  MarkHoursExportedResponseBody,
  ListPayableSummaryResponseBody,
  ListPayrollBatchesResponseBody,
  CreatePayrollBatchBody,
  CreatePayrollBatchResponseBody,
  ListCustomerPortalWorkOrdersResponseBody,
  ListInvoiceBatchesResponseBody,
  ListInvoiceableWorkOrdersResponseBody,
  ListProjectAssignmentsResponseBody,
  ListProjectsResponseBody,
  ListTeamleaderUsersResponseBody,
  ListUsersResponseBody,
  ListWorkOrderDraftsResponseBody,
  ListWorkOrdersOverviewResponseBody,
  ListWorkOrderSyncIssuesResponseBody,
  LinkTeamleaderUserBody,
  LoginResponseBody,
  MilestoneSyncResponseBody,
  PrepareAuthorizeResponseBody,
  ProjectSyncResponseBody,
  CreateWorkOrderBody,
  ResendInviteResponseBody,
  ListAuditLogResponseBody,
  RetryWorkOrderSyncResponseBody,
  SendWorkOrderPdfResponseBody,
  SelectProjectMilestoneResponseBody,
  UpdateProjectInvoicingEnabledResponseBody,
  UpdateProjectOvertimeSettingsBody,
  UpdateProjectOvertimeSettingsResponseBody,
  UpdateProjectSigningModeResponseBody,
  UpdateProjectKmSettingsBody,
  UpdateProjectKmSettingsResponseBody,
  SignWorkOrderBody,
  PendingWeekResponseBody,
  SignWeekBody,
  SignWeekResponseBody,
  TeamleaderInvoiceOptionsResponseBody,
  TeamleaderSettingsResponseBody,
  TeamleaderStatusResponseBody,
  TimeEntryResponseBody,
  UpdateCompanySettingsBody,
  UpdateCustomerHourlyRateBody,
  UpdateCustomerHourlyRateResponseBody,
  SetInvoiceBatchLineAdjustmentBody,
  SetInvoiceBatchLineAdjustmentResponseBody,
  UpdateInvoiceBatchProjectRateBody,
  UpdateInvoiceBatchProjectRateResponseBody,
  UpdateProjectHourlyRateBody,
  UpdateProjectHourlyRateResponseBody,
  UpdateProjectWorkLocationBody,
  UpdateProjectWorkLocationResponseBody,
  UpdateTeamleaderSettingsBody,
  UpdateUserBody,
  UpdateUserResponseBody,
  VerifyCustomerPortalLinkResponseBody,
  WorkOrderResponseBody,
  ListPlanningEmployeesResponseBody,
  ListPlanningWeekResponseBody,
  ListPlanningMonthResponseBody,
  ListPlanningSeriesResponseBody,
  ListMyPlanningResponseBody,
  CreatePlanningAssignmentBody,
  CreatePlanningAssignmentResponseBody,
  ClearPlanningAssignmentBody,
  CreatePlanningSeriesBody,
  CreatePlanningSeriesResponseBody,
} from '@swatt/shared-types';

/**
 * Altijd een lege string — elke `request()`-aanroep gaat dus naar een
 * relatief pad op hetzelfde domein als de frontend zelf.
 *
 * In dev stuurt de Vite-proxy /auth, /admin, /projects, /teamleader en
 * /health door naar de lokale API (zie vite.config.ts). In productie doet
 * Vercel exact hetzelfde via `rewrites` in apps/web/vercel.json, die deze
 * paden server-to-server doorsturen naar de Render-backend.
 *
 * BELANGRIJK — waarom niet gewoon rechtstreeks naar de Render-URL (zoals
 * vroeger via VITE_API_URL): frontend (Vercel) en backend (Render) staan op
 * verschillende domeinen, dus elke rechtstreekse `fetch()` was voor de
 * browser "cross-site". Dat maakte de sessiecookie afhankelijk van
 * cookie-instellingen die wij niet controleren — met SameSite=None;Secure
 * werkt dit meestal, maar zodra een gebruiker "cookies van derden
 * blokkeren" aanheeft staan (steeds vaker de standaard in Chrome/Android),
 * wordt de sessiecookie nooit opgeslagen/teruggestuurd en lijkt de
 * gebruiker random uitgelogd te raken (bevestigd: exact dit gebeurde bij
 * een test op Android Chrome — "Mijn projecten" gaf NOT_AUTHENTICATED
 * terwijl inloggen zelf leek te lukken). Door alles via hetzelfde domein
 * als de frontend te laten lopen (Vercel-rewrite-proxy), is de
 * sessiecookie voor de browser gewoon "first-party" en speelt dat
 * cookiebeleid geen rol meer.
 */
const API_BASE_URL = '';

/**
 * Enige uitzondering: de Teamleader OAuth-`/authorize`-navigatie hieronder
 * (`teamleaderApi.connect`) moet bewust rechtstreeks naar de Render-URL
 * blijven gaan, NIET via de Vercel-proxy. Die navigatie zet en leest een
 * eigen state-cookie in een Render-naar-Render-navigatieketen (browser →
 * Render/authorize → Teamleader → Render/callback) die vandaag al correct
 * werkt en hier bewust ongemoeid gelaten wordt — zie de uitgebreide
 * toelichting bij AUTHORIZE_HANDOFF_TTL_MS in teamleader.routes.ts.
 */
const TEAMLEADER_DIRECT_API_URL: string = import.meta.env.VITE_API_URL ?? '';

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * Klantvraag/bugreport 21/9/2026 — "ik krijg continu de melding dat ik niet
 * ingelogd ben, niettegenstaande ik wel ben ingelogd" + "ik kan ook niet
 * uitloggen, krijg daar ook die melding." Kernoorzaak: de PWA's service
 * worker cachet `/auth/me` (zie vite.config.ts's `runtimeCaching`,
 * NetworkFirst met een 4s-timeout) — bij een trage/wisselvallige
 * mobiele verbinding valt die terug op een tot 7 dagen oud gecached
 * "ingelogd"-antwoord, terwijl de échte sessie intussen al verlopen is.
 * AuthContext.tsx zelf haalt `/auth/me` bovendien maar ÉÉN keer op (bij
 * het laden), dus zonder deze events blijft de UI "Ingelogd als..." tonen
 * terwijl elke ECHTE aanroep (Mijn projecten, Uitloggen, ...) intussen
 * correct een 401 terugkrijgt van de backend — een doodlopend schermpje
 * zonder weg terug naar het inlogscherm.
 *
 * Wanneer een NIET-gecachte aanroep (elke aanroep behalve `/auth/me` zelf,
 * die altijd via het NetworkFirst-cache-pad kan lopen) een echte 401 met
 * deze foutcode teruggeeft, dispatchen we dit event: AuthContext.tsx
 * luistert hierop en wist meteen de lokale `user`-state, zodat
 * `RequireAuth` (App.tsx) automatisch terugvalt op /login — in plaats van
 * dat de gebruiker vastzit op een scherm dat "ingelogd" beweert.
 */
export const SESSION_EXPIRED_EVENT = 'swatt:session-expired';
/** Zelfde probleem, maar voor het klantportaal (PortalAuthContext.tsx) — eigen sessie, eigen event. */
export const PORTAL_SESSION_EXPIRED_EVENT = 'swatt:portal-session-expired';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include', // stuurt/ontvangt de httpOnly sessiecookie
    headers: {
      // BELANGRIJK: `text/plain` i.p.v. `application/json` als Content-Type.
      // Een cross-origin request met een JSON-content-type is nooit een
      // CORS-"simple request" en triggert dus altijd een OPTIONS-preflight.
      // Render's edge geeft op die preflight een niet-JSON 404 terug vóór
      // onze eigen backend ooit bereikt wordt (bevestigd via grondig
      // onderzoek — zie apps/api/src/app.ts). `text/plain` staat wél op de
      // CORS-safelist, dus dit vermijdt de preflight volledig; de body blijft
      // gewoon JSON (de backend parset `text/plain` expliciet als JSON, zie
      // addContentTypeParser in app.ts). Alleen toevoegen wanneer er ook echt
      // een body is — een kale GET zonder headers is sowieso al "simple".
      ...(init.body ? { 'Content-Type': 'text/plain' } : {}),
      ...init.headers,
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  // Sectie 27 ("maak fouten begrijpelijk") — als de server een niet-JSON
  // antwoord teruggeeft (bv. een ruwe 500-foutpagina van Render zelf, een
  // proxy-timeout, of een onverwachte crash die de globale JSON-foutafhandeling
  // omzeilt), gaf `response.json()` voorheen enkel een cryptische
  // "Unexpected token"-SyntaxError die de aanroeper niet als ApiRequestError
  // herkende — dan viel elke aanroeper stil terug op zijn generieke
  // fallback-tekst ("Kon de handtekening niet opslaan.", enz.) zonder één
  // bruikbare aanwijzing. Nu bevat die fallback minstens de HTTP-status, wat
  // meteen een eerste diagnose mogelijk maakt zonder in de server-logs te
  // moeten kijken (bv. 413 = payload te groot, 500 = serverfout, 504 = timeout).
  let body: T | ApiErrorBody;
  try {
    body = (await response.json()) as T | ApiErrorBody;
  } catch {
    throw new ApiRequestError('NON_JSON_RESPONSE', `Onverwacht antwoord van de server (HTTP ${response.status}). Probeer het opnieuw.`);
  }

  if (!response.ok) {
    const errorBody = body as ApiErrorBody;
    const code = errorBody.error?.code ?? 'UNKNOWN_ERROR';
    // Zie SESSION_EXPIRED_EVENT hierboven — laat AuthContext/PortalAuthContext
    // meteen hun lokale "ingelogd"-state opruimen bij een echte 401, i.p.v. te
    // wachten tot een volgende (mogelijk nooit komende) /auth/me-herlaadbeurt.
    if (code === 'NOT_AUTHENTICATED') {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    } else if (code === 'CUSTOMER_PORTAL_NOT_AUTHENTICATED') {
      window.dispatchEvent(new Event(PORTAL_SESSION_EXPIRED_EVENT));
    }
    throw new ApiRequestError(code, errorBody.error?.message ?? `Er ging iets mis (HTTP ${response.status}). Probeer het later opnieuw.`);
  }

  return body as T;
}

export const authApi = {
  login: (email: string, password: string, rememberMe = false) =>
    request<LoginResponseBody>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, rememberMe }),
    }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  me: () => request<LoginResponseBody>('/auth/me', { method: 'GET' }),
  /**
   * Antwoord is altijd 204, ook als het e-mailadres niet bestaat — de
   * backend geeft bewust nooit prijs of een account bestaat (voorkomt
   * account-enumeratie). De UI moet dus altijd dezelfde neutrale
   * bevestiging tonen, ongeacht wat hier terugkomt.
   */
  forgotPassword: (email: string) =>
    request<void>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  /** `token` komt uit de link in de uitnodigings-/reset-e-mail (querystring). */
  resetPassword: (token: string, password: string) =>
    request<void>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) }),
};

/**
 * Klantportaal (sectie 30) — volledig los van authApi hierboven: een eigen
 * sessiecookie (zie customer-portal-session.service.ts), geen wachtwoord.
 */
export const portalApi = {
  /** Antwoord is altijd 204, ook als het e-mailadres geen klant is (zelfde anti-enumeratie-redenering als authApi.forgotPassword). */
  requestLink: (email: string) =>
    request<void>('/portal/auth/request-link', { method: 'POST', body: JSON.stringify({ email }) }),
  /** `token` komt uit de link in de inlog-e-mail (querystring). */
  verify: (token: string) =>
    request<VerifyCustomerPortalLinkResponseBody>(`/portal/auth/verify?token=${encodeURIComponent(token)}`, {
      method: 'GET',
    }),
  logout: () => request<void>('/portal/auth/logout', { method: 'POST' }),
  me: () => request<CustomerPortalMeResponseBody>('/portal/me', { method: 'GET' }),
  workOrders: () => request<ListCustomerPortalWorkOrdersResponseBody>('/portal/work-orders', { method: 'GET' }),
  /** Geen JSON-response — een gewone `<a href={...}>`-download-link, zelfde patroon als workOrdersApi.pdfUrl(). */
  pdfUrl: (workOrderId: string) => `${API_BASE_URL}/portal/work-orders/${workOrderId}/pdf`,
};

export const teamleaderApi = {
  status: () => request<TeamleaderStatusResponseBody>('/teamleader/status', { method: 'GET' }),
  disconnect: () => request<void>('/teamleader/oauth/disconnect', { method: 'POST' }),
  /**
   * Twee stappen, bewust: (1) een gewone, cookie-geauthenticeerde fetch-call
   * die een kortlevend eenmalig token ophaalt, gevolgd door (2) een echte
   * top-level browsernavigatie naar onze eigen /authorize-route (die op haar
   * beurt doorstuurt naar Teamleader) met dat token in de URL. Waarom niet
   * gewoon een `<a href>` met een cookie-check op de navigatie zelf: zie de
   * uitgebreide toelichting bij AUTHORIZE_HANDOFF_TTL_MS in
   * teamleader.routes.ts — cross-site cookiebescherming in moderne browsers
   * (Firefox Total Cookie Protection e.d.) maakt de gewone sessiecookie
   * onbetrouwbaar op het exacte moment van een top-level navigatie naar een
   * ander domein (Vercel → Render).
   */
  connect: async (): Promise<void> => {
    const { token } = await request<PrepareAuthorizeResponseBody>('/teamleader/oauth/prepare-authorize', {
      method: 'POST',
    });
    window.location.href = `${TEAMLEADER_DIRECT_API_URL}/teamleader/oauth/authorize?token=${encodeURIComponent(token)}`;
  },
  syncProjects: () => request<ProjectSyncResponseBody>('/admin/teamleader/sync/projects', { method: 'POST' }),
  /** Fase 39 — handmatige keuze V1 (legacy) / V2 / automatisch. ADMIN-only. */
  projectsModule: {
    get: () => request<TeamleaderProjectsModuleResponseBody>('/admin/teamleader/projects-module', { method: 'GET' }),
    update: (override: TeamleaderProjectsModule | null) =>
      request<TeamleaderProjectsModuleResponseBody>('/admin/teamleader/projects-module', {
        method: 'POST',
        body: JSON.stringify({ override }),
      }),
  },
  /**
   * Phase 9 — instelling voor automatische milestone-aanmaak (sectie 14,
   * `milestones.create`'s verplichte `responsible_user_id`), zie
   * MilestoneSyncService.resolveOrCreateTeamleaderMilestoneId.
   */
  settings: {
    get: () => request<TeamleaderSettingsResponseBody>('/admin/teamleader/settings', { method: 'GET' }),
    update: (body: UpdateTeamleaderSettingsBody) =>
      request<TeamleaderSettingsResponseBody>('/admin/teamleader/settings', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
  /**
   * Phase 10b — vult de "Facturatie-instellingen"-dropdowns. `departmentId`
   * weglaten geeft enkel departementen/betalingstermijnen terug (taxRates
   * is dan altijd leeg — die lijst is afhankelijk van het gekozen departement).
   */
  invoiceOptions: (departmentId?: string) =>
    request<TeamleaderInvoiceOptionsResponseBody>(
      `/admin/teamleader/invoice-options${departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : ''}`,
      { method: 'GET' },
    ),
};

/** Phase 10b — enkel het uurtarief-veld van een klant (sectie 17-uitbreiding, zie Customer.hourlyRateCents). */
export const customersApi = {
  updateHourlyRate: (customerId: string, body: UpdateCustomerHourlyRateBody) =>
    request<UpdateCustomerHourlyRateResponseBody>(`/admin/customers/${customerId}/hourly-rate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

/** Admin-instellingenscherm "Bedrijfsgegevens" (secties 7/12 — logo/adres/btw/contact op de werkbon-PDF). */
export const companySettingsApi = {
  get: () => request<CompanySettingsResponseBody>('/admin/company-settings', { method: 'GET' }),
  update: (body: UpdateCompanySettingsBody) =>
    request<CompanySettingsResponseBody>('/admin/company-settings', { method: 'POST', body: JSON.stringify(body) }),
};

/** Publiek, niet-geauthenticeerd — enkel bedrijfsnaam + logo, voor het loginscherm. */
export const publicBrandingApi = {
  get: () => request<PublicBrandingResponseBody>('/public/branding', { method: 'GET' }),
};

/**
 * Admin-only gebruikersbeheer. Bewust POST i.p.v. PATCH voor de update-call
 * (`.../update`) — zie het commentaar bij ProjectAssignmentBody in
 * shared-types over waarom deze app PATCH/DELETE structureel vermijdt.
 */
export const usersApi = {
  list: () => request<ListUsersResponseBody>('/admin/users', { method: 'GET' }),
  create: (body: CreateUserBody) =>
    request<CreateUserResponseBody>('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
  /**
   * Zelfde route accepteert zowel UpdateUserBody-velden (rol, actief, ...)
   * als de Phase 9-koppeling (teamleaderUserId) — zie LinkTeamleaderUserBody
   * in shared-types en user.routes.ts.
   */
  update: (userId: string, body: UpdateUserBody & LinkTeamleaderUserBody) =>
    request<UpdateUserResponseBody>(`/admin/users/${userId}/update`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Phase 9 — live opvraging van Teamleader-gebruikers voor de koppelingsdropdown (zie teamleader-user.service.ts). */
  teamleaderUsers: () => request<ListTeamleaderUsersResponseBody>('/admin/teamleader/users', { method: 'GET' }),
  /** Opnieuw uitnodigen — bv. wanneer de eerste uitnodigingsmail niet aankwam. */
  resendInvite: (userId: string) =>
    request<ResendInviteResponseBody>(`/admin/users/${userId}/resend-invite`, { method: 'POST' }),
  /** Volledig verwijderen — enkel mogelijk zonder bestaande tijdregistraties/werkbonnen, zie user.routes.ts. */
  remove: (userId: string) => request<void>(`/admin/users/${userId}/delete`, { method: 'POST' }),
};

/**
 * Phase 4 — timer ("START WERK"). Elke aanroep werkt op de EIGEN
 * tijdsregistratie van de ingelogde gebruiker — er is bewust geen
 * `employeeId`-parameter nodig, de backend leidt dat af uit de sessie
 * (zie apps/api/src/modules/time-entries/time-entry.routes.ts).
 */
export const timeEntriesApi = {
  active: () => request<ActiveTimeEntryResponseBody>('/time-entries/active', { method: 'GET' }),
  start: (projectId: string) =>
    request<TimeEntryResponseBody>('/time-entries/start', { method: 'POST', body: JSON.stringify({ projectId }) }),
  pause: (timeEntryId: string) =>
    request<TimeEntryResponseBody>(`/time-entries/${timeEntryId}/pause`, { method: 'POST' }),
  resume: (timeEntryId: string) =>
    request<TimeEntryResponseBody>(`/time-entries/${timeEntryId}/resume`, { method: 'POST' }),
  stop: (timeEntryId: string, description?: string) =>
    request<TimeEntryResponseBody>(`/time-entries/${timeEntryId}/stop`, {
      method: 'POST',
      body: JSON.stringify(description ? { description } : {}),
    }),
  /** Sectie 6 — "manueel tijd toevoegen indien toegestaan": vaste start-/eindtijd i.p.v. de timer. */
  createManual: (body: CreateManualTimeEntryBody) =>
    request<TimeEntryResponseBody>('/time-entries/manual', { method: 'POST', body: JSON.stringify(body) }),
  /** Op vraag (4/9/2026, Belgische verplichte urenregistratie vanaf 1/1/2027): niet-projectgebonden arbeidstijd — zie GeneralTimeEntryPage.tsx. */
  startGeneral: (body: StartGeneralTimeEntryBody) =>
    request<TimeEntryResponseBody>('/time-entries/start-general', { method: 'POST', body: JSON.stringify(body) }),
  /** Eigen, al gestopte niet-projectgebonden registraties — zie MyWorkOrdersPage.tsx. */
  listMineGeneral: () => request<ListGeneralTimeEntriesResponseBody>('/time-entries/mine-general', { method: 'GET' }),
  /** Fase 39 — begin/einde/pauze aanpassen zolang de werkbon niet ondertekend is (eigen registratie, of SUPERVISOR+). */
  correct: (timeEntryId: string, body: { startedAt: string; endedAt: string; pausedMinutes: number }) =>
    request<TimeEntryResponseBody>(`/time-entries/${timeEntryId}/correct`, { method: 'POST', body: JSON.stringify(body) }),
};

/**
 * Phase 5 — werkbonnen (basis). `create` wordt automatisch aangeroepen
 * meteen na een geslaagde `timeEntriesApi.stop()` (zie ProjectTimerPage.tsx)
 * — er is bewust geen aparte "werkbon aanmaken"-knop, in lijn met sectie 1
 * van de brief ("controleert werkbon" is een controle-stap, geen aparte
 * aanmaak-actie).
 */
export const workOrdersApi = {
  create: (body: CreateWorkOrderBody) =>
    request<WorkOrderResponseBody>('/work-orders', { method: 'POST', body: JSON.stringify(body) }),
  /**
   * Op vraag (3/9/2026): "hoe kan de installateur naar de niet-getekende
   * werkbonnen van zijn klant gaan zonder een nieuwe aan te maken" — zie
   * ProjectTimerPage.tsx voor waar dit getoond wordt.
   */
  listDrafts: (projectId: string) =>
    request<ListWorkOrderDraftsResponseBody>(`/work-orders/drafts?projectId=${encodeURIComponent(projectId)}`, {
      method: 'GET',
    }),
  /** Fase 11/sectie 20 — "Mijn werkbonnen": de eigen volledige geschiedenis. */
  listMine: () => request<ListWorkOrdersOverviewResponseBody>('/work-orders/mine', { method: 'GET' }),
  /** Sectie 20 — "Werkbonnenoverzicht" (SUPERVISOR+), met filters. */
  listOverview: (filters: { status?: string; projectId?: string; employeeId?: string; signed?: boolean; teamleaderUploadStatus?: string; from?: string; to?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.projectId) params.set('projectId', filters.projectId);
    if (filters.employeeId) params.set('employeeId', filters.employeeId);
    if (filters.signed !== undefined) params.set('signed', String(filters.signed));
    if (filters.teamleaderUploadStatus) params.set('teamleaderUploadStatus', filters.teamleaderUploadStatus);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    const query = params.toString();
    return request<ListWorkOrdersOverviewResponseBody>(`/admin/work-orders${query ? `?${query}` : ''}`, { method: 'GET' });
  },
  get: (workOrderId: string) => request<WorkOrderResponseBody>(`/work-orders/${workOrderId}`, { method: 'GET' }),
  /** Fase 39 — ondertekende werkbon heropenen (SUPERVISOR+). Bij weekondertekening gaat de hele week open. */
  reopen: (workOrderId: string) =>
    request<WorkOrderResponseBody>(`/work-orders/${workOrderId}/reopen`, { method: 'POST' }),
  /** Fase 39 — niet-ondertekende werkbon verwijderen (medewerker: enkel < 5 min; SUPERVISOR+: elke DRAFT). */
  discard: (workOrderId: string) =>
    request<{ success: boolean }>(`/work-orders/${workOrderId}/discard`, { method: 'POST' }),
  /** Phase 7 — verplichte klanthandtekening (sectie 10). Zet de werkbon DRAFT → SIGNED. */
  sign: (workOrderId: string, body: SignWorkOrderBody) =>
    request<WorkOrderResponseBody>(`/work-orders/${workOrderId}/sign`, { method: 'POST', body: JSON.stringify(body) }),
  /**
   * Phase 8 — handmatige herstelactie bij pdfStatus === 'PDF_FAILED'
   * (sectie 13). Het downloaden van de PDF zelf gaat NIET via deze client —
   * dat is een gewone `<a href="/work-orders/:id/pdf">`-link (zie
   * WorkOrderReviewPage.tsx), die dezelfde sessiecookie meestuurt als een
   * normale paginanavigatie.
   */
  regeneratePdf: (workOrderId: string) =>
    request<WorkOrderResponseBody>(`/work-orders/${workOrderId}/pdf/regenerate`, { method: 'POST' }),
  /**
   * Phase 9 — sectie 13: "Administrator moet handmatig: Opnieuw
   * synchroniseren kunnen kiezen". Herqueuet enkel de nog-niet-geslaagde
   * synctypes (uren/PDF) — zie SyncJobService.retry.
   */
  retrySync: (workOrderId: string) =>
    request<RetryWorkOrderSyncResponseBody>(`/work-orders/${workOrderId}/sync/retry`, { method: 'POST' }),
  /** Op vraag (3/9/2026): "PDF via een knop naar de klant sturen". */
  sendToCustomer: (workOrderId: string) =>
    request<SendWorkOrderPdfResponseBody>(`/work-orders/${workOrderId}/send-to-customer`, { method: 'POST' }),
};

/**
 * Klantvraag 13/9/2026 — sectie 19 "Administrator dashboard", nooit
 * gebouwd. `from`/`to`: ISO-tijdstippen van de lokale kalenderdag, hier
 * client-side berekend (zie `todayLocalRange()` in DashboardPage.tsx) —
 * NIET op de server afgeleid, zelfde les als Fase 19. ADMIN-only.
 */
export const dashboardApi = {
  today: (from: string, to: string) =>
    request<DashboardTodayResponseBody>(`/admin/dashboard/today?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
      method: 'GET',
    }),
};

/**
 * Op vraag (3/9/2026): "auditlog-scherm". Uitgebreid 13/9/2026 — "een
 * doorzoekbare auditlog-UI" — `action`/`actorUserId`/`before` (paginering)
 * op `list()`, plus `exportUrl()` voor de Excel-export. ADMIN-only, zie
 * AuditLogPage.tsx.
 */
export interface AuditLogFilters {
  entityType?: string;
  actorUserId?: string;
  action?: string;
  from?: string;
  to?: string;
}

function auditLogFilterParams(filters: AuditLogFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.entityType) params.set('entityType', filters.entityType);
  if (filters.actorUserId) params.set('actorUserId', filters.actorUserId);
  if (filters.action) params.set('action', filters.action);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return params;
}

export const auditLogApi = {
  /** `before`: cursor voor "Meer laden" (ISO-tijdstip van de laatst geladen rij) — zie AuditLogPage.tsx. */
  list: (filters: AuditLogFilters & { before?: string; limit?: number } = {}) => {
    const params = auditLogFilterParams(filters);
    if (filters.before) params.set('before', filters.before);
    if (filters.limit) params.set('limit', String(filters.limit));
    const query = params.toString();
    return request<ListAuditLogResponseBody>(`/admin/audit-log${query ? `?${query}` : ''}`, { method: 'GET' });
  },
  /**
   * Binaire Excel-download, dus een kale URL i.p.v. een `request()`-aanroep
   * — zelfde patroon als hoursExportApi.personalTimesheetUrl hierboven.
   * Volgt bewust dezelfde structurele filters als het scherm, maar NIET de
   * vrije zoekbalk daar (die filtert enkel client-side op de al-geladen
   * pagina) — zie de toelichting bij de exportknop op AuditLogPage.tsx.
   */
  exportUrl: (filters: AuditLogFilters) => {
    const query = auditLogFilterParams(filters).toString();
    return `${API_BASE_URL}/admin/audit-log/export${query ? `?${query}` : ''}`;
  },
};

/**
 * Phase 12, deel B (sectie 2) — "werkbonnen per week laten tekenen door de
 * klant". Enkel relevant op een project met `signingMode = 'WEEKLY'`
 * (zie WorkOrderSummary.projectSigningMode).
 */
export const weeklyApprovalApi = {
  /** Openstaande werkbonnen van één gewerkte week op dit project (fase 39: standaard de oudste openstaande week). */
  pendingWeek: (projectId: string, weekStartDate?: string) =>
    request<PendingWeekResponseBody>(
      `/work-orders/pending-week?projectId=${encodeURIComponent(projectId)}${weekStartDate ? `&weekStartDate=${weekStartDate}` : ''}`,
      { method: 'GET' },
    ),
  /** Tekent in één keer de openstaande werkbonnen van de gekozen week op dit project (min. de uitgesloten werkbonnen). */
  signWeek: (projectId: string, body: SignWeekBody) =>
    request<SignWeekResponseBody>(`/weekly-approvals/${projectId}/sign`, { method: 'POST', body: JSON.stringify(body) }),
};

/** Phase 9 — overzicht "Synchronisatiefouten" (sectie 4/13). */
export const syncIssuesApi = {
  list: () => request<ListWorkOrderSyncIssuesResponseBody>('/admin/work-orders/sync-issues', { method: 'GET' }),
};

/** Phase 10 — facturatie-overzicht (sectie 17/29). */
export const invoiceBatchesApi = {
  listInvoiceable: (filters: { customerId?: string; projectId?: string; employeeId?: string; periodLabel?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.customerId) params.set('customerId', filters.customerId);
    if (filters.projectId) params.set('projectId', filters.projectId);
    if (filters.employeeId) params.set('employeeId', filters.employeeId);
    if (filters.periodLabel) params.set('periodLabel', filters.periodLabel);
    const query = params.toString();
    return request<ListInvoiceableWorkOrdersResponseBody>(
      `/admin/invoice-batches/invoiceable-work-orders${query ? `?${query}` : ''}`,
      { method: 'GET' },
    );
  },
  list: (filters: { customerId?: string; periodLabel?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.customerId) params.set('customerId', filters.customerId);
    if (filters.periodLabel) params.set('periodLabel', filters.periodLabel);
    const query = params.toString();
    return request<ListInvoiceBatchesResponseBody>(`/admin/invoice-batches${query ? `?${query}` : ''}`, { method: 'GET' });
  },
  create: (body: CreateInvoiceBatchBody) =>
    request<CreateInvoiceBatchResponseBody>('/admin/invoice-batches', { method: 'POST', body: JSON.stringify(body) }),
  remove: (id: string) => request<void>(`/admin/invoice-batches/${id}/remove`, { method: 'POST' }),
  /** Phase 10b — sectie 17: "Maak conceptfactuur in Teamleader". Geeft altijd de bijgewerkte batch terug, ook bij een mislukte Teamleader-aanroep (business rule 9). */
  createTeamleaderDraft: (id: string) =>
    request<CreateTeamleaderDraftInvoiceResponseBody>(`/admin/invoice-batches/${id}/teamleader-draft`, { method: 'POST' }),
  /** Klantvraag 10/9/2026 — eenmalige tariefoverride voor één project op deze batch (zie InvoiceBatchService.setProjectRate). */
  setProjectRate: (batchId: string, projectId: string, body: UpdateInvoiceBatchProjectRateBody) =>
    request<UpdateInvoiceBatchProjectRateResponseBody>(`/admin/invoice-batches/${batchId}/project-rates/${projectId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Klantvraag 10/9/2026 — correctie van uren/km per werkbonregel vóór "Maak conceptfactuur in Teamleader" (zie InvoiceBatchService.setLineAdjustment). */
  setLineAdjustment: (batchId: string, lineId: string, body: SetInvoiceBatchLineAdjustmentBody) =>
    request<SetInvoiceBatchLineAdjustmentResponseBody>(`/admin/invoice-batches/${batchId}/lines/${lineId}/adjustment`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /**
   * Klantvraag 10/9/2026 — "werkbonnen exporteren per klant/per maand of per
   * klant/per week in 1 pdf". Geeft enkel de download-URL terug (geen
   * `request()`-aanroep: dit is een binaire PDF-download, geen JSON) — zelfde
   * patroon als de bestaande "Download PDF"-link op één werkbon
   * (WorkOrderReviewPage.tsx): een gewone `<a href=... target="_blank">`
   * stuurt de httpOnly-sessiecookie automatisch mee. `weekKey`: ISO-8601
   * ("2026-W32") — leeg = de volledige batch (= de hele maand).
   */
  workOrderPdfBundleUrl: (batchId: string, weekKey?: string) =>
    `${API_BASE_URL}/admin/invoice-batches/${batchId}/work-order-pdf-bundle${weekKey ? `?week=${encodeURIComponent(weekKey)}` : ''}`,
};

/**
 * Werknemer vs. Onderaannemer — maandelijkse uren-export (backlog-item 30/8).
 * Enkel `overview` gaat via deze client (JSON) — het downloaden van de
 * Excel-/PDF-bestanden zelf gaat NIET via `request()` (die parset altijd
 * `response.json()`), maar via een gewone `<a download href="...">`-link
 * (zie HoursExportPage.tsx), zelfde patroon als de werkbon-PDF-download in
 * WorkOrderReviewPage.tsx.
 */
export const hoursExportApi = {
  overview: (periodLabel: string) =>
    request<HoursExportOverviewResponseBody>(`/admin/hours-export/overview?period=${encodeURIComponent(periodLabel)}`, {
      method: 'GET',
    }),
  /**
   * Op vraag (3/9/2026): "eens de export is gebeurd zou ervoor gezorgd moeten
   * worden dat die werkbonnen als geëxporteerd gemarkeerd staan... om
   * dubbele facturatie tegen te gaan". Bewust een aparte, expliciete actie
   * i.p.v. automatisch bij het downloaden zelf — zie HoursExportPage.tsx.
   */
  markExported: (body: MarkHoursExportedBody) =>
    request<MarkHoursExportedResponseBody>('/admin/hours-export/mark-exported', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /**
   * Klantvraag 10/9/2026 — export naar het door de klant aangeleverde
   * persoonlijke jaaroverzicht-sjabloon (zie personal-timesheet.service.ts).
   * Binaire download, dus een kale URL i.p.v. een `request()`-aanroep —
   * zelfde patroon als invoiceBatchesApi.workOrderPdfBundleUrl hierboven.
   */
  personalTimesheetUrl: (employeeId: string) =>
    `${API_BASE_URL}/admin/hours-export/personal-timesheet/${employeeId}/excel`,
};

/**
 * Phase 12, deel E — "Personeelsuitbetaling" (maandoverzicht per medewerker).
 * ADMIN-only, zelfde rechtenniveau als facturatie — zie payroll.routes.ts.
 */
export const payrollApi = {
  listPayable: (periodLabel?: string) =>
    request<ListPayableSummaryResponseBody>(`/admin/payroll/payable${periodLabel ? `?periodLabel=${encodeURIComponent(periodLabel)}` : ''}`, {
      method: 'GET',
    }),
  list: (filters: { employeeId?: string; periodLabel?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.employeeId) params.set('employeeId', filters.employeeId);
    if (filters.periodLabel) params.set('periodLabel', filters.periodLabel);
    const query = params.toString();
    return request<ListPayrollBatchesResponseBody>(`/admin/payroll/batches${query ? `?${query}` : ''}`, { method: 'GET' });
  },
  createBatch: (body: CreatePayrollBatchBody) =>
    request<CreatePayrollBatchResponseBody>('/admin/payroll/batches', { method: 'POST', body: JSON.stringify(body) }),
  removeBatch: (id: string) => request<void>(`/admin/payroll/batches/${id}/remove`, { method: 'POST' }),
};

/**
 * Phase 6 — foto's op een werkbon (sectie 9). `add`/`remove` geven telkens de
 * volledige, bijgewerkte werkbon terug (i.p.v. enkel de gewijzigde foto) —
 * eenvoudiger voor de UI, die toch meteen de volledige fotolijst opnieuw wil tonen.
 */
export const workOrderPhotosApi = {
  add: (workOrderId: string, body: AddWorkOrderPhotoBody) =>
    request<WorkOrderResponseBody>(`/work-orders/${workOrderId}/photos`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  remove: (workOrderId: string, photoId: string) =>
    request<WorkOrderResponseBody>(`/work-orders/${workOrderId}/photos/${photoId}/remove`, { method: 'POST' }),
};

export const projectsApi = {
  list: (search?: string) =>
    request<ListProjectsResponseBody>(`/projects${search ? `?search=${encodeURIComponent(search)}` : ''}`, {
      method: 'GET',
    }),
  mine: () => request<ListProjectsResponseBody>('/projects/mine', { method: 'GET' }),
  assignments: {
    list: (employeeId: string) =>
      request<ListProjectAssignmentsResponseBody>(`/admin/employees/${employeeId}/project-assignments`, {
        method: 'GET',
      }),
    assign: (employeeId: string, projectId: string) =>
      request<void>(`/admin/employees/${employeeId}/project-assignments`, {
        method: 'POST',
        body: JSON.stringify({ projectId }),
      }),
    unassign: (employeeId: string, projectId: string) =>
      request<void>(`/admin/employees/${employeeId}/project-assignments/remove`, {
        method: 'POST',
        body: JSON.stringify({ projectId }),
      }),
  },
  /**
   * Phase 9 — de "flexibele" milestone-strategie (zie MilestoneSyncService):
   * een supervisor haalt de legacy-milestones van een project op en kiest er
   * eentje om de werkbon-uren van dat project te ontvangen (sectie 14).
   */
  milestones: {
    sync: (projectId: string) =>
      request<MilestoneSyncResponseBody>(`/admin/projects/${projectId}/milestones/sync`, { method: 'POST' }),
    select: (projectId: string, milestoneId: string | null) =>
      request<SelectProjectMilestoneResponseBody>(`/admin/projects/${projectId}/milestones/select`, {
        method: 'POST',
        body: JSON.stringify({ milestoneId }),
      }),
  },
  /** Fase 39 — Projects V2: de projecttaak die de werkbon-uren ontvangt (V2 kent geen milestones). */
  tasks: {
    sync: (projectId: string) =>
      request<ProjectTasksResponseBody>(`/admin/projects/${projectId}/tasks/sync`, { method: 'POST' }),
    select: (projectId: string, teamleaderTaskId: string | null) =>
      request<SelectProjectTaskResponseBody>(`/admin/projects/${projectId}/tasks/select`, {
        method: 'POST',
        body: JSON.stringify({ teamleaderTaskId }),
      }),
  },
  /** Phase 12, deel C (sectie 3) — facturatie uitschakelen per project (enkel nacalculatie). ADMIN-only. */
  invoicing: {
    update: (projectId: string, invoicingEnabled: boolean) =>
      request<UpdateProjectInvoicingEnabledResponseBody>(`/admin/projects/${projectId}/invoicing-enabled`, {
        method: 'POST',
        body: JSON.stringify({ invoicingEnabled }),
      }),
  },
  /** Phase 12, deel A (sectie 1) — "Overuren boven 8u/dag" of "Overuren boven [x]u/week". ADMIN-only. */
  overtimeSettings: {
    update: (projectId: string, body: UpdateProjectOvertimeSettingsBody) =>
      request<UpdateProjectOvertimeSettingsResponseBody>(`/admin/projects/${projectId}/overtime-settings`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
  /** Phase 12, deel B (sectie 2) — "Ondertekening per werkbon" of "Ondertekening per week". ADMIN-only. */
  signingMode: {
    update: (projectId: string, signingMode: 'PER_WORK_ORDER' | 'WEEKLY') =>
      request<UpdateProjectSigningModeResponseBody>(`/admin/projects/${projectId}/signing-mode`, {
        method: 'POST',
        body: JSON.stringify({ signingMode }),
      }),
  },
  /** Klantvraag 10/9/2026 — verplaatsingsvergoeding per project. ADMIN-only. */
  kmSettings: {
    update: (projectId: string, body: UpdateProjectKmSettingsBody) =>
      request<UpdateProjectKmSettingsResponseBody>(`/admin/projects/${projectId}/km-settings`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
  /** Klantvraag 10/9/2026 — verkoopprijs per uur, verhuisd van de medewerker naar het project. ADMIN-only. */
  hourlyRate: {
    update: (projectId: string, body: UpdateProjectHourlyRateBody) =>
      request<UpdateProjectHourlyRateResponseBody>(`/admin/projects/${projectId}/hourly-rate`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
  /** Klantvraag 20/9/2026 — plaats van tewerkstelling op de factuurhoofding. SUPERVISOR+. */
  workLocation: {
    update: (projectId: string, body: UpdateProjectWorkLocationBody) =>
      request<UpdateProjectWorkLocationResponseBody>(`/admin/projects/${projectId}/work-location`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
};

/**
 * Fase 13 (concept) — planningsmodule/dispatch (klantvraag 10/9/2026, zie
 * claude/phase13-planningsmodule-concept.md). `admin.*` is SUPERVISOR+ (het
 * planningsbord), `mine()` is voor elke ingelogde gebruiker (zijn eigen
 * aankomende planning).
 */
export const planningApi = {
  admin: {
    employees: () => request<ListPlanningEmployeesResponseBody>('/admin/planning/employees', { method: 'GET' }),
    week: (weekStart: string) =>
      request<ListPlanningWeekResponseBody>(`/admin/planning/week?weekStart=${encodeURIComponent(weekStart)}`, {
        method: 'GET',
      }),
    /** Klantvraag 14/9/2026: maandoverzicht. `month`: "JJJJ-MM". */
    month: (month: string) =>
      request<ListPlanningMonthResponseBody>(`/admin/planning/month?month=${encodeURIComponent(month)}`, {
        method: 'GET',
      }),
    series: () => request<ListPlanningSeriesResponseBody>('/admin/planning/series', { method: 'GET' }),
    setAssignment: (body: CreatePlanningAssignmentBody) =>
      request<CreatePlanningAssignmentResponseBody>('/admin/planning/assignments', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    clearAssignment: (body: ClearPlanningAssignmentBody) =>
      request<void>('/admin/planning/assignments/clear', { method: 'POST', body: JSON.stringify(body) }),
    createSeries: (body: CreatePlanningSeriesBody) =>
      request<CreatePlanningSeriesResponseBody>('/admin/planning/series', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    stopSeries: (seriesId: string) =>
      request<void>(`/admin/planning/series/${seriesId}/stop`, { method: 'POST' }),
  },
  // `today`: klantvraag 11/9/2026 — de telefoon geeft zijn eigen lokale
  // kalenderdag mee i.p.v. te vertrouwen op de systeemklok van de server,
  // die rond middernacht een andere dag kan aanwijzen (zie
  // useTodayPlannedProject.ts/EmployeeProjectsPage.tsx's `todayIsoLocal()`).
  mine: (days?: number, today?: string) => {
    const params = new URLSearchParams();
    if (days) params.set('days', String(days));
    if (today) params.set('today', today);
    const qs = params.toString();
    return request<ListMyPlanningResponseBody>(`/planning/mine${qs ? `?${qs}` : ''}`, { method: 'GET' });
  },
};
