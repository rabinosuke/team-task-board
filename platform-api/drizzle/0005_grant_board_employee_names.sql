-- ボードの担当者名表示に必要な結合キーと氏名だけを読み取り可能にする。
-- 対象の会社とチームは、ログイン中の社員の所属を使い、検索時に限定する。
GRANT SELECT (id, company_id, full_name) ON TABLE public.employees TO task_board_api;
