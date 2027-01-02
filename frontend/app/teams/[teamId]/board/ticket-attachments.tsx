import { useEffect, useRef, useState } from "react";
import { useTeamAccess } from "../../team-access";
import {
  ATTACHMENT_ACCEPT, ATTACHMENT_LABELS, MAX_ATTACHMENT_MB, MAX_ATTACHMENTS,
  checkAttachments, type TicketAttachment,
} from "@team-task-board/board-contracts/attachments";
import { fetchTicketAttachment, type AttachmentAddition, type AttachmentChange } from "./ticket-api";
import TicketTime from "./ticket-time";

// 起票時の上限と同じく1MBを100万バイトで扱う。
function formatSize(bytes: number) {
  if (bytes < 1_000) return `${bytes} B`;
  const mb = bytes >= 1_000_000;
  const size = bytes / (mb ? 1_000_000 : 1_000);
  return `${Number(size.toFixed(2))} ${mb ? "MB" : "KB"}`;
}

// 同名でも一覧と確認欄で同じ資料を識別できるようにする。実際の操作には添付IDを使う。
export function attachmentLabel(files: TicketAttachment[], file: TicketAttachment) {
  const duplicates = files.filter(item => item.fileName === file.fileName);
  if (duplicates.length < 2) return file.fileName;
  return `${file.fileName}（同名の${duplicates.findIndex(item => item.id === file.id) + 1}件目・${file.sizeBytes} B）`;
}

type Props = {
  teamId: string;
  ticketId: string;
  attachments: TicketAttachment[];
  saving: boolean;
  notice: { error: boolean; text: string } | null;
  clearNotice: () => void;
  onCheck?: () => void;
} & (
  | {
    source?: "tickets"; canAdd: boolean; onUnavailable?: never;
    addition: AttachmentAddition | null; setAddition: (value: AttachmentAddition | null) => void;
    onChange: (change: AttachmentChange) => Promise<"retry" | void>;
  }
  | { source: "requests"; canAdd: false; addition?: never; setAddition?: never; onChange?: never; onUnavailable: () => void }
);

