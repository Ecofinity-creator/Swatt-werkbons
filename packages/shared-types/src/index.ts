/**
 * Types die gedeeld worden tussen apps/api en apps/web.
 * Bron van waarheid voor de rol-enum en de vorm van de "ingelogde gebruiker"-payload
 * die de backend teruggeeft aan de frontend (GET /auth/me).
 *
 * Let op: dit zijn *transport*-types (wat over de API-grens gaat), niet de volledige
 * Prisma-modellen. De Prisma-modellen (zie apps/api/prisma/schema.prisma) zijn de bron
 * van waarheid voor de database-vorm; deze types zijn er bewust een klein, expliciet
 * afgeleid subset van, zodat we nooit per ongeluk een password_hash o.i.d. lekken.
 */

export const USER_ROLES = ['EMPLOYEE', 'SUPERVISOR', 'ADMIN'] as const;

export type UserRole = (typeof USER_ROLES)[number];

/** Rolhiërarchie: index in deze array bepaalt "minstens zo veel rechten als". */
export const ROLE_HIERARCHY: readonly UserRole[] = ['EMPLOYEE', 'SUPERVISOR', 'ADMIN'];

export function roleAtLeast(role: UserRole, minimum: UserRole): boolean {
  return ROLE_HIERARCHY.indexOf(role) >= ROLE_HIERARCHY.indexOf(minimum);
}

/**
 * Werknemer vs. Onderaannemer op de medewerkerskaart (backlog-item 30/8, zie
 * claude/projectoverdracht-samenvatting_2.md sectie 3.3 en
 * Employee.employmentType in schema.prisma). Bepaalt welk soort document
 * deze persoon krijgt bij de maandelijkse uren-export — zie
 * HoursExportEmployeeSummary hieronder.
 */
export const EMPLOYMENT_TYPES = ['EMPLOYEE', 'SUBCONTRACTOR'] as const;

export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** Publieke, veilige weergave van de ingelogde gebruiker (nooit een password hash e.d.). */
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  employee: {
    id: string;
    displayName: string;
  } | null;
}

export interface LoginRequestBody {
  email: string;
  password: string;
  /** "Onthou mij" — bepaalt de sessieduur (30 vs. 7 dagen), zie session.service.ts. */
  rememberMe?: boolean;
}

export interface LoginResponseBody {
  user: AuthenticatedUser;
}

/** Body van POST /auth/forgot-password. Response is altijd 204, ongeacht of het e-mailadres bestaat (voorkomt account-enumeratie). */
export interface ForgotPasswordBody {
  email: string;
}

/** Body van POST /auth/reset-password — `token` komt uit de link in de uitnodigings-/reset-e-mail. */
export interface ResetPasswordBody {
  token: string;
  password: string;
}

export interface ApiErrorBody {
  error: {
    /** Machine-leesbare code, bv. "INVALID_CREDENTIALS" — voor i18n/UI-logica. */
    code: string;
    /** Mensentaal-boodschap, geschikt om rechtstreeks te tonen (zie sectie 27 van de brief). */
    message: string;
  };
}

/** Phase 2 — Teamleader OAuth. Zie apps/api/src/modules/teamleader/. */
export const TEAMLEADER_CONNECTION_STATUSES = ['DISCONNECTED', 'CONNECTED', 'ERROR'] as const;

export type TeamleaderConnectionStatus = (typeof TEAMLEADER_CONNECTION_STATUSES)[number];

/** Response van GET /teamleader/status — data-only (nooit tokens), datums als ISO-strings over de wire. */
export interface TeamleaderStatusResponseBody {
  status: TeamleaderConnectionStatus;
  connectedAt: string | null;
  tokenExpiresAt: string | null;
  lastError: string | null;
}

/**
 * Response van POST /teamleader/oauth/prepare-authorize — een kortlevend,
 * eenmalig bruikbaar token (zie de uitgebreide toelichting in
 * apps/api/src/modules/teamleader/teamleader.routes.ts bij
 * AUTHORIZE_HANDOFF_TTL_MS) dat de frontend meegeeft in de daaropvolgende
 * top-level navigatie naar /teamleader/oauth/authorize. Nodig omdat cross-site
 * cookiebescherming in moderne browsers (Firefox Total Cookie Protection e.d.)
 * de normale sessiecookie op dát exacte moment onbetrouwbaar maakt.
 */
export interface PrepareAuthorizeResponseBody {
  token: string;
}

/**
 * Phase 3 (slice) — gebruikersbeheer (admin) + projectcache/koppeling.
 * Zie apps/api/src/modules/users/ en apps/api/src/modules/projects/.
 *
 * BELANGRIJK — bewust geen PATCH/DELETE-routes: deze app vermijdt CORS-preflights
 * structureel (zie apps/api/src/app.ts / apps/web/src/api/client.ts, Render's edge
 * geeft op een preflight een niet-JSON 404 vóór onze eigen backend). Alle
 * schrijfacties hieronder lopen daarom via POST, ook wat conceptueel een
 * update/delete is (bv. `.../update`, `.../remove`) — net als het bestaande
 * `/teamleader/oauth/disconnect`-patroon.
 */

/** Publieke weergave van een door een admin beheerde gebruiker (nooit een password hash). */
export interface AdminUserSummary {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  employee: {
    id: string;
    displayName: string;
    phone: string | null;
    /** @deprecated Klantvraag 10/9/2026 — de VERKOOPPRIJS staat sinds deze wijziging op het project (ProjectSummary.hourlyRateCents), niet meer bij de medewerker. Zie Employee.defaultHourlyRateCents in schema.prisma. */
    defaultHourlyRateCents: number | null;
    /** Fase 12-herziening: KOSTPRIJS — wat effectief uitbetaald wordt aan deze medewerker/onderaannemer (Phase 12, deel E), zie Employee.payrollRateCents. Los van defaultHourlyRateCents hierboven. */
    payrollRateCents: number | null;
    /** Werknemer vs. Onderaannemer, zie EmploymentType. */
    employmentType: EmploymentType;
  } | null;
  createdAt: string;
  /** Phase 9 — gekoppelde Teamleader-gebruiker (sectie 14), `null` = nog niet gekoppeld. */
  teamleaderUserId: string | null;
  /** `false` zolang deze gebruiker nog geen wachtwoord heeft ingesteld (uitnodiging nog niet opgepikt) — nooit de hash zelf blootstellen, enkel dit boolean. */
  hasSetPassword: boolean;
}

export interface ListUsersResponseBody {
  users: AdminUserSummary[];
}

export interface CreateUserBody {
  email: string;
  displayName: string;
  role: UserRole;
  phone?: string;
}

/** `inviteEmailSent` is false wanneer het account wél is aangemaakt maar de uitnodigingsmail niet kon worden verstuurd (zie business rule 9 — externe-dienst-storing mag nooit lokale data laten verloren gaan). */
export interface CreateUserResponseBody {
  user: AdminUserSummary;
  inviteEmailSent: boolean;
  /** Technische foutmelding (van Resend of "niet geconfigureerd") wanneer `inviteEmailSent` false is — anders `null`. Enkel zichtbaar voor de admin die de gebruiker aanmaakt. */
  inviteEmailError: string | null;
}

/** Response van POST /admin/users/:id/resend-invite. */
export interface ResendInviteResponseBody {
  inviteEmailSent: boolean;
  /** Technische foutmelding wanneer `inviteEmailSent` false is — anders `null`. */
  inviteEmailError: string | null;
}

/** Body van POST /admin/users/:id/update — alle velden optioneel (partial update). */
export interface UpdateUserBody {
  role?: UserRole;
  isActive?: boolean;
  displayName?: string;
  phone?: string | null;
  /** Facturatie: standaard uurtarief van deze medewerker (in eurocent) — VERKOOPPRIJS, `null` wist het weer. */
  defaultHourlyRateCents?: number | null;
  /** Fase 12-herziening: KOSTPRIJS (uitbetaling), `null` wist het weer. Los van defaultHourlyRateCents hierboven. */
  payrollRateCents?: number | null;
  /** Werknemer vs. Onderaannemer, zie EmploymentType. */
  employmentType?: EmploymentType;
}

export interface UpdateUserResponseBody {
  user: AdminUserSummary;
}

