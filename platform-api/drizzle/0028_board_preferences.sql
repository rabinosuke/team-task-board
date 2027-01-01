CREATE TYPE "public"."board_sort_order" AS ENUM('newest_first', 'oldest_first', 'due_soonest');--> statement-breakpoint
CREATE TABLE "board_preferences" (
	"team_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"sort_order" "board_sort_order" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_preferences_team_id_employee_id_pk" PRIMARY KEY("team_id","employee_id")
);
--> statement-breakpoint
ALTER TABLE "board_preferences" ADD CONSTRAINT "board_preferences_membership_fk" FOREIGN KEY ("team_id","employee_id") REFERENCES "public"."team_memberships"("team_id","employee_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 表示と変更前の照合に必要な列だけを読み、更新時は所属のキーを変更させない。
GRANT SELECT (team_id, employee_id, sort_order),
      INSERT (team_id, employee_id, sort_order, updated_at),
      UPDATE (sort_order, updated_at)
ON public.board_preferences TO task_board_api;
