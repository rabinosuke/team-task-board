"use client";

import { notFound } from "next/navigation";
import { RequestError } from "@/app/request-error";

// チームが見つからないときは共通の404画面へ。一時的な取得失敗だけ再試行できる。
export default function TeamViewError({ reason }: { reason: "not-found" | null }) {
  if (reason === "not-found") notFound();
  return <RequestError />;
}
