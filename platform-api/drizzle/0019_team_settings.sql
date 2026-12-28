CREATE TABLE "admin_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"team_id" uuid,
	"target_employee_id" uuid,
	"actor_operator_id" uuid,
	"actor_employee_id" uuid,
	"event_type" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"before_values" jsonb,
	"after_values" jsonb,
	CONSTRAINT "admin_events_single_actor" CHECK (num_nonnulls("admin_events"."actor_employee_id", "admin_events"."actor_operator_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "settings_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_events" ADD CONSTRAINT "admin_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_events" ADD CONSTRAINT "admin_events_actor_operator_id_operators_id_fk" FOREIGN KEY ("actor_operator_id") REFERENCES "public"."operators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_events" ADD CONSTRAINT "admin_events_company_team_fk" FOREIGN KEY ("company_id","team_id") REFERENCES "public"."teams"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_events" ADD CONSTRAINT "admin_events_company_target_fk" FOREIGN KEY ("company_id","target_employee_id") REFERENCES "public"."employees"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_events" ADD CONSTRAINT "admin_events_company_actor_fk" FOREIGN KEY ("company_id","actor_employee_id") REFERENCES "public"."employees"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 設定と版は一緒に更新する。採番・設定以外の列は変更できない。
GRANT UPDATE (creation_mode, approval_scope, edit_scope, reassign_scope, self_assign_enabled, settings_version)
ON public.teams TO task_board_api;
--> statement-breakpoint
GRANT INSERT, DELETE ON public.team_member_permissions TO task_board_api;
--> statement-breakpoint
-- 管理履歴は追記だけを許可する。
GRANT INSERT ON public.admin_events TO task_board_api;
