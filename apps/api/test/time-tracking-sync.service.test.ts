import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { TimeTrackingSyncService } from '../src/modules/teamleader/time-tracking-sync.service';
import { TeamleaderApiError, type TeamleaderClient } from '../src/modules/teamleader/teamleader-client.service';
import type { MilestoneSyncService } from '../src/modules/teamleader/milestone-sync.service';
import type { ProjectTaskSyncService } from '../src/modules/teamleader/project-task-sync.service';

/**
 * Unit-tests voor de kern van business rule 5 (idempotentie) en de
 * pauzetijd-aftrek uit sectie 14 — met een fake-Prisma (enkel timeEntry.update/
 * updateMany en workOrder.findUniqueOrThrow, precies wat deze service
 * gebruikt) en een fake TeamleaderClient/MilestoneSyncService.
 */

interface FakeTimeEntry {
  id: string;
  startedAt: Date;
  endedAt: Date | null;
  pausedSeconds: number;
  description: string | null;
  syncStatus: string;
  teamleaderTimeTrackingId?: string | null;
  syncError?: string | null;
  employee: { displayName: string; user: { teamleaderUserId: string | null } };
}

function createFakePrisma(workOrder: {
  id: string;
  projectId: string;
  description: string | null;
  timeEntries: FakeTimeEntry[];
  teamleaderModule?: 'LEGACY' | 'PROJECTS_V2';
}) {
  const entries = new Map(workOrder.timeEntries.map((e) => [e.id, { ...e }]));

  const prisma = {
    workOrder: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        if (where.id !== workOrder.id) throw new Error('werkbon niet gevonden');
        return {
          id: workOrder.id,
          projectId: workOrder.projectId,
          description: workOrder.description,
          project: { id: workOrder.projectId, teamleaderModule: workOrder.teamleaderModule ?? 'LEGACY' },
          timeEntries: Array.from(entries.values()).map((timeEntry) => ({ timeEntry })),
        };
      }),
    },
    timeEntry: {
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeTimeEntry> }) => {
        const existing = entries.get(where.id);
        if (!existing) throw new Error('tijdsregistratie niet gevonden');
        Object.assign(existing, data);
        return { ...existing };
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<FakeTimeEntry> }) => {
        let count = 0;
        for (const id of where.id.in) {
          const existing = entries.get(id);
          if (existing) {
            Object.assign(existing, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
  };

  return { prisma: prisma as unknown as PrismaClient, getEntry: (id: string) => entries.get(id) };
}

function fakeClient(post: (...args: unknown[]) => Promise<unknown>): TeamleaderClient {
  return { post: vi.fn(post), listAll: vi.fn() } as unknown as TeamleaderClient;
}

function fakeMilestoneSync(teamleaderId: string | (() => Promise<string>)): MilestoneSyncService {
  return {
    resolveOrCreateTeamleaderMilestoneId: vi.fn(async () => (typeof teamleaderId === 'string' ? teamleaderId : teamleaderId())),
  } as unknown as MilestoneSyncService;
}

function fakeTaskSync(teamleaderId: string): ProjectTaskSyncService {
  return {
    resolveOrCreateTeamleaderTaskId: vi.fn(async () => teamleaderId),
  } as unknown as ProjectTaskSyncService;
}

const employee = (teamleaderUserId: string | null = 'tl-user-peter') => ({
  displayName: 'Peter Janssens',
  user: { teamleaderUserId },
});

describe('TimeTrackingSyncService', () => {
  it('is idempotent (business rule 5): een reeds SYNCED registratie wordt nooit opnieuw gepost', async () => {
    const { prisma } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te1',
          startedAt: new Date('2026-08-24T08:00:00Z'),
          endedAt: new Date('2026-08-24T10:17:00Z'),
          pausedSeconds: 0,
          description: 'Onderhoud uitgevoerd.',
          syncStatus: 'SYNCED',
          employee: employee(),
        },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'tl-time-1' } }));
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo1');

    expect(result).toEqual({ success: true, message: null });
    expect(client.post).not.toHaveBeenCalled();
  });

  it('trekt de pauzetijd af van de wandklok-duur (started_at + duration, niet ended_at)', async () => {
    const { prisma } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te1',
          startedAt: new Date('2026-08-24T08:00:00Z'),
          endedAt: new Date('2026-08-24T10:17:00Z'), // 2u17
          pausedSeconds: 17 * 60, // 17 min pauze → netto 2u00
          description: 'Onderhoud uitgevoerd. Filters gereinigd.',
          syncStatus: 'PENDING',
          employee: employee(),
        },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'tl-time-1' } }));
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo1');

    expect(result).toEqual({ success: true, message: null });
    expect(client.post).toHaveBeenCalledWith(
      'timeTracking.add',
      expect.objectContaining({
        started_at: '2026-08-24T08:00:00+00:00',
        duration: 2 * 60 * 60, // 2 uur netto, pauze reeds afgetrokken
        subject: { type: 'milestone', id: 'tl-m1' },
        user_id: 'tl-user-peter',
        invoiceable: true,
        // Gedeeld Teamleader-account voor alle uploads (zie buildTeamleaderDescription):
        // de echte uitvoerder moet daarom vooraan in de omschrijving staan.
        description: 'Peter Janssens — Onderhoud uitgevoerd. Filters gereinigd.',
      }),
    );
  });

  it('zet enkel de naam van de uitvoerder in de omschrijving wanneer er geen eigen tekst is (gedeeld Teamleader-account)', async () => {
    const { prisma } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te1',
          startedAt: new Date('2026-08-24T08:00:00Z'),
          endedAt: new Date('2026-08-24T09:00:00Z'),
          pausedSeconds: 0,
          description: null,
          syncStatus: 'PENDING',
          employee: employee(),
        },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'tl-time-1' } }));
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    await service.syncWorkOrder('wo1');

    expect(client.post).toHaveBeenCalledWith('timeTracking.add', expect.objectContaining({ description: 'Peter Janssens' }));
  });

  it('markeert alle nog-niet-gesynchroniseerde registraties als FAILED wanneer de milestone niet bepaald kan worden', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te1',
          startedAt: new Date(),
          endedAt: new Date(),
          pausedSeconds: 0,
          description: null,
          syncStatus: 'PENDING',
          employee: employee(),
        },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'x' } }));
    const milestoneSync = {
      resolveOrCreateTeamleaderMilestoneId: vi.fn(async () => {
        throw new Error('Er is nog geen werkbon-uren-milestone geconfigureerd voor dit project.');
      }),
    } as unknown as MilestoneSyncService;
    const service = new TimeTrackingSyncService(prisma, client, milestoneSync, fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo1');

    expect(result.success).toBe(false);
    expect(getEntry('te1')?.syncStatus).toBe('FAILED');
    expect(client.post).not.toHaveBeenCalled();
  });

  it('markeert een registratie als FAILED (met mensentaal-boodschap) wanneer de werknemer niet aan een Teamleader-gebruiker gekoppeld is, en gaat door met de andere registraties', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te-niet-gekoppeld',
          startedAt: new Date('2026-08-24T08:00:00Z'),
          endedAt: new Date('2026-08-24T10:00:00Z'),
          pausedSeconds: 0,
          description: null,
          syncStatus: 'PENDING',
          employee: employee(null),
        },
        {
          id: 'te-wel-gekoppeld',
          startedAt: new Date('2026-08-24T08:00:00Z'),
          endedAt: new Date('2026-08-24T10:00:00Z'),
          pausedSeconds: 0,
          description: null,
          syncStatus: 'PENDING',
          employee: employee('tl-user-wannes'),
        },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'tl-time-ok' } }));
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo1');

    expect(result.success).toBe(false);
    expect(getEntry('te-niet-gekoppeld')?.syncStatus).toBe('FAILED');
    expect(getEntry('te-niet-gekoppeld')?.syncError).toContain('Peter Janssens');
    expect(getEntry('te-wel-gekoppeld')?.syncStatus).toBe('SYNCED'); // niet geblokkeerd door de andere mislukking
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('markeert een registratie als FAILED bij een Teamleader-API-fout, zonder de andere registraties te blokkeren', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        { id: 'te-faalt', startedAt: new Date('2026-08-24T08:00:00Z'), endedAt: new Date('2026-08-24T09:00:00Z'), pausedSeconds: 0, description: null, syncStatus: 'PENDING', employee: employee('tl-user-peter') },
        { id: 'te-lukt', startedAt: new Date('2026-08-24T08:00:00Z'), endedAt: new Date('2026-08-24T09:00:00Z'), pausedSeconds: 0, description: null, syncStatus: 'PENDING', employee: employee('tl-user-wannes') },
      ],
    });
    let call = 0;
    const client = fakeClient(async () => {
      call += 1;
      if (call === 1) throw new TeamleaderApiError(422, 'timeTracking.add', 'timeTracking.add gaf 422 terug');
      return { data: { id: 'tl-time-ok' } };
    });
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo1');

    expect(result.success).toBe(false);
    expect(getEntry('te-faalt')?.syncStatus).toBe('FAILED');
    expect(getEntry('te-lukt')?.syncStatus).toBe('SYNCED');
  });

  it('slaat het Teamleader time-tracking-ID en een payload-hash op bij een geslaagde sync', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo1',
      projectId: 'p1',
      description: null,
      timeEntries: [
        { id: 'te1', startedAt: new Date('2026-08-24T08:00:00Z'), endedAt: new Date('2026-08-24T09:00:00Z'), pausedSeconds: 0, description: null, syncStatus: 'PENDING', employee: employee() },
      ],
    });
    const client = fakeClient(async () => ({ data: { id: 'tl-time-42' } }));
    const service = new TimeTrackingSyncService(prisma, client, fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    await service.syncWorkOrder('wo1');

    const entry = getEntry('te1');
    expect(entry?.syncStatus).toBe('SYNCED');
    expect(entry?.teamleaderTimeTrackingId).toBe('tl-time-42');
  });
  it('fase 39: boekt uren van een Projects V2-project op de werkbon-urentaak (nextgenTask), nooit via milestones', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo-v2',
      projectId: 'p-v2',
      description: 'Onderhoud',
      teamleaderModule: 'PROJECTS_V2',
      timeEntries: [
        {
          id: 'te-v2',
          startedAt: new Date('2026-11-16T06:30:00Z'),
          endedAt: new Date('2026-11-16T15:00:00Z'),
          pausedSeconds: 1800,
          description: null,
          syncStatus: 'PENDING',
          employee: employee(),
        },
      ],
    });
    const post = vi.fn(async () => ({ data: { id: 'tl-time-v2' } }));
    const client = fakeClient(post);
    const milestoneSync = fakeMilestoneSync('tl-m1');
    const service = new TimeTrackingSyncService(prisma, client, milestoneSync, fakeTaskSync('tl-task-42'));

    const result = await service.syncWorkOrder('wo-v2');

    expect(result.success).toBe(true);
    expect(milestoneSync.resolveOrCreateTeamleaderMilestoneId).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(
      'timeTracking.add',
      expect.objectContaining({ subject: { type: 'nextgenTask', id: 'tl-task-42' }, duration: 8 * 3600 }),
    );
    expect(getEntry('te-v2')?.syncStatus).toBe('SYNCED');
  });

  it('fase 39: werkt een registratie die al in Teamleader stond bij (timeTracking.update), voegt geen tweede toe', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo-re',
      projectId: 'p-v2',
      description: null,
      teamleaderModule: 'PROJECTS_V2',
      timeEntries: [
        {
          id: 'te-re',
          startedAt: new Date('2026-11-17T06:30:00Z'),
          endedAt: new Date('2026-11-17T15:00:00Z'),
          pausedSeconds: 1800,
          description: null,
          syncStatus: 'PENDING',
          teamleaderTimeTrackingId: 'tl-time-bestaand',
          employee: employee(),
        },
      ],
    });
    const post = vi.fn(async () => ({}));
    const service = new TimeTrackingSyncService(prisma, fakeClient(post), fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo-re');

    expect(result.success).toBe(true);
    expect(post).toHaveBeenCalledWith('timeTracking.update', expect.objectContaining({ id: 'tl-time-bestaand', duration: 8 * 3600 }));
    expect(post).not.toHaveBeenCalledWith('timeTracking.add', expect.anything());
    expect(getEntry('te-re')?.teamleaderTimeTrackingId).toBe('tl-time-bestaand');
    expect(getEntry('te-re')?.syncStatus).toBe('SYNCED');
  });

  it('fase 39: voegt opnieuw toe als de registratie in Teamleader intussen verwijderd werd (404 bij update)', async () => {
    const { prisma, getEntry } = createFakePrisma({
      id: 'wo-404',
      projectId: 'p1',
      description: null,
      timeEntries: [
        {
          id: 'te-404',
          startedAt: new Date('2026-11-17T06:30:00Z'),
          endedAt: new Date('2026-11-17T15:00:00Z'),
          pausedSeconds: 0,
          description: null,
          syncStatus: 'PENDING',
          teamleaderTimeTrackingId: 'tl-weg',
          employee: employee(),
        },
      ],
    });
    const post = vi.fn(async (endpoint: unknown) => {
      if (endpoint === 'timeTracking.update') throw new TeamleaderApiError(404, 'timeTracking.update', 'niet gevonden');
      return { data: { id: 'tl-nieuw' } };
    });
    const service = new TimeTrackingSyncService(prisma, fakeClient(post), fakeMilestoneSync('tl-m1'), fakeTaskSync('tl-task-1'));

    const result = await service.syncWorkOrder('wo-404');

    expect(result.success).toBe(true);
    expect(getEntry('te-404')?.teamleaderTimeTrackingId).toBe('tl-nieuw');
  });
});
