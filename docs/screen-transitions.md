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
    Detail -.->|担当や進捗の変更を反映| Board
    Board -->|新規起票| Form["起票フォーム（右側）"]
    Board --> Requests["起票申請<br/>自分の申請・承認待ち（承認権限あり）"]
    Board --> Finished["完了済み一覧"]
    Board --> Archived["アーカイブ一覧"]
    Board -->|リーダー| Settings["チーム設定<br/>メンバー・操作権限"]

    Finished -->|チケットを選ぶ| Detail
    Archived -->|チケットを選ぶ| Detail
    Form -->|起票・申請が完了したら閉じる| Board
    Form -.->|申請で承認待ちに追加| Requests
    Requests --> RequestDetail["申請詳細"]
    RequestDetail -.->|承認後に表示条件を適用| Board
```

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
