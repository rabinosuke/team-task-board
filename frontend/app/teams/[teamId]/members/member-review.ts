import { isLastLeader, type MembershipChange, type TeamMembers } from "@team-task-board/board-contracts/members";
import { allowsScope, type PermissionCode } from "@team-task-board/board-contracts/settings";

export type MemberReview = {
  title: string;
  impact: string;
  submitLabel: string;
  success: string;
  transition?: { from: string; to: string; retained: PermissionCode[] };
};

// 一覧の再取得で版や対象者が変わったら、古い確認では確定できない。
export function reviewMembership(data: TeamMembers, change: MembershipChange): MemberReview | null {
  const { action, employeeId, version, expectedViewerEmployeeId } = change;
  if (version !== data.version || expectedViewerEmployeeId !== data.team.viewerEmployeeId) return null;
  const self = employeeId === expectedViewerEmployeeId;
  if (action === "add") {
    const candidate = data.candidates.find(c => c.employeeId === employeeId);
    if (!candidate) return null;
    return {
      title: candidate.name + "さんを追加しますか？",
      impact: candidate.returning ? "一般メンバーとして再加入します。以前の役割や個別権限は復元されません。" :
        "一般メンバーとして追加します。チーム全体の操作ルールが適用されます。",
      submitLabel: "追加を確定", success: candidate.name + "さんを追加しました。",
    };
  }

  const member = data.members.find(m => m.employeeId === employeeId);
  if (!member || isLastLeader(data.members, member)) return null;
  const person = member.name + "さん";
  if (action === "remove") {
    if (data.handoffs.some(t => t.assigneeEmployeeId === employeeId)) return null;
    return {
      title: person + "をチームから除外しますか？",
      impact: (self ? "自分を外すとこのチームを閲覧できなくなります。" : "このチームにアクセスできなくなります。") +
        "個別権限は解除され、過去のチケットと申請は残ります。",
      submitLabel: "除外を確定", success: person + "をチームから外しました。",
    };
  }

  const promote = action === "promote";
  if (promote !== (member.role === "member") || (promote && !member.isActivated)) return null;
  const canReviewAsMember = allowsScope(false, data.rules.approvalScope, member.permissions.includes("approve"));
  const history = canReviewAsMember ? "他の人の申請履歴も引き続き閲覧できます。" :
    promote ? "他の人の過去の申請履歴も閲覧できるようになります。" : "他の人の申請履歴を閲覧できなくなります。";
  const next = promote ? "リーダー" : "メンバー";
  return {
    title: person + (self ? "（自分）" : "") + "を" + next + "に変更しますか？",
    impact: (promote ? "チーム設定とメンバー管理ができるようになります。" :
      "チーム設定とメンバー管理ができなくなります。") + history + (self ? "確定後、ボードに戻ります。" : ""),
    transition: { from: promote ? "メンバー" : "リーダー", to: next, retained: member.permissions },
    submitLabel: "変更を確定", success: person + "を" + next + "に変更しました。",
  };
}
