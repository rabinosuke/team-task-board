import AssigneeOptions from "./assignee-options";
import { useState } from "react";
import type { TicketAssignment } from "@team-task-board/board-contracts/tickets";

type Props = {
  assignment: TicketAssignment;
  viewerEmployeeId: string;
  saving: boolean;
  onChange: (employeeId: string | null) => void;
};

// 詳細に返された権限に応じて、今できる操作だけを表示する。
export default function TicketAssignmentControls({ assignment, viewerEmployeeId, saving, onChange }: Props) {
  const [selected, setSelected] = useState("");
  const { canClaim, canAssign, canReassign, canUnassign, options } = assignment;
  const canChoose = (canAssign || canReassign) && options.length > 0;
  // 復帰時に対象が候補から外れたら、前のIDで変更を確定できないようにする。
  if (selected && (!canChoose || !options.some(option => option.employeeId === selected))) setSelected("");
  if (!canClaim && !canChoose && !canUnassign) return null;

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-2 pt-2 text-sm disabled:opacity-60">
      <legend className="sr-only">担当者の変更</legend>
      {canClaim && (
        <button
          type="button"
          className="rounded-md bg-sky-700 px-3 py-2 font-semibold text-white hover:bg-sky-800"
          onClick={() => onChange(viewerEmployeeId)}
        >
          自分が引き受ける
        </button>
      )}
      {canChoose && (
        <div className="flex gap-2">
          <select
            aria-label={canAssign ? "割り振り先" : "引き継ぎ先"}
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-2 dark:border-slate-600 dark:bg-slate-900"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <AssigneeOptions options={options} viewerEmployeeId={viewerEmployeeId}
              placeholder={canAssign ? "担当者を選択" : "引き継ぎ先を選択"} />
          </select>
          <button
            type="button"
            className="shrink-0 rounded-md border border-sky-700 px-3 py-2 font-semibold text-sky-800 disabled:opacity-50 dark:border-sky-400 dark:text-sky-300"
            disabled={!selected}
            onClick={() => onChange(selected)}
          >
            {canAssign ? "割り振る" : "引き継ぐ"}
          </button>
        </div>
      )}
      {canUnassign && (
        <button
          type="button"
          className="py-1 text-slate-600 underline underline-offset-4 dark:text-slate-300"
          onClick={() => onChange(null)}
        >
          未割当に戻す
        </button>
      )}
    </fieldset>
  );
}
