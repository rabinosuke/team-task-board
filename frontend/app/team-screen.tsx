import { Suspense } from "react";
import { connection } from "next/server";
import BoardScreen from "./teams/[teamId]/board/board-screen";
import TicketListPage from "./teams/[teamId]/ticket-list-page";

const labels = {
  board: "ボード", completed: "完了済み一覧", archived: "アーカイブ一覧", requests: "起票申請",
};

type Props = { params: Promise<{ teamId: string }>; source: keyof typeof labels };

export default function TeamScreen(props: Props) {
  return (
    <Suspense fallback={<p className="p-6">{labels[props.source]}を読み込み中…</p>}>
      <TeamRoute {...props} />
    </Suspense>
  );
}

async function TeamRoute({ params, source }: Props) {
  // 初期応答でURLだけを確定する。社員別のデータは通知を購読してから読み取る。
  await connection();
  const { teamId } = await params;
  return source === "board"
    ? <BoardScreen key={teamId} teamId={teamId} />
    : <TicketListPage key={source + "/" + teamId} teamId={teamId} source={source} />;
}