export default function TicketAttachments({
  source, teamId, ticketId, attachments, canAdd, addition, setAddition, saving, notice, clearNotice, onChange, onUnavailable, onCheck,
}: Props) {
  const { checkpoint } = useTeamAccess();
  const request = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState("");
  // 追加は詳細を取り直しても同じ操作を維持する。削除確認は表示中の一覧に限る。
  const [selection, setPending] = useState<Exclude<AttachmentChange, AttachmentAddition> | { type: "unavailable"; attachmentId: string } | null>(null);
  const target = selection
    ? attachments.find(file => file.id === selection.attachmentId && file.canDelete) : undefined;
  // 操作を破棄し、権限が戻ったら案内も消す。再選択まで削除は確定できない。
  if (selection?.type === "delete" && !target) {
    setPending({ type: "unavailable", attachmentId: selection.attachmentId });
  } else if (selection?.type === "unavailable" && target) {
    setPending(null);
  }
  const pending = selection?.type === "delete" && target ? selection : canAdd ? addition : null;
  const picker = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pending) cancelButton.current?.focus();
  }, [pending]);

  function finishChange() {
    if (pending?.type === "add") setAddition?.(null);
    setPending(null);
    heading.current?.focus({ preventScroll: true });
  }

  function cancelChange() {
    if (pending?.type === "add") onCheck?.();
    finishChange();
  }

  const remaining = MAX_ATTACHMENTS - attachments.length;
  const busy = saving || downloading !== null;

  function selectFiles(files: File[]) {
    clearNotice();
    setError("");
    if (files.length === 0) return;
    if (files.length > remaining) {
      setError(`追加できるのはあと${remaining}件です。`);
      return;
    }
    const result = checkAttachments(files);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setAddition?.({ type: "add", files, operationId: crypto.randomUUID() });
  }

  async function confirmChange() {
    if (!pending || busy || !onChange) return;
    // 通信障害時は同じファイルと操作IDで手動再送できるようにする。
    if (await onChange(pending) !== "retry") finishChange();
  }

  // パネルを閉じたあとに、取得中だった別のファイルを保存しない。
  useEffect(() => () => request.current?.abort(), []);

  async function download(file: TicketAttachment) {
    if (request.current) return;
    const current = checkpoint();
    const controller = new AbortController();
    clearNotice();
    request.current = controller;
    setDownloading(file.id);
    setError("");
    try {
      const result = await fetchTicketAttachment(teamId, ticketId, file.id, controller.signal, source);
      if (controller.signal.aborted || !current()) return;
      if (!result.ok) {
        if (result.status === 401) {
          window.location.replace("/login");
        } else if (onUnavailable && (result.status === 404 || result.status === 403)) {
          onUnavailable();
        } else if (result.status === 404) {
          setError("添付資料が見つかりません。詳細を開き直してください。");
        } else {
          setError("ダウンロードできませんでした。もう一度お試しください。");
        }
        return;
      }
      if (result.blob.size !== file.sizeBytes) throw new Error("ファイルサイズが一致しません。");

      // エラー時にJSONを保存しないよう、正常な応答を確認してから保存する。
      const link = document.createElement("a");
      link.href = URL.createObjectURL(result.blob);
      link.download = file.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      if (!controller.signal.aborted) {
        setError("ダウンロードできませんでした。もう一度お試しください。");
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setDownloading(null);
    }
  }

  return (
    <section aria-label="添付資料" className="border-t border-slate-200 pt-5 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-semibold">
          添付資料
          <span className="text-sm font-normal tabular-nums text-slate-500 dark:text-slate-400">
            {attachments.length}件
          </span>
        </h3>
        {canAdd && (
          <>
            <input
              ref={picker} type="file" multiple hidden accept={ATTACHMENT_ACCEPT}
              onChange={(event) => {
                selectFiles(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              disabled={busy || pending !== null || remaining === 0}
              onClick={() => picker.current?.click()}
              className="rounded-lg border border-sky-700 px-3 py-2 text-sm font-semibold text-sky-800 enabled:hover:bg-sky-50 disabled:opacity-50 dark:border-sky-400 dark:text-sky-300 dark:enabled:hover:bg-sky-950"
            >
              <span aria-hidden="true">＋ </span>添付を追加
            </button>
          </>
        )}
      </div>
      {canAdd && (
        <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
          {remaining === 0 ? `上限の${MAX_ATTACHMENTS}件に達しました。`
            : `${ATTACHMENT_LABELS} ／ 1件${MAX_ATTACHMENT_MB}MBまで ／ あと${remaining}件`}
        </p>
      )}
      {selection?.type === "unavailable" && <p role="status">この資料は削除できなくなりました。</p>}
      {pending && (
        <div
          className="mt-3 rounded-lg border border-slate-300 p-3 text-sm dark:border-slate-600"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              cancelChange();
            }
          }}
        >
          {pending.type === "add" ? (
            <>
              <p className="font-semibold">追加するファイル</p>
              <ul className="mt-1 space-y-1">
                {pending.files.map((file, index) => (
                  <li key={index} className="wrap-anywhere">{file.name}（{formatSize(file.size)}）</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="wrap-anywhere">
              「{target && attachmentLabel(attachments, target)}」を削除しますか？
            </p>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button" disabled={busy}
              ref={cancelButton} onClick={cancelChange}
              className="rounded-md border px-3 py-2 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="button" disabled={busy} onClick={confirmChange}
              className={`rounded-md px-3 py-2 font-semibold text-white disabled:opacity-50 ${pending.type === "add" ? "bg-sky-800" : "bg-red-700"}`}
            >
              {saving ? "保存中…" : pending.type === "add" ? "追加する" : "削除する"}
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p
          role={notice.error ? "alert" : "status"}
          className={`mt-3 rounded-md p-3 text-sm ${notice.error
            ? "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
            : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"}`}
        >
          {notice.text}
        </p>
      )}
      {attachments.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">添付資料はありません。</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-700">
          {attachments.map((file) => (
            <li key={file.id} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium wrap-anywhere">{attachmentLabel(attachments, file)}</p>
                <p className="mt-1 flex flex-wrap gap-x-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
                  <span title={`${file.sizeBytes.toLocaleString("ja-JP")} バイト`}>{formatSize(file.sizeBytes)}</span>
                  <span><span className="sr-only">添付者：</span>{file.uploaderName ?? "氏名未取得"}</span>
                  <TicketTime value={file.uploadedAt} />
                </p>
              </div>
              <button
                type="button"
                aria-label={`${attachmentLabel(attachments, file)}をダウンロード`}
                title="ダウンロード"
                disabled={busy || pending !== null}
                onClick={() => download(file)}
                className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-slate-200 text-sky-700 hover:bg-sky-50 disabled:cursor-wait disabled:opacity-60 dark:border-slate-600 dark:text-sky-300 dark:hover:bg-slate-800"
              >
                {downloading === file.id ? (
                  <span role="status">…<span className="sr-only">取得中</span></span>
                ) : (
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
                  </svg>
                )}
              </button>
              {file.canDelete && onChange && (
                <button
                  type="button"
                  aria-label={`${attachmentLabel(attachments, file)}を削除`}
                  disabled={busy || pending !== null}
                  onClick={() => {
                    setError("");
                    clearNotice();
                    setPending({ type: "delete", attachmentId: file.id });
                    heading.current?.scrollIntoView({ block: "nearest" });
                  }}
                  className="h-10 shrink-0 rounded-lg px-2 text-sm font-medium text-red-700 enabled:hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:enabled:hover:bg-red-950"
                >
                  削除
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}
