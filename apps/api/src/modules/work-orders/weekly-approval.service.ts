import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { WeeklyApprovalErrors } from '../../errors';
import { computeKmAmountCents } from '../distance/distance.service';
import type { StorageService } from '../storage/storage.service';
import { localDateKey } from '../../config/timezone';

/**
 * Phase 12, deel B (sectie 2) — "werkbonnen per week laten tekenen door de
 * klant". Zie de uitgebreide toelichting bij het `WeeklyApproval`-model in
 * schema.prisma voor waarom dit bewust GEEN eigen PDF/Teamleader-
 * uploadpijplijn heeft: elke onderliggende werkbon doorloopt zijn eigen
 * bestaande PDF-generatie + sync (Phase 8/9) ongewijzigd, enkel de
 * handtekening zelf wordt één keer voor de hele week ingezameld.
 *
 * Kalenderweek = maandag t.e.m. zondag (Belgische tijd), bepaald op de
 * GEWERKTE datum: het vroegste begin van de tijdregistraties op de werkbon.
 *
 * Fase 39 — klantmelding 26/11/2026: uren van 16–20/11 werden pas op 26/11
 * ingegeven. Vroeger telde `WorkOrder.createdAt`, dus kwamen alle zes
 * werkbonnen (16, 17, 18, 19, 20 én 26/11) samen in "deze week" terecht. Nu:
 * per gewerkte week, oudste week eerst, en de ondertekenaar kan werkbonnen
 * uitsluiten waar de klant (nog) niet akkoord mee is.
 */

export interface SignWeekInput {
  signerName: string;
  signerFunction: string | null;
  requestedByUserId: string;
  ipAddress: string | null;
  image: { data: Buffer; mimeType: string };
  /**
   * Klantvraag 10/9/2026 — zelfde manuele km-correctie als bij een
   * individuele `/work-orders/:id/sign` (zie SignWorkOrderInput), hier
   * toegepast op de hele week-batch: alle openstaande werkbonnen van deze
   * week op dit project delen toch al dezelfde projectafstand (zie
   * signCurrentWeek() hieronder), dus één correctie volstaat.
   */
  kmDistanceOneWayMetersOverride?: number | null;
  /** Fase 39 — maandag (UTC-middernacht van de Belgische datum) van de te tekenen week; weglaten = oudste openstaande week. */
  weekStartDate?: Date | null;
  /** Fase 39 — werkbonnen die de klant (nog) niet goedkeurt: blijven DRAFT en worden niet mee getekend. */
  excludedWorkOrderIds?: string[];
}

export interface PendingWeekOption {
  weekStartDate: Date;
  weekEndDate: Date;
  workOrderCount: number;
}

/** Eén tijdregistratie-rij ter review vóór de klant tekent — zie listPendingForEmployee(). */
export interface PendingWeekEntry {
  workOrderId: string;
  workOrderNumber: string;
  employeeDisplayName: string;
  startedAt: Date;
  endedAt: Date;
  pausedSeconds: number;
}

export interface WeeklyApprovalRecord {
  id: string;
  projectId: string;
  weekStartDate: Date;
  weekEndDate: Date;
  status: 'OPEN' | 'SIGNED' | 'REOPENED';
  signerName: string | null;
  signerFunction: string | null;
  confirmedAt: Date | null;
  workOrderIds: string[];
}

interface PendingWorkOrderRow {
  id: string;
  workOrderNumber: string;
  status: string;
  createdByEmployeeId: string;
  description: string | null;
  createdAt: Date;
  timeEntries: Array<{
    timeEntryId: string;
    timeEntry: {
      employeeId: string;
      startedAt: Date;
      endedAt: Date | null;
      pausedSeconds: number;
      employee: { displayName: string };
    };
  }>;
  photos: Array<{ id: string }>;
}

