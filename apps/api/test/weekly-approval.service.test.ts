import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeeklyApprovalService } from '../src/modules/work-orders/weekly-approval.service';
import type { StorageService } from '../src/modules/storage/storage.service';

/**
 * Unit-tests voor de weekondertekening (Phase 12, deel B) — fake-Prisma naar
 * hetzelfde patroon als invoice-batch.service.test.ts/payroll.service.test.ts.
 */

interface FakeWorkOrder {
  id: string;
  workOrderNumber: string;
  projectId: string;
  status: string;
  createdByEmployeeId: string;
  description: string | null;
  createdAt: Date;
  weeklyApprovalId: string | null;
  pdfStatus: string;
  teamleaderUploadStatus: string;
  /** Fase 39 — gewerkte datum (begin van de tijdregistratie), indien verschillend van createdAt. */
  workedAt?: Date;
}

function createFakeStorage(): StorageService {
  let counter = 0;
  return {
    save: async () => `fake-signature-key-${counter++}`,
    read: async () => {
      throw new Error('niet gebruikt in deze tests');
    },
  } as unknown as StorageService;
}

/**
 * Klantvraag 10/9/2026 — per-project prijsinstellingen i.p.v. het vroegere
 * bedrijfsbrede CompanySettings.kmRateCents. Default: km-vergoeding niet
 * actief (kmFlatFeeCents: null), drempel/tarief op de projectdefaults.
 */
interface FakeProjectKmSettings {
  kmDistanceOneWayMeters: number | null;
  kmFlatFeeThresholdKm: number;
  kmFlatFeeCents: number | null;
  kmRateAboveCentsPerKm: number;
}

const DEFAULT_PROJECT_KM_SETTINGS: FakeProjectKmSettings = {
  kmDistanceOneWayMeters: null,
  kmFlatFeeThresholdKm: 65,
  kmFlatFeeCents: null,
  kmRateAboveCentsPerKm: 80,
};

