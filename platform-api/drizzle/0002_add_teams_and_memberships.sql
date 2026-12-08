CREATE TYPE "public"."team_creation_mode" AS ENUM('all_direct', 'selected_direct', 'approval_required');--> statement-breakpoint
CREATE TYPE "public"."team_membership_role" AS ENUM('leader', 'member');--> statement-breakpoint
CREATE TYPE "public"."team_permission_scope" AS ENUM('leaders', 'all_members', 'selected_members');--> statement-breakpoint
CREATE TABLE "team_memberships" (
	"team_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"role" "team_membership_role" NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "team_memberships_team_id_employee_id_pk" PRIMARY KEY("team_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"creation_mode" "team_creation_mode" DEFAULT 'all_direct' NOT NULL,
	"self_assign_enabled" boolean DEFAULT true NOT NULL,
	"approval_scope" "team_permission_scope" DEFAULT 'leaders' NOT NULL,
	"edit_scope" "team_permission_scope" DEFAULT 'leaders' NOT NULL,
	"reassign_scope" "team_permission_scope" DEFAULT 'leaders' NOT NULL,
	"last_ticket_no" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_company_id_id_unique" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_company_team_fk" FOREIGN KEY ("company_id","team_id") REFERENCES "public"."teams"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_company_employee_fk" FOREIGN KEY ("company_id","employee_id") REFERENCES "public"."employees"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;