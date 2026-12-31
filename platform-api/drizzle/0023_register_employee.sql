CREATE TABLE "employee_registration_ops" (
	"actor_employee_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"operation_hash" text NOT NULL,
	CONSTRAINT "employee_registration_ops_actor_employee_id_operation_id_pk" PRIMARY KEY("actor_employee_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "employee_registration_ops" ADD CONSTRAINT "employee_registration_ops_actor_employee_id_employees_id_fk" FOREIGN KEY ("actor_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 会社管理者資格の再確認はチーム作成権限と同じ関数を使う。
GRANT EXECUTE ON FUNCTION public.lock_company_admin(uuid, uuid) TO platform_api;
--> statement-breakpoint
-- パスワード・会社管理者資格・利用開始日時などは指定できない。
GRANT INSERT (company_id, employee_code, full_name, email) ON public.employees TO platform_api;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.employee_registration_ops TO platform_api;
--> statement-breakpoint
GRANT INSERT (company_id, actor_employee_id, target_employee_id, event_type, occurred_at, after_values)
ON public.admin_events TO platform_api;
