-- パスワード再設定時のセッション失効だけを許可する。
GRANT UPDATE (revoked_at) ON public.employee_sessions TO platform_api;