function createFakePrisma(initialWorkOrders: FakeWorkOrder[], projectKmSettings: FakeProjectKmSettings = DEFAULT_PROJECT_KM_SETTINGS) {
  const workOrders = new Map(initialWorkOrders.map((wo) => [wo.id, { ...wo }]));
  const weeklyApprovals = new Map<string, { id: string; projectId: string; weekStartDate: Date; weekEndDate: Date; status: string; signerName: string | null; signerFunction: string | null; confirmedAt: Date | null; ipAddress: string | null; requestedByUserId: string | null }>();
  const signatures = new Map<string, { id: string; workOrderId: string }>();
  let nextId = 1;
  const genId = (prefix: string) => `${prefix}-${nextId++}`;

  const prisma = {
    project: {
      findUnique: async () => ({ ...projectKmSettings }),
    },
    workOrder: {
      // Fase 39 — de service filtert niet langer op createdAt in de query,
      // maar groepeert zelf per gewerkte week (zie WeeklyApprovalService.pendingByWeek).
      findMany: async ({ where }: { where: { projectId: string; status: string } }) =>
        Array.from(workOrders.values())
          .filter((wo) => wo.projectId === where.projectId && wo.status === where.status)
          .map((wo) => ({
            ...wo,
            timeEntries: [
              {
                timeEntryId: `te-${wo.id}`,
                timeEntry: {
                  employeeId: wo.createdByEmployeeId,
                  startedAt: wo.workedAt ?? wo.createdAt,
                  endedAt: new Date(wo.createdAt.getTime() + 4 * 60 * 60 * 1000), // 4u na start, willekeurig maar consistent
                  pausedSeconds: 0,
                  employee: { displayName: wo.createdByEmployeeId === PETER ? 'Peter Janssens' : 'Wannes Peeters' },
                },
              },
            ],
            photos: [],
          })),
      // Fase 39 — reopen() weigert gefactureerde werkbonnen.
      count: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => workOrders.get(id)?.status === 'INVOICED').length,
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Record<string, unknown> }) => {
        for (const id of where.id.in) {
          const wo = workOrders.get(id);
          if (wo) Object.assign(wo, data);
        }
        return { count: where.id.in.length };
      },
    },
    weeklyApproval: {
      upsert: async ({ where, create, update }: { where: { projectId_weekStartDate: { projectId: string; weekStartDate: Date } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const key = `${where.projectId_weekStartDate.projectId}|${where.projectId_weekStartDate.weekStartDate.toISOString()}`;
        const existing = Array.from(weeklyApprovals.values()).find(
          (wa) => wa.projectId === where.projectId_weekStartDate.projectId && wa.weekStartDate.getTime() === where.projectId_weekStartDate.weekStartDate.getTime(),
        );
        if (existing) {
          Object.assign(existing, update);
          return { ...existing };
        }
        const id = genId('weekly-approval');
        const record = { id, ...create } as (typeof weeklyApprovals extends Map<string, infer V> ? V : never);
        weeklyApprovals.set(key, record);
        return { ...record };
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const wa = Array.from(weeklyApprovals.values()).find((row) => row.id === where.id);
        if (!wa) return null;
        return { ...wa, workOrders: Array.from(workOrders.values()).filter((wo) => wo.weeklyApprovalId === wa.id).map((wo) => ({ id: wo.id })) };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const wa = Array.from(weeklyApprovals.values()).find((row) => row.id === where.id);
        if (wa) Object.assign(wa, data);
        return wa;
      },
    },
    workOrderSignature: {
      create: async ({ data }: { data: { workOrderId: string } }) => {
        const id = genId('signature');
        signatures.set(id, { id, workOrderId: data.workOrderId });
        return { id, ...data };
      },
      deleteMany: async ({ where }: { where: { workOrderId: { in: string[] } } }) => {
        let count = 0;
        for (const [id, sig] of signatures) {
          if (where.workOrderId.in.includes(sig.workOrderId)) {
            signatures.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };

  return { prisma: prisma as unknown as PrismaClient, workOrders, weeklyApprovals, signatures };
}

const PROJECT_ID = 'proj-1';
const PETER = 'emp-peter';
const WANNES = 'emp-wannes';

// Maandag 17 augustus 2026 — willekeurige referentieweek.
const MONDAY = new Date('2026-08-17T10:00:00.000Z');
const WEDNESDAY = new Date('2026-08-19T14:00:00.000Z');
const SUNDAY = new Date('2026-08-23T09:00:00.000Z');
const NEXT_MONDAY = new Date('2026-08-24T08:00:00.000Z'); // volgende week — mag niet meetellen

function workOrder(overrides: Partial<FakeWorkOrder> & { id: string }): FakeWorkOrder {
  return {
    workOrderNumber: `WB-${overrides.id}`,
    projectId: PROJECT_ID,
    status: 'DRAFT',
    createdByEmployeeId: PETER,
    description: 'Onderhoud uitgevoerd.',
    createdAt: MONDAY,
    weeklyApprovalId: null,
    pdfStatus: 'PDF_PENDING',
    teamleaderUploadStatus: 'TEAMLEADER_UPLOAD_PENDING',
    ...overrides,
  };
}

const SIGN_INPUT = {
  signerName: 'Jan Janssens',
  signerFunction: 'Zaakvoerder',
  requestedByUserId: 'user-peter',
  ipAddress: '127.0.0.1',
  image: { data: Buffer.from('fake-png-bytes'), mimeType: 'image/png' },
};

afterEach(() => {
  vi.useRealTimers();
});

describe('WeeklyApprovalService.weekBoundsOf()', () => {
  it('een maandag levert zichzelf als weekStartDate op', () => {
    const { weekStartDate, weekEndDate } = WeeklyApprovalService.weekBoundsOf(MONDAY);
    expect(weekStartDate.toISOString().slice(0, 10)).toBe('2026-08-17');
    expect(weekEndDate.toISOString().slice(0, 10)).toBe('2026-08-23');
  });

  it('een zondag hoort nog bij de week die op de vorige maandag begon', () => {
    const { weekStartDate, weekEndDate } = WeeklyApprovalService.weekBoundsOf(SUNDAY);
    expect(weekStartDate.toISOString().slice(0, 10)).toBe('2026-08-17');
    expect(weekEndDate.toISOString().slice(0, 10)).toBe('2026-08-23');
  });

  it('de maandag erna valt buiten diezelfde week', () => {
    const { weekEndDate } = WeeklyApprovalService.weekBoundsOf(MONDAY);
    expect(NEXT_MONDAY.getTime()).toBeGreaterThan(weekEndDate.getTime());
  });
});

describe('WeeklyApprovalService.signCurrentWeek()', () => {
  it('ondertekent alle openstaande werkbonnen van de week in één keer, ook van collega\'s', async () => {
    const { prisma, workOrders } = createFakePrisma([
      workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY }),
      workOrder({ id: 'wo-2', createdByEmployeeId: WANNES, createdAt: WEDNESDAY }),
      workOrder({ id: 'wo-3', createdByEmployeeId: PETER, createdAt: NEXT_MONDAY }), // volgende week — mag niet meegenomen worden
      workOrder({ id: 'wo-4', createdByEmployeeId: PETER, createdAt: MONDAY, status: 'SIGNED' }), // al ondertekend — mag niet nogmaals
    ]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    // Fixeer "vandaag" op de referentieweek via een lichte monkeypatch: signCurrentWeek() gebruikt Date.now() intern via weekBoundsOf(new Date()).
    vi.setSystemTime(MONDAY);
    const result = await service.signCurrentWeek(PROJECT_ID, SIGN_INPUT);
    expect(result.workOrderIds.sort()).toEqual(['wo-1', 'wo-2']);
    expect(result.status).toBe('SIGNED');
    expect(workOrders.get('wo-1')?.status).toBe('SIGNED');
    expect(workOrders.get('wo-2')?.status).toBe('SIGNED');
    expect(workOrders.get('wo-1')?.weeklyApprovalId).toBe(result.id);
    expect(workOrders.get('wo-2')?.weeklyApprovalId).toBe(result.id);
    // Niet aangeraakt:
    expect(workOrders.get('wo-3')?.status).toBe('DRAFT');
    expect(workOrders.get('wo-3')?.weeklyApprovalId).toBeNull();
  });

  it('weigert wanneer er geen enkele openstaande werkbon is die week', async () => {
    const { prisma } = createFakePrisma([workOrder({ id: 'wo-1', status: 'SIGNED' })]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    await expect(service.signCurrentWeek(PROJECT_ID, SIGN_INPUT)).rejects.toMatchObject({ code: 'WEEKLY_APPROVAL_NO_PENDING_WORK_ORDERS' });
  });

  // Klantvraag 10/9/2026 — getrapte km-prijs per project + manuele correctie,
  // hier toegepast op de hele weekbatch (elke werkbon in de batch deelt
  // dezelfde projectafstand/correctie, zie signCurrentWeek()).
  it('bevriest kmAmountCents en kmDistanceOneWayMeters op elke werkbon in de batch, op basis van de automatische projectafstand', async () => {
    const { prisma, workOrders } = createFakePrisma(
      [
        workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY }),
        workOrder({ id: 'wo-2', createdByEmployeeId: WANNES, createdAt: WEDNESDAY }),
      ],
      { kmDistanceOneWayMeters: 40_000, kmFlatFeeThresholdKm: 65, kmFlatFeeCents: 3500, kmRateAboveCentsPerKm: 80 },
    );
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    await service.signCurrentWeek(PROJECT_ID, SIGN_INPUT);

    // 40km enkel = 80km heen-terug > drempel 65km → 3500 + 15 * 80 = 4700 cent, voor élke werkbon in de batch.
    expect(workOrders.get('wo-1')).toMatchObject({ kmAmountCents: 4700, kmDistanceOneWayMeters: 40_000 });
    expect(workOrders.get('wo-2')).toMatchObject({ kmAmountCents: 4700, kmDistanceOneWayMeters: 40_000 });
  });

  it('gebruikt de manuele correctie i.p.v. de automatische projectafstand wanneer opgegeven', async () => {
    const { prisma, workOrders } = createFakePrisma(
      [workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY })],
      { kmDistanceOneWayMeters: 5_000, kmFlatFeeThresholdKm: 65, kmFlatFeeCents: 3500, kmRateAboveCentsPerKm: 80 },
    );
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    await service.signCurrentWeek(PROJECT_ID, { ...SIGN_INPUT, kmDistanceOneWayMetersOverride: 50_000 });

    // 50km enkel = 100km heen-terug > drempel 65km → 3500 + 35 * 80 = 6300 cent.
    expect(workOrders.get('wo-1')).toMatchObject({ kmAmountCents: 6300, kmDistanceOneWayMeters: 50_000 });
  });
});