export class WeeklyApprovalService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: StorageService,
  ) {}

  /**
   * Maandag t.e.m. zondag van de week waarin `reference` valt (default:
   * vandaag), volgens de Belgische kalenderdag. Zelfde voorstelling als
   * vroeger (UTC-middernacht van die datum) zodat bestaande
   * WeeklyApproval-rijen (unique op projectId + weekStartDate) blijven kloppen.
   */
  static weekBoundsOf(reference: Date = new Date()): { weekStartDate: Date; weekEndDate: Date } {
    const [year, month, day] = localDateKey(reference).split('-').map(Number) as [number, number, number];
    const localDay = new Date(Date.UTC(year, month - 1, day));
    const weekday = localDay.getUTCDay(); // 0 = zondag
    const diffToMonday = weekday === 0 ? -6 : 1 - weekday;
    const weekStartDate = new Date(Date.UTC(year, month - 1, day + diffToMonday));
    const weekEndDate = new Date(weekStartDate);
    weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);
    weekEndDate.setUTCHours(23, 59, 59, 999);
    return { weekStartDate, weekEndDate };
  }

  /** Fase 39 — gewerkte datum van een werkbon: vroegste begin van de tijdregistraties, anders de aanmaakdatum. */
  static workDateOf(row: { createdAt: Date; timeEntries: Array<{ timeEntry: { startedAt: Date } }> }): Date {
    const starts = row.timeEntries.map((link) => link.timeEntry.startedAt.getTime());
    return starts.length > 0 ? new Date(Math.min(...starts)) : row.createdAt;
  }

  /** Fase 39 — alle openstaande werkbonnen van dit project, gegroepeerd per gewerkte week (oudste eerst). */
  private async pendingByWeek(projectId: string): Promise<Array<PendingWeekOption & { rows: PendingWorkOrderRow[] }>> {
    const rows = await this.fetchPendingWorkOrders(projectId);
    const weeks = new Map<number, PendingWeekOption & { rows: PendingWorkOrderRow[] }>();
    for (const row of rows) {
      const bounds = WeeklyApprovalService.weekBoundsOf(WeeklyApprovalService.workDateOf(row));
      const key = bounds.weekStartDate.getTime();
      const week = weeks.get(key) ?? { ...bounds, workOrderCount: 0, rows: [] };
      week.rows.push(row);
      week.workOrderCount = week.rows.length;
      weeks.set(key, week);
    }
    return Array.from(weeks.values()).sort((a, b) => a.weekStartDate.getTime() - b.weekStartDate.getTime());
  }

  private async pendingForWeek(
    projectId: string,
    weekStartDate: Date | null | undefined,
  ): Promise<{ weeks: PendingWeekOption[]; selected: (PendingWeekOption & { rows: PendingWorkOrderRow[] }) | null }> {
    const weeks = await this.pendingByWeek(projectId);
    const selected = weekStartDate
      ? (weeks.find((week) => week.weekStartDate.getTime() === weekStartDate.getTime()) ?? null)
      : (weeks[0] ?? null);
    return {
      weeks: weeks.map(({ weekStartDate: start, weekEndDate: end, workOrderCount }) => ({ weekStartDate: start, weekEndDate: end, workOrderCount })),
      selected,
    };
  }

  /**
   * Werkbonnen die klaarstaan voor weekondertekening op dit project, voor de
   * lopende week, waarbij deze medewerker betrokken is (zelfde
   * participant-check als WorkOrderSignatureService — aanmaker of één van de
   * gekoppelde tijdregistraties).
   */
  async listPendingForEmployee(
    employeeId: string,
    projectId: string,
    requestedWeekStartDate: Date | null = null,
  ): Promise<{
    weekStartDate: Date;
    weekEndDate: Date;
    workOrderIds: string[];
    entries: PendingWeekEntry[];
    /** Op vraag (4/9/2026) — zie de toelichting bij PendingWeekResponseBody in shared-types. */
    kmAmountCentsPerWorkOrder: number | null;
    pendingWorkOrderCount: number;
    /** Fase 39 — alle weken met openstaande werkbonnen op dit project (oudste eerst). */
    availableWeeks: PendingWeekOption[];
  }> {
    const { weeks, selected } = await this.pendingForWeek(projectId, requestedWeekStartDate);
    const { weekStartDate, weekEndDate } = selected ?? WeeklyApprovalService.weekBoundsOf();
    const rows = selected?.rows ?? [];
    const mine = rows.filter(
      (row) => row.createdByEmployeeId === employeeId || row.timeEntries.some((link) => link.timeEntry.employeeId === employeeId),
    );

    // Op vraag (2/9/2026): "alle tijden tonen zodat de ondertekenaar ziet wat
    // hij goedkeurt" — bewust over ALLE openstaande werkbonnen van deze week
    // heen (niet gefilterd op `mine`), want de handtekening zelf bevestigt
    // ook alle collega's se werkbonnen (sectie 2), niet enkel die van de
    // medewerker die de onderteken-actie start.
    const entries: PendingWeekEntry[] = rows.flatMap((row) =>
      row.timeEntries.map((link) => ({
        workOrderId: row.id,
        workOrderNumber: row.workOrderNumber,
        employeeDisplayName: link.timeEntry.employee.displayName,
        startedAt: link.timeEntry.startedAt,
        // endedAt is gegarandeerd niet-null: enkel gestopte tijdregistraties
        // hangen aan een DRAFT-werkbon die hier al opgehaald wordt.
        endedAt: link.timeEntry.endedAt!,
        pausedSeconds: link.timeEntry.pausedSeconds,
      })),
    );
    entries.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

    // Op vraag (4/9/2026): "bij het ondertekenen wordt de verplaatsing niet
    // getoond aan de klant" — elke afzonderlijke werkbon bevriest bij het
    // tekenen zijn EIGEN kmAmountCents (zie signCurrentWeek() hieronder),
    // dus met bv. 2 openstaande werkbonnen deze week wordt de vergoeding
    // ook 2 keer aangerekend (2 aparte interventies/verplaatsingen). Hier
    // tonen we daarom het bedrag PER werkbon, plus het aantal — de
    // frontend kan zelf vermenigvuldigen voor een totaal.
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { kmDistanceOneWayMeters: true, kmFlatFeeThresholdKm: true, kmFlatFeeCents: true, kmRateAboveCentsPerKm: true },
    });
    const kmAmountCentsPerWorkOrder = computeKmAmountCents(project?.kmDistanceOneWayMeters ?? null, {
      flatFeeThresholdKm: project?.kmFlatFeeThresholdKm ?? 65,
      flatFeeCents: project?.kmFlatFeeCents ?? null,
      rateAboveCentsPerKm: project?.kmRateAboveCentsPerKm ?? 80,
    });

    return {
      weekStartDate,
      weekEndDate,
      workOrderIds: mine.map((row) => row.id),
      entries,
      kmAmountCentsPerWorkOrder,
      pendingWorkOrderCount: rows.length,
      availableWeeks: weeks,
    };
  }

  /**
   * Ondertekent de volledige lopende week voor dit project in één keer —
   * bundelt ALLE nog niet ondertekende werkbonnen van deze week (over
   * meerdere medewerkers heen, sectie 2), niet enkel die van de uitvoerder
   * die de actie start.
   */
  async signCurrentWeek(projectId: string, input: SignWeekInput): Promise<WeeklyApprovalRecord> {
    const { selected } = await this.pendingForWeek(projectId, input.weekStartDate ?? null);
    const excluded = new Set(input.excludedWorkOrderIds ?? []);
    const pending = (selected?.rows ?? []).filter((row) => !excluded.has(row.id));
    if (!selected || pending.length === 0) {
      throw WeeklyApprovalErrors.noPendingWorkOrders();
    }
    const { weekStartDate, weekEndDate } = selected;

    // Phase 12, deel D (sectie 5), uitgebreid op klantvraag 10/9/2026 — alle
    // werkbonnen in deze batch horen bij hetzelfde project, dus delen ze
    // dezelfde km-afstand (eventueel manueel gecorrigeerd via
    // input.kmDistanceOneWayMetersOverride); één berekening volstaat i.p.v.
    // per werkbon. Bevroren op het moment van ondertekenen, net als bij de
    // individuele `/work-orders/:id/sign` (zie work-order-signature.service.ts).
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { kmDistanceOneWayMeters: true, kmFlatFeeThresholdKm: true, kmFlatFeeCents: true, kmRateAboveCentsPerKm: true },
    });
    const effectiveKmDistanceOneWayMeters = input.kmDistanceOneWayMetersOverride ?? project?.kmDistanceOneWayMeters ?? null;
    const kmAmountCents = computeKmAmountCents(effectiveKmDistanceOneWayMeters, {
      flatFeeThresholdKm: project?.kmFlatFeeThresholdKm ?? 65,
      flatFeeCents: project?.kmFlatFeeCents ?? null,
      rateAboveCentsPerKm: project?.kmRateAboveCentsPerKm ?? 80,
    });

    const signatureFileKey = await this.storage.save(input.image.data, input.image.mimeType);
    const confirmedAt = new Date();

    try {
      const [weeklyApproval] = await this.prisma.$transaction([
        this.prisma.weeklyApproval.upsert({
          where: { projectId_weekStartDate: { projectId, weekStartDate } },
          create: {
            projectId,
            weekStartDate,
            weekEndDate,
            status: 'SIGNED',
            signerName: input.signerName,
            signerFunction: input.signerFunction,
            confirmedAt,
            ipAddress: input.ipAddress,
            requestedByUserId: input.requestedByUserId,
          },
          update: {
            status: 'SIGNED',
            signerName: input.signerName,
            signerFunction: input.signerFunction,
            confirmedAt,
            ipAddress: input.ipAddress,
            requestedByUserId: input.requestedByUserId,
          },
        }),
        ...pending.map((row) =>
          this.prisma.workOrderSignature.create({
            data: {
              workOrderId: row.id,
              signerName: input.signerName,
              signerFunction: input.signerFunction,
              signatureFileKey,
              signedAt: confirmedAt,
              ipAddress: input.ipAddress,
              contentHash: computeContentHash(row),
              requestedByUserId: input.requestedByUserId,
            },
          }),
        ),
        this.prisma.workOrder.updateMany({
          where: { id: { in: pending.map((row) => row.id) } },
          data: { status: 'SIGNED', kmAmountCents, kmDistanceOneWayMeters: effectiveKmDistanceOneWayMeters },
        }),
      ]);

      // De WeeklyApproval-id is pas gekend ná de upsert hierboven, en
      // `updateMany` kan geen sub-query gebruiken — vandaar deze ene extra
      // aanroep, WEL nog binnen dezelfde logische operatie: als deze faalt na
      // een geslaagde transactie hierboven, blijven de betrokken werkbonnen
      // SIGNED zonder weeklyApprovalId. Dat is onschadelijk (geen dubbele
      // betaling/facturatie-impact, enkel de "welke week hoort hierbij"-link
      // ontbreekt dan tijdelijk) en zelfhelend: een retry van deze exacte
      // aanroep (bv. via een handmatige herstelactie) zet hem alsnog correct.
      await this.prisma.workOrder.updateMany({
        where: { id: { in: pending.map((row) => row.id) } },
        data: { weeklyApprovalId: weeklyApproval.id },
      });

      return toRecord(weeklyApproval, pending.map((row) => row.id));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // Race: iemand anders ondertekende exact deze week al tussen de
        // fetchPendingWorkOrders()-lezing en dit schrijfmoment.
        throw WeeklyApprovalErrors.alreadySigned();
      }
      throw err;
    }
  }

  /**
   * Heropent een ondertekende week (sectie 11: "bestaande handtekening
   * ongeldig verklaren") — SUPERVISOR+. Elke onderliggende werkbon valt
   * terug naar DRAFT en verliest zijn handtekening + PDF/Teamleader-status
   * (die waren immers gebaseerd op de nu ongeldige handtekening); een
   * volgende `signCurrentWeek()`-aanroep voor dezelfde week vindt deze
   * werkbonnen dan gewoon opnieuw als "nog te ondertekenen".
   */
  async reopen(weeklyApprovalId: string): Promise<void> {
    const weeklyApproval = await this.prisma.weeklyApproval.findUnique({
      where: { id: weeklyApprovalId },
      include: { workOrders: { select: { id: true } } },
    });
    if (!weeklyApproval) {
      throw WeeklyApprovalErrors.notFound();
    }
    if (weeklyApproval.status !== 'SIGNED') {
      throw WeeklyApprovalErrors.notSigned();
    }

    const workOrderIds = weeklyApproval.workOrders.map((wo: { id: string }) => wo.id);
    // Fase 39 — nooit een week heropenen waarvan een werkbon al gefactureerd
    // of in een facturatiebatch opgenomen is (business rule 7).
    const invoiced = await this.prisma.workOrder.count({
      where: { id: { in: workOrderIds }, OR: [{ status: 'INVOICED' }, { invoiceBatchLine: { isNot: null } }] },
    });
    if (invoiced > 0) {
      throw WeeklyApprovalErrors.alreadyInvoiced();
    }

    await this.prisma.$transaction([
      this.prisma.weeklyApproval.update({ where: { id: weeklyApprovalId }, data: { status: 'REOPENED' } }),
      this.prisma.workOrderSignature.deleteMany({ where: { workOrderId: { in: workOrderIds } } }),
      this.prisma.workOrder.updateMany({
        where: { id: { in: workOrderIds } },
        data: {
          status: 'DRAFT',
          pdfStatus: 'PDF_PENDING',
          pdfFileKey: null,
          pdfFileName: null,
          pdfGeneratedAt: null,
          pdfError: null,
          teamleaderUploadStatus: 'TEAMLEADER_UPLOAD_PENDING',
          // Fase 39 — teamleaderFileId bewust BEHOUDEN: bij de volgende upload
          // vervangt de nieuwe PDF dan het oude bestand (business rule 6),
          // i.p.v. dat er twee versies naast elkaar in Teamleader staan.
          teamleaderUploadedAt: null,
          teamleaderUploadError: null,
          // Phase 12, deel D — een heropende werkbon bevriest een nieuw
          // kmAmountCents/kmDistanceOneWayMeters pas bij de volgende
          // ondertekening (zelfde reden als de PDF/sync-velden hierboven: de
          // oude bevroren waarden horen niet meer bij een geldige handtekening).
          kmAmountCents: null,
          kmDistanceOneWayMeters: null,
          // Op vraag (3/9/2026) — zie de toelichting bij WorkOrder.reminderSentAt
          // in schema.prisma: een hernieuwde DRAFT-periode verdient een nieuwe
          // herinnering als ze opnieuw te lang blijft liggen.
          reminderSentAt: null,
        },
      }),
    ]);
  }

  private async fetchPendingWorkOrders(projectId: string): Promise<PendingWorkOrderRow[]> {
    return (await this.prisma.workOrder.findMany({
      where: {
        projectId,
        status: 'DRAFT',
      },
      select: {
        id: true,
        workOrderNumber: true,
        status: true,
        createdByEmployeeId: true,
        description: true,
        createdAt: true,
        timeEntries: {
          select: {
            timeEntryId: true,
            timeEntry: {
              select: {
                employeeId: true,
                startedAt: true,
                endedAt: true,
                pausedSeconds: true,
                employee: { select: { displayName: true } },
              },
            },
          },
        },
        photos: { select: { id: true } },
      },
    })) as unknown as PendingWorkOrderRow[];
  }
}