/** Publieke weergave van een uit Teamleader gesynchroniseerd project. */
export interface ProjectSummary {
  id: string;
  teamleaderId: string;
  /** Fase 39 — uit welke Teamleader-projectenmodule dit project komt (V1 = LEGACY → milestones, V2 = PROJECTS_V2 → projecttaak). */
  teamleaderModule: 'LEGACY' | 'PROJECTS_V2';
  projectNumber: string | null;
  name: string;
  description: string | null;
  address: string | null;
  status: string | null;
  customerName: string;
  isArchivedInTl: boolean;
  /** Phase 12, deel C — false = enkel nacalculatie (sync naar Teamleader blijft lopen, verschijnt nooit in het Facturatie-overzicht). */
  invoicingEnabled: boolean;
  /** Phase 12, deel A (sectie 1) — "Overuren boven 8u/dag" (DAILY) of "Overuren boven [x]u/week" (WEEKLY). */
  overtimeThresholdType: 'DAILY' | 'WEEKLY';
  overtimeWeeklyThresholdHours: number | null;
  /** Fase 12-herziening: toeslagregeling zit uniform op Project — geldt voor iedereen die er werkt (geen aparte keuze meer per medewerker/koppeling). */
  overtimeApplies: boolean;
  premiumType: 'NONE' | 'SHIFT_WORK' | 'NIGHT_WORK';
  overtimeRatePercent: number;
  shiftWorkRatePercent: number;
  nightWorkRatePercent: number;
  /** Phase 12, deel B (sectie 2) — "Ondertekening per werkbon" (default) of "Ondertekening per week". */
  signingMode: 'PER_WORK_ORDER' | 'WEEKLY';
  /** Phase 12, deel D (sectie 5) — rijafstand ÉÉN richting in meter tussen het Swatt-adres en dit project, `null` zolang nog niet berekend. */
  kmDistanceOneWayMeters: number | null;
  /**
   * Klantvraag 10/9/2026 — verplaatsingsvergoeding per project: vaste prijs
   * voor de eerste `kmFlatFeeThresholdKm` (heen-en-terug), daarboven
   * `kmRateAboveCentsPerKm` per extra km. `kmFlatFeeCents` = `null` betekent
   * km-vergoeding niet actief voor dit project (vervangt het vroegere,
   * bedrijfsbrede CompanySettings.kmRateCents — @deprecated).
   */
  kmFlatFeeThresholdKm: number;
  kmFlatFeeCents: number | null;
  kmRateAboveCentsPerKm: number;
  /**
   * Klantvraag 10/9/2026 — verkoopprijs per uur, verhuisd van de medewerker
   * naar het project (zie Project.hourlyRateCents; vervangt het
   * @deprecated Employee.defaultHourlyRateCents als bron voor de
   * Teamleader-conceptfactuur). `null` zolang nog niet ingesteld — ontbreekt
   * dit nog voor een project op een factuurbatch, dan kan een admin het
   * eenmalig invullen bij het aanmaken van de factuur (zie
   * InvoiceBatchProjectRateSummary).
   */
  hourlyRateCents: number | null;
  /**
   * Klantvraag 20/9/2026 — "plaats van tewerkstelling" op de hoofding van
   * elke week op de Teamleader-conceptfactuur (zie sectionTitle() in
   * teamleader-invoice.service.ts). Instelbaar door een SUPERVISOR. `null` =
   * nog niet expliciet ingesteld — de factuur gebruikt dan `address`
   * hierboven (het gesynchroniseerde klantadres) als default.
   */
  workLocationAddress: string | null;
}

export interface ListProjectsResponseBody {
  projects: ProjectSummary[];
}

/** Body/response van POST /admin/projects/:id/invoicing-enabled (Phase 12, deel C — ADMIN-only). */
export interface UpdateProjectInvoicingEnabledBody {
  invoicingEnabled: boolean;
}

export interface UpdateProjectInvoicingEnabledResponseBody {
  invoicingEnabled: boolean;
}

/**
 * Body/response van POST /admin/projects/:id/overtime-settings (Fase
 * 12-herziening — ADMIN-only). Bevat sinds de herziening de VOLLEDIGE
 * toeslagregeling van het project (drempel + of overuren/ploegenwerk/
 * nachtwerk van toepassing is + de percentages), niet meer enkel de drempel.
 */
export interface UpdateProjectOvertimeSettingsBody {
  overtimeThresholdType: 'DAILY' | 'WEEKLY';
  /** Verplicht wanneer overtimeThresholdType='WEEKLY', genegeerd bij 'DAILY'. */
  overtimeWeeklyThresholdHours?: number | null;
  overtimeApplies: boolean;
  premiumType: 'NONE' | 'SHIFT_WORK' | 'NIGHT_WORK';
  overtimeRatePercent: number;
  shiftWorkRatePercent: number;
  nightWorkRatePercent: number;
}

export interface UpdateProjectOvertimeSettingsResponseBody {
  overtimeThresholdType: 'DAILY' | 'WEEKLY';
  overtimeWeeklyThresholdHours: number | null;
  overtimeApplies: boolean;
  premiumType: 'NONE' | 'SHIFT_WORK' | 'NIGHT_WORK';
  overtimeRatePercent: number;
  shiftWorkRatePercent: number;
  nightWorkRatePercent: number;
}

/** Body/response van POST /admin/projects/:id/signing-mode (Phase 12, deel B — ADMIN-only). */
export interface UpdateProjectSigningModeBody {
  signingMode: 'PER_WORK_ORDER' | 'WEEKLY';
}

export interface UpdateProjectSigningModeResponseBody {
  signingMode: 'PER_WORK_ORDER' | 'WEEKLY';
}

/**
 * Body/response van POST /admin/projects/:id/km-settings (klantvraag
 * 10/9/2026 — ADMIN-only, financiële impact). `kmFlatFeeCents: null` schakelt
 * de km-vergoeding voor dit project uit.
 */
export interface UpdateProjectKmSettingsBody {
  kmFlatFeeThresholdKm: number;
  kmFlatFeeCents: number | null;
  kmRateAboveCentsPerKm: number;
}

export interface UpdateProjectKmSettingsResponseBody {
  kmFlatFeeThresholdKm: number;
  kmFlatFeeCents: number | null;
  kmRateAboveCentsPerKm: number;
}

/** Body/response van POST /admin/projects/:id/hourly-rate (klantvraag 10/9/2026 — ADMIN-only). `hourlyRateCents: null` wist het tarief weer. */
export interface UpdateProjectHourlyRateBody {
  hourlyRateCents: number | null;
}

export interface UpdateProjectHourlyRateResponseBody {
  hourlyRateCents: number | null;
}

/**
 * Body/response van POST /admin/projects/:id/work-location (klantvraag
 * 20/9/2026 — SUPERVISOR, geen financiële impact). `workLocationAddress:
 * null` wist de override weer (dan valt de factuurhoofding terug op het
 * klantadres, ProjectSummary.address).
 */
export interface UpdateProjectWorkLocationBody {
  workLocationAddress: string | null;
}

export interface UpdateProjectWorkLocationResponseBody {
  workLocationAddress: string | null;
}

/** Response van GET /work-orders/pending-week?projectId=... (Phase 12, deel B) — enkel relevant op een project met signingMode='WEEKLY'. */
/** Op vraag (2/9/2026): "alle tijden tonen zodat de ondertekenaar ziet wat hij goedkeurt" — één rij per tijdregistratie, over ALLE openstaande werkbonnen van de week heen (niet enkel die van de medewerker die de onderteken-actie start, zie WeeklyApprovalService.listPendingForEmployee()). */
export interface PendingWeekEntrySummary {
  workOrderId: string;
  workOrderNumber: string;
  employeeDisplayName: string;
  startedAt: string;
  endedAt: string;
  pausedSeconds: number;
}

export interface PendingWeekResponseBody {
  weekStartDate: string;
  weekEndDate: string;
  /** Werkbonnen van DEZE medewerker die deze week nog wachten op weekondertekening. */
  workOrderIds: string[];
  /** Detail van ALLE openstaande werkbonnen/tijdregistraties van de week op dit project — voor het overzicht vóór ondertekenen. */
  entries: PendingWeekEntrySummary[];
  /**
   * Op vraag (4/9/2026): "bij het ondertekenen wordt de verplaatsing niet
   * getoond aan de klant" — km-vergoeding PER werkbon (elke werkbon bevriest
   * bij ondertekenen zijn eigen bedrag, zie WorkOrder.kmAmountCents); `null`
   * wanneer niet van toepassing. Vermenigvuldig met pendingWorkOrderCount
   * voor het totaal dat deze ene handtekening zal bevestigen.
   */
  kmAmountCentsPerWorkOrder: number | null;
  /** Aantal openstaande werkbonnen deze week op dit project (over alle medewerkers heen) — zie de toelichting bij kmAmountCentsPerWorkOrder. */
  pendingWorkOrderCount: number;
  /** Fase 39 — alle weken (volgens gewerkte datum) met openstaande werkbonnen op dit project, oudste eerst. */
  availableWeeks: PendingWeekOptionSummary[];
}

export interface PendingWeekOptionSummary {
  weekStartDate: string;
  weekEndDate: string;
  workOrderCount: number;
}

