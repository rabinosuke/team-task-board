# タスクボードの画面遷移図

実線は画面を開く流れ。点線はボードや一覧への反映、メール送信を表す。 [基本設計書](./basic-design.md)

## ボードまわり

社員ログインは共通基盤が担当する。ログイン後はボードAPIが所属チーム一覧を返す。「ボードを開く」を押すと、ボードAPIがセッションを共通基盤に照会し、現在の所属を確認してからチーム名と3列に振り分けたチケットを一緒に返す。セッション切れはログイン画面へ、未所属・他社のチームは「チームが見つかりません」の表示になる。通信に失敗すると「再試行」を表示し、同じ画面の情報を取り直す。

「通常」と「担当者別」は[同じボードの表示切り替え](basic-design.md#通常表示と担当者別表示)。画面遷移は発生しない。どちらからも同じ詳細パネルと起票フォームを開く。パネルを閉じても表示方法・絞り込み・並び順は変わらない。

```mermaid
flowchart TD
    Login["社員ログイン"] --> Teams["チーム一覧"]
    Teams -->|ボードを開く| Board["ボード（通常・担当者別）<br/>未着手・作業中・完了"]
    Teams -->|作成権限あり| Create["チーム作成"]
    Create -->|作成完了| Board

    Board -->|カードを押すと右側に開く| Detail["チケット詳細<br/>添付資料・変更履歴"]
    Detail -.->|担当・進捗・添付の有無を反映| Board
    Board -->|新規起票| Form["起票フォーム（右側）"]
    Board --> Requests["起票申請"]
    Requests -->|ボードに戻る| Board
    Board -->|完了済みをすべて見る| Finished["完了済み一覧"]
    Finished -->|ボードに戻る| Board
    Board --> Archived["アーカイブ一覧"]
    Archived -->|ボードに戻る| Board
    Board -->|リーダー| Settings["チーム設定<br/>メンバー・操作権限"]

    Finished -->|チケットを選ぶ| Detail
    Detail -.->|再開したチケットを一覧から外す| Finished
    Archived -->|チケットを選ぶ| Detail
    Detail -.->|解除したチケットを一覧から外す| Archived
    Form -->|起票・申請が完了したら閉じる| Board
    Form -.->|申請で承認待ちに追加| Requests
    Requests --> Mine["自分の申請"]
    Requests -->|承認権限あり| Pending["承認待ち"]
    Requests -->|承認権限あり| History["申請履歴<br/>承認済み・差し戻し・取り下げ済み・却下"]
    Mine --> RequestDetail["申請詳細<br/>申請履歴・添付資料"]
    Pending --> RequestDetail
    History --> RequestDetail
    RequestDetail -.->|承認後に表示条件を適用| Board
    RequestDetail -.->|取り下げ・差し戻しの結果| Mine
    RequestDetail -.->|再提出| Pending
    RequestDetail -.->|承認・差し戻し・却下・取り下げ| History
```

[添付資料の追加・削除](basic-design.md#添付資料)は詳細パネル内で確認して確定する。キャンセルしても詳細は開いたまま。保存すると添付資料と履歴を更新し、ボードでは有効な添付があるカードにクリップを表示する。

### 承認後に履歴を確認する経路

- [完了済み一覧](basic-design.md#完了列)には、ボードでの絞り込みにかかわらずチームの完了分がすべて並ぶ。完了から14日以上経ったチケットやアーカイブ済みのチケットも開ける。
- [アーカイブ一覧](basic-design.md#アーカイブ一覧画面)は全メンバーが開ける。詳細からリーダーと個別権限のあるメンバーがアーカイブ・解除できる。解除後は元のステータスと完了日時でボードへの表示を判定する。
- 作業の経緯はボード・完了済み一覧・アーカイブ一覧から[チケット詳細の変更履歴](basic-design.md#変更履歴)で確認する。申請を経た場合は承認の記録から始まる。
- 差し戻し理由や修正前の内容は「起票申請」から[申請詳細](basic-design.md#申請履歴)で確認する。承認後も本人は「自分の申請」、承認権限者は「申請履歴」から開ける。再提出された申請は「承認待ち」に戻る。

## 会社・社員管理

```mermaid
flowchart TD
    Operator["運営者専用ログイン"] --> Company["会社管理<br/>会社登録・最初の管理者を招待"]

    Login["社員ログイン"] --> Teams["チーム一覧"]
    Teams -->|会社管理者| Employees["社員管理"]
    Employees --> Manual["社員の手入力登録"]
    Employees --> CSV["CSV取込"]
    Employees --> Invite["招待管理"]
    Manual -->|登録完了| Employees
    CSV -->|ファイルを選ぶ| CSVReview["取込内容の確認"]
    CSVReview -->|登録完了| CSVResult["登録結果"]
    CSVResult -->|閉じる| CSV

    Company -.-> InviteMail["招待メール"]
    Invite -.-> InviteMail
    Login -->|パスワードを忘れた方| Reset["再設定の申込み"]
    Reset -.-> ResetMail["再設定メール"]
    InviteMail -->|メールのリンク| Password["パスワード設定"]
    ResetMail -->|メールのリンク| Password
    Password -->|設定完了| Login
```
