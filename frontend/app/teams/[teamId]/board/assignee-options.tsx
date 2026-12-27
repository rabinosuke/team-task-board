import type { AssigneeOption } from "@team-task-board/board-contracts/tickets";

type Props = {
  options: AssigneeOption[];
  viewerEmployeeId: string;
  placeholder: string;
};

// APIでチーム内の同名を区別済み。本人の表示と送信には元の社員IDを使う。
export default function AssigneeOptions({ options, viewerEmployeeId, placeholder }: Props) {
  return (
    <>
      <option value="">{placeholder}</option>
      {options.map(({ employeeId, fullName }) => (
        <option key={employeeId} value={employeeId}>
          {fullName}{employeeId === viewerEmployeeId ? "（自分）" : ""}
        </option>
      ))}
    </>
  );
}
