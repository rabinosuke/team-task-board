# 開発引き継ぎ

更新日 2026-12-16

**社員ログイン → 所属チーム一覧 → ボードでのチケット閲覧まで接続済み。** チーム名と3列のカードをDBから取得する。画面に固定のサンプルは置いていない。チケットが0件のチームでは、3列すべてに「チケットはありません」と表示する。

## 次にやること

通常社員がチケットを操作できるところまでを優先する。次の候補は[新規起票と起票申請](basic-design.md#新規起票起票申請の入力項目)。実装に入る前に、[チームごとの操作ルール](basic-design.md#操作ルール)と[チケットの状態](db-design.md#チケットの状態)を確認する。

1. 直接起票できる社員と承認が必要な社員について、作成時のチェック・初期状態・チーム内の採番・履歴の保存を決める。
2. 必要なテーブルと書き込み権限を追加し、ボードAPIから登録する。所属・会社・権限が違う場合や、同時登録時のテストも用意する。
3. フォームから起票し、承認不要のカードが未着手の列に出ることと、承認待ちのカードが出ないことを確認する。

社員管理・チーム作成の入口は権限に応じて「準備中」と表示する。作成権限の付与・解除、チケット詳細・移動、添付などの変更機能、公開デモの初期化は未実装。SaaS運営者画面は後で作る。

## 現在の実装

| 確認したいこと | 読む場所 |
| --- | --- |
| ログインと社員の確認 | [共通基盤の内部API](../platform-api/app/internal/employee-session/route.ts)でCookieを照合し、会社ID・社員ID・会社管理者資格を返す。 |
| チーム一覧 | [一覧API](../task-board-api/app/api/teams/route.ts)が[所属チーム](../task-board-api/teams/list-teams-for-employee.ts)と[作成権限](../task-board-api/teams/can-create-team.ts)を取得する。所属0件でも権限を返す。 |
| チーム詳細・ボード | [本人確認](../task-board-api/platform/with-employee-session.ts) → [所属確認](../task-board-api/teams/with-team-access.ts) → [詳細](../task-board-api/app/api/teams/%5BteamId%5D/route.ts)または[ボード](../task-board-api/app/api/teams/%5BteamId%5D/board/route.ts)。未認証は401、認証後の他社・未所属・不正IDは404。 |
| 3列と担当者名 | [チケットの検索](../task-board-api/tickets/list-tickets-for-board.ts)で同じ会社の社員を左外部結合して氏名を取得し、[列を組み立てる処理](../task-board-api/tickets/build-board-columns.ts)で未着手・作業中・完了に分ける。 |
| 画面 | [一覧](../frontend/app/page.tsx)と[ボード](../frontend/app/teams/%5BteamId%5D/board/page.tsx)は[ボードAPIへの通信](../frontend/lib/task-board/teams-api.ts)を利用する。ボードは1回の取得で `{ team, columns }` を受け取り、各列の `tickets` を順番に描画する。 |
| 通信経路 | [Nginx](../docker/nginx/default.conf)は公開の認証APIを共通基盤へ、`/api/teams` とその配下をボードAPIへ送る。サーバー描画時のフロントは `TASK_BOARD_API_ORIGIN` を使って直接ボードAPIを呼ぶ。 |
| 部品の置き場所 | チームとチケットの区分・型・応答チェックは[ボード専用パッケージ](../task-board-api/contracts/package.json)。共通の認証・Cookie転送・UUID検査・DB接続は[プロジェクト直下の共通部品](basic-design.md#アプリをまたぐ共通部品)。 |

## 起動とDB

- 別のMacでは[初回セットアップ](../README.md#初回セットアップ)から始める。更新前の環境では[更新手順](../README.md#チームapi移行前の環境を更新するとき)を確認する。既存環境で更新済みなら `docker compose up -d` で起動する。
- [0006](../platform-api/drizzle/0006_add_team_creation_grants.sql) でチーム作成権限を専用テーブルに移し、[0007](../platform-api/drizzle/0007_retire_platform_teams.sql) で一致を確認して旧列を削除した。共通基盤からチーム・所属を読む権限と旧チームAPIは廃止済み。手動の権限付与は不要。
- DBのデータと `.env` はGitに含まれない。新しいDBには社員やチケットが入っていない。テストDBは停止すると空になる。

## 確認結果

2026年12月16日に開発用・テスト用DBで0007までの8件を確認。新しい空のDBにも2回適用し、重複がないことを確認した。照合テストでは1人分の権限を意図的にずらすと旧列の削除前に移行が止まり、元の権限が残った。

| テスト | 結果 |
| --- | --- |
| Vitest | 共通部品6件、共通基盤12件、ボードAPI 25件の合計43件成功。うちDB結合テスト7件。 |
| ビルド | 3アプリの型チェック・本番ビルド、フロントのLint、Drizzleの履歴検査、Nginxの設定検査が成功。 |
| HTTP・Chrome | テストDBの2社でログイン。4枚の振り分けと担当者名、表示対象外の2枚、空の3列、所属0件、他社・脱退済み、不正ID、Cookie削除、スマホ幅を確認。旧チームAPIと外部からの内部APIは404。 |
| 障害時 | 検証用の共通基盤APIを止めると一覧・ボードとも503。復旧後に「再試行」を押すと一覧2件、カード4枚が戻った。 |
| 片付け | [テストデータの準備・削除](../task-board-api/test/board-db-test.ts)に加え、ブラウザ検証で作成したデータも削除し、テストDBの全8テーブルが空であることを確認。 |

再実行は[READMEのDB結合テスト](../README.md#db結合テスト)に従う。`RUN_DB_TESTS=1` がなければ結合テストは実行されない。共通部品のテストはプロジェクト直下で次を実行する。

```bash
docker compose run --rm --no-deps -T -w /workspace frontend \
  pnpm -r --filter @team-task-board/validation --filter @team-task-board/contracts run test
```

## 設計を調べるとき

- [要件定義](requirements.md)と[画面遷移](screen-transitions.md)で、誰が何をするかを確認する。
- [基本設計](basic-design.md#チーム一覧とボードを開く順番)に、本人確認で401、認証後の未所属・他社で404を返す順番と、APIを切り替える順序がある。
- [DB設計](db-design.md)に、テーブルの担当・制約・未決事項がある。[基盤の修正方針](foundation-review.md)は移行開始時の記録で、現在の実装は上記のソースで確認する。

## 会話がなくなったとき

1. 作業を保存したGitブランチを開き、このファイルの「次にやること」とリンク先のコードを読む。新しいMacではREADMEの初回セットアップから始める。開発用の環境変数とDBのデータは別途用意する。
2. 新しいチャットには「`README.md` と `docs/handoff.md` を読んで、現物を確認してから次の一手を教えて。自分で書くので、一度に1ブロック、コメント付きで。コマンドは実行場所とオプションの意味も説明して」と伝える。
3. 作業の区切りで、このファイルの「次にやること」を書き換え、変更したソースと一緒にコミットする。別の端末からも再開できるよう、作業したブランチをGitHubへpushする。
