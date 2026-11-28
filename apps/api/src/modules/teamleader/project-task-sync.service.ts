import type { PrismaClient } from '@prisma/client';
import { ProjectErrors, TeamleaderErrors } from '../../errors';
import { TeamleaderApiError, type TeamleaderClient } from './teamleader-client.service';

/**
 * Fase 39 — Projects V2 ("nextgen"-projecten). Klantmelding 26/11/2026:
 * "milestones.list gaf 403: You have no access to this module". Swatt werkt
 * met Projects V2 (bevestigd door Steven, 28/11/2026), en daar bestaan geen
 * milestones. De urensync liep tot nu altijd via milestones (zie
 * MilestoneSyncService), dus elke werkbon bleef op "Synchronisatie mislukt".
 *
 * In V2 boeken we de uren daarom op een projecttaak (`nextgenTask`):
 *  - takenlijst van een project: `projects-v2/projectLines.list` (enkel
 *    `{id, type}`-paren, gefilterd op `nextgenTask`) + `projects-v2/tasks.list`
 *    met `filter.ids` voor de titels (tasks.list zelf filtert niet op project);
 *  - automatisch aanmaken: `projects-v2/tasks.create` (enkel `project_id` en
 *    `title` verplicht — geen verantwoordelijke nodig, anders dan milestones).
 * Beide geverifieerd tegen het officiële blueprint (apiary.apib, 28/11/2026).
 *
 * LET OP — niet in het officiële blueprint: `timeTracking.add` vermeldt als
 * `subject.type` nog altijd enkel company/contact/event/todo/milestone/ticket.
 * Meerdere werkende integraties boeken V2-uren wel met
 * `subject.type = 'nextgenTask'` (zie TimeTrackingSyncService). Live te
 * bevestigen bij de eerste echte sync; een afwijzing komt volledig in de
 * foutmelding terecht.
 */

export const WORK_ORDER_TASK_TITLE = 'Werkbon-uren (Uurivo)';

interface ProjectLineRow {
  line: { type: 'nextgenTask' | 'nextgenMaterial' | 'nextgenProjectGroup'; id: string };
}

interface ProjectsV2TaskRow {
  id: string;
  title: string;
  status: string;
}

export interface ProjectTaskRecord {
  teamleaderId: string;
  title: string;
  status: string;
}

export class ProjectTaskSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly client: TeamleaderClient,
  ) {}

  /** Live opvraging van de taken van een V2-project (voor de keuzelijst op Backoffice → Projecten). */
  async listTasksForProject(projectId: string): Promise<ProjectTaskRecord[]> {
    const project = await this.requireV2Project(projectId);
    try {
      return await this.fetchTasks(project.teamleaderId);
    } catch (err) {
      throw this.wrap(err);
    }
  }

  /** Supervisor kiest de taak die de werkbon-uren ontvangt. `null` = geen keuze (de sync maakt dan zelf een taak aan). */
  async setProjectTask(projectId: string, teamleaderTaskId: string | null): Promise<{ teamleaderId: string; title: string } | null> {
    const project = await this.requireV2Project(projectId);
    if (!teamleaderTaskId) {
      await this.prisma.project.update({
        where: { id: projectId },
        data: { timeTrackingTaskTeamleaderId: null, timeTrackingTaskTitle: null },
      });
      return null;
    }
    let tasks: ProjectTaskRecord[];
    try {
      tasks = await this.fetchTasks(project.teamleaderId);
    } catch (err) {
      throw this.wrap(err);
    }
    const task = tasks.find((row) => row.teamleaderId === teamleaderTaskId);
    if (!task) {
      throw ProjectErrors.notFound();
    }
    await this.prisma.project.update({
      where: { id: projectId },
      data: { timeTrackingTaskTeamleaderId: task.teamleaderId, timeTrackingTaskTitle: task.title },
    });
    return { teamleaderId: task.teamleaderId, title: task.title };
  }

  /**
   * Gebruikt door TimeTrackingSyncService. Volgorde:
   *  1. de gekozen taak (als ze nog bestaat in Teamleader);
   *  2. een bestaande taak met de titel "Werkbon-uren (Uurivo)" — belangrijk
   *     omdat de testdatabank al meermaals opnieuw aangemaakt werd: zo maken
   *     we nooit een tweede werkbon-urentaak aan op hetzelfde project;
   *  3. anders een nieuwe taak aanmaken.
   */
  async resolveOrCreateTeamleaderTaskId(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: projectId } });

    let tasks: ProjectTaskRecord[];
    try {
      tasks = await this.fetchTasks(project.teamleaderId);
    } catch (err) {
      throw this.wrap(err);
    }

    if (project.timeTrackingTaskTeamleaderId && tasks.some((task) => task.teamleaderId === project.timeTrackingTaskTeamleaderId)) {
      return project.timeTrackingTaskTeamleaderId;
    }

    const existing = tasks.find((task) => task.title === WORK_ORDER_TASK_TITLE);
    if (existing) {
      await this.remember(projectId, existing.teamleaderId, existing.title);
      return existing.teamleaderId;
    }

    let created: { data: { id: string } };
    try {
      created = await this.client.post<{ data: { id: string } }>('projects-v2/tasks.create', {
        project_id: project.teamleaderId,
        title: WORK_ORDER_TASK_TITLE,
        description: 'Automatisch aangemaakt door Uurivo: verzamelpunt voor de uren van ondertekende werkbonnen.',
      });
    } catch (err) {
      throw this.wrap(err);
    }
    await this.remember(projectId, created.data.id, WORK_ORDER_TASK_TITLE);
    return created.data.id;
  }

  private async remember(projectId: string, teamleaderId: string, title: string): Promise<void> {
    await this.prisma.project.update({
      where: { id: projectId },
      data: { timeTrackingTaskTeamleaderId: teamleaderId, timeTrackingTaskTitle: title },
    });
  }

  private async fetchTasks(teamleaderProjectId: string): Promise<ProjectTaskRecord[]> {
    const lines = await this.client.post<{ data: ProjectLineRow[] }>('projects-v2/projectLines.list', {
      project_id: teamleaderProjectId,
      filter: { types: ['nextgenTask'] },
    });
    const ids = lines.data.filter((row) => row.line.type === 'nextgenTask').map((row) => row.line.id);
    if (ids.length === 0) return [];
    const rows = await this.client.listAll<ProjectsV2TaskRow>('projects-v2/tasks.list', { filter: { ids } });
    return rows
      .map((row) => ({ teamleaderId: row.id, title: row.title, status: row.status }))
      .sort((a, b) => a.title.localeCompare(b.title, 'nl'));
  }

  private async requireV2Project(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project || project.isArchivedInTl) {
      throw ProjectErrors.notFound();
    }
    if (project.teamleaderModule !== 'PROJECTS_V2') {
      throw TeamleaderErrors.syncFailed(
        'dit project komt uit de oude projectenmodule (V1). Gebruik daar de milestones, of zet de projectenmodule op V2 in Instellingen → Teamleader-integratie en synchroniseer de projecten opnieuw.',
      );
    }
    return project;
  }

  private wrap(err: unknown): Error {
    if (err instanceof TeamleaderApiError) return TeamleaderErrors.syncFailed(err.message);
    return err instanceof Error ? err : TeamleaderErrors.syncFailed('onbekende fout');
  }
}
