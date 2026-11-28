import { z } from 'zod';

export const listProjectsQuerySchema = z.object({
  search: z.string().trim().min(1).optional(),
});

export const employeeIdParamsSchema = z.object({
  employeeId: z.string().uuid(),
});

export const projectAssignmentBodySchema = z.object({
  projectId: z.string().uuid(),
});

export const projectIdParamsSchema = z.object({
  id: z.string().uuid(),
});

/** Phase 9 — `null` heft de koppeling op (project valt terug op automatische aanmaak bij de volgende sync). */
export const selectProjectMilestoneBodySchema = z.object({
  milestoneId: z.string().uuid().nullable(),
});

/** Fase 39 — Projects V2: welke taak de werkbon-uren ontvangt; `null` = automatisch ("Werkbon-uren (Uurivo)"). */
export const selectProjectTaskBodySchema = z.object({
  teamleaderTaskId: z.string().trim().min(1).nullable(),
});

/** Phase 12, deel C — sectie 3: facturatie uitschakelen per project (nacalculatie). */
export const updateProjectInvoicingEnabledBodySchema = z.object({
  invoicingEnabled: z.boolean(),
});

/**
 * Fase 12-herziening: overurendrempel + volledige toeslagregeling per
 * project — "Overuren boven 8u/dag" (DAILY, geen invoerveld nodig) of
 * "Overuren boven [x]u/week" (WEEKLY, drempel verplicht), plus of overuren
 * van toepassing is, welke premium (ploegenwerk/nachtwerk sluiten elkaar uit
 * via premiumType, radiovakjes in de UI), en de drie percentages zelf.
 * `superRefine` dwingt af dat de weekdrempel effectief ingevuld is bij
 * WEEKLY — een lege drempel zou stilzwijgend terugvallen op de default (39)
 * in rate-calculation.service.ts, wat verwarrend zou zijn op het scherm zelf.
 */
export const updateProjectOvertimeSettingsBodySchema = z
  .object({
    overtimeThresholdType: z.enum(['DAILY', 'WEEKLY']),
    overtimeWeeklyThresholdHours: z.number().positive().max(80).nullable().optional(),
    overtimeApplies: z.boolean(),
    premiumType: z.enum(['NONE', 'SHIFT_WORK', 'NIGHT_WORK']),
    overtimeRatePercent: z.number().int().min(100).max(500),
    shiftWorkRatePercent: z.number().int().min(100).max(500),
    nightWorkRatePercent: z.number().int().min(100).max(500),
  })
  .superRefine((value, ctx) => {
    if (value.overtimeThresholdType === 'WEEKLY' && (value.overtimeWeeklyThresholdHours === undefined || value.overtimeWeeklyThresholdHours === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['overtimeWeeklyThresholdHours'],
        message: 'Vul het aantal uren per week in.',
      });
    }
  });

/** Phase 12, deel B (sectie 2) — "Ondertekening per werkbon" of "Ondertekening per week". */
export const updateProjectSigningModeBodySchema = z.object({
  signingMode: z.enum(['PER_WORK_ORDER', 'WEEKLY']),
});

/**
 * Klantvraag 10/9/2026 — verplaatsingsvergoeding per project: vaste prijs
 * voor de eerste `kmFlatFeeThresholdKm` (heen-en-terug), daarboven
 * `kmRateAboveCentsPerKm` per extra km. `kmFlatFeeCents: null` schakelt de
 * km-vergoeding voor dit project uit (zelfde uit-stand-conventie als het
 * vroegere CompanySettings.kmRateCents). Bovengrenzen zijn ruime typefout-
 * bescherming, geen echte zakelijke limieten.
 */
export const updateProjectKmSettingsBodySchema = z.object({
  kmFlatFeeThresholdKm: z.number().int().min(1).max(1000),
  kmFlatFeeCents: z.number().int().min(0).max(1_000_000).nullable(),
  kmRateAboveCentsPerKm: z.number().int().min(0).max(100_000),
});

/**
 * Klantvraag 10/9/2026 — de verkoopprijs per uur verhuist van de medewerker
 * naar het project. `hourlyRateCents: null` wist het tarief weer (dan kan
 * een admin het nog steeds eenmalig invullen bij het aanmaken van een
 * factuur, zie InvoiceBatchService.setProjectRate).
 */
export const updateProjectHourlyRateBodySchema = z.object({
  hourlyRateCents: z.number().int().positive().nullable(),
});

/**
 * Klantvraag 20/9/2026 — "plaats van tewerkstelling" op de factuurhoofding.
 * `null`/leeg wist de override weer (dan valt de app terug op het
 * klantadres). Trim + max-lengte is enkel typefoutbescherming, geen echte
 * zakelijke limiet — een leeg getrimd veld wordt behandeld als "wissen"
 * (null), niet als een lege string.
 */
export const updateProjectWorkLocationBodySchema = z.object({
  workLocationAddress: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .transform((value) => (value === '' ? null : value)),
});