describe('WeeklyApprovalService.listPendingForEmployee()', () => {
  it('toont enkel de werkbonnen waar deze medewerker zelf bij betrokken is', async () => {
    const { prisma } = createFakePrisma([
      workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY }),
      workOrder({ id: 'wo-2', createdByEmployeeId: WANNES, createdAt: WEDNESDAY }),
    ]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    const result = await service.listPendingForEmployee(PETER, PROJECT_ID);
    expect(result.workOrderIds).toEqual(['wo-1']);
  });

  it('geeft "entries" terug over ALLE openstaande werkbonnen van de week heen (niet enkel die van de aanroepende medewerker) — op vraag: "alle tijden tonen zodat de ondertekenaar ziet wat hij goedkeurt"', async () => {
    const { prisma } = createFakePrisma([
      workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY }),
      workOrder({ id: 'wo-2', createdByEmployeeId: WANNES, createdAt: WEDNESDAY }),
    ]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    const result = await service.listPendingForEmployee(PETER, PROJECT_ID);

    // workOrderIds blijft gefilterd op Peter, maar entries toont ook Wannes se werkbon.
    expect(result.entries).toHaveLength(2);
    expect(result.entries.map((e) => e.employeeDisplayName).sort()).toEqual(['Peter Janssens', 'Wannes Peeters']);
    expect(result.entries[0]?.startedAt.getTime()).toBeLessThanOrEqual(result.entries[1]!.startedAt.getTime()); // chronologisch gesorteerd
    expect(result.entries.every((e) => e.endedAt > e.startedAt)).toBe(true);
    expect(result.entries.map((e) => e.workOrderNumber)).toEqual(expect.arrayContaining(['WB-wo-1', 'WB-wo-2']));
  });

  // Op vraag (4/9/2026): "bij het ondertekenen wordt de verplaatsing niet
  // getoond aan de klant" — km-vergoeding PER werkbon (niet het totaal), nu op
  // basis van de getrapte per-project-prijs (klantvraag 10/9/2026).
  it('kmAmountCentsPerWorkOrder gebruikt de getrapte per-project-prijs op de automatische projectafstand', async () => {
    const { prisma } = createFakePrisma(
      [workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY })],
      { kmDistanceOneWayMeters: 40_000, kmFlatFeeThresholdKm: 65, kmFlatFeeCents: 3500, kmRateAboveCentsPerKm: 80 },
    );
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    const result = await service.listPendingForEmployee(PETER, PROJECT_ID);

    expect(result.kmAmountCentsPerWorkOrder).toBe(4700);
    expect(result.pendingWorkOrderCount).toBe(1);
  });

  it('kmAmountCentsPerWorkOrder is null wanneer de km-vergoeding niet actief is voor dit project', async () => {
    const { prisma } = createFakePrisma([workOrder({ id: 'wo-1', createdByEmployeeId: PETER, createdAt: MONDAY })]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    const result = await service.listPendingForEmployee(PETER, PROJECT_ID);

    expect(result.kmAmountCentsPerWorkOrder).toBeNull();
  });
});

