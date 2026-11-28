-- Fase 39: handmatige V1/V2-keuze + werkbon-urentaak voor Projects V2
ALTER TABLE "teamleader_connection" ADD COLUMN "projects_module_override" "teamleader_projects_module";
ALTER TABLE "project" ADD COLUMN "time_tracking_task_teamleader_id" TEXT;
ALTER TABLE "project" ADD COLUMN "time_tracking_task_title" TEXT;
