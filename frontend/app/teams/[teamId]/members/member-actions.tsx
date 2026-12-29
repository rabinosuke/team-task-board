import { WORK_STATUS_LABELS } from "@team-task-board/board-contracts/tickets";
import type { TeamMembers } from "@team-task-board/board-contracts/members";
import type { SettingsMember } from "@team-task-board/board-contracts/settings";
import { TeamRoleBadge } from "@/app/team-role";
import { permissionLabels } from "../settings/settings-model";
import type { Confirmation } from "./member-confirmation";

type Props = {
  data: TeamMembers;
  member: SettingsMember;
  confirm: (selection: Confirmation) => void;
  openTicket: (id: string) => void;
};

export default function MemberActions({ data, member, confirm, openTicket }: Props) {
  const last = member.role === "leader" && !data.members.some(m => m.role === "leader" && m.employeeId !== member.employeeId);
  const assigned = data.handoffs.filter(t => t.assigneeEmployeeId === member.employeeId);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold wrap-anywhere">{member.name}</h2>
        <TeamRoleBadge role={member.role} />
      </div>
      {member.role === "member" && (
        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
          個別権限　{member.permissions.map(code => permissionLabels[code]).join("、") || "なし"}
        </p>
      )}
      <div className="mt-5 border-t border-slate-200 pt-5 dark:border-slate-700">
        <h3 className="font-semibold">引き継ぎが必要なチケット　{assigned.length}件</h3>
        {assigned.length > 0 ? (
          <>
            <p className="mt-2 text-sm leading-6">チケットを開き、別のメンバーに引き継いでください。アーカイブ中のものは先に解除してください。</p>
            <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-700">
              {assigned.map(t => (
                <li key={t.id}>
                  <button type="button" onClick={() => openTicket(t.id)}
                    className="flex w-full flex-wrap items-center gap-2 rounded-lg py-3 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">#{t.ticketNo}</span>
                    <span className="min-w-0 flex-1 basis-32 font-semibold wrap-anywhere text-sky-800 underline underline-offset-4 dark:text-sky-300">{t.title}</span>
                    <span>{WORK_STATUS_LABELS[t.workStatus]}</span>
                    {t.archived && <span>アーカイブ中</span>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">未着手・作業中の担当チケットはありません。</p>}
      </div>
      <div className="mt-5 space-y-3 border-t border-slate-200 pt-5 dark:border-slate-700">
        {last && <p className="text-sm text-amber-800 dark:text-amber-300">最後のリーダーです。先に別のメンバーをリーダーにしてください。</p>}
        <button type="button" disabled={last || assigned.length > 0}
          onClick={() => confirm({ name: member.name, returning: false, change: {
            action: "remove", employeeId: member.employeeId, expectedViewerEmployeeId: data.team.viewerEmployeeId, version: data.version,
          } })}
          className="rounded-lg border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 enabled:hover:bg-red-50 disabled:opacity-45 dark:border-red-800 dark:text-red-300 dark:enabled:hover:bg-red-950">
          チームから外す
        </button>
      </div>
    </>
  );
}
