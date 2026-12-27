import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { TicketAttachment } from "@team-task-board/board-contracts/attachments";
import { fetchTicketAttachment } from "./ticket-api";

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short",
});

// 起票時の上限と同じく1MBを100万バイトで扱う。
function formatSize(bytes: number) {
  if (bytes < 1_000) return `${bytes} B`;
  const mb = bytes >= 1_000_000;
  const size = bytes / (mb ? 1_000_000 : 1_000);
  return `${Number(size.toFixed(2))} ${mb ? "MB" : "KB"}`;
}

type Props = {
  teamId: string;
  ticketId: string;
  attachments: TicketAttachment[];
};

export default function TicketAttachments({ teamId, ticketId, attachments }: Props) {
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState("");

  // パネルを閉じたあとに、取得中だった別のファイルを保存しない。
  useEffect(() => () => request.current?.abort(), []);

  async function download(file: TicketAttachment) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setDownloading(file.id);
    setError("");
    try {
      const result = await fetchTicketAttachment(teamId, ticketId, file.id, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.ok) {
        if (result.status === 401) {
          router.replace("/login");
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
    <section className="border-t border-slate-200 pt-5 dark:border-slate-700">
      <h3 className="flex items-center gap-2 font-semibold">
        添付資料
        <span className="text-sm font-normal tabular-nums text-slate-500 dark:text-slate-400">
          {attachments.length}件
        </span>
      </h3>
      {attachments.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">添付資料はありません。</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-700">
          {attachments.map((file) => (
            <li key={file.id} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium wrap-anywhere">{file.fileName}</p>
                <p className="mt-1 flex flex-wrap gap-x-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
                  <span title={`${file.sizeBytes.toLocaleString("ja-JP")} バイト`}>{formatSize(file.sizeBytes)}</span>
                  <span><span className="sr-only">添付者：</span>{file.uploaderName ?? "氏名未取得"}</span>
                  <time dateTime={file.uploadedAt}>{dateFormat.format(new Date(file.uploadedAt))}</time>
                </p>
              </div>
              <button
                type="button"
                aria-label={`${file.fileName}をダウンロード`}
                title="ダウンロード"
                disabled={downloading !== null}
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
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}
