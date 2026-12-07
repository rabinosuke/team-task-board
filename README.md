# Team Task Board

チームのチケットをボードで管理するWebアプリです。現在開発中です。

## 開発環境の起動

Docker Desktopを起動し、`compose.yaml` があるフォルダで以下を実行します。

### 初回セットアップ

`.env.example` を `.env` として保存し、`POSTGRES_PASSWORD` と `POSTGRES_APP_PASSWORD` に別々の開発用パスワードを設定します。`openssl rand -hex 24` で生成できます。

```bash
docker compose build frontend platform-api
docker compose run --rm --no-deps frontend npm ci
docker compose run --rm --no-deps platform-api npm ci
docker compose run --rm --env-from-file .env platform-api npm exec -- drizzle-kit migrate
```

### 普段の起動

```bash
docker compose up -d nginx
```

ブラウザで [localhost:3000/login](http://localhost:3000/login) を開きます。Nginxは `/api/auth/` を `platform-api` に、画面のリクエストを `frontend` に転送します。

### 停止

```bash
docker compose stop
```

### PostgreSQL

`platform-api` は、ComposeがPostgreSQLの起動を確認した後、Docker内の `db:5432` に接続します。`postgres_data` はDBの保存領域です。初回起動時に `docker/postgres/init-app-role.sql` がAPI用のDBユーザーを作成します。
