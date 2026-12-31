CREATE TABLE "employee_auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "employee_auth_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "employee_auth_tokens_purpose" CHECK ("employee_auth_tokens"."purpose" in ('invite', 'password_reset')),
	CONSTRAINT "employee_auth_tokens_expiry" CHECK ("employee_auth_tokens"."created_at" < "employee_auth_tokens"."expires_at"),
	CONSTRAINT "employee_auth_tokens_end" CHECK ("employee_auth_tokens"."used_at" is null or "employee_auth_tokens"."revoked_at" is null)
);
--> statement-breakpoint
ALTER TABLE "employee_auth_tokens" ADD CONSTRAINT "employee_auth_tokens_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_auth_tokens_open" ON "employee_auth_tokens" USING btree ("employee_id","purpose") WHERE "employee_auth_tokens"."used_at" is null and "employee_auth_tokens"."revoked_at" is null;
--> statement-breakpoint
-- ボード側には招待の情報を渡さず、既存の利用開始ビューを使う。
GRANT SELECT, INSERT (employee_id, purpose, token_hash, created_at, expires_at),
  UPDATE (used_at, revoked_at) ON public.employee_auth_tokens TO platform_api;
--> statement-breakpoint
GRANT UPDATE (invited_at, activated_at, password_hash) ON public.employees TO platform_api;
