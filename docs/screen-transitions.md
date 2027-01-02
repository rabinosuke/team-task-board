# タスクボードの画面遷移図

実線は画面を開く流れ。点線はボードや一覧への反映、メール送信を表す。 [基本設計書](./basic-design.md)

## ボードまわり

社員ログインは共通基盤が担当する。入力に改行があれば再入力を求める。送信後は入力と再送を止め、失敗時のみ訂正へ戻る。ログイン後はボードAPIが所属チーム一覧を返す。「ボードを開く」を押すと、ボードAPIがセッションを共通基盤に照会し、現在の所属を確認してからチーム名と3列に振り分けたチケットを一緒に返す。セッション切れはログイン画面へ、未所属・他社のチームは「チームが見つかりません」の表示になる。通信に失敗すると「再試行」を表示し、同じ画面の情報を取り直す。

[作成画面](team-creation.md)は自社で作成権限を付与された社員がチーム一覧から開く。所属0件でも利用できる。権限を解除した場合は新規作成の入口を隠し、既存のチームへの所属・役割は保つ。

完了済み・アーカイブ・起票申請の各一覧も[ボードと同じ手順](team-settings.md#一覧の再取得と詳細の再確認の合格条件)で再確認する。取得失敗時は操作を隠して再試行を待つ。再確認が終わるまでダイアログを開かず、保持できる入力だけを戻す。

一覧とボードは、移動中に別タブでログインした場合にも[表示前に本人と権限を再確認](team-creation.md#表示前の再確認と連続操作)する。初回送信や再試行の連打によって、結果不明の画面から自動的に再送や一覧確認へ進むことはない。

「通常」と「担当者別」は[同じボードの表示切り替え](basic-design.md#通常表示と担当者別表示)。画面遷移は発生しない。どちらからも同じ詳細パネルと起票フォームを開く。パネルを閉じても表示方法・絞り込み・並び順は変わらない。

[並び順](board-sort.md)を選ぶと、そのボードで保存と再取得を行う。[起票などで再取得が重なった場合](board-sort.md#並び順の保存と他の操作が重なる場合)も、最新の設定とカードを反映するまで再選択を止める。[ドラッグによる移動も重なる場合](board-sort.md#ドラッグとの重複と詳細の取得失敗)は、更新後の列と順が表示されるまでカードを開けず、再ドラッグもできない。[移動の保存結果が不明な場合](board-sort.md#ドラッグの保存結果が不明な場合)も同じ画面でボードを再取得し、最新の列を表示する。取得できなければボードを隠し、「再試行」を表示する。途中で開いた詳細は権限の再確認中に隠す。競合・応答喪失では確認を促す。保存確定後の取得失敗では、社員交代の確認中や他画面での変更が判明した場合を除いて保存済みと伝える。「再試行」では読み取りだけを行う。ボードで別の順を確認した後に詳細の取得が失敗した場合、再試行の前後で古い並び順の成功を案内しない。

```mermaid
flowchart TD
    Login["社員ログイン"] --> EnterTeams["ログイン通知を購読し一覧を取得"]
    EnterTeams -->|通常・案内なし| Teams["チーム一覧"]
    Teams -->|ボードを開く| EnterBoard["ログイン通知を購読しボードを取得"]
    EnterBoard -->|所属あり| Board["ボード（通常・担当者別）<br/>未着手・作業中・完了"]
    EnterBoard -->|未所属| MissingTeam["チームが見つかりません"]
    MissingTeam -->|チーム一覧に戻る| EnterTeams
    Board -->|チーム一覧に戻る| EnterTeams
    Board -->|並び順を変更| SortOrder["本人の設定を保存"]
    SortOrder -.->|再送せず最新のボードと開いている詳細を確認| EnterBoard
    EnterBoard -->|未認証| Login
    EnterBoard -->|取得失敗| BoardReadError["操作を隠し再試行を待つ"]
    BoardReadError -->|再試行ボタン・ボードと開いていた詳細のGET| EnterBoard
    Teams -->|作成権限あり| Create["チーム作成"]
    Create -->|キャンセル・Esc| EnterTeams
    Create -->|作成完了| VerifyTeam["本人・作成したチームID・所属を照合"]
    VerifyTeam -->|所属を確認| EnterBoard
    VerifyTeam -->|取得失敗| RetryTeam["一覧取得のみ再試行"]
    RetryTeam --> VerifyTeam
    Create -->|作成結果が不明| CheckTeam["同じ操作で再試行するか一覧を確認"]
    CheckTeam -->|同じ操作IDで再送| RetryCreate["再送の応答を確認"]
    RetryCreate -->|確定| VerifyTeam
    RetryCreate -->|結果不明| CheckTeam
    RetryCreate -->|401・単独の失効| Login
    RetryCreate -->|401・本人確認と重なる| ReloadTeam
    RetryCreate -->|403・初回の結果は未確認| CheckOwner["本人を再確認し再送を終了"]
    CheckOwner -->|同じ本人| ReviewOnly["一覧で確認のみ"]
    CheckOwner -->|別社員| ReloadTeam
    CheckOwner -->|取得失敗・再試行| CheckOwner
    CheckOwner -->|取得失敗・ログイン交代の通知なし・一覧で確認またはEsc| EnterTeams
    CheckOwner -->|未認証| Login
    CheckTeam -->|一覧で確認・Esc| EnterTeams
    ReviewOnly -->|一覧で確認・Esc| EnterTeams
    EnterTeams -->|移動先を開く| EnterTeams
    EnterTeams -->|結果確認・同じ本人・期限内| CompareTeams["同名件数と送信前後の差を案内"]
    EnterTeams -->|別社員または期限切れ・案内を破棄| Teams
    EnterTeams -->|未認証| Login
    EnterTeams -->|取得失敗| ListReadError["操作を隠し再試行を待つ<br/>結果確認の期限は延長しない"]
    ListReadError -->|再試行ボタン・一覧のGETのみ| EnterTeams
    CompareTeams --> Teams
    Create -->|保存中に作成権限を解除| WaitTeam["保存応答を待つ"]
    WaitTeam -->|作成完了| VerifyTeam
    WaitTeam -->|結果不明・再送不可| ReviewOnly
    WaitTeam -->|作成拒否| NoCreation
    Create -->|本人確認と初回の401・403が重なる| ReloadTeam["古い操作を破棄し現在の本人と権限を確認"]
    ReloadTeam -->|作成権限あり| Create
    ReloadTeam -->|作成権限なし| NoCreation
    ReloadTeam -->|未認証| Login
    ReloadTeam -->|取得失敗・前の結果を伏せて再試行| ReloadTeam
    Create -->|作成権限なし| NoCreation["操作を終了し一覧へのリンクを表示"]
    NoCreation --> EnterTeams
    Create -->|未認証| Login

    Board -->|カードを押すと右側に開く| Detail["チケット詳細<br/>添付資料・変更履歴"]
    Detail -.->|担当・進捗・添付の有無を反映| Board
    Board -->|新規起票| Form["起票フォーム（右側）"]
    Board --> Requests["起票申請"]
    Requests -->|ボードに戻る| EnterBoard
    Board -->|完了済みをすべて見る| Finished["完了済み一覧"]
    Finished -->|ボードに戻る| EnterBoard
    Board --> Archived["アーカイブ一覧"]
    Archived -->|ボードに戻る| EnterBoard
    Board -->|リーダー| Settings["チーム設定"]
    Settings --> Rules["操作ルール・個別権限"]
    Rules -->|入力に不備| Correction["操作と対象者を示し、入力を保持"]
    Correction --> Rules
    Rules -->|未保存で戻る| Discard["離脱の確認"]
    Discard -->|離れる| EnterBoard
    Discard -->|残る| Rules
    Rules -->|ログイン交代| CheckViewer["前の入力を破棄して権限を再確認"]
    CheckViewer -->|リーダー| Settings
    CheckViewer -->|一般メンバー| Denied["設定を非表示"]
    Rules -->|変更を保存| Saved["確定した設定・権限を再表示"]
    Rules -->|他のリーダーと競合| Compare["最新版と変更案を比較"]
    Compare -->|復元または破棄| Rules
    Saved -->|ボードに戻る| EnterBoard
    Settings --> Members["メンバー管理"]
    Members -->|メンバーを追加| Candidate["自社の未所属社員を選択"]
    Candidate -->|新規・再加入を確認| Added["一般メンバーとして追加・個別権限なし"]
    Added --> Members
    Members -->|在籍者を選択| Work["担当チケット・役割を確認"]
    Work -->|未着手・作業中あり| Transfer["詳細で必要に応じてアーカイブを解除し引き継ぐ"]
    Transfer -->|閉じて再取得| Members
    Work -->|利用開始済みの最後のリーダー| Blocked["除外・メンバーへの変更不可"]
    Work -->|引き継ぎ済み・利用開始済みリーダーが残る| Removed["確認後に所属終了・個別権限解除"]
    Removed -->|ほかの社員| Members
    Removed -->|自分| VerifyRole["現在の本人と所属を再確認"]
    Work -->|利用開始前の一般メンバー| Waiting["昇格不可・利用開始後に再取得"]
    Waiting --> Members
    Work -->|利用開始済みの一般メンバーをリーダーに変更| Roles["役割・個別権限・申請履歴への影響を確認"]
    Work -->|利用開始済みの別のリーダーがいれば降格可能| Roles
    Roles -->|キャンセル・競合時の再取得| Members
    Roles -->|別の社員の役割変更を確定| Members
    Roles -->|自分の降格を確定| VerifyRole
    VerifyRole -->|同じ本人が脱退済み| EnterTeams
    VerifyRole -->|同じ本人が一般メンバー| EnterBoard
    VerifyRole -->|別の社員| CurrentViewer["現在の社員の権限で表示"]
    VerifyRole -->|再昇格なら管理情報を1回再取得| Members
    VerifyRole -->|通信失敗時は読み取りだけ再試行| VerifyRole

    Finished -->|チケットを選ぶ| Detail
    Detail -.->|再開したチケットを一覧から外す| Finished
    Archived -->|チケットを選ぶ| Detail
    Detail -.->|解除したチケットを一覧から外す| Archived
    Form -->|起票・申請が完了したら閉じる| Board
    Form -->|キャンセル・×・Escで入力を破棄| Board
    Form -->|入力不備・通信失敗で入力を保持| Form
    Form -.->|申請で承認待ちに追加| Requests
    Requests --> Mine["自分の申請"]
    Requests -->|承認権限あり| Pending["承認待ち"]
    Requests -->|承認権限あり| History["申請履歴<br/>承認済み・差し戻し・取り下げ済み・却下"]
    Mine --> RequestDetail["申請詳細<br/>申請履歴・添付資料"]
    Pending --> RequestDetail
    History --> RequestDetail
    RequestDetail -.->|承認後に表示条件を適用| Board
    RequestDetail -->|本人が取り下げを選択| Confirm["再提出できないことを確認"]
    Confirm -->|キャンセル| RequestDetail
    Confirm -.->|チェックして取り下げを確定| Mine
    RequestDetail -.->|差し戻しの結果| Mine
    RequestDetail -.->|申請者の脱退後に理由を付けて却下| History
    RequestDetail -.->|再提出| Pending
    RequestDetail -.->|承認・差し戻し・却下・取り下げ| History
```

[添付資料の追加・削除](basic-design.md#添付資料)は詳細パネル内で確認して確定する。キャンセルしても詳細は開いたまま。保存すると添付資料と履歴を更新し、ボードでは有効な添付があるカードにクリップを表示する。

[起票と添付追加の再送](basic-design.md#起票と添付追加の再送)は確認欄を閉じずに行う。保存が確定し詳細の読み取りだけ失敗した場合、詳細の再取得に進む。完了済み一覧から再開してアーカイブしたときは、アーカイブ一覧へ案内する。

### 操作の途中で状態が変わったとき

- [応答喪失後の再操作](basic-design.md#応答喪失後の再操作の確認表)では、本人・対象の確認後に次の操作へ進む。再提出の通信断とHTTP 5xxは同じ保存結果不明の案内を出し、本人が最新の申請を確認できるようにする。再提出した資料がすでにある可能性があれば「入力だけを復元」とファイルを追加欄に戻す操作を分ける。チケット編集の再取得と競合では、説明の改行形式だけの差で復元欄を出さない。
- 詳細で本文の編集を取り消すと、編集前の担当者候補・添付選択に戻る。編集や再提出で競合すると、同じパネルで最新版と未保存の入力を表示する。復元しただけでは送信しない。
- 編集保存中にアーカイブが先着したら、解除後に復元できるよう送信した入力を残す。申請の再提出前に次の差し戻しが届いたら、最新の版を表示し、本人の下書きと添付を分けて提示する。
- 送信時の起票方法を記録し、結果不明の直接起票を閉じたら「すべて」に戻してボードを再取得する。申請は「起票申請」の「自分の申請」を案内する。現在の起票方法が変わった場合や起票不可で閉じた場合も、同じ本人なら確認先は変えない。再許可が応答より先でも、元の操作の結果が不明になった時点で案内する。添付の結果不明から詳細全体を閉じた場合は一覧を取り直す。いずれも書き込みは再送しない。
- 添付削除の確認中に対象が消えたり権限が外れたりしたら選択を破棄する。権限が戻ったときは削除対象を改めて選択する。
- チケット詳細で別の項目を保存して再取得するときは、添付の選択・同じIDでの再送・結果不明の案内を同じパネルに保持する。最新の詳細で追加できなくなったら破棄する。
- 添付追加の結果が不明なときにキャンセルしたら、最新の詳細を取得する。別の人の削除で消えたファイルの削除確認は表示しない。
- 一覧の再取得で役割変更を確認したら、閲覧できるチケット・申請の詳細は同じ対象を再取得する。操作ボタンは新しい詳細の取得後に表示する。
- 引き継ぎ対象の詳細を閉じると、一覧の更新後に同じチケットのボタンへ戻る。対象が消えたときはメンバー管理の見出しへ戻る。
- 申請の差し戻しをキャンセルすると選択済みの担当者へ戻る。詳細を閉じたら元の行、行が消えたら見出しにフォーカスを戻す。別画面へ移動したときは申請タブと起票フォームを初期化する。
- 承認権限だけの変更では、本人の申請を開いたまま詳細を取り直す。本人が再提出できれば入力を維持する。競合後に承認待ちに変わったら退避入力は参照だけとし、再差し戻しで復元を許可する。削除済み資料の取得失敗では「再読み込み」で申請を再確認する。
- 詳細保存後に先に閉じた場合も、カードの反映まで次のドラッグは止める。更新で元のボタンが消え、他の操作に移っていなければ、ボードでは選択した絞り込み、各一覧では見出しへフォーカスを戻す。
- 完了後に担当者が脱退したチケットは、再開した時点で未割当になる。差し戻し後に申請者が脱退した申請は、承認権限者が「申請履歴」から却下できる。

### 承認後に履歴を確認する経路

- [完了済み一覧](basic-design.md#完了列)には、ボードでの絞り込みにかかわらずチームの完了分がすべて並ぶ。完了から14日以上経ったチケットやアーカイブ済みのチケットも開ける。
- [アーカイブ一覧](basic-design.md#アーカイブ一覧画面)は全メンバーが開ける。詳細からリーダーと個別権限のあるメンバーがアーカイブ・解除できる。解除後は元のステータスと完了日時でボードへの表示を判定する。
- アーカイブと解除は一度の連続クリックで切り替えを繰り返さない。復帰後の状態と一致しない案内は破棄する。[操作が重なったときの確認表](basic-design.md#操作が重なったときの確認表)も参照する。
- 作業の経緯はボード・完了済み一覧・アーカイブ一覧から[チケット詳細の変更履歴](basic-design.md#変更履歴)で確認する。申請を経た場合は承認の記録から始まる。
- 差し戻し理由や修正前の内容は「起票申請」から[申請詳細](basic-design.md#申請履歴)で確認する。承認後も本人は「自分の申請」、承認権限者は「申請履歴」から開ける。再提出された申請は「承認待ち」に戻る。

## 会社・社員管理

[社員の招待管理](employee-invitations.md)では、一覧を再取得するときに管理者と対象を再確認する。操作中に社員が交代したら前の確認と結果を破棄する。社員の初回設定と[利用開始後の再設定](password-reset.md)は設定画面を共用する。運営者の会社管理は今後の画面を含む。

```mermaid
flowchart TD
    Operator["運営者専用ログイン"] --> Company["会社管理<br/>会社登録・最初の管理者を招待"]

    Login["社員ログイン"] --> Teams["チーム一覧"]
    Teams -->|会社管理者| Employees["社員管理"]
    Employees -->|付与・解除| ReviewGrant["対象社員・変更前後を確認"]
    ReviewGrant -->|キャンセル| Employees
    ReviewGrant -->|確定| GrantSaving["権限を保存中"]
    GrantSaving -->|応答受信・通信切断| GrantReload["社員一覧と権限を再取得"]
    GrantReload -->|取得成功・通常の一覧表示| Employees
    ReviewGrant -->|タブ復帰で本人と対象を再確認| GrantReload
    GrantReload -->|本人・対象が変わらず確認を継続| ReviewGrant
    GrantReload -->|401を受信・離脱警告を解除| Login
    GrantReload -->|403を受信・本人不一致| GrantReset["以前の一覧と操作を直ちに破棄"]
    GrantReset -->|同じ取得で後から401を受信| Login
    GrantReset -->|再試行| GrantReload
    GrantReload -->|一時障害| GrantRetry["保存結果と取得エラーを表示"]
    GrantRetry -->|再試行は取得のみ| GrantReload
    GrantSaving -->|画面復帰時も本人と権限を再確認| GrantReload
    Teams -->|ログイン交代・画面復帰で再取得| Teams
    Employees -->|チーム一覧に戻る| Teams
    Employees -->|社員を追加| Manual["社員の手入力登録"]
    Manual -->|重複なしでキャンセル・Esc| Employees
    Manual -->|重複後にキャンセル・Esc、検索条件を保持| GrantReload
    Manual -->|タブ復帰で本人を再確認| GrantReload
    GrantReload -->|入力中の同じ管理者を確認、入力位置を復元| Manual
    Manual -->|複数行の入力を拒否・該当欄へ| Manual
    Manual -->|入力検査に成功して登録| Register["社員と管理履歴を保存"]
    Register -->|入力不備・案内にフォーカス| InvalidRegistration["入力を修正するまで再送停止"]
    InvalidRegistration -->|入力を修正| Manual
    InvalidRegistration -->|重複なしでキャンセル・Esc| Employees
    InvalidRegistration -->|重複後にキャンセル・Esc| GrantReload
    Register -->|社員ID重複| Duplicate["社員ID欄へ戻し、同じIDの再送を停止"]
    Duplicate -->|NFCで異なる社員IDに訂正| Manual
    Duplicate -->|キャンセル・Esc、検索条件を保持| GrantReload
    Register -->|応答喪失・503| Unknown["内容を保持し結果不明の案内にフォーカス"]
    Unknown -->|再送を改めて選択・同じ操作IDと内容| Register
    Unknown -->|一覧に戻る・Esc| CheckId["条件を解除して結果不明の案内を保持"]
    CheckId -->|再送せず取得| GrantReload
    GrantReload -->|結果不明から復帰、社員IDの有無だけを案内| Employees
    Register -->|登録完了・再送受付済み、条件を解除| GrantReload
    Register -->|操作IDの別内容での再利用、一覧に戻る| GrantReload
    Register -->|401・再確認との重なりなし| Login
    Register -->|403・再確認との重なりなし| GrantReset
    Register -->|本人再確認と重なった401・403、入力破棄| GrantReload
    Employees -->|CSVで登録| CSV["CSV取込"]
    Employees --> Invite["招待管理"]
    Invite -->|社員管理に戻る| Employees
    Invite -->|未招待・期限切れ| ConfirmInvite["見出しから氏名・社員ID・宛先を確認"]
    ConfirmInvite -->|キャンセル・Esc、直前の結果不明を保持| Invite
    ConfirmInvite -->|確認対象が変化、社員IDと閉じた理由を前回の送信結果と分けて表示| Invite
    ConfirmInvite -->|送信・再発行| SendInvite["招待状況と登録先を再確認"]
    SendInvite -->|応答待ちに本人と一覧を再確認| AwaitInvite["同じ管理者なら対象を固定して送信応答を待つ"]
    AwaitInvite -->|先に確認した利用開始などを反映| RefreshInvite
    SendInvite -->|成功・競合・結果不明| RefreshInvite["招待一覧を再取得"]
    SendInvite -->|本人再確認と重なった401・403、前の操作を破棄| RefreshInvite
    SendInvite -->|401・再確認との重なりなし| Login
    SendInvite -->|403・再確認との重なりなし| NoInvite
    RefreshInvite -->|失敗時は一覧のみ再試行| RefreshInvite
    RefreshInvite -->|宛先・発行回・状態を照合、古い成功を破棄| Invite
    RefreshInvite -->|401| Login
    RefreshInvite -->|403| NoInvite["招待管理の操作を破棄・権限不足を表示"]
    CSV -->|ファイルを読み取り・社員と権限を再取得| CSVReview["取込内容の確認"]
    CSV -->|容量超過・読み込み失敗、送信せず再選択を案内| CSV
    CSV -->|キャンセル・Esc| Employees
    CSVReview -->|不備のある行を確認して再選択| CSVReview
    CSVReview -->|キャンセル・Esc| Employees
    CSVReview -->|全行に不備なし・登録する| Import["全員と履歴を一括保存"]
    Import -->|409・登録済みIDとの競合、全件取消・一覧再取得| CSVReview
    Import -->|400・送信した行と照合できる不備| CSVReview
    Import -->|400・照合できない不備、413・容量超過で再選択を案内| CSV
    Import -->|結果不明| RetryCSV["ファイルと操作IDを保持"]
    RetryCSV -->|同じ内容で再送| Import
    RetryCSV -->|一覧に戻る・Esc| GrantReload
    Import -->|操作IDの再利用・一覧に戻る| GrantReload
    Import -->|401・再確認との重なりなし| Login
    Import -->|403・再確認との重なりなし| GrantReset
    Import -->|本人再確認と重なった401・403、ファイル破棄| GrantReload
    Import -->|登録完了・再送受付済み、一覧を更新| CSVResult["登録結果"]
    CSVReview -->|一覧取得失敗| ReviewFailed["不備の案内を保持して内容を隠す"]
    ReviewFailed -->|取得だけ再試行・同じ本人で照合| CSVReview
    CSVResult -->|一覧取得失敗| ResultFailed["登録結果と一覧取得エラーを区別"]
    ResultFailed -->|取得だけ再試行・同じ本人で復帰| CSVResult
    CSVResult -->|閉じる・Esc| CSV

    Company -.-> InviteMail["招待メール"]
    SendInvite -.->|自社の登録先のみ| InviteMail
    Login -->|パスワードを忘れた方| Reset["再設定の申込み"]
    Reset -->|入力不備・400・容量超過413、編集して再送| Reset
    Reset -->|202・登録有無に共通| Accepted["受付番号を表示、メールと照合"]
    Reset -->|送信元の拒否403| DeniedReset["未受付を表示、正規のログイン画面から開き直す"]
    DeniedReset --> Login
    Reset -->|通信断・503| Unsure["受付結果不明、受付番号と受信箱を確認"]
    Unsure -->|入力を見直す、同じ内容は同じ操作ID| Reset
    Accepted -->|もう一度申し込む、新しい操作ID| Reset
    Accepted --> Login
    Unsure --> Login
    Reset -->|ログイン画面へ| Login
    Reset -.->|利用開始済み・登録先のみ| ResetMail["再設定メール"]
    InviteMail -->|メールのリンク| Password["パスワード設定"]
    ResetMail -->|メールのリンク| Password
    Password -->|入力不備・400、編集後に送信可能| Password
    Password -->|期限切れ・使用済みなど410| Unavailable["入力を消して利用不可の案内"]
    Unavailable -->|再設定を申し込む| Reset
    Password -->|送信元の拒否403| DeniedPassword["未受付を表示、元のメールのリンクから開き直す"]
    DeniedPassword --> Login
    Password -->|通信断・503| UncertainPassword["設定結果不明、送信を停止"]
    UncertainPassword -->|入力を見直す・送信なし| Password
    UncertainPassword -->|ログインで確認| Login
    Password -->|204、完了を一度だけ表示| Login
    Password -.->|再設定の成功・結果不明を他タブに通知| VerifySession["モーダルを一時的に閉じ、ログイン状態を再確認"]
    Password -->|応答待ちに別の設定リンクへ履歴移動| ChangedLink["別の設定画面、旧操作の入力や完了表示は破棄"]
    ChangedLink -.->|旧操作の成功・結果不明も他タブに通知| VerifySession
    OtherTab["別端末のボード・一覧"] -->|画面復帰| VerifySession
    VerifySession -->|失効・入力破棄| Login
    VerifySession -->|同じ社員と権限| Resume["同じパネルの入力・添付・編集位置を復元"]
```
