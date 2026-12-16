# 開発引き継ぎ

更新日 2026-12-16

**ボードAPIは所属を確認し、担当者名付きのチケット一覧を返せる。** 画面では引き続き所属チームの実データとサンプルカードを表示する。ブラウザからのボードAPIへの転送はまだ有効にしていない。

## 次にやること

1. ボードAPIのチーム一覧・詳細とチーム作成権限を実装する。[既存DBからの移行](db-design.md#既存dbからの移行)と一覧の `permissions` を確認する。
2. [切り替えの手順](basic-design.md#既存実装を切り替える順序)に沿って画面とNginxの接続先を切り替える。ボードは1回のリクエストで `{ team, tickets }` を取得する。動作確認後に共通基盤側の旧チームAPIを撤去し、新しいマイグレーションで共通基盤からチーム・所属の読み取り権限を外す。

**次の動作確認**　ブラウザでチームを切り替えると、選んだチームのDB上のカードだけが「未着手・作業中・完了」に分かれて表示される。初回リリースは通常社員の操作を優先し、SaaS運営者画面は後で作る。

## 現在の実装

| 部分 | 実装済みの内容と未接続の箇所 |
| --- | --- |
| 画面 | [チーム一覧](../frontend/app/page.tsx)から[ボード](../frontend/app/teams/%5BteamId%5D/board/page.tsx)へ遷移できる。[一覧・詳細の取得](../frontend/lib/platform/teams-api.ts)はフロントのNext.jsサーバーから `platform-api` を呼ぶ。カードは `SAMPLE_TICKETS` を使用中。 |
| 共通基盤 | `platform-api` が会社・社員・ログイン・セッションを担当する。[内部API](../platform-api/app/internal/employee-session/route.ts)は社員用Cookieを照合し、有効なら `viewer` に `companyId`、`employeeId`、`isCompanyAdmin` を返す。 |
| ボードAPI | `task-board-api` に[ログイン中の社員を取得する関数](../task-board-api/platform/get-current-employee.ts)と[所属検索](../task-board-api/teams/list-teams-for-employee.ts)がある。[ボード取得](../task-board-api/app/api/teams/%5BteamId%5D/board/route.ts)は[チケット検索](../task-board-api/tickets/list-tickets-for-board.ts)で担当者名を取得する。チーム一覧・詳細の移行はこれから。 |
| Nginx | [現在の転送設定](../docker/nginx/default.conf)では `/api/auth/` が共通基盤に届く。ブラウザから直接 `/api/teams` を呼ぶと現時点では404になる。 |
| 開発環境 | pnpmで依存関係を管理し、3アプリでGitの除外設定と[TypeScript設定とアプリをまたぐ共通部品](basic-design.md#アプリをまたぐ共通部品)を整理した。DB接続には共通の [db-client](../packages/db-client/src/index.ts) を使う。 |

## 共通部品とボードAPIの確認結果

2026-12-16、[担当者名の取得](basic-design.md#ボードでの担当者名の取得)まで確認した。共通パッケージ9件、共通基盤12件、ボードAPI 13件の計34件が成功。3アプリの型チェックと本番ビルド、フロントのlintも成功した。DB結合テスト6件を含めて再確認するときは[READMEの手順](../README.md#db結合テスト)を使う。

- テストDBに2社のデータを用意してログインし、Cookie付きでボードAPIを直接呼び出した。所属中は200で4枚の順序と担当者名（本人・別の社員・同じ担当者の複数枚・未割当）を確認した。未ログインは401、ID形式不正・未所属・他社は404。空のチームは200で `tickets: []`。検証後は7テーブルすべて0件に戻った。
- [ルートのテスト](../task-board-api/app/api/teams/%5BteamId%5D/board/route.test.ts)で、共通基盤との通信はセッション照合の1回だけであることと、通信・所属検索・チケット検索の障害時に503を返すことを確認した。
- ボードのDB結合テストでは [dbTest](../task-board-api/test/board-db-test.ts) を使う。運営者・会社・社員2人・開発と営業の2チーム・社員Aの開発チーム所属を用意する。各テストが必要な所属やチケットを追加する。テストごとに作成した会社を基準に後片付けする。別途、一時コンテナでチケット登録後に意図的に例外を起こし、テスト用DBの7テーブルがすべて0件に戻ることも確認した。

共通部品を追加した変更を取得したら、まずプロジェクト直下でREADMEのインストール手順を実行する。共通部品の単体テストは次のコマンドで実行できる。

```bash
docker compose run --rm --no-deps -T -w /workspace frontend \
  pnpm -r --filter @team-task-board/validation --filter @team-task-board/contracts run test
```

## DB権限と確認結果

[0004](../platform-api/drizzle/0004_api_table_permissions.sql)でAPIごとの権限を設定し、[0005](../platform-api/drizzle/0005_grant_board_employee_names.sql)で担当者名の取得に必要な3列の読み取りを追加した。開発用・テスト用の両DBで適用を確認済み。開発用は `docker compose run --rm migrate`、テスト用は `docker compose run --rm migrate-test`。今後、権限は新しいマイグレーションに書く。別の権限付与スクリプトを実行する必要はない。

2026-12-15、空のDB、旧設定からの移行、再実行を確認した。両APIの型チェックとVitestの計9件が成功した。[権限・認証のテスト](../platform-api/db/api-permissions.integration.test.ts)で両APIの許可された操作と、ログインからセッション照合までを確認する。

## 所属検索のテスト結果

2026-12-14、[ボードAPIの結合テスト](../task-board-api/teams/list-teams-for-employee.integration.test.ts)が **1件成功（確認項目7つ）**。テスト用DBで運営者1人、会社1社、社員2人、チーム3件、所属3件を登録し、終了後に5テーブルすべて残り0件を確認した。

| 検索関数 | 確認した内容 |
| --- | --- |
| `listTeamsForEmployee`（2項目） | 社員Aには開発チームがリーダーとして1件だけ返る。会社IDだけを別の値にすると空配列が返る。 |
| `findTeamForEmployee`（5項目） | 開発チームは情報と役割が返る。脱退済みの営業チーム、社員Bだけが所属する経理チーム、未登録のチームID、会社IDの不一致は各々 `null` が返る。 |

このDB検索テストでは、会社IDの不一致に新しいUUIDを使った。別会社のチームを指定したときの[HTTP応答](basic-design.md#チーム一覧とボードを開く順番)は、上記のボードAPIの確認結果を参照する。

### テストを再実行する前に

[READMEの結合テスト手順](../README.md#db結合テスト)を使う。テスト用DBは停止すると空になる。登録・削除はテスト用DB限定の `test_setup`、実際の検索は共通基盤の `test_app` またはボードの `task_board_api` が行う。通常のテストでは `RUN_DB_TESTS=1` がないと結合テストはスキップされる。

## 設計を調べるとき

- [要件定義](requirements.md)と[画面遷移](screen-transitions.md)で、誰が何をするかを確認する。
- [基本設計](basic-design.md#チーム一覧とボードを開く順番)に、本人確認で401、認証後の未所属・他社で404を返す順番と、APIを切り替える順序がある。
- [DB設計](db-design.md)に、テーブルの担当・制約・未決事項がある。[基盤の修正方針](foundation-review.md)は移行開始時の記録で、現在の実装は上記のソースで確認する。

## 会話がなくなったとき

1. 作業を保存したGitブランチを開き、このファイルの「次にやること」とリンク先のコードを読む。新しいMacではREADMEの初回セットアップから始める。開発用の環境変数とDBのデータは別途用意する。
2. 新しいチャットには「`README.md` と `docs/handoff.md` を読んで、現物を確認してから次の一手を教えて。自分で書くので、一度に1ブロック、コメント付きで。コマンドは実行場所とオプションの意味も説明して」と伝える。
3. 作業の区切りで、このファイルの「次にやること」を書き換え、変更したソースと一緒にコミットする。別の端末からも再開できるよう、作業したブランチをGitHubへpushする。
