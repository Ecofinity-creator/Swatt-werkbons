import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { WorkOrderService } from '../src/modules/work-orders/work-order.service';

/**
 * Fase 39 — klantmelding 26/11/2026: "per ongeluk op start en direct weer
 * stop ... werkbon van 0 minuten ... kan niet aangepast of rechtgezet worden."
 */

function fakePrisma(options: { status?: string; signed?: boolean; seconds: number; inPayroll?: number }) {
  const startedAt = new Date('2026-11-26T08:00:00Z');
  const workOrder = {
    id: 'wo-1',
    workOrderNumber: 'WB-2026-000004',
    status: options.status ?? 'DRAFT',
    createdByEmployeeId: 'emp-salma',
    signature: options.signed ? { id: 'sig-1' } : null,
    timeEntries: [
      {
        timeEntry: {
          id: 'te-1',
          employeeId: 'emp-salma',
          startedAt,
          endedAt: new Date(startedAt.getTime() + options.seconds * 1000),
          pausedSeconds: 0,
        },
      },
    ],
  };
  const deleteWorkOrder = vi.fn(() => 'delete-wo');
  const deleteEntries = vi.fn(() => 'delete-te');
  const transaction = vi.fn(async (ops: unknown[]) => ops);
  const prisma = {
    workOrder: { findUnique: vi.fn(async () => workOrder), delete: deleteWorkOrder },
    timeEntry: { deleteMany: deleteEntries },
    payrollBatchLine: { count: vi.fn(async () => options.inPayroll ?? 0) },
    $transaction: transaction,
  };
  return { prisma: prisma as unknown as PrismaClient, deleteWorkOrder, deleteEntries, transaction };
}

describe('WorkOrderService.discardDraft()', () => {
  it('laat de medewerker zelf een werkbon van 0 minuten verwijderen (werkbon + tijdregistratie)', async () => {
    const { prisma, deleteWorkOrder, deleteEntries } = fakePrisma({ seconds: 0 });
    const result = await new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: 'emp-salma', isSupervisor: false });

    expect(result.workOrderNumber).toBe('WB-2026-000004');
    expect(deleteWorkOrder).toHaveBeenCalledWith({ where: { id: 'wo-1' } });
    expect(deleteEntries).toHaveBeenCalledWith({ where: { id: { in: ['te-1'] } } });
  });

  it('weigert een medewerker om echte gewerkte uren te verwijderen (≥ 5 minuten)', async () => {
    const { prisma } = fakePrisma({ seconds: 8 * 3600 });
    await expect(
      new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: 'emp-salma', isSupervisor: false }),
    ).rejects.toMatchObject({ code: 'WORK_ORDER_DISCARD_NOT_ALLOWED' });
  });

  it('weigert een medewerker die niet op de werkbon staat', async () => {
    const { prisma } = fakePrisma({ seconds: 0 });
    await expect(
      new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: 'emp-iemand-anders', isSupervisor: false }),
    ).rejects.toMatchObject({ code: 'WORK_ORDER_DISCARD_NOT_ALLOWED' });
  });

  it('laat een supervisor elke niet-ondertekende werkbon verwijderen', async () => {
    const { prisma, transaction } = fakePrisma({ seconds: 8 * 3600 });
    await new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: null, isSupervisor: true });
    expect(transaction).toHaveBeenCalled();
  });

  it('weigert altijd een ondertekende werkbon (business rule 3)', async () => {
    const { prisma } = fakePrisma({ seconds: 0, status: 'SIGNED', signed: true });
    await expect(
      new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: null, isSupervisor: true }),
    ).rejects.toMatchObject({ code: 'WORK_ORDER_DISCARD_NOT_DRAFT' });
  });

  it('weigert als de uren al in een loonafrekening zitten', async () => {
    const { prisma } = fakePrisma({ seconds: 0, inPayroll: 1 });
    await expect(
      new WorkOrderService(prisma).discardDraft('wo-1', { employeeId: null, isSupervisor: true }),
    ).rejects.toMatchObject({ code: 'WORK_ORDER_DISCARD_IN_PAYROLL' });
  });
});
