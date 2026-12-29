# 開発引き継ぎ

更新日 2026-12-28

**社員ログイン → 所属チーム一覧 → ボード → 直接起票・申請・承認まで接続済み。** 直接起票すると「未着手」にカードが増える。申請すると「承認待ち」と案内し、承認されるまでボードには出さない。添付があるカードにはクリップを表示する。カードを押すと右パネルが開き、選んだ1件の最新のタイトル・チケット番号・ステータス・担当者・期限・説明を表示する。詳細の添付資料欄でダウンロード・権限に応じた追加と削除ができる。

**レビュー後の変更**　[追加レビュー23項目の対応](#追加レビュー23項目の対応)に修正と確認結果をまとめた。[コーディング規約](coding-standards.md)と[ブラウザ回帰テスト](../README.md#ブラウザ回帰テスト)を追加した。起票・添付追加は操作IDが必須になったため、以前の画面は一度更新する。

## 次にやること

[変更履歴](basic-design.md#変更履歴)は、直接起票・承認・[担当者の変更](basic-design.md#担当者の変更)・[タイトル・説明・期限の編集](basic-design.md#タイトル説明期限の編集)・[ステータスの変更](basic-design.md#ステータスの変更)・[添付資料の追加と削除](basic-design.md#添付資料)・[アーカイブと解除](basic-design.md#アーカイブ)まで実装済み。[公開範囲](requirements.md#チケットの変更履歴)に従い、通常の詳細には申請・差し戻し・再提出を含めない。[起票申請画面](basic-design.md#起票申請画面)では、承認・差し戻し・修正と再提出・取り下げ・脱退者の申請の却下を実装済み。

[チーム設定・操作権限管理](team-settings.md)の①〜⑩を実装。リーダーは全体ルール5項目・個別権限9種類を保存できる。権限が反映される範囲、自己承認禁止、割り振りの別権限を維持する。マイグレーションは [0019](../platform-api/drizzle/0019_team_settings.sql) まで必要。

[メンバー管理](team-members.md)を実装。所属変更には [0020](../platform-api/drizzle/0020_team_membership_grants.sql) まで必要。同じ会社の社員の追加・除外・再加入を扱う。再加入は一般メンバーとし、以前の個別権限はリセットする。

次は[リーダーの引き継ぎ](basic-design.md#最後のリーダーの引き継ぎ)。[チーム行](../task-board-api/teams/lock-team-rules.ts)を先に確保し、役割を変更する場合もリーダーが1人以上残ることを確認して設定の版を進める。

### その他の未実装項目

社員管理・チーム作成の入口は権限に応じて「準備中」と表示する。チーム作成権限の付与・解除、並び順の選択・保存、公開デモの初期化は未実装。SaaS運営者画面は後で作る。

### ボードの表示方法

[通常表示と担当者別表示](basic-design.md#通常表示と担当者別表示)、すべて・自分の担当・未割当の絞り込み、担当ラベルと件数表示を実装済み。初期表示は「通常」「すべて」。起票後の再取得や詳細パネルの開閉では選択を保つ。

- [ボードAPI](../task-board-api/app/api/teams/%5BteamId%5D/board/route.ts)がログイン中の社員IDを `team.viewerEmployeeId` で返す。[応答チェック](../task-board-api/contracts/tickets.ts)で必須のUUIDとして検査する。
- [ボード](../frontend/app/teams/%5BteamId%5D/board/ticket-board.tsx)が選択状態と開いているチケットIDを管理する。[絞り込みと行分け](../frontend/app/teams/%5BteamId%5D/board/board-view.ts)は、APIが返した3列の順序を保ち、担当者IDで振り分ける。
- [担当変更・編集・ステータス変更後の表示](basic-design.md#更新後のボードへの反映)は確認済み。現在は作成日時の新しい順のみ。並び順を保存する [`board_preferences`](db-design.md#ボード個人設定-board_preferences) は未実装。表示方法と絞り込みのためのDB変更は不要。

## 現在の実装

| 確認したいこと | 読む場所 |
| --- | --- |
| ログインと社員の確認 | [共通基盤の内部API](../platform-api/app/internal/employee-session/route.ts)でCookieを照合し、会社ID・社員ID・会社管理者資格を返す。 |
| チーム一覧 | [一覧API](../task-board-api/app/api/teams/route.ts)が[所属チーム](../task-board-api/teams/list-teams-for-employee.ts)と[作成権限](../task-board-api/teams/can-create-team.ts)を取得する。所属0件でも権限を返す。 |
| チーム詳細・ボード | [本人確認](../task-board-api/platform/with-employee-session.ts) → [所属確認](../task-board-api/teams/with-team-access.ts) → [詳細](../task-board-api/app/api/teams/%5BteamId%5D/route.ts)または[ボード](../task-board-api/app/api/teams/%5BteamId%5D/board/route.ts)。未認証は401、認証後の他社・未所属・不正IDは404。 |
| 3列と担当者名 | [チケットの検索](../task-board-api/tickets/list-tickets-for-board.ts)で同じ会社の社員を左外部結合して氏名を取得し、[列を組み立てる処理](../task-board-api/tickets/build-board-columns.ts)で未着手・作業中・完了に分ける。 |
| 完了済み一覧 | [ボード](../frontend/app/teams/%5BteamId%5D/board/ticket-board.tsx)から[一覧画面](../frontend/app/teams/%5BteamId%5D/completed/page.tsx)を開く。[API](../task-board-api/app/api/teams/%5BteamId%5D/tickets/completed/route.ts)は[現在完了しているチケット](../task-board-api/tickets/list-completed-tickets.ts)を完了日時の新しい順で返す。アーカイブ済みの担当変更・本文編集・ステータス変更は引き続き無効。 |
| アーカイブ・解除と一覧 | 全メンバーが[アーカイブ一覧](../frontend/app/teams/%5BteamId%5D/archived/page.tsx)と詳細を閲覧できる。[一覧API](../task-board-api/app/api/teams/%5BteamId%5D/tickets/archived/route.ts)はアーカイブ日時の新しい順で返す。[アーカイブと解除](../task-board-api/tickets/change-ticket-archive.ts)はリーダーと個別権限のあるメンバーのみ。アーカイブ中は担当変更・編集・ステータス変更・添付追加と削除を無効にする。解除しても完了後14日の起点は変わらない。 |
| 一覧と詳細の閲覧条件 | [共通の検索条件](../task-board-api/tickets/ticket-query-conditions.ts)で現役メンバー・会社・チーム・承認状態を確認する。アーカイブ除外と完了後14日の制限はボード一覧だけに適用する。 |
| 起票・申請 | [権限判定](../task-board-api/teams/get-ticket-permissions.ts) → [起票API](../task-board-api/app/api/teams/%5BteamId%5D/tickets/route.ts) → [入力検査](../task-board-api/tickets/validate-ticket.ts) → [登録](../task-board-api/tickets/create-ticket.ts)。保存直前にも所属と権限を確認し、直接起票と申請が画面の表示後に切り替わった場合は409で止める。 |
| 起票申請画面 | [ボードからの入口](../frontend/app/teams/%5BteamId%5D/board/ticket-board.tsx)から[一覧と3つのタブ](../frontend/app/teams/%5BteamId%5D/requests/request-list.tsx)を開く。[申請詳細](../frontend/app/teams/%5BteamId%5D/requests/request-panel.tsx)で結果、添付、理由、再提出時の修正前後を確認できる。 |
| 申請の閲覧と保存 | [権限](../task-board-api/requests/request-access.ts)・[取得](../task-board-api/requests/read-requests.ts)・[保存](../task-board-api/requests/change-request.ts)・[応答チェック](../task-board-api/contracts/requests.ts)。直接起票を除き、本人と現在の承認権限者のみが閲覧できる。 |
| 添付 | [共通の入力ルール](../task-board-api/contracts/attachments.ts)で最大5件・1件10MBまでのPDF・PNG・JPEG・TXTに制限する。APIではファイルの中身も検査する。 |
| 添付の追加・削除 | [追加・削除処理](../task-board-api/tickets/change-ticket-attachments.ts)で保存時の権限と件数を確認する。追加は編集権限、削除は添付者本人の現在の編集権限、リーダー、個別権限のいずれか。削除後もファイル本体は保持する。 |
| 添付の閲覧 | [一覧](../frontend/app/teams/%5BteamId%5D/board/ticket-attachments.tsx)は詳細応答の添付情報を表示する。[ダウンロード](../task-board-api/tickets/get-ticket-attachment.ts)で閲覧条件を再確認してファイルを開く。 |
| タイトル・説明・期限の編集 | [編集フォーム](../frontend/app/teams/%5BteamId%5D/board/ticket-edit-form.tsx) → [PATCH](../task-board-api/app/api/teams/%5BteamId%5D/tickets/%5BticketId%5D/route.ts) → [保存と履歴](../task-board-api/tickets/edit-ticket.ts)。担当変更と共通の[入口](../task-board-api/tickets/with-ticket-change.ts)で所属と送信元を確認する。 |
| ステータス変更 | [詳細の操作](../frontend/app/teams/%5BteamId%5D/board/ticket-status.tsx)・[ドラッグ](../frontend/app/teams/%5BteamId%5D/board/use-ticket-drag.ts) → [PATCH](../task-board-api/app/api/teams/%5BteamId%5D/tickets/%5BticketId%5D/status/route.ts) → [作業フェーズ・完了日時・履歴の保存](../task-board-api/tickets/change-ticket-status.ts)。別の担当行や同じ列には移せない。 |
| 担当変更 | [詳細の担当欄](../frontend/app/teams/%5BteamId%5D/board/ticket-assignment.tsx) → [PATCH](../task-board-api/app/api/teams/%5BteamId%5D/tickets/%5BticketId%5D/assignee/route.ts) → [更新・履歴保存](../task-board-api/tickets/change-ticket-assignee.ts)。競合時は409で最新の詳細を返す。 |
| 変更履歴 | [履歴取得](../task-board-api/tickets/list-ticket-events.ts)は添付とは別に検索する。通常の詳細APIの `ticket.events` に起票・承認・担当変更・編集・ステータス変更・添付追加と削除を含め、[右パネル](../frontend/app/teams/%5BteamId%5D/board/ticket-history.tsx)で操作した人と日時を表示する。 |
| チケット詳細 | [詳細API](../task-board-api/app/api/teams/%5BteamId%5D/tickets/%5BticketId%5D/route.ts)が所属確認後に[1件検索](../task-board-api/tickets/get-ticket-detail.ts)を呼ぶ。[APIテスト](../task-board-api/app/api/teams/%5BteamId%5D/tickets/%5BticketId%5D/route.test.ts)と[DB結合テスト](../task-board-api/tickets/get-ticket-detail.integration.test.ts)で認証・閲覧条件・エラー時の応答を確認する。 |
| 起票フォームとカード | [フォーム](../frontend/app/teams/%5BteamId%5D/board/ticket-form.tsx)が権限に応じてボタンと担当者欄を切り替える。[通信処理](../frontend/app/teams/%5BteamId%5D/board/ticket-api.ts)が起票と詳細取得の応答を確認する。[カード](../frontend/app/teams/%5BteamId%5D/board/ticket-card.tsx)が担当者とクリップを表示する。[詳細パネル](../frontend/app/teams/%5BteamId%5D/board/ticket-detail-panel.tsx)はボード・完了済み一覧・アーカイブ一覧で共用し、各画面に1つ置く。 |
| 画面 | [一覧](../frontend/app/page.tsx)と[ボード](../frontend/app/teams/%5BteamId%5D/board/page.tsx)は[ボードAPIへの通信](../frontend/lib/task-board/teams-api.ts)を利用する。ボードは1回の取得で `{ team, columns }` を受け取り、各列の `tickets` を順番に描画する。 |
| 通信経路 | [Nginx](../docker/nginx/default.conf)は公開の認証APIを共通基盤へ、`/api/teams` とその配下をボードAPIへ送る。サーバー描画時のフロントは `TASK_BOARD_API_ORIGIN` を使って直接ボードAPIを呼ぶ。 |
| 部品の置き場所 | チームとチケットの区分・型・応答チェックは[ボード専用パッケージ](../task-board-api/contracts/package.json)。共通の認証・Cookie転送・UUID検査・DB接続は[プロジェクト直下の共通部品](basic-design.md#アプリをまたぐ共通部品)。 |

## 起動とDB

- 別のMacでは[初回セットアップ](../README.md#初回セットアップ)から始める。更新前の環境では[更新手順](../README.md#チームapi移行前の環境を更新するとき)を確認する。既存環境で更新済みなら `docker compose up -d` で起動する。
- [0006](../platform-api/drizzle/0006_add_team_creation_grants.sql) でチーム作成権限を専用テーブルに移し、[0007](../platform-api/drizzle/0007_retire_platform_teams.sql) で一致を確認して旧列を削除した。共通基盤からチーム・所属を読む権限と旧チームAPIは廃止済み。手動の権限付与は不要。
- [0008](../platform-api/drizzle/0008_add_ticket_creation.sql) で起票用テーブルと権限を追加し、[0009](../platform-api/drizzle/0009_grant_board_attachment_presence.sql) で添付の有無を調べるために `ticket_id` と `deleted_at` の参照を許可した。[0010](../platform-api/drizzle/0010_grant_ticket_attachment_reads.sql) で添付一覧とダウンロードに必要な6列を追加で参照できるようにした。[0011](../platform-api/drizzle/0011_grant_ticket_event_reads.sql) で変更履歴の基本5列、[0012](../platform-api/drizzle/0012_grant_ticket_assignee_change.sql) で変更前後の2列の参照とチケットの担当者・更新日時の更新を許可した。[0013](../platform-api/drizzle/0013_grant_ticket_edit.sql) でタイトル・説明・期限の更新権限を追加し、[0014](../platform-api/drizzle/0014_grant_ticket_status_change.sql) で作業フェーズ・完了日時の更新を許可した。[0015](../platform-api/drizzle/0015_grant_ticket_attachment_delete.sql) で添付の削除日時の更新を許可した。[0016](../platform-api/drizzle/0016_grant_ticket_archive.sql) でチケットのアーカイブ日時の更新を許可した。[0017](../platform-api/drizzle/0017_grant_ticket_requests.sql) で申請状態の更新と差し戻し・却下理由の参照を許可した。[0018](../platform-api/drizzle/0018_ticket_operation_keys.sql) で履歴に操作ID・操作内容のハッシュ・一意索引・整合性制約・参照権限を追加した。実ファイルは[添付用ボリューム](../README.md#起票と添付資料)に保存する。バックアップにはDBと実ファイルの両方が必要。
- DBのデータと `.env` はGitに含まれない。新しいDBには社員やチケットが入っていない。テストDBは停止すると空になる。

## 確認結果

### 2026年12月28日（メンバー管理）

- [詳細設計](team-members.md)・[メンバー管理画面](../frontend/app/teams/%5BteamId%5D/members/page.tsx)・[取得と変更のAPI](../task-board-api/app/api/teams/%5BteamId%5D/members/route.ts)を追加した。通常の操作権限とメンバー管理で、タブ切り替え・ログイン交代時の[権限再確認](../frontend/app/teams/%5BteamId%5D/team-admin-view.tsx)を共用する。
- 0020をテストDBに適用し、[所属の結合テスト](../task-board-api/teams/team-members.integration.test.ts)で再加入・最終リーダー・同時更新・他社と同名の候補・個別権限の再付与を確認した。開発DBへの適用前後で会社11件、社員35件、チーム14件、所属42件、チケット71件、チケット履歴180件の件数は変わらなかった。その後、開発用に専用の会社・チームと社員4人・チケット4件を追加した。
- 3アプリの型・未使用検査、本番ビルド、ESLint、Drizzle履歴検査に成功した。ボードAPI 156件、共通基盤API 20件、共通部品6件、フロント12件、[Chromeの回帰テスト](../frontend/test/tickets.browser.mjs)23件の計217件が成功。開発環境でも専用リーダーの追加・除外のキャンセル、未引き継ぎ・最後のリーダーの除外制限、一般メンバーと未所属社員の閲覧制限を確認した。

### 2026年12月28日（再ログイン・設定の再取得・旧画面の案内）

- [Chromeの回帰テスト](../frontend/test/tickets.browser.mjs)で、別タブのログイン後に応答を遅らせ、確認中に起票パネルが隠れることを確認した。同じ社員ではタイトル・説明・添付選択が残り、別の社員ではすべて空になる。
- 別のリーダーが設定を保存した後、未編集なら再取得した値と版で表示・保存できる。編集中は入力を保持し、キャンセルすると取得済みの最新版を表示する。
- [設定APIの結合テスト](../task-board-api/teams/team-settings.integration.test.ts)で、表示時の社員IDの欠落や版の形式不正は400で再読み込みを案内し、通常の入力ミスと区別することを確認した。拒否された変更で版や履歴は増えない。
- ボードAPI 147件、共通基盤API 19件、共通部品6件、フロント11件、Chrome 20件の計203件が成功した。3アプリの型検査・未使用検査・本番ビルド、フロントのESLint、Drizzleの履歴検査も成功。DB変更はない。

### 2026年12月28日（チーム設定のレビュー対応）

[詳細設計](team-settings.md#操作と表示)・[コーディング規約](coding-standards.md#権限が変わる画面の再表示)を更新した。追加のDB変更はなく、移行は0019まで。設定APIの変更前から開いたままの設定ページは一度開き直す。旧画面には表示時の社員IDがないため変更を保存できない。

| 番号 | 修正と確認方法 |
| --- | --- |
| ① | [ボード・申請一覧の再表示](../frontend/app/teams/%5BteamId%5D/team-screen.tsx)で最新情報を取得。承認を解除して履歴で戻っても他人の申請と承認タブを表示しない |
| ② | [設定画面](../frontend/app/teams/%5BteamId%5D/settings/settings-view.tsx)で社員交代時に入力を破棄。[保存処理](../task-board-api/teams/save-team-settings.ts)で表示時の社員IDとセッションを照合。異なるリーダーの変更を保存せず履歴も増やさない |
| ③ | 設定を開くときに文書を切り替え、未保存と保存中はブラウザ標準の離脱確認を使う。戻る操作を取り消すと入力が残る |
| ④ | 起票拒否後は入力を保持し、閉じると現在の起票方法に合わせてボタンと候補を更新する |
| ⑤ | 全員から指定者への変更で、承認を続ける人と過去の申請履歴を見られなくなる人を表示する |
| ⑥ | 入力に問題がある項目名、または送信した個別指定の位置を返す。画面は操作名と対象者を表示する |
| ⑦ | [変更行](../frontend/app/teams/%5BteamId%5D/settings/settings-model.ts)のキーを操作コードと完全な社員IDで組み立て、同じ表示名でも区別する |
| ⑧ | [同時更新テスト](../task-board-api/teams/team-settings.integration.test.ts)で自分のトランザクションがチケット更新をブロックしたことをDBで確認する |
| ⑨ | [設定の計算テスト](../frontend/test/settings-model.test.mjs)で範囲判定、対象者と差分、指定ゼロ、競合復元、別の社員の変更案を検証する |

ボードAPI 147件、共通基盤API 19件、共通部品6件、フロント11件、[Chromeでの実画面テスト](../frontend/test/tickets.browser.mjs)18件の計201件が成功した。3アプリの型検査・未使用検査、本番ビルド、フロントのESLint、Drizzleの移行履歴検査も成功した。開発環境ではテスト用リーダーで入力エラーの表示と保存中の離脱確認を行い、前後で設定と版が同じことを確認した。

### 2026年12月28日（チーム設定・操作権限管理の初回実装）

- [0019](../platform-api/drizzle/0019_team_settings.sql) を隔離した空のDB、通常のテストDB、開発DBに適用した。移行直後は開発DBの既存10社・13チーム・66チケットを維持し、設定の版は全チームで1。動作確認用の会社とチームは移行確認後に別途作成した。認証情報はリポジトリに含めない。
- [設定の結合テスト](../task-board-api/teams/team-settings.integration.test.ts)を含むボードAPI 146件、共通基盤API 19件、共通部品6件、フロント6件、[Chrome](../frontend/test/tickets.browser.mjs)14件の計191件が成功した。3アプリの型検査、本番ビルド、手書きコードの未使用検査、ESLint、Drizzle履歴検査も成功した。
- 設定の同時保存、権限解除とチケット操作の競合、通信切断、204後の再読込失敗、同名のメンバー、スマホ幅、画面を開き直す動作を確認した。9種類の付与と解除を実画面で行い、一般メンバーのボタンとAPIを照合した。
- 隔離したテストDBで管理履歴への書き込みを一時的に失敗させ、503時に全体設定・版・個別権限が更新されないことを確認した。検証用の一時環境は片付けた。

### 追加レビュー23項目の対応

[基本設計](basic-design.md)・[画面遷移](screen-transitions.md)・[DB設計](db-design.md)と[コーディング規約](coding-standards.md)を更新した。この対応で0018以降のマイグレーションは増えていない。Nginxの[転送設定](../docker/nginx/default.conf)は構文検査後に再読み込みする。

| 番号 | 操作 | 確認する結果 |
| --- | --- | --- |
| ① | 保存中に画面を離れて別の詳細を開く | 遅い応答が現在の詳細・保存先に混ざらない |
| ② | 追加結果が不明な添付をキャンセル | 再送案内が消え、最新の添付を確認できる |
| ③ | 別タブの更新と再提出が競合 | 同じパネルで入力と選択ファイルを確認し、再提出できるときだけ復元できる |
| ④ | 起票の途中で別画面に移動して戻る | 本文・添付・エラー・操作IDを持ち越さない |
| ⑤ | 同姓同名の社員がいる | 候補・カード・詳細・申請・履歴で社員を区別できる |
| ⑥ | 応答喪失後に起票・申請を再送 | 受付済みと伝え、以前の担当や承認待ちを現在の状態と誤認させない |
| ⑦ | 追加済みの添付が消えた後で再送 | 再登録せず、受付済みの案内と最新の添付一覧を表示する |
| ⑧ | 保存済みの応答後に読み込みが失敗 | 保存済みの表示を残し、再試行は取得だけを行う |
| ⑨ | 取り下げを連続タップ | 確認欄のチェックと確定操作がそろうまで送信しない |
| ⑩ | 長文を起票・編集 | 本文の上限を画面とAPIでそろえ、変更前後をNginx経由で送信できる |
| ⑪ | 別の人が変更したカードを開く | 詳細と一覧の差を検出し、絞り込みや件数を更新する |
| ⑫ | 同名ファイルを選ぶ | 番号とサイズで識別し、対象の添付IDで操作する |
| ⑬ | 削除確認中に対象が消える | 最新の詳細で削除できない対象の確認ボタンを消す |
| ⑭ | 起票後に担当や絞り込みを変える | 変更前の起票案内が残らない |
| ⑮ | 引用符・%22を含む添付名を送る | 元の文字を区別して保存する |
| ⑯ | 編集中に別の人がアーカイブ | 未保存の内容を保持し、解除後に復元して編集できる |
| ⑰ | ドラッグの保存中にカードを押す | 一覧更新が終わるまで詳細を開かない |
| ⑱ | 承認時に差し戻しをキャンセル | 選択していた担当者に戻る |
| ⑲ | 本文編集をキャンセル | 編集前の担当候補・添付選択を保つ |
| ⑳ | 申請詳細を閉じる | 元の行へ、行が消えたら見出しへフォーカスを戻す |
| ㉑ | 起票申請画面に入り直す | 初期タブを表示する |
| ㉒ | 完了後に担当者が脱退し作業を再開 | 未割当に戻し、担当解除とステータス変更を順に記録する |
| ㉓ | 差し戻し後に申請者が脱退 | 承認権限者が申請履歴から理由を付けて却下できる |

- ボードAPI 139件、共通基盤API 19件、共通パッケージ6件、フロント6件が成功した。型検査、手書きコードの未使用検査、フロントのESLint、Drizzleの履歴検査も成功した。
- [回帰テスト](../README.md#ブラウザ回帰テスト)は空のテストDB、3アプリの本番ビルド、Nginx、Chromeで10シナリオが成功した。合計1,000,000バイトの起票・編集が通り、1バイト超過時に変更と履歴が追加されないことも確認した。検証専用のDB・添付・ビルド領域は終了後に片付けた。
- 本文のバイト上限は[編集時の確認と保存](basic-design.md#編集時の確認と保存)を参照。既存の長文を短縮する場合も変更前後を含むJSONの上限は16MiB。競合時の下書きは同じパネル内でのみ復元できる。

### 2026年12月28日（レビュー指摘と再発防止）

- テストDBと開発DBに0018まで適用。開発用のチケット66件、履歴175件、添付18件は適用前後で変化なし。
- ボードAPI 135件、共通基盤API 19件、共通パッケージ6件、フロント6件の計166件が成功。3アプリの型検査と本番ビルド、手書きコードの未使用検査、フロントのESLint、Drizzle履歴検査を実施。
- 別接続で更新中の詳細、同一IDの同時起票と再送、内容の異なる操作IDの再利用、再提出の事前判定を検証した。通常の履歴と申請履歴に操作IDやハッシュを返さない。
- [Chromeの回帰テスト](../frontend/test/tickets.browser.mjs)1件も成功。空の一時DBから再構築し、起票・申請のキャンセル、通信中断後の再送、完了から再開・アーカイブ・解除、同姓同名の選択肢と申請承認を確認した。開発データに検証チケットを足していない。
- 検証用ビルドとAPIテストを並行させた際、開発用フロントがメモリ不足で停止した。起動を復旧し、テストを順番に実行した。以後はAPIの並列数を抑え、ブラウザテストと分けて実行する。

### 2026年12月27日（起票申請画面・承認処理）

- 開発用DBとテスト用DBに0017を適用し、再提出のNginxの上限を起票時に合わせた。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤17件・ボードAPI 128件・フロント6件の計157件が成功。
- [申請テスト](../task-board-api/requests/requests.integration.test.ts)で承認範囲3種、権限の付与・解除、自己承認禁止、脱退、同時更新、履歴と添付の公開範囲を確認。
- Chromeで申請者・リーダー・承認だけできる人・一般メンバーを比較。添付を差し替えて再提出し、承認後の未着手への反映を確認。担当者の有無、取り下げ、脱退者の申請の却下、スマホ幅、通信失敗、未ログイン時と閲覧不可時も確認した。

### 2026年12月27日（アーカイブ・解除・一覧）

- 開発用DBとテスト用DBに0016を適用。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤17件・ボードAPI 118件・フロント6件の計147件が成功。
- [DB結合テスト](../task-board-api/tickets/change-ticket-archive.integration.test.ts)で権限、公開条件、一覧の並び、競合、操作履歴と解除後の表示を確認。
- Chromeで個別権限のあるメンバー・リーダー・一般メンバーを比較。担当者別の絞り込み、完了から14日経過前後の解除、件数・履歴の更新、競合、空の一覧、スマホ幅、通信失敗時の再送防止と未ログイン時の案内を確認した。

### 2026年12月27日（起票後の添付追加・削除）

- 開発用DBとテスト用DBに0015を適用。Nginxで起票後の添付追加にも起票と同じ上限を設定した。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤17件・ボードAPI 109件・フロント6件の計138件が成功。
- [結合テスト](../task-board-api/tickets/change-ticket-attachments.integration.test.ts)で編集権限の解除、削除の個別許可、同時追加・削除、保存失敗時の取り消し、削除後の取得拒否とファイル本体の保持を確認した。
- Chromeで編集者・リーダー・削除だけを許可した人・閲覧者を比較。10MB・空ファイル・5件の上限、ファイル内容の照合、競合、通信失敗、クリップの表示と解除、スマホ幅、完了済み一覧からの操作を確認した。

### 2026年12月27日（完了済みチケット一覧）

- DB定義・権限の追加なし。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤16件・ボードAPI 102件・フロント6件の計130件が成功。
- [DB結合テスト](../task-board-api/tickets/list-completed-tickets.integration.test.ts)で現役の所属、公開条件、アーカイブ済み、同時刻の並びを確認。[ステータス変更のテスト](../task-board-api/tickets/change-ticket-status.integration.test.ts)で14日の境界、再開・再完了後の一覧を確認した。
- Chromeで通常・担当者別からの遷移、0件、詳細と履歴、編集、担当変更、再開・再完了、他の社員による再開後の詳細、フォーカス、スマホ幅を確認。Nginx経由の一覧APIで所属時200、未認証401、未所属404を確認した。

### 2026年12月27日（ステータス変更）

- 開発用DBとテスト用DBに0014を適用。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤16件・ボードAPI 95件・フロント6件の計123件が成功。
- [DB結合テスト](../task-board-api/tickets/change-ticket-status.integration.test.ts)で全6方向の変更、完了日時の解除と再設定、14日の境界、同時移動、担当や個別権限の変更を確認した。Chromeで通常・担当者別のドラッグ、別行と同じ列で更新しないこと、詳細操作後のフォーカス、スマホ幅、競合と通信失敗時の表示を確認した。

### 2026年12月27日（タイトル・説明・期限の編集）

- 開発用DBとテスト用DBに0013を適用。Drizzle履歴検査、3アプリの型チェック、フロントのESLint、共通部品6件・共通基盤16件・ボードAPI 87件・フロント4件の計113件が成功。
- [DB結合テスト](../task-board-api/tickets/edit-ticket.integration.test.ts)で編集範囲3種・権限の解除・同時保存・履歴の公開範囲・完了日時の維持を確認。ChromeでPC幅とスマホ幅の表示、保存、キャンセル、説明・期限の削除、競合、通信失敗、起票との入力欄共用を確認した。

### 2026年12月27日（担当者の変更）

- テスト用DBと開発用DBに0012を適用。Drizzleの履歴検査、3アプリの型チェックとフロントのESLint、共通部品6件・共通基盤16件・ボードAPI 81件・フロント4件の計107件が成功。
- [担当変更のDB結合テスト](../task-board-api/tickets/change-ticket-assignee.integration.test.ts)で同時引き受け、権限、承認前の履歴の除外、完了日時の維持を確認。Chromeで一般メンバーとリーダーの4操作、競合時の表示、担当者別の行移動、絞り込みと詳細の維持、スマホ幅を確認した。

### 2026年12月27日（変更履歴）

- テスト用DBと開発用DBに0011を適用。Drizzleの履歴検査、3アプリの型チェックとフロントのESLint、共通部品6件・共通基盤15件・ボードAPI 74件・フロント4件の計99件が成功。
- [詳細のDB結合テスト](../task-board-api/tickets/get-ticket-detail.integration.test.ts)で、承認前の履歴・理由・旧版の除外、複数添付、完了済み・アーカイブ済みを確認した。ChromeのPC幅・スマホ幅で、直接起票と添付のダウンロード、承認済み、履歴なし、絞り込み、応答不備からの再試行、セッション切れを確認した。

### 2026年12月27日（添付資料・担当者別表示）

- 0010までを開発用・テスト用DBに反映。空の一時DBでも0000から適用した。Drizzleの履歴検査、3アプリの型チェック、フロントのESLintが成功。共通部品6件・共通基盤14件・ボードAPI 71件・フロント4件の計95件成功。
- [添付のDB結合テスト](../task-board-api/tickets/get-ticket-attachment.integration.test.ts)で削除済み、承認前、別会社・別チーム・別チケット、添付者と担当者の違いを確認した。一時環境のChromeでPC幅・スマホ幅の表示、添付なし、長い日本語名、セッション切れ、404・503時の表示と再試行を確認。PDF・JPEG・PNG・TXTを含む5件を同時に起票し、空ファイル・10MBを含め元のデータと一致した。
- [表示処理のテスト](../frontend/test/board-view.test.mjs)は4件成功。氏名未取得、同姓同名、未割当、空の列、カードの欠落・重複と順序を確認した。起動中の環境では `docker compose exec -T frontend node --test test/board-view.test.mjs` で再実行できる。
- テストDBを使う一時環境のChromeで、PC幅・スマホ幅それぞれ表示2通り×絞り込み3通りを確認した。9件中、自分4件・未割当2件。切り替え時の追加通信は0件。起票後の案内と表示条件の維持、申請の除外、チーム切り替え、詳細の再試行・中断・セッション切れも確認した。

### 2026年12月23日

開発用DBと分けた検証環境で、空のDBに0000から0009までを適用して確認した。

| テスト | 結果 |
| --- | --- |
| Vitest | 共通部品6件、共通基盤14件、ボードAPI 64件の合計84件成功。詳細APIの10件と詳細の応答形式に関する2件を追加。 |
| ビルド・設定 | 3アプリの本番ビルド、型チェック、フロントのLint、Drizzleの履歴とスキーマ差分、ComposeとNginxの設定を確認。追加のマイグレーションは不要。 |
| Chrome | 直接起票、担当者の指定と未割当、添付のクリップ、詳細パネルの開閉、スマホ幅での申請と承認待ちの表示、権限がない場合のボタン非表示を確認。チームを切り替えても入力欄のIDが重複しない。 |
| チケット詳細 | 検証用PostgreSQLとChromeで、ボード初期表示時の詳細通信が0件、カードを押すと1件になることを確認。3つのステータス、未割当・説明なし、添付付きで起票した直後の詳細、説明の改行、Cookie削除時のログイン遷移を確認。詳細取得に503を再現した後、再試行で復旧した。 |
| エラー時 | タイトル未入力、添付の内容不正時の入力保持を確認。401・403・404・409・413・500・503の応答はブラウザ側で再現し、ログイン画面への移動とエラーの表示を確認。 |

### 前回の確認（2026年12月16日）

2026年12月16日に開発用・テスト用DBで0007までの8件を確認。新しい空のDBにも2回適用し、重複がないことを確認した。照合テストでは1人分の権限を意図的にずらすと旧列の削除前に移行が止まり、元の権限が残った。

| テスト | 結果 |
| --- | --- |
| Vitest | 共通部品6件、共通基盤12件、ボードAPI 25件の合計43件成功。うちDB結合テスト7件。 |
| ビルド | 3アプリの型チェック・本番ビルド、フロントのLint、Drizzleの履歴検査、Nginxの設定検査が成功。 |
| HTTP・Chrome | テストDBの2社でログイン。4枚の振り分けと担当者名、表示対象外の2枚、空の3列、所属0件、他社・脱退済み、不正ID、Cookie削除、スマホ幅を確認。旧チームAPIと外部からの内部APIは404。 |
| 障害時 | 検証用の共通基盤APIを止めると一覧・ボードとも503。復旧後に「再試行」を押すと一覧2件、カード4枚が戻った。 |
| 片付け | [テストデータの準備・削除](../task-board-api/test/board-db-test.ts)に加え、ブラウザ検証で作成したデータも削除し、テストDBの全8テーブルが空であることを確認。 |

### テストの再実行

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