describe('WeeklyApprovalService.reopen()', () => {
  it('zet ondertekende werkbonnen terug naar DRAFT en wist de handtekening + PDF/sync-status', async () => {
    const { prisma, workOrders } = createFakePrisma([workOrder({ id: 'wo-1', createdAt: MONDAY })]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    vi.setSystemTime(MONDAY);
    const result = await service.signCurrentWeek(PROJECT_ID, SIGN_INPUT);
    const weeklyApprovalId = result.id;
    workOrders.get('wo-1')!.pdfStatus = 'PDF_READY';
    workOrders.get('wo-1')!.teamleaderUploadStatus = 'TEAMLEADER_UPLOADED';

    await service.reopen(weeklyApprovalId);

    expect(workOrders.get('wo-1')?.status).toBe('DRAFT');
    expect(workOrders.get('wo-1')?.pdfStatus).toBe('PDF_PENDING');
    expect(workOrders.get('wo-1')?.teamleaderUploadStatus).toBe('TEAMLEADER_UPLOAD_PENDING');
  });

  it('weigert een week te heropenen die nog niet ondertekend is', async () => {
    const { prisma } = createFakePrisma([workOrder({ id: 'wo-1' })]);
    const service = new WeeklyApprovalService(prisma, createFakeStorage());
    await expect(service.reopen('onbestaand-id')).rejects.toMatchObject({ code: 'WEEKLY_APPROVAL_NOT_FOUND' });
  });
});

describe('Fase 39 — weekondertekening op gewerkte datum (klantmelding 26/11/2026)', () => {
  // Salma gaf op 26/11 de uren van 16–20/11 in, plus per ongeluk een
  // registratie op 26/11 zelf. Alles werd vroeger als "deze week" getekend.
  const ENTERED_ON = new Date('2026-11-26T13:00:00.000Z');
  const days = ['16', '17', '18', '19', '20'].map((day) => new Date(`2026-11-${day}T06:30:00.000Z`));

  function salmaWorkOrders() {
    return [
      ...days.map((workedAt, index) =>
        workOrder({ id: `wo-${index + 1}`, createdByEmployeeId: PETER, createdAt: ENTERED_ON, workedAt }),
      ),
      workOrder({ id: 'wo-6', createdByEmployeeId: PETER, createdAt: ENTERED_ON, workedAt: ENTERED_ON }),
    ];
  }

  it('splitst per gewerkte week en toont de oudste week eerst', async () => {
    const { prisma } = createFakePrisma(salmaWorkOrders());
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    const result = await service.listPendingForEmployee(PETER, PROJECT_ID);

    expect(result.weekStartDate.toISOString().slice(0, 10)).toBe('2026-11-16');
    expect(result.availableWeeks.map((week) => [week.weekStartDate.toISOString().slice(0, 10), week.workOrderCount])).toEqual([
      ['2026-11-16', 5],
      ['2026-11-23', 1],
    ]);
    expect(result.workOrderIds.sort()).toEqual(['wo-1', 'wo-2', 'wo-3', 'wo-4', 'wo-5']);
  });

  it('tekent enkel de gekozen week, en laat uitgesloten werkbonnen openstaan', async () => {
    const { prisma, workOrders } = createFakePrisma(salmaWorkOrders());
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    const result = await service.signCurrentWeek(PROJECT_ID, {
      ...SIGN_INPUT,
      weekStartDate: new Date(Date.UTC(2026, 10, 16)),
      excludedWorkOrderIds: ['wo-3'],
    });

    expect(result.workOrderIds.sort()).toEqual(['wo-1', 'wo-2', 'wo-4', 'wo-5']);
    expect(workOrders.get('wo-3')?.status).toBe('DRAFT');
    expect(workOrders.get('wo-6')?.status).toBe('DRAFT');
  });

  it('weigert als alle werkbonnen van de week uitgesloten zijn', async () => {
    const { prisma } = createFakePrisma(salmaWorkOrders());
    const service = new WeeklyApprovalService(prisma, createFakeStorage());

    await expect(
      service.signCurrentWeek(PROJECT_ID, {
        ...SIGN_INPUT,
        weekStartDate: new Date(Date.UTC(2026, 10, 23)),
        excludedWorkOrderIds: ['wo-6'],
      }),
    ).rejects.toMatchObject({ code: 'WEEKLY_APPROVAL_NO_PENDING_WORK_ORDERS' });
  });

  it('weekgrenzen volgen de Belgische kalenderdag (zondag 23:30 lokale tijd hoort nog bij die week)', () => {
    // Zondag 22/11 23:30 in Brussel = 22:30 UTC.
    const { weekStartDate } = WeeklyApprovalService.weekBoundsOf(new Date('2026-11-22T22:30:00.000Z'));
    expect(weekStartDate.toISOString().slice(0, 10)).toBe('2026-11-16');
    // Maandag 23/11 00:30 in Brussel = zondag 23:30 UTC — al de volgende week.
    const next = WeeklyApprovalService.weekBoundsOf(new Date('2026-11-22T23:30:00.000Z'));
    expect(next.weekStartDate.toISOString().slice(0, 10)).toBe('2026-11-23');
  });
});
