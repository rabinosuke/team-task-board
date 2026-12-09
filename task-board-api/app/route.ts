import { NextResponse } from "next/server";

// ボードAPIがリクエストを受け取れたことをJSONで返す。
export function GET() {
  return NextResponse.json({ service: "task-board-api" });
}