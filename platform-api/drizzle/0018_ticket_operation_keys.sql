ALTER TABLE "ticket_events" ADD COLUMN "operation_id" uuid;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD COLUMN "operation_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_events_actor_operation_idx" ON "ticket_events" USING btree ("actor_employee_id","operation_id") WHERE "ticket_events"."operation_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_operation_pair" CHECK (("ticket_events"."operation_id" IS NULL) = ("ticket_events"."operation_hash" IS NULL));
--> statement-breakpoint

-- 同じ社員からの再送を判定する。既存の履歴の更新・削除権限は付与しない。
GRANT SELECT (operation_id, operation_hash) ON public.ticket_events TO task_board_api;
