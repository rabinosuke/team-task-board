CREATE TYPE "public"."ticket_approval_status" AS ENUM('not_required', 'pending', 'returned', 'approved', 'withdrawn', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."ticket_work_status" AS ENUM('todo', 'in_progress', 'done');--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"ticket_no" integer NOT NULL,
	"created_by_employee_id" uuid NOT NULL,
	"assignee_employee_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"due_on" date,
	"approval_status" "ticket_approval_status" NOT NULL,
	"work_status" "ticket_work_status",
	"completed_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tickets_team_id_ticket_no_unique" UNIQUE("team_id","ticket_no"),
	CONSTRAINT "tickets_title_not_empty" CHECK (char_length("tickets"."title") > 0),
	CONSTRAINT "tickets_approval_work_status_check" CHECK (
        (
          "tickets"."approval_status" IN ('not_required', 'approved')
          AND "tickets"."work_status" IS NOT NULL
        )
        OR
        (
          "tickets"."approval_status" IN ('pending', 'returned', 'withdrawn', 'rejected')
          AND "tickets"."work_status" IS NULL
        )
      ),
	CONSTRAINT "tickets_completed_at_check" CHECK (
        CASE
          WHEN "tickets"."work_status" = 'done'
            THEN "tickets"."completed_at" IS NOT NULL
          ELSE "tickets"."completed_at" IS NULL
        END
      )
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_creator_membership_fk" FOREIGN KEY ("team_id","created_by_employee_id") REFERENCES "public"."team_memberships"("team_id","employee_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assignee_membership_fk" FOREIGN KEY ("team_id","assignee_employee_id") REFERENCES "public"."team_memberships"("team_id","employee_id") ON DELETE no action ON UPDATE no action;