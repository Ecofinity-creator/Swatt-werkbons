import {
  roleAtLeast,
  type ListWorkOrderDraftsResponseBody,
  type ListWorkOrderSyncIssuesResponseBody,
  type ListWorkOrdersOverviewResponseBody,
  type SendWorkOrderPdfResponseBody,
  type WorkOrderOverviewItemSummary,
  type WorkOrderPhotoSummary,
  type WorkOrderResponseBody,
  type WorkOrderSummary,
  type WorkOrderSyncIssueSummary,
} from '@swatt/shared-types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuthErrors, WorkOrderErrors } from '../../errors';
import type { PrismaClient } from '@prisma/client';
import { CompanySettingsService } from '../company-settings/company-settings.service';
import { computeKmAmountCents, type DistanceService } from '../distance/distance.service';
import { requireRole } from '../rbac/rbac.middleware';
import { DatabaseStorageService, type StorageService } from '../storage/storage.service';
import type { WorkOrderOverviewItemRecord, WorkOrderPhotoRecord, WorkOrderRecord } from './work-order.service';
import { WorkOrderService, deriveTimeTrackingSyncError, deriveTimeTrackingSyncStatus } from './work-order.service';
import { WorkOrderPdfService } from './work-order-pdf.service';
import { WorkOrderPhotoService } from './work-order-photo.service';
import { WorkOrderSignatureService } from './work-order-signature.service';
import { WeeklyApprovalService } from './weekly-approval.service';
import {
  addWorkOrderPhotoBodySchema,
  createWorkOrderBodySchema,
  listWorkOrderDraftsQuerySchema,
  listWorkOrdersOverviewQuerySchema,
  signWorkOrderBodySchema,
  workOrderIdParamsSchema,
  workOrderPhotoParamsSchema,
} from './work-order.schemas';

// Body-limieten hierboven op Fastify's default van 1MB (zie app.ts voor de
// nette 413-foutmelding bij FST_ERR_CTP_BODY_TOO_LARGE). Ruim boven de
// zod-groottelimieten in work-order.schemas.ts (base64 is ~1,33x de ruwe
// bytegrootte) zodat een geldige upload nooit op de HTTP-laag sneuvelt vóór
// de eigen, mensentaal-foutmelding van zod kan triggeren.
const ADD_PHOTO_BODY_LIMIT = 12 * 1024 * 1024;
const SIGN_BODY_LIMIT = 5 * 1024 * 1024;

