# Team Task Board

チームのチケットをボードで管理するWebアプリです。現在開発中です。

作業を再開するときは、[開発引き継ぎ](docs/handoff.md)で現在の実装、テスト結果、次に取り組む作業を確認できます。

実装の前に[コーディング規約](docs/coding-standards.md)と[基本設計](docs/basic-design.md)を参照してください。動作確認には[DB結合テスト](#db結合テスト)と[ブラウザ回帰テスト](#ブラウザ回帰テスト)があります。

## 開発環境の起動

### 初回セットアップ

Docker Desktopを起動し、`compose.yaml` があるプロジェクト直下で作業します。

1. 開発用の設定ファイル `.env` を作ります。すでに設定済みの場合は手順2に進みます。

   ```bash
   cp .env.example .env
   ```

   `.env` を開き、`POSTGRES_PASSWORD`、`POSTGRES_APP_PASSWORD`、`POSTGRES_BOARD_PASSWORD` に別々の開発用パスワードを設定して保存します。パスワードは `openssl rand -hex 24` で1つずつ生成できます。

2. フロント、共通基盤API、ボードAPIのDockerイメージをビルドします。

   ```bash
   docker compose build frontend platform-api task-board-api
   ```

3. 3アプリと共通部品、ボード専用の型・応答チェックを、共通の `pnpm-lock.yaml` に記録されたバージョンでインストールします。`frontend` の一時コンテナを使い、プロジェクト直下に対応する `/workspace` で1回実行します。

   ```bash
   docker compose run --rm --no-deps -w /workspace frontend pnpm install --frozen-lockfile
   ```

4. 開発用DBを準備します。Dockerが空のDBを初期化するときにAPI用のDBユーザーを作ります。Drizzleがテーブルと権限をまとめて反映します。既存の開発DBを初めてこの方式に切り替える場合は、先に[旧環境からの移行](#旧環境からの移行)を確認してください。

   ```bash
   docker compose run --rm migrate
   ```

初回セットアップが終わったら、次の「普段の起動」に進みます。

### 普段の起動

プロジェクト直下で次を実行します。3つのアプリ、Nginx、開発用DB、開発用受信箱のMailpitがバックグラウンドで起動します。

```bash
docker compose up -d
```

ブラウザで [社員ログイン画面](http://localhost:3000/login) を開きます。Nginxの転送先は次の通りです。

| ブラウザからのアクセス | 転送先 |
| --- | --- |
| `/login`、`/set-password`、`/`、`/employees`、`/employees/invitations`、`/teams/{teamId}/board` | `frontend` |
| `/api/auth/` 配下、`/api/employees`、`/api/employees/import`、`/api/employees/invitations` | `platform-api` |
| `/api/teams` とその配下、`/api/team-creation-grants` | `task-board-api` |

チーム一覧、ボード、完了済み・アーカイブ・起票申請一覧はブラウザから同じオリジンのAPIを読み取ります。チーム設定・メンバー管理の初期表示では、フロントのNext.jsサーバーがDocker内のボードAPIに直接問い合わせます。ボードAPIは共通基盤でセッションを確認し、DBから所属とチケットを取得します。`/internal/` は外部からアクセスできません。

初回セットアップでは社員やチケットを自動登録しません。ログインの確認には登録済みの社員が必要です。チケットのないチームにも「未着手」「作業中」「完了」の3列が表示されます。「完了済みをすべて見る」からは、完了後14日以上のチケットとアーカイブ済みの完了分も確認できます。

「アーカイブ一覧」はチームの全員が閲覧できます。リーダーと個別に許可されたメンバーは詳細画面でアーカイブ・解除ができます。解除しても担当者、ステータス、完了日時は変わりません。

ボードの「起票申請」から自分の申請を確認できます。承認権限者には「承認待ち」と「申請履歴」も表示されます。ほかの人の操作を確認するときは「一覧を更新」を押してください。新しい申請には「新規起票（承認が必要）」を使います。

### カードの並び順

既存の開発環境では `docker compose run --rm migrate` で [0028](platform-api/drizzle/0028_board_preferences.sql) まで適用し、ボードAPI、フロントの順で更新します。既存の社員やチケットの移行作業は不要です。

1. チーム一覧からボードを開き、上部の「並び順」で「作成日時の新しい順」「作成日時の古い順」「期限の早い順」を選びます。選択すると自動保存されます。期限なしは「期限の早い順」の末尾に並びます。
2. 「担当者別」や「未割当」に切り替え、各枠の順序を確認します。再読み込みすると表示方法・絞り込みは「通常」「すべて」に戻り、並び順は残ります。同じ人の別チーム、同じチームの別の人には影響しません。
3. 起票などと重なったときも、最新のカードと並び順が表示されるまで次の並び順は選べません。ドラッグの保存結果が分からない場合も、ボードを自動で読み直します。カードの操作が戻ったら、移動先の列を確認してください。別の画面で先に変更された場合や結果が不明な場合は、再取得した設定を確認してください。取得失敗時の「再試行」は保存を繰り返しません。[動作と確認項目](docs/board-sort.md)に詳細があります。

### 社員管理とチーム作成権限

[0023](platform-api/drizzle/0023_register_employee.sql) まで適用し、両APIとNginxの[転送設定](docker/nginx/default.conf)を反映してからフロントを更新します。起動中の開発環境では `docker compose exec -T nginx nginx -t && docker compose exec -T nginx nginx -s reload` で設定を確認して反映できます。

会社管理者でログインし、チーム一覧の「社員管理」から[社員一覧](http://localhost:3000/employees)を開きます。未所属の社員にも権限を付与・解除できます。変更後は本人のチーム一覧のタブに戻り、自動で再取得された「チームを作成」の表示を確認します。保存後に一覧の取得だけが失敗したら、表示された保存結果を確認して「再試行」で一覧だけを読み直します。同じ社員がタブに戻ると、閲覧中の行と検索位置を復元します。社員が交代した場合や権限を失った場合は確認中の操作を破棄します。[詳細設計と確認項目](docs/employee-management.md)を参照してください。

### チーム作成

チーム作成には [0027](platform-api/drizzle/0027_create_team.sql) までの移行が必要です。[並び順](#カードの並び順)も含めてDB移行を済ませ、共通パッケージ・ボードAPI・フロントを更新します。既存のチームや設定の変更はありません。

1. チーム作成権限を付与された社員で[ログイン](http://localhost:3000/login)し、[チーム一覧](http://localhost:3000/)から[チームを作成](http://localhost:3000/teams/new)を開きます。未所属でも作成できます。
2. チーム名を入力して「作成する」を押します。新しいボードが開き、自分がリーダーになっていることを確認します。「チーム設定」からルールの変更やメンバーの追加ができます。
3. 作成結果が不明な場合は「同じ内容で再試行」を使います。作成済みの表示で「再試行」を押したときは一覧だけを再取得します。
4. 「チーム一覧で確認」が出ているときは、ボタンまたはEscで同名の件数と送信前の一覧になかったチームを確認できます。再送が拒否された場合も初回の作成が完了している可能性があります。移動が遅い場合は、同じタブで「移動先を開く」を押しても確認できます。識別番号は一覧と「ボードを開く」の読み上げで共通です。送信結果が不明なうちは処理中の可能性があります。新しく作成すると、同名でも別チームが作られます。
5. 入力中は余白を選んだ後でもEscで取り消せます。改行を貼り付けたときは以前の入力が残ります。内容を修正してから作成してください。
6. 作成・再試行の直後は、連打で次の操作に進まないよう結果欄のボタンが一時的に無効になります。一覧やボードに移ると、現在の社員の所属と権限を確認してから表示します。
7. 一覧やボードを取得できない場合は「再試行」を押してください。読み取りだけをやり直します。結果確認の案内は、同じタブで確認を選んでから60秒以内に本人の一覧を取得できた場合に表示します。

### 社員の手入力登録

会社管理者が[社員管理](http://localhost:3000/employees)で「社員を追加」を開き、社員ID・氏名・メールアドレスを入力します。「登録する」を押すと、一覧に未招待で登録した旨を表示します。メールは送信されません。社員IDの途中の空白は半角スペース1個ずつ使えます。濁点の結合方法だけが違うIDは同じ会社に重複登録できません。貼り付けるときも1項目ずつ1行で入力します。登録結果が分からない場合は「一覧に戻る」で検索と絞り込みが解除され、再送せずに最新の一覧で社員IDを確認できます。重複や結果不明時の動作は[社員登録の詳細設計](docs/employee-registration.md)にまとめています。既存の `/api/employees` の転送設定を使います。

### 社員のCSV取込

[社員管理](http://localhost:3000/employees)の「CSVで登録」でテンプレートを取得できます。「社員ID」「氏名」「メールアドレス」の3列をUTF-8またはShift_JISで保存します。先頭の0を残すには、表計算ソフトで社員IDを文字列として扱います。上限は1 MiB、ヘッダーを除いて1,000人です。

ファイルを選択して行番号と内容を確認します。重複や不備があれば全件が止まります。訂正後に「CSVを選び直す」を押します。「登録する」で全員が未招待になり、「閉じる」で選択画面に戻ります。

登録完了後に一覧の取得だけが失敗したら「再試行」で一覧を読み直します。登録結果が不明なときだけ「同じ内容で再送」を使います。すでに登録が確定していれば二重に登録されません。[詳細設計と確認項目](docs/employee-csv.md)を参照してください。

手入力登録の0023まで適用済みならDBの変更は不要です。既に開発環境が動いている場合は共通基盤APIとフロントの反映後、`docker compose exec -T nginx nginx -t && docker compose exec -T nginx nginx -s reload` で転送先を反映します。

### 招待管理と初回パスワード設定

社員管理の「招待管理」から[招待一覧](http://localhost:3000/employees/invitations)を開きます。初回セットアップが済んでいる既存環境を更新する場合は、依存関係と[0024](platform-api/drizzle/0024_employee_invitations.sql)を反映し、開発環境を再起動します。DBのボリュームはそのまま使います。

```bash
docker compose stop nginx frontend platform-api task-board-api
docker compose run --rm --no-deps -w /workspace frontend pnpm install --frozen-lockfile
docker compose run --rm migrate
docker compose up -d
```

1. 会社管理者で未招待の社員を検索します。「招待する」で宛先を確認し、「招待メールを送る」を押します。
2. [開発用受信箱](http://localhost:8025)で宛先と本文の会社ID・社員IDを確認し、リンクを開きます。管理者のログイン状態を保つには別のブラウザかシークレットウィンドウを使います。
3. 初回パスワードを2回入力します。設定後に会社ID・社員ID・パスワードでログインし、管理者の一覧を更新して「利用開始済み」を確認します。リンクは24時間以内に1回だけ使えます。期限が切れたら一覧を更新して再発行します。

招待の結果が分からない場合は、一覧の「再試行」や「一覧を更新」で状況を確認します。これらの操作でメールは再送されません。初回設定の結果が分からないときは、入力したパスワードでログインを試します。「入力を見直す」は編集に戻るだけです。

招待の204応答にある `Invitation-Sent-At` が画面に届かないときは、[送信結果が不明な場合の扱い](docs/employee-invitations.md#一覧の再取得と同時操作)になります。

開発用SMTPはDocker内のMailpitです。外部に配信しません。受信箱はこのMacのループバックだけで公開し、開発・回帰テストで分けています。受信箱には利用できるリンクが入るのでテスト用の宛先だけを使います。受信データは永続化していません。

招待と再設定の[メール送信](platform-api/platform/auth/password-mail.ts)の設定は共通基盤APIだけに渡します。開発環境以外で使う場合は `INVITATION_ORIGIN` に利用者向けのHTTPSオリジン、`INVITATION_FROM` に送信元、`SMTP_HOST` と `SMTP_PORT` にTLS対応の接続先を設定します。認証を使うときは `SMTP_USER` と `SMTP_PASSWORD` を対で設定し、リポジトリには含めません。SMTP受付・DB確定・実際の配達の違いは[詳細設計](docs/employee-invitations.md)を参照してください。

### 社員のパスワード再設定

[招待管理](#招待管理と初回パスワード設定)と同じメール設定を使います。既存環境では `docker compose run --rm migrate` で[0025 セッション失効](platform-api/drizzle/0025_revoke_employee_sessions.sql)と[0026 再設定の操作記録](platform-api/drizzle/0026_password_reset_operations.sql)まで適用します。申込みに `Idempotency-Key` が必要なため、共通パッケージ・共通基盤API・フロントを一緒に更新し、開いている申込み画面を再読み込みしてください。開発用の公開元は `http://localhost:3000` です。送信元が拒否された場合（403）は受け付けていません。申込みは[社員ログイン](http://localhost:3000/login)から、初回設定・再設定はメールのリンクから開き直してください。

1. [社員ログイン](http://localhost:3000/login)の「パスワードを忘れた方」から[申込み](http://localhost:3000/forgot-password)を開きます。利用開始済みの社員の会社IDと社員IDを入力して「再設定メールを送る」を押します。
2. [開発用受信箱](http://localhost:8025)で登録先宛ての「Team Task Board パスワード再設定」を開きます。受付画面とメール本文の受付番号が同じか確認してください。社員が見つからない場合や配信に失敗した場合も同じ形式の番号を表示します。再発行は1分以上あけてください。
3. 該当する最新の受付番号のメールから30分以内にリンクを開き、15〜128文字の新しいパスワードを2回入力します。設定後は本人の全端末で再ログインが必要です。新しいパスワードでログインできること、以前のパスワードや使用済みリンクが使えないことを確認します。別タブで開いていた本人のボードは通知後、別端末のボードは画面に戻ったときにログインへ移動します。

### チーム設定とメンバー管理

[メンバー管理](docs/team-members.md)を使う場合は [0021](platform-api/drizzle/0021_employee_activation.sql) まで適用します。リーダーで「チーム設定」→「メンバー管理」を開きます。未着手・作業中の担当分を引き継いでからチームから外します。再加入時は一般メンバーに戻り、以前の個別権限はリセットされます。

[リーダーの引き継ぎ](docs/team-members.md#役割変更とリーダーの引き継ぎ)は、利用開始済みの後任を「リーダーに変更」してから元のリーダーを「メンバーに変更」します。両方をリーダーのままにもできます。役割だけを変更する場合は個別権限・加入日時・担当チケットを維持します。

0021は利用開始を判定するビューと参照権限を追加します。既存の所属や社員データは変更しません。移行後にボードAPI、フロントの順で更新してください。自己脱退・降格後の確認にはチーム一覧APIの `viewerEmployeeId` を使います。この応答項目の追加にDB移行は不要です。

[チーム設定・操作権限管理](docs/team-settings.md)には [0019](platform-api/drizzle/0019_team_settings.sql) が必要です。開発用の移行を適用し、リーダーとしてボードの「チーム設定」を開いてください。操作ルールと個別権限を変更すると、過去の申請履歴を読める人も変わります。

### 起票と添付資料

0018適用後は、開いていたページを再読み込みしてください。旧画面から操作IDなしで起票・添付追加を送ると400になります。キャンセル・×・Escで起票の入力を破棄します。送信結果が分からない場合、同じ入力欄を閉じずに同じ内容を再送できます。閉じて新規作成するときは、前の結果を一覧で確認してください。

起票には [0008](platform-api/drizzle/0008_add_ticket_creation.sql)、ボードでのクリップ表示には [0009](platform-api/drizzle/0009_grant_board_attachment_presence.sql)、添付のダウンロードには [0010](platform-api/drizzle/0010_grant_ticket_attachment_reads.sql)、起票・承認の履歴には [0011](platform-api/drizzle/0011_grant_ticket_event_reads.sql)、担当変更と現在の詳細表示には [0012](platform-api/drizzle/0012_grant_ticket_assignee_change.sql)、タイトル・説明・期限の編集には [0013](platform-api/drizzle/0013_grant_ticket_edit.sql)、ステータス変更には [0014](platform-api/drizzle/0014_grant_ticket_status_change.sql)、起票後の添付削除には [0015](platform-api/drizzle/0015_grant_ticket_attachment_delete.sql)、アーカイブ・解除には [0016](platform-api/drizzle/0016_grant_ticket_archive.sql)、起票申請の確認・承認・再提出には [0017](platform-api/drizzle/0017_grant_ticket_requests.sql)、起票と添付追加の再送判定には [0018](platform-api/drizzle/0018_ticket_operation_keys.sql) までの適用が必要です。既存環境は[DBの変更を反映する](#dbの変更を反映する)の手順で更新してください。

既に起動中の環境でボードAPIやNginxの設定を変更した場合は、プロジェクト直下で `docker compose up -d --no-deps --force-recreate task-board-api nginx` を実行すると、この2サービスだけを再作成して設定を反映できます。再作成中は一時的に画面に接続できなくなります。

起票後は詳細パネルから権限に応じて添付を追加・削除できます。1件10MB、有効な添付は合計5件までです。削除すると一覧とダウンロードの対象から外れます。ファイル本体は残ります。

開発用の添付ファイルは、ボードAPIの `TICKET_ATTACHMENT_DIR` に接続したDockerボリューム `ticket_attachments` に保存します。バックアップには、DBの `postgres_data` と添付ファイルの両方が必要です。

### 停止

```bash
docker compose stop
```

## DBの変更を反映する

プロジェクト直下で、対象のDBに対応するコマンドを実行します。DBが停止中なら自動で起動し、接続できるまで待ちます。どちらも `platform-api` のビルド済みイメージで `pnpm exec drizzle-kit migrate` を実行し、未適用のSQLだけを順番に反映します。

| 対象 | 実行するコマンド | データの保存先 |
| --- | --- | --- |
| 開発用 `db` | `docker compose run --rm migrate` | `postgres_data` に保持 |
| テスト用 `test-db` | `docker compose run --rm migrate-test` | メモリ上。停止すると消えるため、次のテスト前に再実行 |

[初期化SQL](docker/postgres/init-app-role.sql) がログインユーザーを作り、[マイグレーション](platform-api/drizzle/) が各APIに許可する操作を決めます。通常の `docker compose up -d` ではマイグレーションを実行しません。

### チームAPI移行前の環境を更新するとき

`0005` まで適用済みの環境では、3アプリとNginxを止めてから依存関係とDBを更新し、同時に起動します。DBのボリュームはそのまま使用します。

```bash
docker compose stop nginx frontend platform-api task-board-api
docker compose run --rm --no-deps -w /workspace frontend pnpm install --frozen-lockfile
docker compose run --rm migrate
docker compose up -d
```

[0006](platform-api/drizzle/0006_add_team_creation_grants.sql) でチーム作成権限を移し、[0007](platform-api/drizzle/0007_retire_platform_teams.sql) で旧列と共通基盤のチーム読み取り権限を廃止します。照合エラーが出た場合は[移行手順](docs/db-design.md#既存dbからの移行)に従って権限の差を確認してください。

### テーブルや権限を追加するとき

1. テーブル定義を編集し、`docker compose run --rm --no-deps platform-api pnpm exec drizzle-kit generate --name=変更名` でSQLを生成します。
2. 新しいテーブルに必要な権限は開発者が指定します。未適用のSQLでテーブル作成後に `GRANT` を記述するか、`docker compose run --rm --no-deps platform-api pnpm exec drizzle-kit generate --custom --name=変更名` で権限用のSQLを追加してください。適用済みの変更を修正する場合は新しいSQLに `GRANT` や `REVOKE` を書きます。
3. [権限の期待値](platform-api/db/api-permissions.integration.test.ts)を更新し、対象DBで上のコマンドを実行します。テーブルと権限のSQL、Drizzleの `meta` を合わせてGitで管理します。パスワードはSQLに書きません。

### 旧環境からの移行

旧方式で作成した開発用ボリュームには、初期化SQLが自動で再実行されません。`0004` の適用前に一度だけ、元の `.env` のユーザー名・パスワードを維持し、`POSTGRES_BOARD_PASSWORD` が設定済みであることを確認して実行します。既存ユーザーのパスワードは変更しません。

```bash
docker compose up -d --wait db
docker compose exec -T db sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/01-app-role.sql'
docker compose run --rm migrate
```

開発用ボリュームの削除やテーブルの作り直しは不要です。旧テスト用DBは一時保存です。コンテナの再作成時に内容が消えるため、残したいテストデータがある場合は先に退避してください。

### DB結合テスト

プロジェクト直下でテスト用DBを準備し、各APIのテストを実行します。以下の固定の接続情報はローカルの一時DB専用です。テストデータの登録と削除には `test_setup` を使い、検索・認証では実際のAPI用ユーザーを使います。

```bash
docker compose run --rm migrate-test

docker compose run --rm --no-deps -T \
  -e RUN_DB_TESTS=1 -e PGHOST=test-db -e PGDATABASE=task_board_test \
  -e PGUSER=test_app -e PGPASSWORD=test_app_password \
  -e TEST_SETUP_PASSWORD=test_setup_password platform-api pnpm run test --maxWorkers=2

docker compose run --rm --no-deps -T \
  -e RUN_DB_TESTS=1 -e PGHOST=test-db -e PGDATABASE=task_board_test \
  -e PGUSER=task_board_api -e PGPASSWORD=test_board_password \
  -e TEST_SETUP_PASSWORD=test_setup_password task-board-api pnpm run test --maxWorkers=2
```

### ブラウザ回帰テスト

[応答喪失後の再操作の確認表](docs/basic-design.md#応答喪失後の再操作の確認表)の[試験](frontend/test/ticket-next-action.mjs)は、下記の環境を準備してから `bash docker/browser/check.sh --test-name-pattern='^再操作・'` で実行できます。再提出後の添付件数、別操作を挟んだ手動再送、権限を再付与した場合の起票案内、期限編集後の復元を確認します。

再提出の通信断とHTTPエラーに絞る場合は `bash docker/browser/check.sh --test-name-pattern='^再操作・再提出の保存'` を実行します。テスト用DBで更新を確認した後にブラウザへの応答だけを502・504などに差し替え、再差し戻し後に本文だけを直して再提出しても添付IDと件数が変わらないことを確認します。保存前の413・503も比較します。

[保存と再表示の追加確認表](docs/basic-design.md#保存と再表示の追加確認表)のケースは、下記の環境を準備してから `bash docker/browser/check.sh --test-name-pattern='^復帰確認・|^一覧と詳細の復帰・再ログイン後に旧401を受け取る 起票'` で実行できます。[復帰時の試験](frontend/test/ticket-recovery.mjs)は既存のテストと同じログイン・画面操作を使います。

[検証用スクリプト](docker/browser/check.sh)が[専用のCompose設定](docker/compose.browser.yaml)で一時的なプロジェクトを作り、空のテストDBに移行を適用します。3アプリの本番ビルドとNginxを使い、[Chromeでの確認](frontend/test/tickets.browser.mjs)が終わったらそのテスト用DBとビルド用ボリュームを片付けます。普段の開発DB・添付保存先は使いません。

- 初回セットアップ済みのリポジトリで、Docker Compose 2.24.4以降、Bash、curl、Node.js 24、Chrome、Playwrightを使用します。localhostの3407番と、テスト専用の受信箱に使う8407番を空けます。
- ローカルのNode.jsからPlaywrightを読み込める場合は `bash docker/browser/check.sh` だけで実行できます。別途用意するときは下記のように検証用フォルダにインストールできます。
- 他のビルド・結合テストが終了してから実行してください。開発用の3000番とは分かれていますが、Dockerに割り当てたメモリは共有します。

```bash
npm install --prefix "$HOME/.cache/team-task-board-browser" playwright@1.62.1
NODE_PATH="$HOME/.cache/team-task-board-browser/node_modules" bash docker/browser/check.sh
```

共通の型と入力検査は `docker compose exec -T -w /workspace/packages/contracts frontend pnpm run test` で確認します。Vitestの後にNode.jsで招待・再設定・社員登録・サーバー向けの公開名を直接読み込みます。

[保存と復帰・連続操作・旧データを組み合わせた確認](docs/basic-design.md#操作が重なったときの確認表)は `bash docker/browser/check.sh --test-name-pattern='^全体確認・'` で実行できます。テストDBに旧形式のタイトルを用意し、他項目だけを編集しても値と履歴が変わらないことを確認します。

[並び順の確認表](docs/board-sort.md#実装前の確認表)と[別操作が重なる場合](docs/board-sort.md#並び順の保存と他の操作が重なる場合)に対応する26件は `bash docker/browser/check.sh --test-name-pattern='^カードの並び順・'` で実行できます。[ドラッグと詳細の取得失敗](docs/board-sort.md#ドラッグとの重複と詳細の取得失敗)の8件に絞るときは、条件を `'^カードの並び順・再確認・'` に変更します。

[移動の保存結果が不明な場合](docs/board-sort.md#ドラッグの保存結果が不明な場合)の6件は `bash docker/browser/check.sh --test-name-pattern='^ドラッグの結果確認・'` で実行できます。

[チーム名と結果確認の単体テスト](frontend/test/team-list.test.mjs)は[規約の一括検査](docs/coding-standards.md#7-完了前の確認)に含まれます。単独で実行する場合は `docker compose exec -T frontend node --test test/team-list.test.mjs` を使います。[チーム作成](docs/team-creation.md)と付与・解除の入口をまとめて確認する場合は `bash docker/browser/check.sh --test-name-pattern='^チーム作成|^社員管理で同名の社員|^チーム一覧の表示中に他タブ|^社員管理の再取得後に検索位置'` を使います。

[移動中の社員交代・初回の連打・入力訂正](docs/team-creation.md#画面移動と連続操作の合格条件)の6件だけを実行する場合は `bash docker/browser/check.sh --test-name-pattern='^チーム作成の移動確認・'` を使います。[表示前の取得障害と手動再試行](docs/team-creation.md#表示前の取得障害の合格条件)は `bash docker/browser/check.sh --test-name-pattern='^チーム作成の表示前の取得障害・'` で確認します。

[パスワード再設定](docs/password-reset.md)と関連する画面の再確認・履歴移動・送信元の拒否をまとめて確認する場合は `bash docker/browser/check.sh --test-name-pattern='^パスワード再設定|^再確認中のEsc|^再設定の確定後|^送信元の拒否'` を使います。

[社員登録のテスト](docs/employee-registration.md)だけを新しいテスト環境で確認する場合は `bash docker/browser/check.sh --test-name-pattern='^社員登録'` を使います。[CSV取込](docs/employee-csv.md)は `bash docker/browser/check.sh --test-name-pattern='^社員CSV'` で確認します。[招待管理](docs/employee-invitations.md)は `bash docker/browser/check.sh --test-name-pattern='^招待管理'` で送信・受信・初回設定・ログイン・再発行・再取得を確認します。Playwrightの場所は上と同じです。

直接起票・申請のキャンセル、×、Esc、同姓同名の担当候補、起票・添付追加の応答喪失と再送、保存後の詳細取得、再開・アーカイブ・解除、スマホ幅の申請とPC幅の承認を確認します。さらに、別画面から戻った後の遅延応答、カード移動中の操作、長文編集、競合した下書きの復元、同名ファイル、絞り込みと担当変更、取り下げの連続タップ、申請一覧のフォーカス、脱退後の再開と却下、本文サイズの境界を確認します。[設定画面の単体テスト](frontend/test/settings-model.test.mjs)は `docker compose exec -T frontend node --test test/settings-model.test.mjs` で実行します。ブラウザでは別タブのログイン交代、承認・起票権限解除後の履歴移動、未保存と保存中の離脱、入力エラーの対象表示も確認します。設定画面では9種類の個別権限の付与と解除、競合、通信切断、画面を開き直したときの状態も確認します。メンバー管理では追加・キャンセル・引き継ぎ・除外・再加入、リーダーの交代と個別権限の維持、競合、別タブでの社員交代、応答喪失とスマホ表示も検証します。自己脱退・降格後の移動先、再試行とキャンセル後のフォーカス、利用開始済みリーダーの人数は[メンバー管理の確認手順](docs/team-members.md#検証項目)に従って確認します。[レビュー23項目の確認表](docs/handoff.md#追加レビュー23項目の対応)も参照してください。再送試験は実際の保存を通した後に最初の応答を破棄します。保存済みで詳細だけ取得できないケースは、更新成功後の応答を204に置き換えて確認します。

[一覧と詳細の再確認](docs/team-settings.md#一覧の再取得と詳細の再確認の合格条件)は `bash docker/browser/check.sh --test-name-pattern='^一覧と詳細の復帰・'` で実行できます。再ログイン中の保存結果、個別権限の変更、保存直後や編集中に発生する取得障害を確認します。

役割変更が重なる場合は、同じ版の遅い保存応答、所属確認中の再昇格、引き継ぎ詳細を閉じた後のフォーカスを確認します。ボード・完了済み一覧・アーカイブ一覧・起票申請一覧では、詳細を開いたまま役割を変え、再取得後の操作欄とAPIの応答を照合します。除外直前の担当変更を試すケースは、専用の社員をそのケース内でチームに追加します。
