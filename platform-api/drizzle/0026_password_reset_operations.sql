CREATE TABLE "password_reset_ops" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"operation_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "password_reset_ops" ADD CONSTRAINT "password_reset_ops_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 申込みの照合と追記のみ。受付日時はDBで記録する。
GRANT SELECT (operation_id, employee_id, operation_hash),
  INSERT (operation_id, employee_id, operation_hash)
ON public.password_reset_ops TO platform_api;