/** Body van POST /weekly-approvals/:projectId/sign — zelfde velden als het bestaande /work-orders/:id/sign, nu voor de hele lopende week. */
export interface SignWeekBody {
  signerName: string;
  signerFunction?: string;
  confirmed: true;
  signatureDataBase64: string;
  mimeType: 'image/png';
  /** Klantvraag 10/9/2026 — zie de toelichting bij SignWorkOrderBody.kmDistanceOneWayMetersOverrideKm hieronder, hier toegepast op de hele week-batch. */
  kmDistanceOneWayMetersOverrideKm?: number | null;
  /** Fase 39 — "YYYY-MM-DD" van de maandag van de te tekenen week; weglaten = oudste openstaande week. */
  weekStartDate?: string;
  /** Fase 39 — werkbonnen die de klant (nog) niet goedkeurt; die blijven openstaan. */
  excludedWorkOrderIds?: string[];
}

export interface WeeklyApprovalSummary {
  id: string;
  projectId: string;
  weekStartDate: string;
  weekEndDate: string;
  status: 'OPEN' | 'SIGNED' | 'REOPENED';
  signerName: string | null;
  signerFunction: string | null;
  confirmedAt: string | null;
  workOrderIds: string[];
}

export interface SignWeekResponseBody {
  weeklyApproval: WeeklyApprovalSummary;
}

/** Response van GET /admin/employees/:employeeId/project-assignments. */
export interface ListProjectAssignmentsResponseBody {
  projectIds: string[];
}

/** Body van POST .../project-assignments en .../project-assignments/remove. */
export interface ProjectAssignmentBody {
  projectId: string;
}

export const TEAMLEADER_PROJECTS_MODULES = ['LEGACY', 'PROJECTS_V2'] as const;
export type TeamleaderProjectsModule = (typeof TEAMLEADER_PROJECTS_MODULES)[number];

/** Response van POST /admin/teamleader/sync/projects. */
export interface ProjectSyncResponseBody {
  module: TeamleaderProjectsModule;
  syncedCount: number;
  skippedWithoutCustomerCount: number;
  archivedCount: number;
}

/**
 * Phase 4 — timer ("START WERK"). Zie apps/api/src/modules/time-entries/.
 *
 * RUNNING → PAUSED (herhaaldelijk mogelijk) → RUNNING, en uiteindelijk
 * RUNNING/PAUSED → STOPPED (eindstatus). Business rule 1 (sectie 24): een
 * werknemer heeft nooit meer dan één RUNNING/PAUSED-registratie tegelijk.
 */
export const TIME_ENTRY_STATUSES = ['RUNNING', 'PAUSED', 'STOPPED'] as const;
export type TimeEntryStatus = (typeof TIME_ENTRY_STATUSES)[number];

/**
 * Publieke weergave van een tijdsregistratie. Bevat bewust enkel de ruwe
 * tijdstippen (`startedAt`/`pausedSeconds`/`currentPauseStartedAt`), geen
 * kant-en-klare "verstreken tijd" — die is tijdsafhankelijk en zou meteen
 * verouderd zijn. De frontend berekent en toont de live tellende tijd zelf
 * (zie ProjectTimerPage.tsx), op basis van deze velden + het huidige moment.
 */
/** Op vraag (4/9/2026) — zie TimeEntry.activityType in schema.prisma. */
export type TimeEntryActivityType = 'PROJECT_WORK' | 'TRAVEL' | 'INTERNAL' | 'TRAINING' | 'OTHER';

/** Body van POST /time-entries/start-general — zie TimeEntryService.startGeneral(). */
export interface StartGeneralTimeEntryBody {
  activityType: Exclude<TimeEntryActivityType, 'PROJECT_WORK'>;
  description?: string;
}

/** Response van GET /time-entries/mine-general — zie TimeEntryService.listGeneralForEmployee(). */
export interface ListGeneralTimeEntriesResponseBody {
  timeEntries: TimeEntrySummary[];
}

export interface TimeEntrySummary {
  id: string;
  /** `null` bij een niet-projectgebonden registratie (activityType != PROJECT_WORK) — zie TimeEntryService.startGeneral(). */
  projectId: string | null;
  projectName: string | null;
  customerName: string | null;
  activityType: TimeEntryActivityType;
  status: TimeEntryStatus;
  startedAt: string;
  endedAt: string | null;
  /** Som van alle afgeronde pauze-intervallen, in seconden. */
  pausedSeconds: number;
  /** Enkel gezet wanneer status = PAUSED — start van de huidige, nog lopende pauze. */
  currentPauseStartedAt: string | null;
  description: string | null;
  /** Sectie 6: true wanneer aangemaakt via POST /time-entries/manual (vaste start-/eindtijd) i.p.v. de START/PAUZE/STOP-timerflow. Zuiver informatief. */
  isManual: boolean;
}

/** Response van GET /time-entries/active — null wanneer de werknemer geen actieve (RUNNING/PAUSED) registratie heeft. */
export interface ActiveTimeEntryResponseBody {
  timeEntry: TimeEntrySummary | null;
}

/** Response van POST /time-entries/start, .../pause, .../resume en .../stop. */
export interface TimeEntryResponseBody {
  timeEntry: TimeEntrySummary;
}

export interface StartTimeEntryBody {
  projectId: string;
}

/** Body van POST /time-entries/:id/stop — `description` is optioneel. */
export interface StopTimeEntryBody {
  description?: string;
}

/**
 * Body van POST /time-entries/manual (sectie 6: "manueel tijd toevoegen
 * indien toegestaan"). `startedAt`/`endedAt` zijn volledige ISO-tijdstippen
 * (UTC) — de frontend zet een lokale datum + start-/einduur zelf om vóór
 * verzending. `pausedMinutes` is optioneel (standaard 0).
 */
export interface CreateManualTimeEntryBody {
  projectId: string;
  startedAt: string;
  endedAt: string;
  pausedMinutes?: number;
  description?: string;
  /**
   * Idempotentiesleutel (offline-modus, 11/9/2026) — client-gegenereerd
   * (UUID), meegestuurd bij elke retry vanuit de offline-wachtrij zodat een
   * herhaalde POST geen dubbele tijdregistratie aanmaakt. Zie
   * TimeEntryService.createManual() in apps/api.
   */
  clientRequestId?: string;
}

/**
 * Phase 5 — werkbonnen (basis). Zie apps/api/src/modules/work-orders/.
 * Statusnamen matchen het overzicht uit sectie 20 van de projectbrief; deze
 * ronde gebruikt enkel DRAFT.
 */
