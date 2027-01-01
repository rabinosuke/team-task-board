import { useState } from "react";
import { useTeamDialog } from "@/app/use-team-dialog";
import { useRouter } from "next/navigation";
import { previousActionEnded, useOpenDetail, useTeamAccess } from "../../team-access";
import type { Decision, RequestDetail } from "@team-task-board/board-contracts/requests";
import TicketAttachments from "../board/ticket-attachments";
import TicketTime from "../board/ticket-time";
import { requestDetail } from "./request-api";
import RequestActions from "./request-actions";
import RequestHistory from "./request-history";
import StatusBadge from "./status-badge";

const saved = {
  approve: "承認しました。ボードの「未着手」に追加しました。",
  return: "差し戻しました。申請者が修正して再提出できます。",
  reject: "却下しました。申請履歴に記録しました。",
  resubmit: "再提出しました。承認待ちです。",
  withdraw: "取り下げました。「自分の申請」で確認できます。",
};
type Props = { viewerEmployeeId: string; teamId: string; id: string; onClose: () => void };

export default function RequestPanel({ viewerEmployeeId, teamId, id, onClose }: Props) {
  const router = useRouter();
  const dialog = useTeamDialog(true);
  const { reload, checkpoint } = useTeamAccess();
  const [operation, setOperation] = useState(0);
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<FormData | null>(null);
  const [savedWithoutDetail, setSavedWithoutDetail] = useState(false);

  function close() {
    if (saving || !dialog.current?.open) return;
    // モーダルを閉じて背面のフォーカス禁止を解除してから、一覧側へ戻す。
    dialog.current.close();
    onClose();
  }
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const reason = detail?.events.findLast(event => event.eventType === detail.status)?.reason;

  useOpenDetail(id, attempt, async (signal, verifying) => {
    const result = await requestDetail(teamId, id, signal);
    if (signal.aborted) return;
    if (result.detail) {
      setDetail(result.detail);
      setSavedWithoutDetail(false);
      if (!result.detail.mine || result.detail.status !== "returned") setDraft(null);
      if (verifying && savedWithoutDetail) setNotice({ error: false, message: "保存しました。" });
    } else if (result.status === 401) {
      return "expired";
    } else {
      if (verifying && result.status !== 403 && result.status !== 404) throw new Error(result.message);
      setDetail(null);
      setDraft(null);
      setNotice({ error: true, message: result.message });
      if (!verifying && result.status === 404) void reload();
    }
  }, () => setNotice({ error: true, message: "申請を読み込めませんでした。" }));

  function unavailable() {
    // 申請・添付の閲覧権限が変わった場合は、前に取得した内容を画面に残さない。
    setDetail(null);
    setNotice({ error: true, message: "申請または添付資料を表示できなくなりました。" });
    void reload();
  }

  async function save(input: Decision | FormData, action: keyof typeof saved) {
    if (saving || !dialog.current?.open) return;
    const sameLogin = checkpoint();
    setSaving(true);
    setNotice(null);
    try {
      const result = await requestDetail(teamId, id, input);
      // 再確認による一時的な非表示では保存結果を破棄しない。
      if (!dialog.current) return;
      if ((result.status === 401 || result.status === 403) && !sameLogin()) {
        setOperation(n => n + 1);
        setDraft(null);
        setNotice({ error: true, message: previousActionEnded });
        return;
      }
      if (result.status === 204) {
        setDraft(null);
        setSavedWithoutDetail(true);
        setDetail(null);
        setNotice({ error: false, message: "保存しました。最新の申請を再読み込みしてください。" });
        void reload("saved", sameLogin);
      } else if (result.detail) {
        setDraft(result.status === 409 && input instanceof FormData ? input : null);
        if (sameLogin()) setDetail(result.detail);
        setNotice(result.status === 409
          ? { error: true, message: "申請が更新されています。最新の内容を確認してください。" }
          : { error: false, message: saved[action] });
        void reload(result.status === 200 ? "saved" : "update", sameLogin);
      } else if (result.status === 401) {
        router.replace("/login");
      } else {
        if (result.status === 403 || result.status === 404) {
          setDetail(null);
          void reload();
        }
        setNotice({ error: true, message: result.message });
      }
    } catch {
      if (!dialog.current) return;
      setNotice({ error: true, message: "保存結果を確認できませんでした。再送する前に一覧を更新してください。" });
    } finally {
      setSaving(false);
      dialog.current?.scrollTo(0, 0);
    }
  }

  return (
    <dialog ref={dialog} aria-label="申請詳細"
      onCancel={event => { event.preventDefault(); close(); }}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-lg overscroll-contain bg-white px-5 pb-8 text-slate-900 backdrop:bg-black/40 sm:px-6 dark:bg-slate-950 dark:text-slate-100">
      <div className="sticky top-0 z-10 mb-5 flex items-center justify-between gap-3 border-b border-slate-200 bg-white py-4 dark:border-slate-700 dark:bg-slate-950">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold">申請詳細</h2>
          {detail && <StatusBadge status={detail.status} />}
        </div>
        <button type="button" onClick={close} disabled={saving} className="cursor-pointer rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-slate-600">閉じる</button>
      </div>
      {savedWithoutDetail && (!notice || notice.error) && <p role="status">保存しました。</p>}
      {!detail && !notice && <p role="status">申請を読み込み中…</p>}
      {notice && (
        <div role={notice.error ? "alert" : "status"}
          className={`mb-4 rounded-lg p-3 text-sm ${notice.error ? "bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200" : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"}`}>
          {notice.message}
          {!detail && <button type="button" className="ml-2 underline" onClick={() => {
            setNotice(null);
            setAttempt(n => n + 1);
          }}>再読み込み</button>}
        </div>
      )}
      {detail && (
        <div className="space-y-5 wrap-anywhere">
          <div>
            <p className="text-sm text-slate-600 dark:text-slate-300">チケット #{detail.ticketNo}</p>
            <h3 className="mt-1 text-xl font-bold">{detail.title}</h3>
            <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
              <span>申請者　{detail.applicantName}{!detail.applicantActive && "（脱退済み）"}</span>
              <TicketTime value={detail.createdAt} />
            </p>
            <p className="mt-2 text-sm">期限　{detail.dueDate ?? "期限なし"}</p>
          </div>
          {reason && (
            <div className="rounded-lg bg-orange-50 p-3 text-orange-950 dark:bg-orange-950 dark:text-orange-100">
              <p className="text-sm font-semibold">{detail.status === "returned" ? "差し戻し理由" : "却下理由"}</p>
              <p className="mt-1 whitespace-pre-wrap">{reason}</p>
            </div>
          )}
          <div>
            <h3 className="font-semibold">説明</h3>
            <p className="mt-1 whitespace-pre-wrap">{detail.description ?? "説明なし"}</p>
          </div>
          <TicketAttachments source="requests" teamId={teamId} ticketId={id}
            attachments={detail.attachments} canAdd={false} onUnavailable={unavailable} saving={saving} notice={null} clearNotice={() => setNotice(null)} />
          {draft && (
            <details className="rounded-lg border p-3 text-sm" open>
              <summary>再提出されなかった入力内容</summary>
              <p className="mt-2">{String(draft.get("title"))}</p>
              <p className="whitespace-pre-wrap">{String(draft.get("description") || "説明なし")}</p>
              <p>{String(draft.get("dueDate") || "期限なし")}</p>
              {draft.getAll("attachments").map((file, i) => file instanceof File &&
                <p key={i}>追加予定　{file.name}（{file.size} B）</p>)}
              <p>削除予定　{draft.getAll("remove").length}件。最新の資料と照合してください。</p>
            </details>
          )}
          <RequestActions draft={draft} viewerEmployeeId={viewerEmployeeId} key={detail.version + "/" + operation + "/" + detail.applicantActive} detail={detail} saving={saving} save={save} />
          <RequestHistory events={detail.events} />
        </div>
      )}
    </dialog>
  );
}