export default async function workOrderRoutes(app: FastifyInstance): Promise<void> {
  const service = new WorkOrderService(app.prisma);
  const storage: StorageService = new DatabaseStorageService(app.prisma);
  const photoService = new WorkOrderPhotoService(app.prisma, storage);
  const companySettingsService = new CompanySettingsService(app.prisma);
  const signatureService = new WorkOrderSignatureService(app.prisma, storage);
  const pdfService = new WorkOrderPdfService(app.prisma, storage, service, companySettingsService);
  const auditLogService = new AuditLogService(app.prisma);
  const weeklyApprovalService = new WeeklyApprovalService(app.prisma, storage);

  app.post('/work-orders', { preHandler: [app.authenticate] }, async (request, reply): Promise<WorkOrderResponseBody> => {
    const employeeId = requireEmployeeId(request);
    const body = createWorkOrderBodySchema.parse(request.body);
    const workOrder = await service.create(employeeId, body.projectId, body.timeEntryIds, body.description ?? null);
    reply.code(201);
    return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
  });

  /**
   * Op vraag (3/9/2026): "hoe kan de installateur naar de niet-getekende
   * werkbonnen van zijn klant gaan zonder een nieuwe aan te maken" — zie
   * WorkOrderService.listDraftsForEmployeeOnProject() voor de volledige
   * toelichting. Enkel de eigen (mee-uitgevoerde) DRAFT-werkbonnen van dit
   * project.
   */
  app.get(
    '/work-orders/drafts',
    { preHandler: [app.authenticate] },
    async (request): Promise<ListWorkOrderDraftsResponseBody> => {
      const employeeId = requireEmployeeId(request);
      const query = listWorkOrderDraftsQuerySchema.parse(request.query);
      const drafts = await service.listDraftsForEmployeeOnProject(employeeId, query.projectId);
      return {
        workOrders: drafts.map((draft) => ({
          id: draft.id,
          workOrderNumber: draft.workOrderNumber,
          description: draft.description,
          createdAt: draft.createdAt.toISOString(),
          totalSeconds: draft.totalSeconds,
        })),
      };
    },
  );

  /**
   * Fase 11/sectie 20: "Mijn werkbonnen" — de eigen volledige geschiedenis
   * (alle statussen, alle projecten), i.p.v. enkel de openstaande DRAFT-
   * werkbonnen van één project hierboven.
   */
  app.get(
    '/work-orders/mine',
    { preHandler: [app.authenticate] },
    async (request): Promise<ListWorkOrdersOverviewResponseBody> => {
      const employeeId = requireEmployeeId(request);
      const workOrders = await service.listForEmployee(employeeId);
      return { workOrders: workOrders.map(toOverviewSummary) };
    },
  );

  /**
   * Sectie 20: "Werkbonnenoverzicht" — SUPERVISOR+, alle werkbonnen met
   * filters. Zie WorkOrderService.listForAdmin() voor de volledige
   * toelichting bij de filterkeuzes.
   */
  app.get(
    '/admin/work-orders',
    { preHandler: [app.authenticate, requireRole('SUPERVISOR')] },
    async (request): Promise<ListWorkOrdersOverviewResponseBody> => {
      const query = listWorkOrdersOverviewQuerySchema.parse(request.query);
      const workOrders = await service.listForAdmin({
        status: query.status,
        projectId: query.projectId,
        employeeId: query.employeeId,
        signed: query.signed,
        teamleaderUploadStatus: query.teamleaderUploadStatus,
        from: query.from ? new Date(query.from) : undefined,
        to: query.to ? new Date(`${query.to}T23:59:59`) : undefined,
      });
      return { workOrders: workOrders.map(toOverviewSummary) };
    },
  );

  app.get('/work-orders/:id', { preHandler: [app.authenticate] }, async (request): Promise<WorkOrderResponseBody> => {
    const params = workOrderIdParamsSchema.parse(request.params);
    const workOrder = await service.get(params.id);
    requireWorkOrderAccess(request, workOrder);
    return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
  });

  app.post(
    '/work-orders/:id/photos',
    { preHandler: [app.authenticate], bodyLimit: ADD_PHOTO_BODY_LIMIT },
    async (request, reply): Promise<WorkOrderResponseBody> => {
      const employeeId = requireEmployeeId(request);
      const params = workOrderIdParamsSchema.parse(request.params);
      const body = addWorkOrderPhotoBodySchema.parse(request.body);

      await photoService.add(employeeId, params.id, {
        category: body.category ?? null,
        description: body.description ?? null,
        optimized: { data: Buffer.from(body.optimizedDataBase64, 'base64'), mimeType: body.optimizedMimeType },
        thumbnail: { data: Buffer.from(body.thumbnailDataBase64, 'base64'), mimeType: body.thumbnailMimeType },
      });

      const workOrder = await service.get(params.id);
      reply.code(201);
      return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  app.post(
    '/work-orders/:id/photos/:photoId/remove',
    { preHandler: [app.authenticate] },
    async (request): Promise<WorkOrderResponseBody> => {
      const employeeId = requireEmployeeId(request);
      const params = workOrderPhotoParamsSchema.parse(request.params);

      await photoService.remove(employeeId, params.id, params.photoId);

      const workOrder = await service.get(params.id);
      return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  /**
   * Fase 39 — een niet-ondertekende werkbon verwijderen (bv. per ongeluk
   * START/STOP: "werkbon van 0 minuten"). Zie WorkOrderService.discardDraft()
   * voor wie wat mag. Altijd in het auditlog, met het verwijderde nummer en de duur.
   */
  app.post('/work-orders/:id/discard', { preHandler: [app.authenticate] }, async (request) => {
    const user = request.currentUser;
    if (!user) {
      throw AuthErrors.notAuthenticated();
    }
    const params = workOrderIdParamsSchema.parse(request.params);
    const result = await service.discardDraft(params.id, {
      employeeId: user.employee?.id ?? null,
      isSupervisor: roleAtLeast(user.role, 'SUPERVISOR'),
    });
    await auditLogService.record({
      actorUserId: user.id,
      action: 'WORK_ORDER_DISCARDED',
      entityType: 'WorkOrder',
      entityId: params.id,
      metadata: {
        workOrderNumber: result.workOrderNumber,
        totalSeconds: result.totalSeconds,
        timeEntryIds: result.timeEntryIds,
      },
    });
    return { success: true };
  });

  /**
   * Fase 39 — ondertekende werkbon heropenen (SUPERVISOR+). Bij weekondertekening
   * gaat de hele week terug open (één handtekening dekt alle werkbonnen ervan).
   */
  app.post(
    '/work-orders/:id/reopen',
    { preHandler: [app.authenticate, requireRole('SUPERVISOR')] },
    async (request): Promise<WorkOrderResponseBody> => {
      const params = workOrderIdParamsSchema.parse(request.params);
      const result = await service.reopenSigned(params.id);
      if (result.weeklyApprovalId) {
        await weeklyApprovalService.reopen(result.weeklyApprovalId);
      }
      await auditLogService.record({
        actorUserId: request.currentUser?.id ?? null,
        action: result.weeklyApprovalId ? 'WEEKLY_APPROVAL_REOPENED' : 'WORK_ORDER_REOPENED',
        entityType: result.weeklyApprovalId ? 'WeeklyApproval' : 'WorkOrder',
        entityId: result.weeklyApprovalId ?? params.id,
        metadata: { workOrderNumber: result.workOrderNumber },
      });
      const workOrder = await service.get(params.id);
      return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  app.post(
    '/work-orders/:id/sign',
    { preHandler: [app.authenticate], bodyLimit: SIGN_BODY_LIMIT },
    async (request, reply): Promise<WorkOrderResponseBody> => {
      const employeeId = requireEmployeeId(request);
      const params = workOrderIdParamsSchema.parse(request.params);
      const body = signWorkOrderBodySchema.parse(request.body);
      const userId = request.currentUser?.id;
      if (!userId) {
        throw AuthErrors.notAuthenticated();
      }

      await signatureService.sign(employeeId, params.id, {
        signerName: body.signerName,
        signerFunction: body.signerFunction ?? null,
        requestedByUserId: userId,
        ipAddress: request.ip ?? null,
        image: { data: Buffer.from(body.signatureDataBase64, 'base64'), mimeType: body.mimeType },
        // Klantvraag 10/9/2026 — manuele km-correctie, ingevuld in km op het
        // scherm, hier omgezet naar meter (zelfde eenheid als de rest van de
        // km-berekening, zie distance.service.ts).
        kmDistanceOneWayMetersOverride:
          body.kmDistanceOneWayMetersOverrideKm != null ? Math.round(body.kmDistanceOneWayMetersOverrideKm * 1000) : null,
      });
      await auditLogService.record({
        actorUserId: userId,
        action: 'WORK_ORDER_SIGNED',
        entityType: 'WorkOrder',
        entityId: params.id,
        metadata: { signerName: body.signerName },
      });

      // Phase 8 — de PDF wordt automatisch gegenereerd meteen na ondertekenen
      // (sectie 34, stappen 3-5). `generate()` gooit zelf nooit verder (zie
      // work-order-pdf.service.ts) — bij een mislukking staat de reeds
      // ondertekende, immutable werkbon gewoon met pdfStatus PDF_FAILED in de
      // response, met "PDF opnieuw genereren" als handmatige herstelactie.
      await pdfService.generate(params.id);

      // Phase 9 — meteen daarna de Teamleader-sync inplannen (sectie 34,
      // stappen 6-8: tijdregistraties + PDF naar Teamleader). Dit gebeurt
      // asynchroon via de queue (SyncJobService) — het antwoord op deze
      // request wacht daar niet op, de werkbon toont meteen status
      // SYNC_PENDING en de UI kan nadien pollen/vernieuwen.
      await app.syncJobService.enqueueForWorkOrder(params.id);

      const workOrder = await service.get(params.id);
      reply.code(201);
      return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  /**
   * Phase 9 — handmatige herstelactie (sectie 13: "Administrator moet
   * handmatig: Opnieuw synchroniseren kunnen kiezen"), voor de
   * tijdregistratie- én PDF-upload-sync samen (SyncJobService.retry() slaat
   * reeds geslaagde onderdelen automatisch over). SUPERVISOR+, zelfde reden
   * als PDF-regeneratie hierboven (sectie 4: "synchronisatiefouten behandelen").
   */
  app.post(
    '/work-orders/:id/sync/retry',
    { preHandler: [app.authenticate] },
    async (request): Promise<WorkOrderResponseBody> => {
      const user = request.currentUser;
      if (!user || !roleAtLeast(user.role, 'SUPERVISOR')) {
        throw AuthErrors.insufficientRole();
      }
      const params = workOrderIdParamsSchema.parse(request.params);

      const workOrder = await service.get(params.id);
      if (workOrder.status === 'DRAFT' || workOrder.status === 'READY_FOR_SIGNATURE') {
        throw WorkOrderErrors.notSignedForSync();
      }

      await app.syncJobService.retry(params.id);

      const refreshed = await service.get(params.id);
      return { workOrder: await toSummary(storage, refreshed, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  /**
   * Phase 9 — overzicht "Synchronisatiefouten" (sectie 4/13). SUPERVISOR+,
   * zelfde rechten als de rest van het sync-beheer.
   */
  app.get(
    '/admin/work-orders/sync-issues',
    { preHandler: [app.authenticate] },
    async (request): Promise<ListWorkOrderSyncIssuesResponseBody> => {
      const user = request.currentUser;
      if (!user || !roleAtLeast(user.role, 'SUPERVISOR')) {
        throw AuthErrors.insufficientRole();
      }
      const workOrders = await service.listSyncIssues();
      return { workOrders: workOrders.map(toSyncIssueSummary) };
    },
  );

  /**
   * Phase 8 — handmatige herstelactie (sectie 13: "Administrator moet
   * handmatig: Opnieuw synchroniseren kunnen kiezen", hier toegepast op
   * PDF-generatie specifiek). SUPERVISOR+ omdat zij per sectie 4
   * "synchronisatiefouten behandelen".
   */
  app.post(
    '/work-orders/:id/pdf/regenerate',
    { preHandler: [app.authenticate] },
    async (request): Promise<WorkOrderResponseBody> => {
      const user = request.currentUser;
      if (!user || !roleAtLeast(user.role, 'SUPERVISOR')) {
        throw AuthErrors.insufficientRole();
      }
      const params = workOrderIdParamsSchema.parse(request.params);

      await pdfService.generate(params.id);

      const workOrder = await service.get(params.id);
      return { workOrder: await toSummary(storage, workOrder, companySettingsService, app.distanceService, app.prisma) };
    },
  );

  /** Phase 8 — downloadt de gegenereerde PDF zelf (i.p.v. enkel de metadata in WorkOrderSummary). Zelfde toegangsregels als GET /work-orders/:id. */
  app.get('/work-orders/:id/pdf', { preHandler: [app.authenticate] }, async (request, reply) => {
    const params = workOrderIdParamsSchema.parse(request.params);
    const workOrder = await service.get(params.id);
    requireWorkOrderAccess(request, workOrder);

    if (workOrder.pdfStatus !== 'PDF_READY' || !workOrder.pdfFileKey) {
      throw WorkOrderErrors.pdfNotReady();
    }

    const file = await storage.read(workOrder.pdfFileKey);
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `inline; filename="${workOrder.pdfFileName ?? 'werkbon.pdf'}"`);
    return reply.send(file.data);
  });

  /**
   * Op vraag (3/9/2026): "PDF via een knop naar de klant sturen" — bewust
   * een expliciete actie (geen automatische verzending zodra de werkbon
   * ondertekend is), zodat de installateur/supervisor zelf beslist wanneer.
   * Zelfde toegangsregels als de PDF-download hierboven.
   */
  app.post(
    '/work-orders/:id/send-to-customer',
    { preHandler: [app.authenticate] },
    async (request): Promise<SendWorkOrderPdfResponseBody> => {
      const params = workOrderIdParamsSchema.parse(request.params);
      const workOrder = await service.get(params.id);
      requireWorkOrderAccess(request, workOrder);

      if (workOrder.status !== 'SIGNED' || workOrder.pdfStatus !== 'PDF_READY' || !workOrder.pdfFileKey) {
        throw WorkOrderErrors.notReadyToSendToCustomer();
      }
      const customerEmail = workOrder.project.customer.email;
      if (!customerEmail) {
        throw WorkOrderErrors.noCustomerEmail();
      }

      const file = await storage.read(workOrder.pdfFileKey);
      await app.emailService.send({
        to: customerEmail,
        subject: `Werkbon ${workOrder.workOrderNumber} — ${workOrder.project.name}`,
        html: buildCustomerPdfEmailHtml(workOrder),
        attachments: [{ filename: workOrder.pdfFileName ?? `${workOrder.workOrderNumber}.pdf`, content: file.data.toString('base64') }],
      });

      const sentAt = new Date();
      await app.prisma.workOrder.update({ where: { id: workOrder.id }, data: { customerEmailSentAt: sentAt } });
      await auditLogService.record({
        actorUserId: request.currentUser!.id,
        action: 'WORK_ORDER_SENT_TO_CUSTOMER',
        entityType: 'WorkOrder',
        entityId: workOrder.id,
        metadata: { workOrderNumber: workOrder.workOrderNumber, customerEmail },
      });

      return { sentAt: sentAt.toISOString(), customerEmail };
    },
  );
}

/** Eenvoudige, nette e-mailtekst — zelfde stijl als auth-emails.ts. */
function buildCustomerPdfEmailHtml(workOrder: WorkOrderRecord): string {
  return `
    <p>Beste,</p>
    <p>In bijlage vindt u de ondertekende werkbon <strong>${escapeHtml(workOrder.workOrderNumber)}</strong> voor project "${escapeHtml(workOrder.project.name)}".</p>
    <p>Met vriendelijke groeten</p>
  `;
}

/** Zelfde minimale HTML-escaping als auth-emails.ts (bewust geen dependency voor iets dat maar op 2 plekken gebeurt). */
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toOverviewSummary(record: WorkOrderOverviewItemRecord): WorkOrderOverviewItemSummary {
  return {
    id: record.id,
    workOrderNumber: record.workOrderNumber,
    status: record.status,
    createdAt: record.createdAt.toISOString(),
    workDate: record.workDate.toISOString(),
    projectId: record.projectId,
    projectName: record.projectName,
    projectNumber: record.projectNumber,
    customerName: record.customerName,
    createdByEmployeeDisplayName: record.createdByEmployeeDisplayName,
    employeeDisplayNames: record.employeeDisplayNames,
    totalSeconds: record.totalSeconds,
    signedAt: record.signedAt ? record.signedAt.toISOString() : null,
    teamleaderUploadStatus: record.teamleaderUploadStatus,
  };
}

function requireEmployeeId(request: FastifyRequest): string {
  const employeeId = request.currentUser?.employee?.id;
  if (!employeeId) {
    throw AuthErrors.notAuthenticated();
  }
  return employeeId;
}

/**
 * SUPERVISOR/ADMIN zien alle werkbonnen (sectie 4). Een EMPLOYEE mag enkel
 * werkbonnen zien die hij zelf aanmaakte of waar hij als tijdsregistratie in
 * voorkomt — bij een niet-toegelaten werkbon geven we dezelfde NOT_FOUND-fout
 * als bij een onbestaande werkbon (zelfde anti-enumeratie-patroon als
 * TimeEntryService.findOwnedEntry), zodat het bestaan van andermans werkbon
 * niet lekt.
 */
function requireWorkOrderAccess(request: FastifyRequest, workOrder: WorkOrderRecord): void {
  const user = request.currentUser;
  if (!user) {
    throw AuthErrors.notAuthenticated();
  }
  if (roleAtLeast(user.role, 'SUPERVISOR')) {
    return;
  }
  const employeeId = user.employee?.id;
  const isParticipant =
    employeeId != null &&
    (workOrder.createdByEmployeeId === employeeId ||
      workOrder.timeEntries.some((link) => link.timeEntry.employeeId === employeeId));
  if (!isParticipant) {
    throw WorkOrderErrors.notFound();
  }
}

async function toPhotoSummary(storage: StorageService, photo: WorkOrderPhotoRecord): Promise<WorkOrderPhotoSummary> {
  const [optimized, thumbnail] = await Promise.all([
    storage.read(photo.optimizedFileKey),
    storage.read(photo.thumbnailFileKey),
  ]);
  return {
    id: photo.id,
    category: (photo.category as WorkOrderPhotoSummary['category']) ?? null,
    description: photo.description,
    optimizedDataUrl: toDataUrl(optimized.mimeType, optimized.data),
    thumbnailDataUrl: toDataUrl(thumbnail.mimeType, thumbnail.data),
    uploadedByEmployeeDisplayName: photo.uploadedByEmployee.displayName,
    createdAt: photo.createdAt.toISOString(),
  };
}

async function toSummary(
  storage: StorageService,
  workOrder: WorkOrderRecord,
  companySettingsService: CompanySettingsService,
  distanceService: DistanceService | null,
  prisma: PrismaClient,
): Promise<WorkOrderSummary> {
  const photos = await Promise.all(workOrder.photos.map((photo) => toPhotoSummary(storage, photo)));

  let signature: WorkOrderSummary['signature'] = null;
  if (workOrder.signature) {
    const image = await storage.read(workOrder.signature.signatureFileKey);
    signature = {
      signerName: workOrder.signature.signerName,
      signerFunction: workOrder.signature.signerFunction,
      signedAt: workOrder.signature.signedAt.toISOString(),
      imageDataUrl: toDataUrl(image.mimeType, image.data),
    };
  }

  // Op vraag (4/9/2026): "bij het ondertekenen wordt de verplaatsing niet
  // getoond aan de klant" — vóór ondertekening staat WorkOrder.kmAmountCents
  // nog op `null` (die wordt pas bevroren op het moment van tekenen, zie
  // WorkOrderSignatureService/WeeklyApprovalService). Om de klant vóór het
  // tekenen toch te tonen wat er verrekend ZAL worden, berekenen we hier een
  // levende PREVIEW met exact dezelfde formule (computeKmAmountCents()) —
  // na ondertekening geeft dit hetzelfde bevroren bedrag terug, dus geen
  // waargenomen "sprong" tussen het onderteken- en het PDF-scherm.
  const companySettingsForKm = await companySettingsService.get();
  let projectKmDistanceOneWayMeters = workOrder.project.kmDistanceOneWayMeters;

  // Op vraag (7/9/2026): bij 1500+ projecten in Teamleader kan de bulk-
  // "Synchroniseer projecten" (begrensd tot MAX_KM_RECOMPUTES_PER_SYNC_RUN
  // per klik, zie ProjectSyncService — nodig om Render's requesttimeout te
  // vermijden) tientallen tot honderden klikken nodig hebben vóór een
  // specifiek project toevallig aan de beurt komt. Vandaar hier een ON-
  // DEMAND aanvulling: enkel voor DIT ENE project, op het moment dat de
  // werkbon effectief geopend wordt — snel genoeg (2-3 externe calls) om
  // geen enkel timeout-risico te lopen, en de klant hoeft niet te wachten
  // op een toevallige bulk-beurt. Faalt bewust stil richting de gebruiker
  // (enkel loggen): de rest van het werkbon-scherm mag hier nooit door
  // vastlopen.
  // Klantvraag 15-16/9/2026 (2e ronde): blootgesteld via kmDebug.distanceComputeError
  // hieronder, zodat een mislukte on-demand-poging niet enkel in de Render-logs
  // zichtbaar is — zie de toelichting bij WorkOrderSummary.kmDebug in shared-types.
  let distanceComputeError: string | null = null;
  if (projectKmDistanceOneWayMeters === null && distanceService && companySettingsForKm.addressLine && workOrder.project.address) {
    try {
      const meters = await distanceService.getDrivingDistanceMetersOneWay(companySettingsForKm.addressLine, workOrder.project.address);
      await prisma.project.update({ where: { id: workOrder.projectId }, data: { kmDistanceOneWayMeters: meters } });
      projectKmDistanceOneWayMeters = meters;
      // eslint-disable-next-line no-console
      console.log(`Km-afstand on-demand berekend bij het openen van werkbon ${workOrder.workOrderNumber} (project ${workOrder.projectId}): ${meters}m enkele rit.`);
    } catch (err) {
      distanceComputeError = err instanceof Error ? err.message : String(err);
      // eslint-disable-next-line no-console
      console.error(`Km-afstand on-demand berekenen mislukt voor project ${workOrder.projectId} (adres "${workOrder.project.address}"):`, err);
    }
  } else if (projectKmDistanceOneWayMeters === null && !distanceService) {
    distanceComputeError = 'Geen afstandsprovider geconfigureerd (HERE_API_KEY of OPENROUTESERVICE_API_KEY ontbreekt).';
  } else if (projectKmDistanceOneWayMeters === null && !companySettingsForKm.addressLine) {
    distanceComputeError = 'Geen bedrijfsadres ingesteld in Bedrijfsgegevens.';
  } else if (projectKmDistanceOneWayMeters === null && !workOrder.project.address) {
    distanceComputeError = 'Geen adres gekend voor dit project (klant heeft geen (volledig) adres in Teamleader, of nog niet gesynchroniseerd).';
  }

  // Klantvraag 10/9/2026 — "verplaatsing manueel kunnen ingeven": vóór
  // ondertekenen is er nog geen bevroren afstand (WorkOrder.kmDistanceOneWayMeters
  // staat dan nog op `null`), dus de effectieve afstand is de levende
  // projectberekening hierboven — precies wat de medewerker als vooringevulde,
  // overschrijfbare waarde te zien krijgt. Ná ondertekenen wint de bevroren
  // waarde altijd (blijft ongewijzigd, ook als het projectadres nadien wijzigt).
  const effectiveKmDistanceOneWayMeters = workOrder.kmDistanceOneWayMeters ?? projectKmDistanceOneWayMeters;
  const kmPricing = {
    flatFeeThresholdKm: workOrder.project.kmFlatFeeThresholdKm,
    flatFeeCents: workOrder.project.kmFlatFeeCents,
    rateAboveCentsPerKm: workOrder.project.kmRateAboveCentsPerKm,
  };
  const kmAmountCents = workOrder.kmAmountCents ?? computeKmAmountCents(effectiveKmDistanceOneWayMeters, kmPricing);

  return {
    id: workOrder.id,
    workOrderNumber: workOrder.workOrderNumber,
    projectId: workOrder.projectId,
    projectName: workOrder.project.name,
    projectSigningMode: workOrder.project.signingMode,
    customerName: workOrder.project.customer.name,
    status: workOrder.status,
    description: workOrder.description,
    kmAmountCents,
    // Klantvraag 10/9/2026 — de effectieve afstand (vóór tekenen: levende
    // preview/vooringevulde waarde; ná tekenen: bevroren), in meter, zodat de
    // frontend dit kan tonen/laten overschrijven op het onderteken-scherm.
    kmDistanceOneWayMeters: effectiveKmDistanceOneWayMeters,
    // Op vraag (7/9/2026, diagnose) — zie de toelichting bij WorkOrderSummary.kmDebug in shared-types.
    kmDebug: {
      projectTeamleaderId: workOrder.project.teamleaderId,
      customerName: workOrder.project.customer.name,
      projectKmDistanceOneWayMeters,
      projectKmFlatFeeThresholdKm: kmPricing.flatFeeThresholdKm,
      projectKmFlatFeeCents: kmPricing.flatFeeCents,
      projectKmRateAboveCentsPerKm: kmPricing.rateAboveCentsPerKm,
      projectAddress: workOrder.project.address,
      distanceComputeError,
    },
    createdByEmployeeDisplayName: workOrder.createdByEmployee.displayName,
    createdAt: workOrder.createdAt.toISOString(),
    timeEntries: workOrder.timeEntries.map((link) => ({
      id: link.timeEntry.id,
      employeeId: link.timeEntry.employeeId,
      employeeDisplayName: link.timeEntry.employee.displayName,
      startedAt: link.timeEntry.startedAt.toISOString(),
      endedAt: link.timeEntry.endedAt ? link.timeEntry.endedAt.toISOString() : null,
      pausedSeconds: link.timeEntry.pausedSeconds,
    })),
    photos,
    signature,
    pdfStatus: workOrder.pdfStatus,
    pdfFileName: workOrder.pdfFileName,
    pdfGeneratedAt: workOrder.pdfGeneratedAt ? workOrder.pdfGeneratedAt.toISOString() : null,
    pdfError: workOrder.pdfError,
    timeTrackingSyncStatus: deriveTimeTrackingSyncStatus(workOrder.timeEntries),
    timeTrackingSyncError: deriveTimeTrackingSyncError(workOrder.timeEntries),
    teamleaderUploadStatus: workOrder.teamleaderUploadStatus,
    teamleaderUploadedAt: workOrder.teamleaderUploadedAt ? workOrder.teamleaderUploadedAt.toISOString() : null,
    teamleaderUploadError: workOrder.teamleaderUploadError,
  };
}

function toDataUrl(mimeType: string, data: Buffer): string {
  return `data:${mimeType};base64,${data.toString('base64')}`;
}

/** Phase 9 — lichte rij voor het overzicht "Synchronisatiefouten" (geen foto's/handtekening-bytes nodig). */
function toSyncIssueSummary(workOrder: WorkOrderRecord): WorkOrderSyncIssueSummary {
  return {
    id: workOrder.id,
    workOrderNumber: workOrder.workOrderNumber,
    projectName: workOrder.project.name,
    customerName: workOrder.project.customer.name,
    status: workOrder.status,
    timeTrackingSyncStatus: deriveTimeTrackingSyncStatus(workOrder.timeEntries),
    timeTrackingSyncError: deriveTimeTrackingSyncError(workOrder.timeEntries),
    teamleaderUploadStatus: workOrder.teamleaderUploadStatus,
    teamleaderUploadError: workOrder.teamleaderUploadError,
    updatedAt: workOrder.updatedAt.toISOString(),
  };
}