export const WORK_ORDER_STATUSES = [
  'DRAFT',
  'READY_FOR_SIGNATURE',
  'SIGNED',
  'SYNC_PENDING',
  'SYNC_FAILED',
  'READY_FOR_INVOICING',
  'INVOICED',
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

/** Eén tijdsregistratie zoals opgenomen in een werkbon (sectie 8 — meerdere werknemers per werf). */
export interface WorkOrderTimeEntrySummary {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  startedAt: string;
  endedAt: string | null;
  pausedSeconds: number;
}

/**
 * Phase 6 — foto's op een werkbon (sectie 9). Matcht de voorbeeldcategorieën
 * uit sectie 9 letterlijk; categorie is optioneel (`null`).
 */
export const WORK_ORDER_PHOTO_CATEGORIES = [
  'SITUATIE_VOOR',
  'UITVOERING',
  'SITUATIE_NA',
  'SERIENUMMER',
  'TECHNISCHE_INSTALLATIE',
  'PROBLEEM_SCHADE',
  'OVERIGE',
] as const;
export type WorkOrderPhotoCategory = (typeof WORK_ORDER_PHOTO_CATEGORIES)[number];

/** Mensentaal-labels voor de categorie-kiezer in de UI. */
export const WORK_ORDER_PHOTO_CATEGORY_LABELS: Record<WorkOrderPhotoCategory, string> = {
  SITUATIE_VOOR: 'Situatie voor werken',
  UITVOERING: 'Uitvoering',
  SITUATIE_NA: 'Situatie na werken',
  SERIENUMMER: 'Serienummer',
  TECHNISCHE_INSTALLATIE: 'Technische installatie',
  PROBLEEM_SCHADE: 'Probleem/schade',
  OVERIGE: 'Overige',
};

/**
 * Publieke weergave van één foto. Bevat de foto-bytes rechtstreeks als
 * data-URLs (i.p.v. een aparte GET-route per foto) — bewuste keuze voor
 * architecturale eenvoud, aanvaardbaar omdat dit enkel opgehaald wordt bij
 * het bekijken van één specifieke werkbon, nooit in een lijstweergave.
 */
export interface WorkOrderPhotoSummary {
  id: string;
  category: WorkOrderPhotoCategory | null;
  description: string | null;
  /** ~1600px, JPEG kwaliteit 0.8 — client-side gecomprimeerd vóór upload (zie apps/web/src/lib/image.ts). */
  optimizedDataUrl: string;
  /** ~320px, JPEG kwaliteit 0.7. */
  thumbnailDataUrl: string;
  uploadedByEmployeeDisplayName: string;
  createdAt: string;
}

/** Body van POST /work-orders/:id/photos — foto's als base64 in de gewone JSON-body (zie work-order.schemas.ts). */
export interface AddWorkOrderPhotoBody {
  category?: WorkOrderPhotoCategory | null;
  description?: string;
  optimizedMimeType: 'image/jpeg';
  optimizedDataBase64: string;
  thumbnailMimeType: 'image/jpeg';
  thumbnailDataBase64: string;
}

/**
 * Phase 7 — digitale handtekening van de klant (sectie 10). Ten hoogste één
 * per werkbon; zodra aanwezig is de werkbon SIGNED en dus immutable
 * (business rule 3).
 */
export interface WorkOrderSignatureSummary {
  signerName: string;
  signerFunction: string | null;
  signedAt: string;
  /** PNG van het handtekening-canvas, als data-URL. */
  imageDataUrl: string;
}

/** Body van POST /work-orders/:id/sign. */
export interface SignWorkOrderBody {
  signerName: string;
  signerFunction?: string;
  /** Sectie 10: "Ik bevestig dat bovenstaande werkzaamheden werden uitgevoerd." — verplicht `true`. */
  confirmed: true;
  mimeType: 'image/png';
  signatureDataBase64: string;
  /**
   * Klantvraag 10/9/2026: "verplaatsing manueel kunnen ingeven, want sommige
   * medewerkers vertrekken van thuis." Rijafstand ÉÉN richting, in km — de
   * medewerker ziet standaard de automatisch berekende afstand vooringevuld
   * (WorkOrderSummary.kmDistanceOneWayMeters), maar mag die overschrijven.
   * `null`/afwezig = geen correctie, gebruik de projectberekening.
   */
  kmDistanceOneWayMetersOverrideKm?: number | null;
}

/**
 * Phase 8 — PDF-generatie (secties 12/13/31). Bewust losgekoppeld van de
 * Teamleader-upload-statussen (die horen bij Phase 9).
 */
export const WORK_ORDER_PDF_STATUSES = ['PDF_PENDING', 'PDF_GENERATING', 'PDF_READY', 'PDF_FAILED'] as const;
export type WorkOrderPdfStatus = (typeof WORK_ORDER_PDF_STATUSES)[number];

/** Mensentaal-labels voor de PDF-statusbadge in de UI. */
export const WORK_ORDER_PDF_STATUS_LABELS: Record<WorkOrderPdfStatus, string> = {
  PDF_PENDING: 'PDF nog niet aangevraagd',
  PDF_GENERATING: 'PDF wordt gegenereerd...',
  PDF_READY: 'PDF beschikbaar',
  PDF_FAILED: 'PDF genereren mislukt',
};

/**
 * Phase 9 — Teamleader-sync (secties 13-15/31). Bewust losgekoppeld van
 * pdfStatus (Phase 8) — zie het uitgebreide commentaar bij
 * WorkOrderTeamleaderUploadStatus in schema.prisma over waarom er géén
 * gedocumenteerde manier bestaat om dit rechtstreeks aan een `nextgenProject`
 * (Projects V2) te koppelen; Swatt/Ecofinity's account gebruikt de legacy-module.
 */
export const WORK_ORDER_TEAMLEADER_UPLOAD_STATUSES = [
  'TEAMLEADER_UPLOAD_PENDING',
  'TEAMLEADER_UPLOADED',
  'TEAMLEADER_UPLOAD_FAILED',
] as const;
export type WorkOrderTeamleaderUploadStatus = (typeof WORK_ORDER_TEAMLEADER_UPLOAD_STATUSES)[number];

export const WORK_ORDER_TEAMLEADER_UPLOAD_STATUS_LABELS: Record<WorkOrderTeamleaderUploadStatus, string> = {
  TEAMLEADER_UPLOAD_PENDING: 'Nog niet naar Teamleader geüpload',
  TEAMLEADER_UPLOADED: 'Geüpload naar Teamleader',
  TEAMLEADER_UPLOAD_FAILED: 'Uploaden naar Teamleader mislukt',
};

/** Phase 9 — sync-status per tijdsregistratie (sectie 14). */
export const TIME_ENTRY_SYNC_STATUSES = ['NOT_SYNCED', 'PENDING', 'SYNCED', 'FAILED'] as const;
export type TimeEntrySyncStatus = (typeof TIME_ENTRY_SYNC_STATUSES)[number];

/**
 * Samengestelde weergave van de tijdregistratie-sync over de hele werkbon
 * (i.p.v. een aparte status per tijdregistratie in de UI) — berekend in de
 * backend (zie work-order.service.ts, `deriveTimeTrackingSyncStatus`):
 * SYNCED enkel als élke gekoppelde tijdregistratie SYNCED is, FAILED als er
 * minstens één FAILED is (ongeacht de rest), anders PENDING/NOT_SYNCED naar
 * de "minst gevorderde" toestand.
 */
export const WORK_ORDER_TIME_TRACKING_SYNC_STATUS_LABELS: Record<TimeEntrySyncStatus, string> = {
  NOT_SYNCED: 'Uren nog niet gesynchroniseerd',
  PENDING: 'Uren worden gesynchroniseerd...',
  SYNCED: 'Uren gesynchroniseerd',
  FAILED: 'Synchroniseren van uren mislukt',
};

export interface WorkOrderSummary {
  id: string;
  workOrderNumber: string;
  projectId: string;
  projectName: string;
  /** Phase 12, deel B (sectie 2) — bepaalt of de werknemersflow "Werkbon tekenen" of "Week aftekenen" toont. */
  projectSigningMode: 'PER_WORK_ORDER' | 'WEEKLY';
  customerName: string;
  status: WorkOrderStatus;
  description: string | null;
  /**
   * Op vraag (4/9/2026): "bij het ondertekenen wordt de verplaatsing niet
   * getoond aan de klant" — vóór ondertekening is dit een LEVENDE preview
   * (herberekend op basis van Project.kmDistanceOneWayMeters + de
   * per-project prijsinstellingen, klantvraag 10/9/2026), na ondertekening
   * het effectief bevroren bedrag (WorkOrder.kmAmountCents) — beide via
   * dezelfde formule (computeKmAmountCents()), dus geen waargenomen "sprong"
   * voor de klant. `null` wanneer er geen km-vergoeding van toepassing is.
   */
  kmAmountCents: number | null;
  /**
   * Klantvraag 10/9/2026 — de effectieve rijafstand (één richting, meter)
   * achter kmAmountCents hierboven: vóór ondertekenen de levende, automatisch
   * berekende projectafstand (vooringevuld en overschrijfbaar op het
   * ondertekenscherm, zie SignWorkOrderBody.kmDistanceOneWayMetersOverrideKm),
   * ná ondertekenen de bevroren effectieve afstand. `null` zolang nog niet
   * gekend.
   */
  kmDistanceOneWayMeters: number | null;
  /**
   * Op vraag (7/9/2026, diagnose): de ruwe invoerwaarden voor de km-
   * berekening hierboven, apart blootgesteld zodat een Admin/Supervisor op
   * het scherm zelf kan zien WAAROM kmAmountCents eventueel `null` is
   * (geen afstand gekend? geen vaste prijs ingesteld?) zonder in de Render-
   * logs te moeten zoeken. Enkel getoond op het ondertekenscherm wanneer
   * kmAmountCents zelf leeg is — zie WorkOrderReviewPage.tsx.
   */
  kmDebug: {
    projectTeamleaderId: string;
    customerName: string;
    projectKmDistanceOneWayMeters: number | null;
    projectKmFlatFeeThresholdKm: number;
    projectKmFlatFeeCents: number | null;
    projectKmRateAboveCentsPerKm: number;
    /**
     * Klantvraag 15-16/9/2026 (2e ronde van hetzelfde km-diagnose-traject):
     * het adres dat effectief lokaal opgeslagen staat voor dit project (komt
     * van de gekoppelde Teamleader-klant, zie ProjectSyncService), zodat
     * meteen zichtbaar is of de sync het adres al heeft overgenomen —
     * zonder dit moest telkens apart nagevraagd worden of "afstand =
     * onbekend" kwam door een ontbrekend adres dan wel een mislukte
     * geocoding-aanroep. `null` = nog geen adres bekend voor dit project.
     */
    projectAddress: string | null;
    /**
     * Klantvraag 15-16/9/2026: de foutmelding van de laatste on-demand
     * geocoding-poging bij het openen van deze werkbon (zie work-order.routes.ts),
     * indien die poging mislukte — normaal enkel in de Render-logs zichtbaar,
     * nu ook hier zodat een HERE/OpenRouteService-fout (ongeldige key,
     * quota, onvindbaar adres, ...) meteen op het scherm te zien is.
     * `null` = geen poging nodig geweest, of de laatste poging (indien van
     * toepassing) slaagde.
     */
    distanceComputeError: string | null;
  };
  createdByEmployeeDisplayName: string;
  createdAt: string;
  timeEntries: WorkOrderTimeEntrySummary[];
  photos: WorkOrderPhotoSummary[];
  signature: WorkOrderSignatureSummary | null;
  pdfStatus: WorkOrderPdfStatus;
  pdfFileName: string | null;
  pdfGeneratedAt: string | null;
  /** Mensentaal-boodschap (sectie 27) — enkel gezet wanneer pdfStatus === 'PDF_FAILED'. */
  pdfError: string | null;
  /** Phase 9 — zie WORK_ORDER_TIME_TRACKING_SYNC_STATUS_LABELS hierboven. */
  timeTrackingSyncStatus: TimeEntrySyncStatus;
  /** Mensentaal-boodschap van de laatst mislukte tijdregistratie-sync, indien van toepassing. */
  timeTrackingSyncError: string | null;
  teamleaderUploadStatus: WorkOrderTeamleaderUploadStatus;
  teamleaderUploadedAt: string | null;
  teamleaderUploadError: string | null;
}

/** Body van POST /work-orders. */
export interface CreateWorkOrderBody {
  projectId: string;
  timeEntryIds: string[];
  description?: string;
}

/** Response van POST /work-orders, GET /work-orders/:id, .../photos, .../photos/:photoId/remove en .../sign. */
export interface WorkOrderResponseBody {
  workOrder: WorkOrderSummary;
}

// ============================================================
// Phase 9 — Teamleader-sync. Zie apps/api/src/modules/sync/,
// apps/api/src/modules/teamleader/{milestone,time-tracking,file}-sync.service.ts.
// ============================================================

/** Publieke weergave van een uit Teamleader gesynchroniseerde (legacy) milestone. */
export interface MilestoneSummary {
  id: string;
  teamleaderId: string;
  name: string;
  status: string;
  dueOn: string | null;
  isArchivedInTl: boolean;
}

/** Response van POST /admin/projects/:id/milestones/sync. */
export interface MilestoneSyncResponseBody {
  milestones: MilestoneSummary[];
  /** De op dit moment ingestelde "werkbon-uren"-milestone voor dit project, indien gekozen (zie project.timeTrackingMilestoneId). */
  selectedMilestoneId: string | null;
}

/** Body van POST /admin/projects/:id/milestones/select. */
export interface SelectProjectMilestoneBody {
  /** `null` = koppeling opheffen (project valt terug op automatische aanmaak bij de volgende sync). */
  milestoneId: string | null;
}

export interface SelectProjectMilestoneResponseBody {
  selectedMilestoneId: string | null;
}

/** Fase 39 — één taak van een Projects V2-project (live opgehaald, geen lokale cache). */
export interface ProjectTaskSummary {
  teamleaderId: string;
  title: string;
  status: string;
}

/** Response van POST /admin/projects/:id/tasks/sync. */
export interface ProjectTasksResponseBody {
  tasks: ProjectTaskSummary[];
  /** De taak die nu de werkbon-uren ontvangt; `null` = nog niets gekozen (de sync zoekt of maakt dan "Werkbon-uren (Uurivo)"). */
  selectedTaskTeamleaderId: string | null;
  selectedTaskTitle: string | null;
}

/** Body van POST /admin/projects/:id/tasks/select. */
export interface SelectProjectTaskBody {
  teamleaderTaskId: string | null;
}

export interface SelectProjectTaskResponseBody {
  selectedTaskTeamleaderId: string | null;
  selectedTaskTitle: string | null;
}

/**
 * Fase 39 — GET/POST /admin/teamleader/projects-module. `override` = keuze
 * van de admin (`null` = automatisch detecteren); `active` = de module die de
 * app op dit moment effectief gebruikt (`null` = nog niet bepaald).
 */
export interface TeamleaderProjectsModuleResponseBody {
  override: TeamleaderProjectsModule | null;
  active: TeamleaderProjectsModule | null;
}

export interface UpdateTeamleaderProjectsModuleBody {
  override: TeamleaderProjectsModule | null;
}

/** Eén Teamleader-gebruiker zoals live opgehaald via `users.list` (GET /admin/teamleader/users) — geen lokale cache/tabel, zie teamleader-user.service.ts. */
export interface TeamleaderUserOption {
  id: string;
  /** Voor- en achternaam samengevoegd, of het e-mailadres wanneer Teamleader geen naam teruggeeft. */
  displayName: string;
}

export interface ListTeamleaderUsersResponseBody {
  users: TeamleaderUserOption[];
}

/** Body van POST /admin/users/:id/update — uitgebreid met de Phase 9-koppeling (los van UpdateUserBody hierboven, dezelfde route accepteert beide). */
export interface LinkTeamleaderUserBody {
  /** `null` = koppeling opheffen. */
  teamleaderUserId?: string | null;
}

/**
 * Body van POST /admin/teamleader/settings. Phase 10b breidde dit uit met de
 * vier vaste keuzes die `invoices.draft` verplicht vraagt (zie
 * TeamleaderConnection in schema.prisma / claude/phase10-facturatie-onderzoek.md).
 * De frontend stuurt bij elke save altijd het volledige object mee (zelfde
 * patroon als UpdateCompanySettingsBody) — geen losse PATCH-semantiek nodig.
 */
export interface UpdateTeamleaderSettingsBody {
  defaultMilestoneResponsibleTeamleaderUserId: string | null;
  invoiceDepartmentId: string | null;
  invoiceTaxRateId: string | null;
  invoicePaymentTermType: string | null;
  invoicePaymentTermDays: number | null;
}

export interface TeamleaderSettingsResponseBody {
  defaultMilestoneResponsibleTeamleaderUserId: string | null;
  invoiceDepartmentId: string | null;
  invoiceTaxRateId: string | null;
  invoicePaymentTermType: string | null;
  invoicePaymentTermDays: number | null;
}

/** Eén departement/vestiging — GET /admin/teamleader/invoice-options (departments.list). */
export interface TeamleaderInvoiceDepartmentOption {
  id: string;
  name: string;
}

/** Eén btw-tarief — enkel gevuld wanneer een departementId meegegeven werd (taxRates.list is filterbaar op department_id). */
export interface TeamleaderInvoiceTaxRateOption {
  id: string;
  /** Mensentaal-label, bv. "21% (Standaard btw-tarief)" — opgebouwd uit taxRates.list's `rate`+`description`. */
  label: string;
}

/** Eén betalingstermijn — `value` is `"<type>:<days>"`, gebouwd/ontleed door de frontend (zie TeamleaderSettingsPage.tsx). */
export interface TeamleaderInvoicePaymentTermOption {
  type: string;
  days: number;
  label: string;
  isDefault: boolean;
}

export interface TeamleaderInvoiceOptionsResponseBody {
  departments: TeamleaderInvoiceDepartmentOption[];
  taxRates: TeamleaderInvoiceTaxRateOption[];
  paymentTerms: TeamleaderInvoicePaymentTermOption[];
}

/** Body van POST /admin/customers/:id/hourly-rate (sectie 17/29-uitbreiding — zie Customer.hourlyRateCents in schema.prisma). */
export interface UpdateCustomerHourlyRateBody {
  /** In eurocent; `null` wist het tarief weer. */
  hourlyRateCents: number | null;
}

export interface UpdateCustomerHourlyRateResponseBody {
  customerId: string;
  hourlyRateCents: number | null;
}

/** Eén regel in het overzicht "Synchronisatiefouten" (sectie 4/13 — supervisor behandelt sync-fouten). */
export interface WorkOrderSyncIssueSummary {
  id: string;
  workOrderNumber: string;
  projectName: string;
  customerName: string;
  status: WorkOrderStatus;
  timeTrackingSyncStatus: TimeEntrySyncStatus;
  timeTrackingSyncError: string | null;
  teamleaderUploadStatus: WorkOrderTeamleaderUploadStatus;
  teamleaderUploadError: string | null;
  updatedAt: string;
}

/** Response van GET /admin/work-orders/sync-issues. */
export interface ListWorkOrderSyncIssuesResponseBody {
  workOrders: WorkOrderSyncIssueSummary[];
}

/**
 * Op vraag (3/9/2026): "auditlog-scherm, om bij een geschil te zien wie iets
 * wanneer gewijzigd heeft". Zie AuditLog in schema.prisma voor de volledige
 * toelichting bij het datamodel.
 */
export interface AuditLogEntrySummary {
  id: string;
  /** Naam van de medewerker (of anders het e-mailadres) die de actie uitvoerde — `null` bij een systeemactie (bv. de automatische herinnering). */
  actorDisplayName: string | null;
  /** Bv. "WORK_ORDER_SIGNED", "PAYROLL_BATCH_CREATED" — vrije, leesbare code. */
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/** Response van GET /admin/audit-log. */
export interface ListAuditLogResponseBody {
  entries: AuditLogEntrySummary[];
}

/**
 * Klantvraag 13/9/2026 — "een doorzoekbare auditlog-UI". Nederlandse labels
 * per actiecode, één plaats zodat AuditLogPage.tsx (scherm) en
 * audit-log-workbook.ts (Excel-export) niet uit de pas kunnen lopen.
 * Bewust geen enum op `AuditLog.action` zelf (zie schema.prisma) — een
 * onbekende/nieuwe actiecode valt hier gewoon terug op de rauwe code
 * (zie ACTION_LABELS-fallback in AuditLogPage.tsx), dus deze lijst mag
 * achterlopen zonder dat het scherm breekt.
 */
export const AUDIT_LOG_ACTION_LABELS: Record<string, string> = {
  TIME_ENTRY_CORRECTED: 'Tijd manueel gecorrigeerd',
  WORK_ORDER_SIGNED: 'Werkbon ondertekend',
  WORK_ORDER_SENT_TO_CUSTOMER: 'Werkbon-PDF naar klant gestuurd',
  WORK_ORDER_REMINDER_SENT: 'Herinnering verstuurd',
  WEEKLY_APPROVAL_SIGNED: 'Week ondertekend',
  WEEKLY_APPROVAL_REOPENED: 'Week heropend',
  PAYROLL_BATCH_CREATED: 'Personeelsuitbetaling aangemaakt',
  PAYROLL_BATCH_REMOVED: 'Personeelsuitbetaling verwijderd',
  INVOICE_BATCH_CREATED: 'Facturatiebatch aangemaakt',
  INVOICE_BATCH_REMOVED: 'Facturatiebatch verwijderd',
  INVOICE_BATCH_TEAMLEADER_DRAFT_CREATED: 'Conceptfactuur aangemaakt in Teamleader',
  HOURS_EXPORT_MARKED_EXPORTED: 'Uren als geëxporteerd gemarkeerd',
  USER_CREATED: 'Gebruiker aangemaakt',
  USER_DEACTIVATED: 'Gebruiker gedeactiveerd',
  USER_ACTIVATED: 'Gebruiker geactiveerd',
  USER_ROLE_CHANGED: 'Rol gewijzigd',
  USER_DELETED: 'Gebruiker verwijderd',
  /** Nieuw — het exporteren van de auditlog zelf is voor aanbestedingen/verzekeraars net zo relevant om te kunnen aantonen als de onderliggende acties. */
  AUDIT_LOG_EXPORTED: 'Auditlog geëxporteerd naar Excel',
  /** Klantportaal (sectie 30) — een klant heeft succesvol ingelogd via de magic-link. */
  CUSTOMER_PORTAL_LOGIN: 'Klant ingelogd op klantportaal',
};

/**
 * Op vraag (3/9/2026): "hoe kan de installateur naar de niet-getekende
 * werkbonnen van zijn klant gaan zonder een nieuwe aan te maken" — lichtgewicht
 * lijst-item, zie WorkOrderService.listDraftsForEmployeeOnProject().
 */
export interface WorkOrderDraftSummary {
  id: string;
  workOrderNumber: string;
  description: string | null;
  createdAt: string;
  totalSeconds: number;
}

/**
 * Sectie 20/Fase 11: "Werkbonnenoverzicht" (backoffice) en "Mijn werkbonnen"
 * (werknemer) — zie WorkOrderService.listForAdmin()/listForEmployee() voor
 * de volledige toelichting.
 */
export interface WorkOrderOverviewItemSummary {
  id: string;
  workOrderNumber: string;
  status: WorkOrderStatus;
  createdAt: string;
  /** Fase 39 — gewerkte datum: vroegste begin van de tijdregistraties (anders createdAt). Uren kunnen achteraf ingegeven worden. */
  workDate: string;
  projectId: string;
  projectName: string;
  projectNumber: string | null;
  customerName: string;
  createdByEmployeeDisplayName: string;
  /** Klantvraag 14/9/2026 — alle betrokken medewerkers (aanmaker eerst, dan uniek/alfabetisch de overige technici met een tijdregistratie op deze werkbon, zie sectie 8). */
  employeeDisplayNames: string[];
  totalSeconds: number;
  /** `null` zolang niet ondertekend (status DRAFT). */
  signedAt: string | null;
  teamleaderUploadStatus: WorkOrderTeamleaderUploadStatus;
}

/** Response van GET /work-orders/mine en GET /admin/work-orders. */
export interface ListWorkOrdersOverviewResponseBody {
  workOrders: WorkOrderOverviewItemSummary[];
}

/** Response van GET /work-orders/drafts?projectId=... */
export interface ListWorkOrderDraftsResponseBody {
  workOrders: WorkOrderDraftSummary[];
}

/**
 * Op vraag (3/9/2026): "PDF via een knop naar de klant sturen". Response van
 * POST /work-orders/:id/send-to-customer.
 */
export interface SendWorkOrderPdfResponseBody {
  sentAt: string;
  customerEmail: string;
}

/**
 * Response van POST /work-orders/:id/sync/retry — handmatige herstelactie
 * (sectie 13: "Administrator moet handmatig: Opnieuw synchroniseren kunnen
 * kiezen"), herbruikt dezelfde WorkOrderResponseBody-vorm als de rest van de
 * werkbon-routes zodat de UI na een retry gewoon de bijgewerkte werkbon toont.
 */
export type RetryWorkOrderSyncResponseBody = WorkOrderResponseBody;

/**
 * Bedrijfsgegevens voor de werkbon-PDF-header (secties 7/12 — "Configureerbaar
 * door administrator"), zie CompanySettingsService. `logoDataUrl` is `null`
 * zolang er geen logo geüpload is (de PDF valt dan terug op een gestileerd
 * "UURIVO"-tekstlogo, zie work-order-pdf-document.ts).
 */
/**
 * Publieke, niet-geauthenticeerde branding voor het loginscherm — enkel
 * bedrijfsnaam + logo, nooit gevoelige instellingen (zie
 * company-settings.routes.ts, /public/branding).
 */
export interface PublicBrandingResponseBody {
  companyName: string;
  logoDataUrl: string | null;
}

export interface CompanySettingsResponseBody {
  companyName: string;
  addressLine: string | null;
  vatNumber: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  workOrderLegalText: string;
  logoDataUrl: string | null;
  /** Licentiebeperking (betaalplan) — `null` = geen limiet. */
  maxEmployees: number | null;
  /** Phase 12, deel D (sectie 5) — tarief per km (eurocent). `null` = km-vergoeding niet actief. */
  kmRateCents: number | null;
}

/**
 * Body van POST /admin/company-settings. Het logo is optioneel als base64 in
 * dezelfde JSON-body (zelfde reden als foto's/handtekening — zie
 * AddWorkOrderPhotoBody hierboven): weglaten laat het bestaande logo
 * ongemoeid, `removeLogo: true` verwijdert het (enkel relevant zonder nieuw
 * logo erbij).
 */
export interface UpdateCompanySettingsBody {
  companyName: string;
  addressLine?: string | null;
  vatNumber?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  workOrderLegalText?: string;
  logoMimeType?: 'image/png' | 'image/jpeg';
  logoDataBase64?: string;
  removeLogo?: boolean;
  /** Licentiebeperking (betaalplan) — `null` wist de limiet weer. */
  maxEmployees?: number | null;
  /** Phase 12, deel D (sectie 5) — tarief per km in eurocent. `null` schakelt de km-vergoeding uit. */
  kmRateCents?: number | null;
}

// ============================================================
// Phase 10 — facturatie-overzicht (sectie 17/29). Zie
// claude/phase10-facturatie-onderzoek.md (project docs): het effectief
// aanmaken van een Teamleader-conceptfactuur (`invoices.draft`) is bewust
// GEEN onderdeel van deze ronde — dit is enkel de lokale "voorbereid voor
// facturatie"-groepering.
// ============================================================

/** Enkel DRAFT is deze ronde bereikbaar — de rest staat al klaar voor de latere Teamleader-uitbreiding, zie InvoiceBatchStatus in schema.prisma. */
export type InvoiceBatchStatus = 'DRAFT' | 'SUBMITTED_TO_TEAMLEADER' | 'INVOICED';

/** Eén werkbon die klaar is om in een facturatiebatch opgenomen te worden — GET /admin/invoice-batches/invoiceable-work-orders. */
export interface InvoiceableWorkOrderSummary {
  id: string;
  workOrderNumber: string;
  /** ISO-datum, of `null` als de werkbon (uitzonderlijk) nog geen handtekening heeft — kan niet voorkomen bij status READY_FOR_INVOICING, maar het veld blijft defensief nullable. */
  signedAt: string | null;
  invoiceableSeconds: number;
  /** `hourlyRateCents` erbij sinds Phase 10b — zie Customer.hourlyRateCents. */
  customer: { id: string; name: string; hourlyRateCents: number | null };
  project: { id: string; name: string; projectNumber: string | null };
  employeeDisplayNames: string[];
}

export interface ListInvoiceableWorkOrdersResponseBody {
  workOrders: InvoiceableWorkOrderSummary[];
}

/**
 * Klantvraag 10/9/2026 — "mogelijkheid om de gefactureerde km en uren aan te
 * passen vooraleer de factuur naar teamleader gaat". `invoiceableSeconds`/
 * `kmAmountCents` blijven de werkelijke, bevroren waarden (nooit gewijzigd
 * door een correctie); `adjustedXxx` is de eenmalige override voor déze
 * batch (`null` = geen correctie); `effectiveXxx` is wat effectief naar
 * Teamleader gestuurd wordt (`adjustedXxx ?? werkelijkeXxx`) — wat de
 * Facturatie-pagina toont als het "echte" totaal.
 */
export interface InvoiceBatchLineSummary {
  id: string;
  workOrderId: string;
  workOrderNumber: string;
  projectName: string;
  /** ISO-datum, of `null` als de werkbon (uitzonderlijk) nog geen handtekening heeft. */
  signedAt: string | null;
  employeeDisplayNames: string[];
  invoiceableSeconds: number;
  adjustedInvoiceableSeconds: number | null;
  effectiveInvoiceableSeconds: number;
  /** Bevroren km-vergoedingsbedrag (eurocent) — zie WorkOrder.kmAmountCents. `null` = geen km-vergoeding van toepassing op deze werkbon. */
  kmAmountCents: number | null;
  adjustedKmAmountCents: number | null;
  effectiveKmAmountCents: number | null;
  adjustmentNote: string | null;
}

/**
 * Klantvraag 10/9/2026 — één project dat op minstens één werkbon van deze
 * InvoiceBatch voorkomt, met het tarief waarmee de uren erop geprijsd worden
 * op de conceptfactuur. `effectiveHourlyRateCents` is
 * `overrideHourlyRateCents ?? defaultHourlyRateCents` — `null` betekent dat
 * er voor dit project nog geen tarief is (noch een standaardtarief bij
 * "Projecten", noch een eenmalige override op deze batch) en "Maak
 * conceptfactuur in Teamleader" dus nog niet mogelijk is.
 */
export interface InvoiceBatchProjectRateSummary {
  projectId: string;
  projectName: string;
  defaultHourlyRateCents: number | null;
  overrideHourlyRateCents: number | null;
  effectiveHourlyRateCents: number | null;
}

/** Eén "voorbereiden voor facturatie"-groepering (InvoiceBatch). */
export interface InvoiceBatchSummary {
  id: string;
  customerId: string;
  customerName: string;
  /** @deprecated Sinds de overstap naar tarief-per-project niet meer gebruikt om de conceptfactuur te prijzen — zie `projectRates`. Blijft bestaan als Customer-veld, puur informatief. */
  customerHourlyRateCents: number | null;
  /** Project(en) op deze batch en hun (standaard- of eenmalig ingevuld) uurtarief — zie InvoiceBatchProjectRateSummary. */
  projectRates: InvoiceBatchProjectRateSummary[];
  periodLabel: string;
  status: InvoiceBatchStatus;
  totalInvoiceableSeconds: number;
  createdAt: string;
  lines: InvoiceBatchLineSummary[];
  /** Sinds Phase 10b — resultaat van de laatste `invoices.draft`-poging, zie InvoiceBatch in schema.prisma. */
  teamleaderInvoiceId: string | null;
  teamleaderSyncError: string | null;
  teamleaderSubmittedAt: string | null;
}

export interface ListInvoiceBatchesResponseBody {
  batches: InvoiceBatchSummary[];
}

/** Body van POST /admin/invoice-batches — de admin-actie "Voorbereiden voor facturatie". */
export interface CreateInvoiceBatchBody {
  customerId: string;
  /** bv. "2026-08" — vrije tekst, zie InvoiceBatch.periodLabel in schema.prisma. */
  periodLabel: string;
  workOrderIds: string[];
}

export interface CreateInvoiceBatchResponseBody {
  batch: InvoiceBatchSummary;
}

/**
 * Response van POST /admin/invoice-batches/:id/teamleader-draft (Phase 10b —
 * "Maak conceptfactuur in Teamleader", zie TeamleaderInvoiceService). Geeft
 * altijd de bijgewerkte batch terug, ook bij een mislukte Teamleader-aanroep
 * (business rule 9: de batch zelf gaat nooit verloren — `syncResult.success`
 * is dan `false` en `batch.teamleaderSyncError` bevat de mensentaal-fout).
 */
export interface CreateTeamleaderDraftInvoiceResponseBody {
  batch: InvoiceBatchSummary;
  syncResult: { success: boolean; message: string | null };
}

/** Body van POST /admin/invoice-batches/:id/project-rates/:projectId — `null` wist de override weer (valt dan terug op `Project.hourlyRateCents`, indien ingevuld). */
export interface UpdateInvoiceBatchProjectRateBody {
  hourlyRateCents: number | null;
}

export interface UpdateInvoiceBatchProjectRateResponseBody {
  batch: InvoiceBatchSummary;
}

/**
 * Body van POST /admin/invoice-batches/:id/lines/:lineId/adjustment —
 * klantvraag 10/9/2026. Elk veld `null` wist die correctie weer.
 * `adjustedInvoiceableSeconds`/`adjustedKmAmountCents` zijn nul of positief
 * (nooit negatief factureren).
 */
export interface SetInvoiceBatchLineAdjustmentBody {
  adjustedInvoiceableSeconds: number | null;
  adjustedKmAmountCents: number | null;
  adjustmentNote: string | null;
}

export interface SetInvoiceBatchLineAdjustmentResponseBody {
  batch: InvoiceBatchSummary;
}

/**
 * Phase 12, deel E — "Personeelsuitbetaling". Eén rij per medewerker voor een
 * gekozen periode; `totalAmountCents` is `null` zolang de medewerker geen
 * `Employee.defaultHourlyRateCents` heeft (zie UserDetailPage.tsx) — dan is
 * het uren-overzicht wel al bruikbaar, maar kan er nog geen batch van
 * gemaakt worden.
 */
export interface PayableEmployeeSummary {
  employeeId: string;
  displayName: string;
  normalHours: number;
  overtimeHours: number;
  shiftHours: number;
  nightHours: number;
  totalAmountCents: number | null;
}

export interface ListPayableSummaryResponseBody {
  employees: PayableEmployeeSummary[];
}

export interface PayrollBatchLineSummary {
  id: string;
  timeEntryId: string;
  projectName: string;
  normalHours: number;
  overtimeHours: number;
  premiumType: 'NONE' | 'SHIFT_WORK' | 'NIGHT_WORK';
  amountCents: number;
}

export interface PayrollBatchSummary {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  periodLabel: string;
  status: 'DRAFT' | 'CLOSED';
  totalAmountCents: number;
  createdAt: string;
  closedAt: string | null;
  lines: PayrollBatchLineSummary[];
}

export interface ListPayrollBatchesResponseBody {
  batches: PayrollBatchSummary[];
}

/** Body van POST /admin/payroll/batches — de admin-actie "Afsluiten voor deze medewerker". */
export interface CreatePayrollBatchBody {
  employeeId: string;
  /** bv. "2026-08" — vrije tekst, zelfde conventie als InvoiceBatch.periodLabel. */
  periodLabel: string;
}

export interface CreatePayrollBatchResponseBody {
  batch: PayrollBatchSummary;
}

/**
 * Werknemer vs. Onderaannemer — maandelijkse uren-export (backlog-item 30/8).
 * Zie HoursExportService: dezelfde onderliggende urendata als het
 * facturatie-/loonoverzicht, maar twee verschillende exportvormen naargelang
 * `employmentType`:
 * - EMPLOYEE: opgenomen in de gedeelde Excel-export (GET /admin/hours-export/employees/excel).
 * - SUBCONTRACTOR: eigen totalisatie-met-detail-PDF (GET /admin/hours-export/subcontractors/:employeeId/pdf).
 */
export interface HoursExportEmployeeSummary {
  employeeId: string;
  displayName: string;
  employmentType: EmploymentType;
  /** Som van alle gewerkte seconden binnen de opgevraagde periode (enkel gestopte tijdregistraties op een ondertekende werkbon — zie HoursExportService). */
  totalSeconds: number;
  workOrderCount: number;
}

export interface HoursExportOverviewResponseBody {
  /** bv. "2026-08" — zelfde notatie als InvoiceBatch.periodLabel. */
  periodLabel: string;
  employees: HoursExportEmployeeSummary[];
}

/**
 * Op vraag (3/9/2026): "eens de export is gebeurd zou ervoor gezorgd moeten
 * worden dat die werkbonnen als geëxporteerd gemarkeerd staan... om dubbele
 * facturatie tegen te gaan." Body/response van
 * POST /admin/hours-export/mark-exported.
 */
export interface MarkHoursExportedBody {
  employeeId: string;
  /** bv. "2026-08". */
  period: string;
}

export interface MarkHoursExportedResponseBody {
  /** Aantal tijdregistraties dat effectief als geëxporteerd gemarkeerd werd. */
  markedCount: number;
}

/**
 * Fase 13 (concept) — planningsmodule/dispatch (klantvraag 10/9/2026, zie
 * claude/phase13-planningsmodule-concept.md). Een supervisor/admin wijst per
 * dag een project toe aan een medewerker/onderaannemer — puur lokaal, raakt
 * geen enkele Teamleader-endpoint. Zie PlanningService (backend) en
 * PlanningBoardPage.tsx (backoffice-bord).
 */
export interface PlanningEmployeeSummary {
  employeeId: string;
  /** Klantvraag 15/9/2026 — voor de "project koppelen"-doorlink vanuit het Planningsbord naar /backoffice/medewerkers/:userId. */
  userId: string;
  displayName: string;
  employmentType: EmploymentType;
}

export interface PlanningAssignmentSummary {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  projectId: string;
  projectName: string;
  customerName: string;
  /** JJJJ-MM-DD (date-only, geen tijdcomponent). */
  date: string;
  /** Null bij een losse, eenmalige toewijzing; anders het id van de PlanningSeries die deze dag genereerde. */
  seriesId: string | null;
}

export interface PlanningSeriesSummary {
  id: string;
  employeeId: string;
  employeeDisplayName: string;
  projectId: string;
  projectName: string;
  customerName: string;
  /** 0=maandag .. 6=zondag. */
  weekdays: number[];
  /** JJJJ-MM-DD. */
  startDate: string;
  /** JJJJ-MM-DD. */
  endDate: string;
  active: boolean;
}

export interface ListPlanningEmployeesResponseBody {
  employees: PlanningEmployeeSummary[];
}

export interface ListPlanningWeekResponseBody {
  assignments: PlanningAssignmentSummary[];
}

/** Klantvraag 14/9/2026 — maandoverzicht, zelfde vorm als het weekoverzicht. */
export interface ListPlanningMonthResponseBody {
  assignments: PlanningAssignmentSummary[];
}

export interface ListPlanningSeriesResponseBody {
  series: PlanningSeriesSummary[];
}

export interface ListMyPlanningResponseBody {
  assignments: PlanningAssignmentSummary[];
}

export interface CreatePlanningAssignmentBody {
  employeeId: string;
  projectId: string;
  /** JJJJ-MM-DD. */
  date: string;
}

export interface CreatePlanningAssignmentResponseBody {
  assignment: PlanningAssignmentSummary;
}

export interface ClearPlanningAssignmentBody {
  employeeId: string;
  /** JJJJ-MM-DD. */
  date: string;
}

export interface CreatePlanningSeriesBody {
  employeeId: string;
  projectId: string;
  /** 0=maandag .. 6=zondag, minstens 1 element. */
  weekdays: number[];
  /** JJJJ-MM-DD. */
  startDate: string;
  /** JJJJ-MM-DD. */
  endDate: string;
}

export interface CreatePlanningSeriesResponseBody {
  series: PlanningSeriesSummary;
  /** Aantal dagrijen dat effectief gegenereerd werd (zie MAX_SERIES_ROWS in planning.service.ts). */
  generatedCount: number;
}

/**
 * Sectie 19 — "Administrator dashboard", nooit gebouwd vóór 13/9/2026.
 * Response van GET /admin/dashboard/today. Bewust een aggregatie van al
 * bestaande data (geen nieuwe business rules) — zie dashboard.service.ts.
 */
export interface DashboardTodayResponseBody {
  /** Alle werknemers met een RUNNING/PAUSED tijdsregistratie, over de hele organisatie — "wie is er nu actief aan het werk". */
  activeEmployees: DashboardActiveEmployeeSummary[];
  /** Som van alle gewerkte tijd (alle activiteitstypes) waarvan de registratie vandaag startte — een nog lopende registratie telt mee tot het opvraagmoment. */
  todayTotalSeconds: number;
  todayEntryCount: number;
  /** Alle 7 statussen altijd aanwezig (0 waar niets van toepassing is) — zie WorkOrderStatus/sectie 20. */
  workOrderStatusCounts: Record<WorkOrderStatus, number>;
  /**
   * Zelfde onderliggende selectie als het facturatie-overzicht
   * (InvoiceBatchService.listInvoiceable(), ongefilterd): status
   * READY_FOR_INVOICING, project.invoicingEnabled, nog niet aan een
   * bestaande InvoiceBatchLine gekoppeld.
   */
  invoiceableSeconds: number;
  invoiceableWorkOrderCount: number;
}

/** Eén actieve (RUNNING/PAUSED) tijdsregistratie op het dashboard. */
export interface DashboardActiveEmployeeSummary {
  /** TimeEntry-ID — enkel voor een stabiele React-key, geen navigatiedoel. */
  id: string;
  employeeDisplayName: string;
  /** `null` bij een niet-projectgebonden registratie (activityType != PROJECT_WORK). */
  projectName: string | null;
  customerName: string | null;
  activityType: TimeEntryActivityType;
  status: Extract<TimeEntryStatus, 'RUNNING' | 'PAUSED'>;
  startedAt: string;
  pausedSeconds: number;
  /** Enkel gezet wanneer status = PAUSED. */
  currentPauseStartedAt: string | null;
}

/**
 * Klantportaal (sectie 30, 13/9/2026) — "eindklant logt in om eigen
 * werkbonnen/status te volgen". Magic-link-login per e-mailadres (geen
 * wachtwoord), volledig los van de medewerker-auth hierboven. Zie
 * apps/api/src/modules/customer-portal/.
 */
export interface RequestCustomerPortalLinkBody {
  email: string;
}

export interface CustomerPortalMeResponseBody {
  customer: CustomerPortalIdentity;
}

export interface CustomerPortalIdentity {
  id: string;
  name: string;
}

export interface VerifyCustomerPortalLinkResponseBody {
  customer: CustomerPortalIdentity;
}

/**
 * Eén werkbon zoals de klant die te zien krijgt — bewust een kleinere,
 * eigen vorm dan WorkOrderOverviewItemSummary: geen interne details
 * (Teamleader-sync-status, welke medewerker, ...), enkel wat voor de klant
 * relevant is. Enkel getekende (SIGNED of later) werkbonnen komen hierin
 * voor — zie CustomerPortalService.listWorkOrders().
 */
export interface CustomerPortalWorkOrderSummary {
  id: string;
  workOrderNumber: string;
  projectName: string;
  description: string | null;
  signedAt: string;
  totalSeconds: number;
  /**
   * Facturatiestatus, rechtstreeks afgeleid van WorkOrderStatus (geen aparte
   * Teamleader-factuur-opzoeking nodig): READY_FOR_INVOICING = "wordt nog
   * gefactureerd", INVOICED = "gefactureerd" (met evt. periode/referentie
   * hieronder), elke andere status (SIGNED/SYNC_PENDING/SYNC_FAILED) = "in
   * verwerking" voor de klant, de interne syncdetails tonen we niet.
   */
  invoicingStatus: 'IN_PROGRESS' | 'READY_FOR_INVOICING' | 'INVOICED';
  /** Enkel gezet wanneer invoicingStatus = 'INVOICED' — de maand/week-periode van de betreffende facturatiebatch. */
  invoicedPeriodLabel: string | null;
  /** true zodra de PDF gedownload kan worden (pdfStatus = PDF_READY) — bij een (zeldzame) PDF-fout blijft dit false, de werkbon zelf blijft gewoon zichtbaar. */
  pdfAvailable: boolean;
}

export interface ListCustomerPortalWorkOrdersResponseBody {
  workOrders: CustomerPortalWorkOrderSummary[];
}
