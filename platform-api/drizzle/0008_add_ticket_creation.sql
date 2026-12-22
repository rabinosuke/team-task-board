CREATE TABLE "team_member_permissions" (
	"team_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"permission_code" text NOT NULL,
	CONSTRAINT "team_member_permissions_team_id_employee_id_permission_code_pk" PRIMARY KEY("team_id","employee_id","permission_code")
);
--> statement-breakpoint
CREATE TABLE "ticket_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"uploaded_by_employee_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "ticket_attachments_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "ticket_attachments_size_check" CHECK ("ticket_attachments"."size_bytes" BETWEEN 0 AND 10000000)
);
--> statement-breakpoint
CREATE TABLE "ticket_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"actor_employee_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"before_values" jsonb,
	"after_values" jsonb,
	"reason" text
);
--> statement-breakpoint
ALTER TABLE "team_member_permissions" ADD CONSTRAINT "team_member_permissions_membership_fk" FOREIGN KEY ("team_id","employee_id") REFERENCES "public"."team_memberships"("team_id","employee_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_uploaded_by_employee_id_employees_id_fk" FOREIGN KEY ("uploaded_by_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_actor_employee_id_employees_id_fk" FOREIGN KEY ("actor_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_attachments_ticket_idx" ON "ticket_attachments" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "ticket_events_ticket_time_idx" ON "ticket_events" USING btree ("ticket_id","occurred_at");
--> statement-breakpoint

-- メンバーに個別付与された権限の読み取りを許可する。
GRANT SELECT ON public.team_member_permissions
TO task_board_api;

--> statement-breakpoint

-- チケットの採番に使用するカラムの更新を許可する。
GRANT UPDATE (last_ticket_no) ON public.teams
TO task_board_api;

--> statement-breakpoint

-- チケット・操作履歴・添付資料の新規登録を許可する。
GRANT INSERT ON
  public.tickets,
  public.ticket_events,
  public.ticket_attachments
TO task_board_api;