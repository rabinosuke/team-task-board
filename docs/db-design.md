# タスクボード DB設計書（たたき台）

[要件定義書](./requirements.md) · [基本設計書](./basic-design.md) · [画面遷移図](./screen-transitions.md)

| 先に見るところ | 確認すること |
| --- | --- |
| [テーブル一覧](#テーブル一覧) | どのデータをどこに置くか |
| [ER図](#er図) | テーブル同士がどのキーでつながるか |
| [セッション管理](#共通dbでのセッション管理) | 複数のWebサーバーでログイン状態を共有する仕組み |
| [チケットの状態](#チケットの状態) | 直接起票、承認、作業開始が同じ行でどう変わるか |
| [壁打ちで確認する点](#壁打ちで確認する点) | これから決めること |

## DBユーザーと操作権限

[初期化SQL](../docker/postgres/init-app-role.sql)はDBユーザーを作成し、接続とスキーマの利用を許可する。環境ごとに名前が異なる共通基盤のログインユーザーは、ログインできない権限用ロール `platform_api` を継承する。ボード用は `task_board_api` で接続する。開発・テストでは管理ユーザーが移行を実行する。実行中のAPIはそれぞれの一般ユーザーを使う。

テーブル単位の許可は[マイグレーション0004](../platform-api/drizzle/0004_api_table_permissions.sql)から管理する。旧設定にあった、共通基盤に将来の全テーブルの読み書きを自動付与する設定を解除する。以後は変更を新しいSQLに明記し、テーブル定義と同じ履歴で適用する。

| 対象 | 共通基盤 | ボード |
| --- | --- | --- |
| 会社 | 検索 | なし |
| 社員 | 検索と `company_id`・`employee_code`・`full_name`・`email` の登録。更新は `invited_at`・`activated_at`・`password_hash` のみ | [担当者名](#担当者名の参照)・添付者名・履歴の操作者名の参照用に `id`、`company_id`、`full_name` の3列だけ検索 |
| 招待・再設定トークン | 検索、社員内部ID・用途・ハッシュ・発行日時・有効期限の登録、使用日時と無効化日時の更新 | なし |
| [利用開始の判定ビュー](../platform-api/drizzle/0021_employee_activation.sql) | なし | `employee_activation` の会社ID・社員ID・利用開始済みかどうかを検索 |
| 再設定の操作記録 | [操作ID・社員内部ID・内容ハッシュの参照と追記](../platform-api/drizzle/0026_password_reset_operations.sql) | なし |
| 社員セッション | 検索・登録、[失効日時だけ更新](../platform-api/drizzle/0025_revoke_employee_sessions.sql) | なし |
| 運営者 | なし | なし |
| チーム | なし | 検索、会社ID・名前を指定して登録、採番・操作ルール5列・設定の版だけ更新 |
| チーム作成の操作記録 | なし | 会社・本人・操作・チームのIDだけ参照・登録 |
| 所属 | なし | 検索、チーム・会社・社員IDと役割を登録、役割・加入日時・所属終了日時だけ更新 |
| チーム作成権限 | なし | 検索・登録・削除 |
| メンバー個別権限 | なし | 検索・登録・削除 |
| 社員登録の操作記録 | 検索・登録 | なし |
| 管理操作履歴 | 会社・操作者・対象社員・操作の種類・操作日時・変更後の値の追記のみ | 追記のみ |
| チケット | なし | 検索・登録、`assignee_employee_id`・`title`・`description`・`due_on`・`approval_status`・`work_status`・`completed_at`・`archived_at`・`updated_at` だけ更新 |
| チケット履歴 | なし | 登録、[公開・申請履歴と再送判定に使う10列](#履歴の公開範囲)だけ検索 |
| 添付資料 | なし | 登録、クリップ・添付一覧・ダウンロードで使う8列の検索、削除日時だけ更新 |

[0008](../platform-api/drizzle/0008_add_ticket_creation.sql) で起票時の権限を追加し、[0009](../platform-api/drizzle/0009_grant_board_attachment_presence.sql) で添付の有無を調べる列を追加した。[0010](../platform-api/drizzle/0010_grant_ticket_attachment_reads.sql) では、既存の `ticket_id`・`deleted_at` に加え、一覧で使う `id`・`file_name`・`size_bytes`・`uploaded_by_employee_id`・`uploaded_at` とダウンロードで使う `storage_key` の参照を許可した。対象は[権限テスト](../platform-api/db/api-permissions.integration.test.ts)で確認する。履歴は [0011](../platform-api/drizzle/0011_grant_ticket_event_reads.sql) で5列の参照を許可し、[0012](../platform-api/drizzle/0012_grant_ticket_assignee_change.sql) で担当変更に必要な更新2列と履歴の参照2列を追加した。[0013](../platform-api/drizzle/0013_grant_ticket_edit.sql) で `title`・`description`・`due_on` の更新を許可した。[0014](../platform-api/drizzle/0014_grant_ticket_status_change.sql) で `work_status`・`completed_at` の更新を許可した。[0015](../platform-api/drizzle/0015_grant_ticket_attachment_delete.sql) では `ticket_attachments.deleted_at` の更新だけを追加した。[0016](../platform-api/drizzle/0016_grant_ticket_archive.sql) では `tickets.archived_at` の更新だけを追加した。[0017](../platform-api/drizzle/0017_grant_ticket_requests.sql) で `tickets.approval_status` の更新と `ticket_events.reason` の参照を追加した。[0018](../platform-api/drizzle/0018_ticket_operation_keys.sql) で再送判定用の2列と制約を追加し、ボードAPIに2列の参照を許可した。

[0007](../platform-api/drizzle/0007_retire_platform_teams.sql) 適用後はチーム一覧・詳細・ボードをすべてボードAPIから取得する。新機能に必要な操作は実装時に追加する。テストDBだけに用意する `test_setup` はデータ準備と後片付けを担当する。

## テーブル一覧

PostgreSQLは両APIで1つ使う。テーブルの担当は、そのデータを登録・更新し、業務ルールを判定するAPIを表す。会社と社員は共通の内部IDで参照する。

テーブル定義ファイルは、そのテーブルを担当するAPIの配下に置く。会社・社員・セッションは `platform-api/db/schema/`、チーム・所属・チーム作成権限・チケットは `task-board-api/db/schema/` で管理する。共有DBに変更を適用するときは、1つのDrizzle設定から両方の定義を読み、既存のSQLと適用履歴を引き継ぐ。実データを置く本番のDB専用サーバーと復旧方針は、[基本設計書の本番DBの配置とバックアップ](./basic-design.md#本番dbの配置とバックアップ)を参照する。

| 担当 | 管理するテーブル |
| --- | --- |
| 共通基盤 `platform-api` | `companies`、`employees`、`employee_registration_ops`、`operators`、`employee_sessions`、`operator_sessions`、`employee_auth_tokens`、`password_reset_ops` |
| ボード `task-board-api` | `team_creation_grants`、`team_creation_ops`、`teams`、`team_memberships`、`team_member_permissions`、`tickets`、`ticket_attachments`、`ticket_events`、`board_preferences` |
| 共通の管理操作履歴 | `admin_events`。各APIが、自分の担当する操作の履歴を、その操作と同時に追記する |

| 日本語名 | テーブル名 | 保存するもの |
| --- | --- | --- |
| 会社マスタ | `companies` | ログイン用の会社ID、会社名、最初の会社管理者 |
| 社員マスタ | `employees` | 所属会社、ログイン用の社員ID、氏名、招待状況、会社管理者資格 |
| 社員登録の操作記録 | `employee_registration_ops` | 登録を確定した管理者、操作ID、登録内容のハッシュ |
| 運営者アカウント | `operators` | SaaS運営者専用のログイン情報 |
| 社員セッション | `employee_sessions` | 社員のログイン状態、有効期限、失効日時 |
| 運営者セッション | `operator_sessions` | SaaS運営者のログイン状態、有効期限、失効日時 |
| 再設定の操作記録 | `password_reset_ops` | 申込みの再送と別内容への操作IDの流用を照合する |
| 招待・再設定トークン | `employee_auth_tokens` | 初回パスワード設定・再設定のリンクの照合に使う情報 |
| チーム作成権限 | `team_creation_grants` | 会社管理者からボードのチーム作成を許可された社員 |
| チーム | `teams` | チームの基本情報と、全体に適用する操作ルール |
| チーム作成の操作記録 | `team_creation_ops` | 作成者と操作ごとに作成先のチームを照合 |
| チーム所属 | `team_memberships` | 社員とチームの組み合わせ、リーダー・メンバーの役割 |
| メンバー個別権限 | `team_member_permissions` | あるメンバーに許可した操作 |
| チケット | `tickets` | 起票申請と作業の状態、担当者、期限、アーカイブ状態 |
| 添付資料 | `ticket_attachments` | 保管先のキー、ファイル名、容量、添付した人と日時 |
| チケット履歴 | `ticket_events` | 誰がいつ何をしたか。変更前後の値、差し戻し・却下の理由 |
| 管理操作履歴 | `admin_events` | 会社登録や社員・チームの管理で、誰がいつ何を変えたか |
| ボード個人設定 | `board_preferences` | 社員ごと・チームごとのカードの並び順 |

## ER図

```mermaid
erDiagram
    OPERATORS ||--o{ COMPANIES : "登録する"
    COMPANIES ||--o{ EMPLOYEES : "社員を持つ"
    COMPANIES ||--o{ TEAMS : "チームを持つ"
    EMPLOYEES ||--o{ EMPLOYEE_REGISTRATION_OPS : "登録操作を行う"
    EMPLOYEES ||..o{ EMPLOYEE_SESSIONS : "ログインする"
    OPERATORS ||..o{ OPERATOR_SESSIONS : "ログインする"
    EMPLOYEES ||--o{ PASSWORD_RESET_OPS : "再設定を申し込む"
    EMPLOYEES ||--o{ EMPLOYEE_AUTH_TOKENS : "招待・再設定に使う"
    EMPLOYEES ||--o| TEAM_CREATION_GRANTS : "チーム作成を許可される"
    EMPLOYEES ||--o{ TEAM_MEMBERSHIPS : "ボードに所属する"
    EMPLOYEES ||--o{ TEAM_CREATION_OPS : "作成する"
    TEAMS ||--o| TEAM_CREATION_OPS : "操作を特定する"
    TEAMS ||--o{ TEAM_MEMBERSHIPS : "メンバーを持つ"
    TEAM_MEMBERSHIPS ||--o{ TEAM_MEMBER_PERMISSIONS : "操作権限を持つ"
    TEAM_MEMBERSHIPS ||--o| BOARD_PREFERENCES : "表示設定を持つ"
    TEAMS ||--o{ TICKETS : "チケットを持つ"
    TEAM_MEMBERSHIPS ||--o{ TICKETS : "起票する"
    TEAM_MEMBERSHIPS o|..o{ TICKETS : "担当する"
    TICKETS ||--o{ TICKET_ATTACHMENTS : "ファイルを持つ"
    TICKETS ||--o{ TICKET_EVENTS : "履歴を持つ"
    COMPANIES ||..o{ ADMIN_EVENTS : "管理操作の対象会社"
    TEAMS o|..o{ ADMIN_EVENTS : "管理操作の対象チーム"
    OPERATORS o|..o{ ADMIN_EVENTS : "運営者として操作する"
    EMPLOYEES o|..o{ ADMIN_EVENTS : "社員として操作する"
    EMPLOYEES o|..o{ ADMIN_EVENTS : "管理操作の対象社員"
```

チケットの起票者と担当者はそのチームの所属を参照する。担当者は未割当の場合に空欄。添付者と履歴の操作者は社員を参照する。

## テーブル定義

型は論理型。内部IDはUUIDを想定し、採用するDBに合わせて物理型・最大文字数を決める。ログイン用の会社ID・社員IDは先頭の0などを保持するため文字列で扱う。日付だけの期限は日付型、操作時刻はタイムゾーンを扱える日時型を想定する。PKは主キー、FKは外部キー。複合キーは複数列の組み合わせに制約を付ける。

### 会社マスタ `companies`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 会社内部ID | `id` | ID | ○ | PK |
| 会社ID | `company_code` | 文字列 | ○ | UNIQUE。社員ログイン時の入力値 |
| 会社名 | `name` | 文字列 | ○ | 会社一覧に表示 |
| 登録した運営者 | `created_by_operator_id` | ID | ○ | FK → `operators.id` |
| 最初の会社管理者 | `initial_admin_employee_id` | ID | — | 管理者登録時に設定。同じ会社の社員を参照 |
| 登録日時 | `created_at` | 日時 | ○ | 会社を登録した時刻 |

最初の会社管理者は複合FK `(id, initial_admin_employee_id) → employees(company_id, id)` で同じ会社に限定する。最初の管理者の社員登録・管理者権限の付与・会社へのひも付けは同時に保存する。

### 社員マスタ `employees`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 社員内部ID | `id` | ID | ○ | PK |
| 会社内部ID | `company_id` | ID | ○ | FK → `companies.id` |
| 社員ID | `employee_code` | 文字列 | ○ | 社員ログイン時の入力値 |
| 氏名 | `full_name` | 文字列 | ○ | 一覧や担当欄に表示 |
| メールアドレス | `email` | 文字列 | ○ | 招待・再設定の送信先 |
| パスワードハッシュ | `password_hash` | 文字列 | — | 初回パスワード設定時に登録、再設定時に更新 |
| 会社管理者権限 | `is_company_admin` | 真偽値 | ○ | 初期値は偽。会社管理者の登録時は真 |
| 招待メール送信日時 | `invited_at` | 日時 | — | 招待メール送信の成功を記録した時刻 |
| 利用開始日時 | `activated_at` | 日時 | — | 招待から初回パスワード設定が完了した時刻 |
| 社員登録日時 | `created_at` | 日時 | ○ | 手入力またはCSVで登録した時刻 |

- `UNIQUE (company_id, employee_code)` で同じ会社内の社員IDの重複を防ぐ。複合FKの参照用に `UNIQUE (company_id, id)` も持つ。
- 手入力・CSV登録の社員IDは[共通の入力検査](../packages/contracts/src/employee-registration.ts)を通した文字列を保存する。先頭の0と途中の単独の半角スペースは保持する。既存の行は一括変換せず、画面の空白・不可視文字の表示記号を保存や一意性の判定に使わない。
- 利用開始済みの条件は `activated_at IS NOT NULL AND NULLIF(password_hash, '') IS NOT NULL`。[共通基盤の判定](../platform-api/platform/auth/employee-activation.ts)は社員ログイン・[ボード用ビュー](../platform-api/drizzle/0021_employee_activation.sql)とそろえる。条件を満たさない社員は `invited_at` があれば「招待済み」、なければ「未招待」。旧データも一括変更せず、正規の初回設定時にハッシュと日時を保存する。
- 招待・再発行ではSMTP受付後に `invited_at` を更新し、同じUPDATEの `RETURNING` で記録した日時を得る。送信結果と一覧は同じUTCミリ秒表記を使い、対象の社員内部IDと組み合わせて発行回を照合する。追加の列・権限は不要。
- [社員一覧](../platform-api/platform/employees/list-employees.ts)ではセッション・管理者資格の照合と社員の検索に同じ読み取り専用トランザクション（REPEATABLE READ）を使う。照合後に別接続で確定した登録は次回の検索から反映する。この読み取り時点は共通基盤の1回の応答に適用する。
- [CSV取込](employee-csv.md)は全行を確認して新規登録をまとめて確定する。重複が確定時に見つかった場合も、取込全体を取り消す。

### 社員登録の操作記録 `employee_registration_ops`

[0023](../platform-api/drizzle/0023_register_employee.sql) で追加。管理履歴を参照せずに[社員登録](employee-registration.md)の再送を照合する。

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 操作した社員 | `actor_employee_id` | UUID | ○ | 複合PK、FK → `employees.id` |
| 操作ID | `operation_id` | UUID | ○ | 複合PK。結果不明時の再送で維持 |
| 登録内容のハッシュ | `operation_hash` | 文字列 | ○ | 手入力は会社内部ID・社員ID・氏名・メールアドレス、CSVは会社内部ID・`csv`・行順の3項目のオブジェクト配列をJSON配列化してSHA-256で照合 |

[社員IDの照合](../platform-api/platform/employees/register-employee.ts)では、前後の空白を除いてNFCにそろえた社員IDを操作記録の照合と新規保存に使う。旧データに対しては同じ会社の `normalize(employee_code, NFC)` を比較し、正準等価な行が存在すれば登録を拒否する。新規同士の同時送信では同じ値が一意制約で競合する。既存の行・適用済みSQLは変更しない。手入力とCSVでこの保存処理を共用する。CSVは社員ID順にまとめて挿入し、操作記録は1回につき1件とする。

[ログイン](../platform-api/platform/auth/find-employee-for-login.ts)は会社と社員IDの完全一致を先に検索する。見つからないときだけ同じ読み取り専用トランザクションでNFCが一致する社員を最大2件取得し、1件ならその社員に限りパスワードを照合する。完全一致で認証に失敗した場合に別の社員へ切り替えない。

管理者の資格を確認して操作を予約し、同じ操作の同時送信は先行処理の確定を待つ。確定済みの場合、同一内容なら成功、異なる内容なら競合を返す。社員IDの重複や管理履歴の登録失敗時は操作の予約も取り消す。

同じ操作ID・同じ内容では操作記録の主キー、別の操作ID・同じ会社と社員IDでは社員の一意制約で競合する。先行処理が確定したら前者は再送成功、後者は社員ID重複となる。先行処理が取り消されたら、どちらも後続が新規登録できる。

新規登録する人数をNとする。手入力はN＝1、CSVはN＝1〜1,000。以下は今回の操作による増分。

| 状態 | 操作記録 | 社員 | 管理履歴 |
| --- | ---: | ---: | ---: |
| 確定前に別の接続から見える件数 | 0 | 0 | 0 |
| 新規登録が確定 | 1 | N | N |
| 確定済みの操作を再送、または競合・失敗による取り消し | 0 | 0 | 0 |

[実DBの結合テスト](../platform-api/app/api/employees/route.integration.test.ts)では、手入力とCSVの先行順を入れ替え、CSV同士は対象を逆順にした場合も試す。ロック待ちを確認してから先行処理を確定または取り消す。最終件数のNは確定した側の登録人数とし、社員・履歴の対象と、競合したCSVの元の行番号まで照合する。

### 運営者アカウント `operators`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 運営者ID | `id` | ID | ○ | PK |
| メールアドレス | `email` | 文字列 | ○ | UNIQUE。運営者ログイン時の入力値 |
| パスワードハッシュ | `password_hash` | 文字列 | ○ | パスワードの照合に使う |

### 社員セッション `employee_sessions`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| セッション内部ID | `id` | ID | ○ | PK |
| 社員内部ID | `employee_id` | ID | ○ | FK → `employees.id` |
| セッショントークンのハッシュ | `token_hash` | 文字列 | ○ | UNIQUE。Cookieに渡したトークンのSHA-256ハッシュ |
| 作成日時 | `created_at` | 日時 | ○ | ログインに成功した時刻 |
| 有効期限 | `expires_at` | 日時 | ○ | セッションが有効な期限 |
| 失効日時 | `revoked_at` | 日時 | — | ログアウトなどで無効にした時刻 |

### 運営者セッション `operator_sessions`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| セッション内部ID | `id` | ID | ○ | PK |
| 運営者ID | `operator_id` | ID | ○ | FK → `operators.id` |
| セッショントークンのハッシュ | `token_hash` | 文字列 | ○ | UNIQUE。Cookieに渡したトークンのSHA-256ハッシュ |
| 作成日時 | `created_at` | 日時 | ○ | 運営者ログインに成功した時刻 |
| 有効期限 | `expires_at` | 日時 | ○ | セッションが有効な期限 |
| 失効日時 | `revoked_at` | 日時 | — | ログアウトなどで無効にした時刻 |

### 再設定の操作記録 `password_reset_ops`

[0026](../platform-api/drizzle/0026_password_reset_operations.sql)で追加する。[パスワード再設定](password-reset.md)はログイン前の操作なので、操作IDだけを主キーとする。

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 操作ID | `operation_id` | UUID | ○ | PK。申込みの `Idempotency-Key` |
| 対象社員 | `employee_id` | UUID | ○ | FK → `employees.id` |
| 内容ハッシュ | `operation_hash` | 文字列 | ○ | 入力された会社ID、社員IDを順にJSON配列にした文字列のSHA-256 |
| 記録日時 | `created_at` | 日時 | ○ | DBの既定値。共通基盤APIから指定しない |

- [申込みの処理](../platform-api/platform/auth/request-password-reset.ts)で社員行を確保し、利用開始済みで送信可能な場合にだけ1操作1件を追記する。新規発行・旧リンクの無効化と同時に確定し、SMTP受付失敗時はすべて取り消す。
- 1分未満の発行抑止では操作記録だけを確定する。同じ操作の再送と別人・別内容への流用では記録・トークン・配信を増やさない。トークンの期限が過ぎても操作記録を使う。現時点では自動削除しない。
- 氏名・宛先・入力した会社IDと社員IDの原文・設定用の秘密値は保存しない。画面とメールに表示する受付番号は操作IDから作り、照合時には短縮前の操作IDを使う。

### 招待・再設定トークン `employee_auth_tokens`

[0024](../platform-api/drizzle/0024_employee_invitations.sql) で[テーブル](../platform-api/db/schema/employee-auth-tokens.ts)と権限を追加。[社員の招待](employee-invitations.md)では用途 `invite` だけを使用する。[パスワード再設定](password-reset.md)では `password_reset` を使用する。

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| トークン内部ID | `id` | ID | ○ | PK |
| 社員内部ID | `employee_id` | ID | ○ | FK → `employees.id` |
| 用途 | `purpose` | 区分 | ○ | `invite`＝招待、`password_reset`＝再設定 |
| トークンハッシュ | `token_hash` | 文字列 | ○ | UNIQUE。メールのリンクに含まれる値を照合する |
| 発行日時 | `created_at` | 日時 | ○ | 発行した時刻 |
| 有効期限 | `expires_at` | 日時 | ○ | この時刻より前に使える |
| 使用日時 | `used_at` | 日時 | — | パスワード設定に成功した時刻 |
| 無効化日時 | `revoked_at` | 日時 | — | 再発行などでリンクを無効にした時刻 |

リンクを使うときは用途、有効期限、使用・無効化の有無を確認する。パスワードの更新と使用日時の記録は同時に確定する。招待での初回設定時は利用開始日時も記録する。再設定時は本人の有効な社員セッションの `revoked_at` も同時に更新する。

- 社員内部IDと用途の組ごとに、使用・無効化されていない行は最大1件とする。期限切れもこの部分一意索引に含む。使用日時と無効化日時は同時に埋められない。発行日時は有効期限より前とする。
- 一覧は社員の取得と同じSQLで有効な招待の存在を判定する。初回発行と再発行では対象社員の行を先にロックし、招待日時を含む確認時点の値を照合する。古い操作が再送されても発行は増えない。
- 発行時は32バイトの乱数を使い、DBにはハッシュだけを保管する。招待の再発行は期限切れの旧リンクを無効化し、24時間有効な行を1件追加する。招待日時と管理履歴も同時に確定する。
- 再設定は社員行の確保後に同じ社員への直近1分未満の発行があれば送信せず、なければ旧再設定リンクを無効にし、30分有効な行を1件追加する。SMTP受付失敗時は取り消す。招待と用途を分け、管理履歴・招待日時・利用開始日時には触れない。
- 招待の管理履歴は初回が `employee_invited`、再発行が `employee_reinvited`。会社・操作した社員・対象社員・操作日時と変更後の `invitationStatus` を1件記録する。競合や送信失敗による追加は0件。宛先・メール本文・リンクは記録しない。

### チーム作成権限 `team_creation_grants`

[0022](../platform-api/drizzle/0022_manage_team_creation_grants.sql) で追加の登録・削除を許可する。保存時に `lock_company_admin(会社内部ID, 操作者内部ID)` で管理者資格を再確認する。社員表の管理者列の参照や更新はボードに許可しない。関数は検索先を固定し、対象の会社管理者の行を共有ロックした結果だけを返す。公開実行権限を取り消し、0023から社員登録のため共通基盤にも実行を許可する。対象を自社に限定し、付与は複合主キーの競合、解除は削除件数0を検出して競合扱いとする。

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 会社内部ID | `company_id` | ID | ○ | 複合PKの一部。権限の対象会社 |
| 社員内部ID | `employee_id` | ID | ○ | 複合PKの一部。権限を付与された社員 |

複合PKは `(company_id, employee_id)`。同じ2列で `employees(company_id, id)` を参照し、別会社の社員への付与を防ぐ。[チーム作成権限の検索](../task-board-api/teams/can-create-team.ts)ではその社員の行がある場合だけ `canCreateTeam` を真にする。会社管理者資格や所属件数からは判定しない。[社員管理](employee-management.md)の付与で1行追加、解除で削除し、変更者・対象・変更日時と変更前後の `canCreateTeam` を同時に `admin_events` に `team_creation_grant_changed` として記録する。社員登録直後は権限行がなく、チーム数が0件の社員にも付与できる。

### チーム作成の操作記録 `team_creation_ops`

[0027](../platform-api/drizzle/0027_create_team.sql) で追加。既存チームのデータ・設定を変更しない。

| 列 | 意味・制約 |
| --- | --- |
| `company_id, employee_id, operation_id` | UUIDの複合主キー。会社と作成者は社員の複合外部キー |
| `team_id` | 作成したチームの内部ID。重複不可。会社IDと合わせてチームへの複合外部キー |
| `created_at` | 登録日時。DBで設定する |

- `lock_team_creation_grant` は検索先を固定し、利用開始済みの本人の作成権限行をロックした結果を返す。ボードAPIだけに実行を許可し、権限行のUPDATEは許可しない。解除と作成の順序を確定してから操作記録を照合する。
- [作成](../task-board-api/teams/create-team.ts)でチーム・リーダー所属・操作記録・管理履歴（`team_created`）を各1件追加する。履歴には会社、チーム、作成者、対象社員、日時と作成後のチーム名・役割を記録する。失敗は全件取り消す。
- 再送は作成先の現在の所属とチーム名を照合し、一致すれば元のIDを返す。所属なし・名前違いは409、作成権限を失っていれば403。再送による追加は0件。チーム名自体に一意制約は設けない。

### チーム `teams`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| チーム内部ID | `id` | ID | ○ | PK |
| 会社内部ID | `company_id` | ID | ○ | FK → `companies.id`。複合FKの参照用に `UNIQUE (company_id, id)` |
| チーム名 | `name` | 文字列 | ○ | チーム一覧に表示 |
| 起票ルール | `creation_mode` | 区分 | ○ | `all_direct`（全員直接）、`selected_direct`（リーダーと指定者が直接）、`approval_required`（直接起票を許可されていないメンバーは申請）。初期値は `all_direct` |
| 自分で引き受ける設定 | `self_assign_enabled` | 真偽値 | ○ | 未割当を全メンバーが自分で引き受けられるか。初期値は真 |
| 承認できる範囲 | `approval_scope` | 区分 | ○ | 初期値は `leaders` |
| チケットを編集できる範囲 | `edit_scope` | 区分 | ○ | 初期値は `leaders` |
| 担当済みチケットを引き継げる範囲 | `reassign_scope` | 区分 | ○ | 初期値は `leaders` |
| 設定の版 | `settings_version` | 整数 | ○ | 初期値1。操作ルール・個別権限・所属・役割が実際に変わる保存で1増加。チケット採番とは独立 |
| 最後に使ったチケット番号 | `last_ticket_no` | 整数 | ○ | 起票・申請時に更新。初期値は0 |
| 作成日時 | `created_at` | 日時 | ○ | チームを作成した時刻 |

権限範囲の区分は `leaders`（リーダーのみ）、`all_members`（全メンバー）、`selected_members`（リーダーと個別に指定したメンバー）。指定したメンバーはメンバー個別権限に登録する。チームの作成と最初のリーダーの所属登録は同時に確定する。

### チーム所属 `team_memberships`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| チーム内部ID | `team_id` | ID | ○ | 複合PKの一部 |
| 社員内部ID | `employee_id` | ID | ○ | 複合PKの一部 |
| 会社内部ID | `company_id` | ID | ○ | チームと社員が同じ会社に所属することの確認用 |
| チーム内の役割 | `role` | 区分 | ○ | `leader`＝リーダー、`member`＝メンバー |
| 加入日時 | `joined_at` | 日時 | ○ | チームに加わった時刻 |
| 所属終了日時 | `left_at` | 日時 | — | 値があればチームを外れている |

- 複合PKは `(team_id, employee_id)`。同じ社員は複数チームに所属できる。
- `(company_id, team_id)` は `teams(company_id, id)`、`(company_id, employee_id)` は `employees(company_id, id)` を参照する。
- ボードAPIは共通基盤から受け取った会社内部ID・社員内部IDで所属を絞る。個別のボードを開くときはさらにチーム内部IDを指定し、同じ会社・チームの `teams` と結合してチーム名と役割を取得する。
- チームから外れたら所属終了日時を記録する。起票者や担当者の参照を保持でき、承認待ちの申請もチームに残る。現在の所属は `left_at IS NULL` で判断する。
- [0020](../platform-api/drizzle/0020_team_membership_grants.sql) でボードAPIに必要な列の登録・更新権限を追加する。[メンバー管理](team-members.md)では所属行を削除せず、再加入時に同じ行の `joined_at` を更新し、`left_at` をNULL、役割を `member` に戻す。除外時と再加入時に当該チーム・社員の個別権限だけを削除する。
- 在籍中の役割変更は同じ行の `role` だけを更新する。チーム行の更新ロック取得後に利用開始済みの在籍リーダーが1人以上残ることを確認する。設定の版と管理履歴を同時に更新し、所属期間・個別権限・担当は変更しない。
- [0021](../platform-api/drizzle/0021_employee_activation.sql) で `employee_activation` を追加する。[社員ログイン](../platform-api/platform/auth/authenticate-employee.ts)と同じく、開始日時があり、パスワードハッシュが登録済みで空文字でもない場合だけ `is_activated` を真とする。ボードAPIにはビューの参照だけを許可し、社員表の列権限は変更しない。会社ID・社員IDで在籍行と照合する。既存の役割や社員データは書き換えない。

### メンバー個別権限 `team_member_permissions`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| チーム内部ID | `team_id` | ID | ○ | 複合PKの一部 |
| 社員内部ID | `employee_id` | ID | ○ | 複合PKの一部 |
| 許可した操作 | `permission_code` | 区分 | ○ | 複合PKの一部 |

1人に1操作を許可するごとに1行とし、複合FK `(team_id, employee_id)` はチーム所属を参照する。直接起票、申請の承認、編集、割り振り、担当者変更、未割当への変更、ステータス変更、添付資料の削除、アーカイブと解除を対象にする。承認の権限は差し戻し・却下にも使い、操作ごとの条件を適用する。個別権限はチームの設定と現在の所属を合わせて判定する。

### チケット `tickets`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| チケット内部ID | `id` | ID | ○ | PK。添付資料・履歴の参照先 |
| チーム内部ID | `team_id` | ID | ○ | FK → `teams.id` |
| チーム内チケット番号 | `ticket_no` | 整数 | ○ | `UNIQUE (team_id, ticket_no)` |
| 起票者 | `created_by_employee_id` | ID | ○ | 直接起票した人、または申請者 |
| 担当者 | `assignee_employee_id` | ID | — | 未割当の場合は空欄 |
| タイトル | `title` | 文字列 | ○ | 空文字は不可。[新規入力と変更はAPIで1行に制限](basic-design.md#新規起票起票申請の入力項目)。既存の改行入りタイトルの一括変換は行わない |
| 説明 | `description` | 文字列 | — | チケット詳細に表示 |
| 期限 | `due_on` | 日付 | — | 日付単位で指定 |
| 申請の状態 | `approval_status` | 区分 | ○ | 承認不要・承認待ち・差し戻し・承認済み・取り下げ済み・却下 |
| 作業フェーズ | `work_status` | 区分 | 条件付き | 未着手・作業中・完了。公開できる状態のチケットで必須 |
| 完了日時 | `completed_at` | 日時 | 条件付き | 最後に完了列に入った時刻。ボードの14日判定と完了済み一覧の表示順に使う |
| アーカイブ日時 | `archived_at` | 日時 | — | アーカイブ中のチケットに設定 |
| 作成日時 | `created_at` | 日時 | ○ | 直接起票または最初の申請の時刻。カードの並び順に使う |
| 更新日時 | `updated_at` | 日時 | ○ | 最終更新時刻 |

- 起票者と担当者は、各社員IDとチームIDの組み合わせで `team_memberships(team_id, employee_id)` を参照する。新しい担当者を登録するときは現在の所属も確認する。
- 番号はチームごとに採番する。直接起票または申請時にチーム行の番号更新とチケット登録を同時に確定する。承認や再提出でも、内部ID・チケット番号・添付先を引き継ぐ。
- 申請の状態と作業フェーズの組み合わせを制約で守る。「完了」には完了日時が必要。完了以外に戻すと完了日時を空欄にし、変更履歴に移動を残す。
- ボードへの表示は「承認不要」か「承認済み」で、アーカイブされていないチケットが対象。完了後14日が経過した時点でボードから外す。
- [完了済み一覧](../task-board-api/tickets/list-completed-tickets.ts)では同じ所属と承認状態を確認し、`work_status = 'done'` を条件とする。期間や `archived_at` では絞り込まず、`completed_at DESC, ticket_no DESC` で取得する。
- [通常表示と担当者別表示](basic-design.md#通常表示と担当者別表示)は同じ検索結果を使う。列は `work_status`、行は `assignee_employee_id` で決まり、担当者IDが `NULL` のときだけ未割当となる。氏名が取得できない場合も担当者IDを保つ。行のためのテーブルやステータスは追加しない。
- [アーカイブと解除](../task-board-api/tickets/change-ticket-archive.ts)はチケットを行ロックし、現役の所属・公開条件・権限と画面が取得した `archived_at` を確認する。アーカイブ時に日時を設定し、解除時に `NULL` に戻す。担当者・作業フェーズ・完了日時を保持する。
- `updated_at` の更新と `ticket_events` への操作（`archived`・`unarchived`）・操作した社員・日時の記録を同じトランザクションで行う。競合した操作の履歴は残さない。
- [アーカイブ一覧と完了済み一覧](../task-board-api/tickets/list-ticket-summaries.ts)は所属・公開条件を共用する。アーカイブ一覧は `archived_at IS NOT NULL` の行を `archived_at DESC, ticket_no DESC` の順で取得する。

#### 担当者名の参照

`tickets` は担当者の内部IDだけを `assignee_employee_id` に保存する。氏名は[一覧と詳細の共通検索条件](../task-board-api/tickets/ticket-query-conditions.ts)を使い、その時点の `employees.full_name` を取得する。

1. `tickets` と `team_memberships` を `team_id` で内部結合し、セッションで確認した会社ID・社員IDと一致する本人の有効な所属（`left_at IS NULL`）に限定する。
2. [表示名の副問い合わせ](../task-board-api/teams/member-names.ts)を `LEFT JOIN` する。`ON` に担当者の内部IDと会社IDの両方の一致を指定する。未割当でもチケットを残し、[担当者名を `null` で返す](basic-design.md#ボードでの担当者名の取得)。
3. [マイグレーション0005](../platform-api/drizzle/0005_grant_board_employee_names.sql) は `task_board_api` に結合キー2列と氏名の読み取りだけを許可する。列の権限は会社ごとの行を制限しないため、検索では上記の会社・所属条件を常に適用する。メールアドレスやパスワードハッシュの参照、社員マスタの更新は許可しない。

### 添付資料 `ticket_attachments`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 添付ID | `id` | ID | ○ | PK |
| チケット内部ID | `ticket_id` | ID | ○ | FK → `tickets.id` |
| 添付者 | `uploaded_by_employee_id` | ID | ○ | FK → `employees.id` |
| 元のファイル名 | `file_name` | 文字列 | ○ | 添付一覧に表示 |
| 種類 | `media_type` | 文字列 | ○ | PDF・PNG・JPEG・TXTの判定に使う |
| ファイルサイズ | `size_bytes` | 整数 | ○ | バイト数 |
| 保存先キー | `storage_key` | 文字列 | ○ | UNIQUE。ファイル保管先を指す |
| 添付日時 | `uploaded_at` | 日時 | ○ | 添付一覧に表示 |
| 削除日時 | `deleted_at` | 日時 | — | 削除・差し替え時に旧ファイルに記録し、承認後も一覧・ダウンロードから除外 |

1ファイル1行。開発環境では、ボードAPIにマウントした `ticket_attachments` ボリュームにファイル本体を保存する。DBには保存先キーを記録する。ファイルはDBのトランザクション外にあるため、添付処理中に失敗した場合は作成済みファイルの削除を試みる。削除失敗時は失敗件数をログに記録する。プロセス中断や確定時の障害で残ったファイルは、書き込みが終了してから、論理削除済みを含む保存キーと照合する。DBの確定結果が不明な間は実ファイルを削除しない。自動照合・復旧は今後の課題。

[起票後の追加・削除](../task-board-api/tickets/change-ticket-attachments.ts)は対象のチケットを `FOR UPDATE` でロックし、所属と[権限](../task-board-api/teams/get-ticket-permissions.ts)を再確認する。追加時は現在の有効件数と追加件数の合計で5件の上限を判定する。削除時は対象のチケットID・添付ID・削除日時を照合し、リーダー・編集できる添付者本人・`delete_attachment` を個別付与された人に限り、`deleted_at` を記録する。削除後もファイル本体を保持する。

添付の変更、チケット更新日時、操作履歴を同じトランザクションで確定する。公開後の追加（`attachment_added`）・削除（`attachment_deleted`）は送信単位で1件記録し、操作した人と日時、操作の種類を詳細に表示する。削除したファイルの名前や保存先を履歴からは取得できない。

追加時に形式・1ファイル10MB・1チケット5件を確認する。削除日時が空欄の添付が1件以上あれば、カードにクリップのマークを表示する。通常の詳細とダウンロードではチケットと同じ会社・現役の所属・承認状態を確認する。ダウンロード時にもチームID・チケットID・添付IDの組み合わせと削除日時を照合する。保存先キーはボードAPIの内部でだけ使う。

### チケット履歴 `ticket_events`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 履歴ID | `id` | ID | ○ | PK |
| チケット内部ID | `ticket_id` | ID | ○ | FK → `tickets.id` |
| 操作した社員 | `actor_employee_id` | ID | ○ | FK → `employees.id` |
| 操作の種類 | `event_type` | 区分 | ○ | 起票、申請、承認、差し戻し、再提出、却下、取り下げ、担当変更、フェーズ変更、アーカイブ・解除など |
| 操作日時 | `occurred_at` | 日時 | ○ | 履歴に表示 |
| 変更前の値 | `before_values` | JSON | — | 操作の種類に応じた変更前の値 |
| 変更後の値 | `after_values` | JSON | — | 操作の種類に応じた変更後の値 |
| 理由 | `reason` | 文字列 | 条件付き | 差し戻し・却下で必須 |
| 操作ID | `operation_id` | UUID | 条件付き | 直接起票・起票申請・公開後の添付追加の再送を判定 |
| 操作内容のハッシュ | `operation_hash` | 文字列 | 条件付き | 同じ操作IDに別の入力を渡していないか確認 |

チケットの更新と履歴の追加は同時に確定する。差し戻し理由は直近の差し戻し履歴から表示し、再提出後も過去の理由を履歴に残す。

#### 完了後の再開と所属

[ステータス変更](../task-board-api/tickets/change-ticket-status.ts)では、完了から戻す時点で担当者の所属を確認する。脱退済みなら同じトランザクションで `assignee_employee_id` と `completed_at` を空にし、作業状態を更新する。担当解除（変更前の担当者から未割当へ）とステータス変更の履歴を順に記録する。完了時の過去の履歴は変更しない。

所属を外れた社員も申請や履歴の表示に必要なため、[表示名の検索](../task-board-api/teams/member-names.ts)では同じ会社とチームの所属履歴を対象とする。氏名の重複は候補を絞る前に集計する。操作の許可・割り振り候補は有効な所属に限る。表示名用の列や新たなDB権限は追加しない。

#### 再送の判定

1. [操作内容の照合](../task-board-api/tickets/ticket-operation.ts)では、正規化した起票内容または添付先、チーム、操作種別に加え、各ファイルの順序・名前・判定した形式・サイズ・内容を含める。ファイルのSHA-256と、上記の情報を配列として固定順でJSON化した値のSHA-256を使う。計算はトランザクションの外で済ませる。
2. [起票](../task-board-api/tickets/create-ticket.ts)ではチーム行、[添付追加](../task-board-api/tickets/change-ticket-attachments.ts)ではチケット行をロックする。所属と権限を再確認し、社員IDと操作IDによるトランザクション単位のアドバイザリロックを取得する。対象の異なる同時送信もここで順に処理する。
3. 同じ社員と操作IDの履歴が既にあれば、新規採番・添付保存・履歴追加を行わない。操作内容が同じ場合は初回の起票結果または現在のチケット詳細を返し、違えば409で拒否する。操作IDは本人確認や権限確認には使わない。
4. 初回はチケット更新と同じトランザクションで履歴に2列を保存する。ロールバック時は操作IDも確定しない。既存の履歴と他の種類の操作は両列ともNULLとする。再提出・承認の競合は従来どおり `version` で判定する。

[制約](../task-board-api/db/schema/ticket-creation.ts)は両方の値がそろうことを確認する。操作IDがある行には `(actor_employee_id, operation_id)` の部分一意索引を設ける。2列はチケット詳細・申請詳細・公開履歴に返さない。履歴の更新・削除権限は付与しない。

#### 履歴の公開範囲

[変更履歴と申請履歴](requirements.md#チケットの変更履歴)は同じ `ticket_events` に保存する。承認時もチケットIDは変わらない。チケットの現在の状態だけで全履歴を公開すると、承認前の記録まで見えてしまうため、取得時に `event_type` で対象を限定する。

| 操作 | チケット詳細 | 申請詳細 |
| --- | --- | --- |
| 直接起票（`created`） | 表示 | 対象外 |
| 起票申請（`requested`）、差し戻し、修正・再提出、取り下げ、却下 | 非表示 | 申請者本人・承認権限者に表示 |
| 承認 | 承認者・日時・承認した事実のみ表示 | 同じ承認記録を表示 |
| 直接起票・承認以降の編集、担当変更、ステータス変更、添付追加・削除、アーカイブ・解除 | 表示 | 対象外 |

- **共通条件**　照会のたびに同じ会社・対象チーム・現役の所属を確認し、対象の `tickets.id` と `ticket_events.ticket_id` を照合する。画面ごとに許可した操作だけを検索し、未定義の操作は返さない。操作した社員の氏名は同じ会社の社員情報から取得する。
- **チケット詳細**　[一覧・詳細の共通条件](../task-board-api/tickets/ticket-query-conditions.ts)で `not_required` または `approved` に限定する。申請中の修正と公開後の編集は別の操作種別で記録する。承認時の変更前の値や理由は通常の詳細に含めない。
- **申請詳細**　直接起票を除き、`created_by_employee_id` が本人、または現在のチームで承認権限がある場合に限る。`approval_scope` が `leaders` ならリーダー、`selected_members` ならリーダーと承認を個別に許可された人、`all_members` なら全員に権限がある。過去の承認者であることは閲覧条件にしない。
- **再提出時の保存**　[現在の起票処理](../task-board-api/tickets/create-ticket.ts)が `after_values` に保存するのはID・番号・申請状態・作業フェーズだけ。再提出時はタイトル・説明・期限を上書きする前に元の値を読み、修正前後の値を `before_values` と `after_values` に記録する。記録のない過去の値は推測しない。

**履歴の参照権限**　0011で `id`、`ticket_id`、`actor_employee_id`、`event_type`、`occurred_at` の5列、0012で `before_values`・`after_values` を追加した。0017で `reason`、0018で `operation_id` と `operation_hash` の参照を追加した。理由は[申請詳細](../task-board-api/requests/read-requests.ts)の差し戻し・却下でのみ返す。列の権限は全行に及ぶため、[履歴取得](../task-board-api/tickets/list-ticket-events.ts)で操作種別を限定し、通常の詳細には担当変更時の氏名、編集した項目名、変更前後のステータスだけをJSONから取り出して返す。

**申請の保存**　[申請の権限判定](../task-board-api/requests/request-access.ts)では申請者本人か、現在の承認範囲と個別権限 `approve` を確認する。[更新処理](../task-board-api/requests/change-request.ts)で対象行をロックし、画面取得時の `updated_at`（マイクロ秒単位）、状態、所属、権限を照合する。状態の変更、添付の差し替えと履歴は同じトランザクションで確定する。承認時はタイトル・説明・期限を `approved` の `after_values` に保存し、その後に通常のチケットを編集しても申請時の内容を確認できるようにする。承認後に追加した作業資料はチケット詳細で扱う。

**ステータス変更の保存**　[更新処理](../task-board-api/tickets/change-ticket-status.ts)は公開済みの対象チケットを `FOR UPDATE` でロックする。現在の担当者、リーダー、`change_status` の個別権限を持つメンバーに許可する。表示時の列と担当者が一致したときだけ作業フェーズを更新し、完了時に `completed_at` をDBの現在時刻に設定する。完了から戻すときは `NULL` にする。[再開時に脱退者の担当を解除する場合](#完了後の再開と所属)を除き、担当者は変更しない。変更前後の `workStatus` を `status_changed` として同じトランザクションで記録する。

**編集の保存**　[編集処理](../task-board-api/tickets/edit-ticket.ts)は公開済みの対象行を `FOR UPDATE` でロックする。`edit_scope` が `leaders` ならリーダー、`selected_members` ならリーダーと `edit` の個別権限を持つメンバー、`all_members` なら全メンバーが編集できる。表示時の3項目と一致する場合に限り、変更のある項目の旧値・新値を `before_values`・`after_values` に記録する。更新と `edited` の記録は同じトランザクションで確定し、変更がなければどちらも行わない。

**担当変更の保存**　[更新処理](../task-board-api/tickets/change-ticket-assignee.ts)は対象チケット1件を `FOR UPDATE` でロックし、表示時の担当者との一致、[現在の権限](../task-board-api/teams/get-ticket-permissions.ts)、変更先の所属を確認する。引き受けに `self_assign_enabled`、割り振りと解除にそれぞれ `assign`・`unassign`、引き継ぎに `reassign_scope` と `reassign` を使う。変更前後の `assigneeEmployeeId` とその時点の `assigneeName` を履歴に保存する。

### 管理操作履歴 `admin_events`

[0019](../platform-api/drizzle/0019_team_settings.sql) で[管理操作履歴](../platform-api/db/schema/admin-events.ts)と設定の版を追加した。[メンバー管理](team-members.md)では新規追加・除外・再加入に `member_added`・`member_removed`・`member_rejoined` を使い、解除した個別権限を変更前の値に保存する。役割変更は `member_role_changed` に変更前後の役割を1件記録する。個別権限の付与・解除履歴は増やさない。[操作ルールと個別権限の変更](team-settings.md)も記録する。ルール変更は `team_rules_changed`、個別の付与・解除は `permission_granted`・`permission_revoked`。同じ保存のルール変更はまとめて1件、個別権限は社員・操作ごとに1件記録する。両APIとも履歴の参照・変更・削除はできない。

手入力・CSV登録では `employee_registered` を対象社員1人につき1件、社員と同時に記録する。対象社員・操作者を内部IDで記録し、変更後の値に `invitationStatus: "uninvited"` と `isCompanyAdmin: false` を残す。氏名とメールアドレスは複製しない。

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| 管理履歴ID | `id` | ID | ○ | PK |
| 対象会社の内部ID | `company_id` | ID | ○ | FK → `companies.id` |
| 対象チームの内部ID | `team_id` | ID | — | チームの管理操作で設定 |
| 対象社員の内部ID | `target_employee_id` | ID | — | 社員の登録・権限変更などで設定 |
| 操作した運営者 | `actor_operator_id` | ID | 条件付き | FK → `operators.id` |
| 操作した社員 | `actor_employee_id` | ID | 条件付き | 会社管理者やチームリーダーが操作した場合に設定 |
| 操作の種類 | `event_type` | 区分 | ○ | 会社登録、社員登録、役割の変更、権限の付与・解除など |
| 操作日時 | `occurred_at` | 日時 | ○ | 操作が確定した時刻 |
| 変更前の値 | `before_values` | JSON | — | 変更前の役割や権限など、操作で変えた項目 |
| 変更後の値 | `after_values` | JSON | — | 変更後の役割や権限など、操作で変えた項目 |

- 管理操作1件につき1行を保存する。今後の記録対象も含めると、会社と最初の会社管理者の登録、社員の登録、チーム作成権限の変更、チームの作成、メンバーの追加・取り外し、役割とチームの操作権限・設定の変更。
- 操作者は運営者IDか社員IDのどちらか一方を必須とする。対象チーム、対象社員、操作した社員は、対象会社と同じ会社を参照する複合FKで制約する。
- 管理操作と履歴の追加は同時に確定する。たとえばリーダーになった社員と変更前後の役割を残せば、誰がいつ役割を変更したか確認できる。

### ボード個人設定 `board_preferences`

| 日本語名 | カラム | 型 | 必須 | キー・用途 |
| --- | --- | --- | --- | --- |
| チーム内部ID | `team_id` | ID | ○ | 複合PKの一部 |
| 社員内部ID | `employee_id` | ID | ○ | 複合PKの一部 |
| カードの並び順 | `sort_order` | 区分 | ○ | `newest_first`（新しい順）、`oldest_first`（古い順）、`due_soonest`（期限の早い順） |
| 更新日時 | `updated_at` | 日時 | ○ | 個人設定の最終更新時刻 |

複合FK `(team_id, employee_id)` はチーム所属を参照する。同じチームの同じ社員に1行。設定行がなければ作成日時の新しい順を使う。

[0028](../platform-api/drizzle/0028_board_preferences.sql) でテーブルと3種類の列挙値を追加する。既存の所属には設定行を一括作成しない。通常と担当者別で同じ `sort_order` を使う。表示方法と担当者の絞り込みは画面内で保持するため、切り替えに伴うDB更新やチケットの履歴追加は発生しない。

- `task_board_api` に `team_id, employee_id, sort_order` の参照、4列の登録、`sort_order, updated_at` の更新を許可する。削除やキーの更新を許可しない。共通基盤APIには権限を付与しない。
- [保存](board-sort.md#ボードapi)ではチームの共有ロック後、本人の有効な所属行を `FOR UPDATE` で確保する。変更前の値を照合し、必要な場合だけ1行を追加・更新する。保存先が既に希望の順なら更新日時も変えない。
- 役割変更や再加入で行を消さない。脱退中は読み書きできない。個人設定を変えてもチーム設定の版・管理操作履歴を変更しない。

## 共通DBでのセッション管理

- 社員と運営者のセッションは共通DBに置き、`platform-api` が発行・照合・失効を担当する。ボードやチャットのAPIは `platform-api` が確認した社員をもとに処理する。
- ログインに成功するたびにセッションを1行作成する。社員・運営者ともに、暗号学的に安全な乱数生成器で32バイト（256ビット）を生成し、Base64urlで文字列にしてセッショントークンとする。
- トークンはブラウザにCookieで渡し、DBの `token_hash` にはその文字列をSHA-256でハッシュ化した値を保存する。
- 社員用と運営者用では別のCookie名を使い、入口に対応するセッションテーブルで照合する。
- `platform-api` は、Cookieから届いたトークン文字列を同じ方法でSHA-256にかけ、`token_hash` と照合する。有効期限を過ぎておらず、失効日時が空欄のときに有効と判断する。内部APIは照合できたセッションの社員に対応する `employees` から会社内部IDと会社管理者資格を取得する。ボードAPIがその社員の現在のチーム所属・役割・個別権限を自身のテーブルで確認する。
- 現在のボード・公開デモの社員セッションはログインから固定8時間とする。発行時に期限を決め、ボードの閲覧や操作のたびに延長する処理は行わない。
- 社員ログインはパスワード照合後に社員行を共有ロックしてハッシュと利用状態を再確認し、同じトランザクションでセッションを発行する。再設定側は社員行を先に更新ロックし、発行済みのセッションも失効させる。
- ログアウトすると、そのセッションに失効日時を記録し、ブラウザのCookieを削除する。

## 既存DBからの移行

1. `teams` と `team_memberships` のデータと制約を引き継ぎ、既存の適用履歴に続けて移行する。定義を管理するAPIが異なっても、同じDBの変更は1つのDrizzleの履歴で扱う。
2. [0006](../platform-api/drizzle/0006_add_team_creation_grants.sql) が `team_creation_grants` を作り、`employees.can_create_team` が真の社員について会社内部ID・社員内部IDを移す。ボードAPIに検索を許可する。所属0件の社員も対象とする。
3. [0007](../platform-api/drizzle/0007_retire_platform_teams.sql) は旧列と新テーブルへの書き込みを止め、両方向で社員と会社の組み合わせが一致することを確認する。一致したら共通基盤からチームと所属の検索権限を取り消し、旧列を削除する。
4. 不一致の場合は移行が中断される。適用履歴と旧列を確認し、どちらにだけ存在する権限かを調べる。正しい権限を確認して差分を解消した後に再実行する。照合を省略して旧列を削除しない。

旧バージョンのアプリが旧列や共通基盤のチームAPIを使っている環境では、[READMEの更新手順](../README.md#チームapi移行前の環境を更新するとき)に従って停止してから切り替える。移行後に、所属中・脱退済み・他社・所属0件の各ケースを確認する。

## チケットの状態

| 操作 | 申請の状態 `approval_status` | 作業フェーズ `work_status` |
| --- | --- | --- |
| 直接起票する | 承認不要 `not_required` | 未着手 `todo` |
| 起票を申請する | 承認待ち `pending` | 空欄 |
| 差し戻す | 差し戻し `returned` | 空欄 |
| 再提出する | 承認待ち `pending` | 空欄 |
| 承認する | 承認済み `approved` | 未着手 `todo` |
| 取り下げる | 取り下げ済み `withdrawn` | 空欄 |
| 却下する | 却下 `rejected` | 空欄 |
| 作業を始める・終える | 承認不要または承認済み | 作業中 `in_progress` または完了 `done` |

承認・差し戻し・取り下げは「承認待ち」の申請を対象とし、再提出は「差し戻し」の申請を対象とする。承認権限者による却下は、申請者が脱退した「承認待ち」「差し戻し」に限る。理由と操作社員を履歴に残す。承認では申請状態と作業フェーズを同時に更新する。操作時は現在の状態・所属・権限を確認し、申請者自身による承認を防ぐ。承認前の申請と添付は申請者本人と承認権限を持つ人が確認できる。チームを外れた人の承認待ち申請も、承認担当者の一覧に残る。

## 保存時に守る条件

| 操作 | 条件 |
| --- | --- |
| 会社・チームへのアクセス | 対象データとログイン中の社員の会社を照合する。チームでの操作は現在の所属と権限を確認する |
| メンバーを外す・役割を変える | チームから外す前に未着手・作業中の担当チケットを引き継ぐ。チームから外す場合も役割を変更する場合も、利用開始済みの在籍リーダーが1人以上残ることを確認して保存する |
| 未割当を引き受ける | 更新時点でも未割当の場合に担当者を設定する。同時に操作された場合も担当者は1人 |
| 担当者・ステータスを変更する | 担当変更では作業フェーズと完了日時を保つ。ステータス変更では担当者を保つ。完了後に担当者が脱退した場合の再開のみ未割当に戻す。該当する操作の権限を確認し、更新と履歴の追加を同時に確定する |
| 添付を追加する | 保存時点の有効な添付件数で上限を確認する |
| 一覧を取得する | ボードはチームと作業フェーズ、申請一覧はチームと申請状態や申請者を条件に使う。履歴と添付は対象チケットの閲覧条件を確認し、履歴は操作種別、添付は削除日時でも絞る |

## 壁打ちで確認する点

| 確認すること | たたき台の案 |
| --- | --- |
| チケット番号をいつ振る？ | 申請時に採番する。差し戻し・再提出で同じ番号を使え、取り下げ・却下の番号も履歴に残る |
| アーカイブ済みの担当チケットは、離脱と解除のときどう扱う？ | チームを外す際の引き継ぎ対象と、解除時の担当者の扱いをセットで決める |
| 認証の有効期限は？ | 社員の招待は24時間、期限切れ後に再発行する。社員の再設定は30分。運営者セッション・最初の会社管理者への招待は各機能の設計時に決める |
| 添付ファイルの保存先と削除時の処理は？ | 開発環境ではボリュームに保存し、DBに保存先キーと削除日時を記録する。本番での保管先・ファイル本体を消すタイミングは未決定 |
| 管理操作履歴を誰が見られるようにする？ | 運営者・会社管理者・チームリーダーの操作範囲に合わせて、履歴の閲覧範囲を決める |

公開デモの入口・利用権限・初期化に必要なデータは公開デモの設計時に確認する。
