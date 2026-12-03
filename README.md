# Team Task Board

チームのチケットをボードで管理するWebアプリです。現在開発中です。

## 開発環境の起動

Docker Desktopを起動し、`compose.yaml` があるフォルダで以下を実行します。

### 初回セットアップ

```bash
docker compose build frontend
docker compose run --rm frontend npm ci
```

### 普段の起動

```bash
docker compose up -d frontend
```

ブラウザで [localhost:3000](http://localhost:3000) を開きます。

### 停止

```bash
docker compose stop frontend
```