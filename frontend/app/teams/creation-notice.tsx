"use client";

import { useLayoutEffect, useState } from "react";
import { TeamName } from "./team-name";
import { describeCreationCheck, isCreationViewer, type CreationCheck, type labelTeams } from "./team-list";

// 同じタブで一覧へ移動する間だけ保持する。URL・ブラウザ保存領域に名前や操作IDを残さない。
const noticeLifetime = 60000;
type Transfer = { check: CreationCheck; expiresAt: number; timer: number };
let pending: Transfer | null = null;

export function prepareCreationNotice(check: CreationCheck) {
  discardCreationNotice();
  const timer = window.setTimeout(discardCreationNotice, noticeLifetime);
  pending = { check, expiresAt: Date.now() + noticeLifetime, timer };
}

export function discardCreationNotice() {
  if (!pending) return;
  window.clearTimeout(pending.timer);
  pending = null;
}

export function CreationNotice({ viewer, rows }: { viewer: string; rows: ReturnType<typeof labelTeams> }) {
  const [{ timer, check }] = useState(() => {
    const active = pending && Date.now() < pending.expiresAt ? pending.check : null;
    return { timer: pending?.timer, check: isCreationViewer(active, viewer) ? active : null };
  });
  useLayoutEffect(() => {
    if (pending?.timer === timer) discardCreationNotice();
  }, [timer]);
  const text = describeCreationCheck(check, viewer, rows);
  if (!text || !check) return null;
  return (
    <p role="status" className="mt-4 rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      「<TeamName name={check.name} />」の{text}
    </p>
  );
}