/** Zelfde formule als WorkOrderSignatureService.computeContentHash — bewust identiek gehouden (één werkbon = één contentHash-definitie, ongeacht via welke flow ze ondertekend wordt). */
function computeContentHash(row: PendingWorkOrderRow): string {
  const canonical = JSON.stringify({
    description: row.description,
    timeEntryIds: [...row.timeEntries.map((link) => link.timeEntryId)].sort(),
    photoIds: [...row.photos.map((photo) => photo.id)].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function toRecord(
  weeklyApproval: {
    id: string;
    projectId: string;
    weekStartDate: Date;
    weekEndDate: Date;
    status: string;
    signerName: string | null;
    signerFunction: string | null;
    confirmedAt: Date | null;
  },
  workOrderIds: string[],
): WeeklyApprovalRecord {
  return {
    id: weeklyApproval.id,
    projectId: weeklyApproval.projectId,
    weekStartDate: weeklyApproval.weekStartDate,
    weekEndDate: weeklyApproval.weekEndDate,
    status: weeklyApproval.status as 'OPEN' | 'SIGNED' | 'REOPENED',
    signerName: weeklyApproval.signerName,
    signerFunction: weeklyApproval.signerFunction,
    confirmedAt: weeklyApproval.confirmedAt,
    workOrderIds,
  };
}
