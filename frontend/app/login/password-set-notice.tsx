"use client";

import { useEffect, useRef } from "react";

const key = "team-task-board-password-set";

// 確定後の同じタブに表示期限だけを渡す。入力値や設定リンクは保存しない。
export function showPasswordSetOnLogin() {
  try {
    sessionStorage.setItem(key, String(Date.now() + 60000));
  } catch {
    // ストレージが利用できない場合でもログイン画面への移動は妨げない。
  }
  window.location.replace("/login");
}

export default function PasswordSetNotice() {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = notice.current;
    if (!node) return;
    try {
      const expires = Number(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
      if (expires > Date.now()) node.hidden = false;
    } catch {
      return;
    }
    function hide() {
      if (notice.current) notice.current.hidden = true;
    }
    window.addEventListener("pagehide", hide);
    return () => window.removeEventListener("pagehide", hide);
  }, []);
  return (
    <p ref={notice} hidden role="status" className="mb-5 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
      パスワードを設定しました
    </p>
  );
}
