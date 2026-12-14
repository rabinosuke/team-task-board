# Team Task Board

チームのチケットをボードで管理するWebアプリです。現在開発中です。

作業を再開するときは、[開発引き継ぎ](docs/handoff.md)で現在の実装、テスト結果、次に取り組む作業を確認できます。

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

3. 3アプリ分のパッケージを、共通の `pnpm-lock.yaml` に記録されたバージョンでインストールします。`frontend` の一時コンテナを使い、プロジェクト直下に対応する `/workspace` で1回実行します。

   ```bash
   docker compose run --rm --no-deps -w /workspace frontend pnpm install --frozen-lockfile
   ```

4. 開発用DBにマイグレーションを適用して、アプリが使うテーブルを作成します。DBはこのコマンドで起動し、接続できる状態になってからマイグレーションが始まります。

   ```bash
   docker compose run --rm --env-from-file .env platform-api pnpm exec drizzle-kit migrate
   ```

5. チーム・所属の2表ができたら、ボードAPI用のDBユーザーを用意します。既存の開発DBにも同じ手順が使えます。既存の `.env` を使う場合は、先に `POSTGRES_BOARD_PASSWORD` を追加してください。

   ```bash
   docker compose run --rm --no-deps -T --env-from-file .env db sh < docker/postgres/setup-board-role.sh
   ```

   ボードAPIは `task_board_api` で接続します。このユーザーには、現在のチーム検索で使う `teams` と `team_memberships` の読み取り権限を付与します。再実行しても作成済みユーザーのパスワードは維持されます。

初回セットアップが終わったら、次の「普段の起動」に進みます。

### 普段の起動

プロジェクト直下で次を実行します。3つのアプリ、Nginx、開発用DBがバックグラウンドで起動します。

```bash
docker compose up -d
```

ブラウザで [社員ログイン画面](http://localhost:3000/login) を開きます。Nginxが画面へのアクセスを `frontend` に、`/api/auth/` へのアクセスを `platform-api` に転送します。

### 停止

```bash
docker compose stop
```

### PostgreSQL

`platform-api` は、ComposeがPostgreSQLの起動を確認した後、Docker内の `db:5432` に接続します。`postgres_data` はDBの保存領域です。初回起動時に `docker/postgres/init-app-role.sql` がAPI用のDBユーザーを作成します。
