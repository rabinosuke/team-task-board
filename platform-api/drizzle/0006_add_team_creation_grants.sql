CREATE TABLE "team_creation_grants" (
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	CONSTRAINT "team_creation_grants_company_id_employee_id_pk" PRIMARY KEY("company_id","employee_id")
);
--> statement-breakpoint
ALTER TABLE "team_creation_grants" ADD CONSTRAINT "team_creation_grants_company_employee_fk" FOREIGN KEY ("company_id","employee_id") REFERENCES "public"."employees"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 移行中に旧権限の変更が割り込まないようにする。通常の検索は続行できる。
LOCK TABLE public.employees IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
-- チームへの所属が0件でも、作成を許可された社員には権限を引き継ぐ。
INSERT INTO public.team_creation_grants (company_id, employee_id)
SELECT company_id, id FROM public.employees WHERE can_create_team;
--> statement-breakpoint
-- 一覧表示に必要なのは検索だけ。権限の付与・解除は管理機能の実装時に追加する。
GRANT SELECT ON public.team_creation_grants TO task_board_api;
