# 開発引き継ぎ

更新日 2026-12-14

**所属チームの一覧・詳細の検索と結合テストが完了。次はチケットテーブルを作る。** 社員がログインしてチームを選び、ボードを開くところまで動く。チーム名はDBから取得している。3列のカードはまだ画面内のサンプルデータ。

## 次にやること

1. [チケットの定義](db-design.md#チケット-tickets)と[状態の対応表](db-design.md#チケットの状態)を開く。[チーム・所属の定義](../task-board-api/db/schema/teams.ts)を参考に、`task-board-api/db/schema/tickets.ts` を新規作成する。まず申請状態 `approval_status` と作業フェーズ `work_status` を別々に定義する。
2. `tickets` にチーム内で重複しない番号と、起票者・担当者の所属を参照する外部キーを設定する。担当者は未割当を許可する。[Drizzleの設定](../platform-api/drizzle.config.ts)は両APIの定義を読む。既存の `platform-api/drizzle/` に差分を生成し、SQLを確認してから開発用DBとテスト用DBにそれぞれ適用する。
3. [ボードAPI用のDB権限](../docker/postgres/setup-board-role.sh)は現在 `teams` と `team_memberships` の読み取りのみ。テーブル作成後に `tickets` の読み取り権限も追加し、テスト用カードで所属チームの絞り込みを確認する。承認不要・承認済みのカードを対象に、アーカイブ済みと完了から14日経過したカードをボードから外す。
4. [切り替えの手順](basic-design.md#既存実装を切り替える順序)に沿ってボードAPIの一覧・詳細・ボード取得を実装する。チーム作成権限は[既存DBからの移行](db-design.md#既存dbからの移行)も確認する。新しいAPIを検証してから画面とNginxの接続先を切り替え、共通基盤側の旧チームAPIを撤去する。

**次の動作確認**　ブラウザでチームを切り替えると、選んだチームのDB上のカードだけが「未着手・作業中・完了」に分かれて表示される。初回リリースは通常社員の操作を優先し、SaaS運営者画面は後で作る。

## 現在の実装

| 部分 | 実装済みの内容と未接続の箇所 |
| --- | --- |
| 画面 | [チーム一覧](../frontend/app/page.tsx)から[ボード](../frontend/app/teams/%5BteamId%5D/board/page.tsx)へ遷移できる。[一覧・詳細の取得](../frontend/lib/platform/teams-api.ts)はフロントのNext.jsサーバーから `platform-api` を呼ぶ。カードは `SAMPLE_TICKETS` を使用中。 |
| 共通基盤 | `platform-api` が会社・社員・ログイン・セッションを担当する。[内部API](../platform-api/app/internal/employee-session/route.ts)は社員用Cookieを照合し、有効なら `viewer` に `companyId`、`employeeId`、`isCompanyAdmin` を返す。 |
| ボードAPI | `task-board-api` に[ログイン中の社員を取得する関数](../task-board-api/platform/get-current-employee.ts)と[所属検索](../task-board-api/teams/list-teams-for-employee.ts)がある。これらを呼ぶチーム一覧・詳細・ボード取得の公開APIは未実装。 |
| Nginx | [現在の転送設定](../docker/nginx/default.conf)では `/api/auth/` が共通基盤に届く。ブラウザから直接 `/api/teams` を呼ぶと現時点では404になる。 |
| 開発環境 | pnpmで依存関係を管理し、3アプリでGitの除外設定とTypeScriptの `strict` 設定を共通化した。DB接続には共通の [db-client](../packages/db-client/src/index.ts) を使う。 |

## 所属検索のテスト結果

2026-12-14、[ボードAPIの結合テスト](../task-board-api/teams/list-teams-for-employee.integration.test.ts)が **1件成功（確認項目7つ）**。テスト用DBで運営者1人、会社1社、社員2人、チーム3件、所属3件を登録し、終了後に5テーブルすべて残り0件を確認した。

| 検索関数 | 確認した内容 |
| --- | --- |
| `listTeamsForEmployee`（2項目） | 社員Aには開発チームがリーダーとして1件だけ返る。会社IDだけを別の値にすると空配列が返る。 |
| `findTeamForEmployee`（5項目） | 開発チームは情報と役割が返る。脱退済みの営業チーム、社員Bだけが所属する経理チーム、未登録のチームID、会社IDの不一致は各々 `null` が返る。 |

今回確認した範囲はDB検索まで。会社IDの不一致には新しいUUIDを使った。別会社の実データを用意した検証と、[HTTP応答の確認](basic-design.md#チーム一覧とボードを開く順番)は今後行う。ボードを開くときは先に本人確認を行い、未認証なら401、認証後に未所属・他社・対象なしなら404、照合や取得の障害なら503を返す設計。

### テストを再実行する前に

- [Composeの設定](../compose.yaml)で `test-db` は `test` プロファイルの一時DB。停止するとデータと権限が消える。再起動後は `test-db` の `task_board_test` にマイグレーションを適用し、検索用ユーザーの権限も設定し直す。
- 実行時は `RUN_DB_TESTS=1`（省略するとスキップ）、`PGHOST=test-db`、`PGDATABASE=task_board_test` を指定する。検索は `PGUSER=task_board_api` と `PGPASSWORD`、登録・削除は `test_app` と `TEST_SETUP_PASSWORD` を使う。
- 上記を渡した `task-board-api` コンテナ内で `pnpm run test teams/list-teams-for-employee.integration.test.ts --reporter=verbose` を実行する。共通基盤側にも同名の旧テストがあるので実行先を確認する。

## 設計を調べるとき

- [要件定義](requirements.md)と[画面遷移](screen-transitions.md)で、誰が何をするかを確認する。
- [基本設計](basic-design.md#チーム一覧とボードを開く順番)に、本人確認で401、認証後の未所属・他社で404を返す順番と、APIを切り替える順序がある。
- [DB設計](db-design.md)に、テーブルの担当・制約・未決事項がある。[基盤の修正方針](foundation-review.md)は移行開始時の記録で、現在の実装は上記のソースで確認する。

## 会話がなくなったとき

1. 作業を保存したGitブランチを開き、このファイルの「次にやること」とリンク先のコードを読む。新しいMacではREADMEの初回セットアップから始める。開発用の環境変数とDBのデータは別途用意する。
2. 新しいチャットには「`README.md` と `docs/handoff.md` を読んで、現物を確認してから次の一手を教えて。自分で書くので、一度に1ブロック、コメント付きで。コマンドは実行場所とオプションの意味も説明して」と伝える。
3. 作業の区切りで、このファイルの「次にやること」を書き換え、変更したソースと一緒にコミットする。別の端末からも再開できるよう、作業したブランチをGitHubへpushする。
