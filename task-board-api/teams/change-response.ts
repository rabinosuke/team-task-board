import { NextResponse } from "next/server";

// 保存が確定した後の読み取り失敗では、更新を再送させず、詳細の再取得だけを促す。
export async function changeResponse<T>(
  outcome: "read" | "saved" | "conflict", read: () => Promise<T | null>,
) {
  const saved = outcome === "saved";
  const status = outcome === "conflict" ? 409 : 200;
  try {
    const detail = await read();
    if (detail !== null) return NextResponse.json(detail, { status });
    if (!saved) return null;
  } catch (error) {
    if (!saved) throw error;
    console.error("保存後の詳細取得に失敗しました。");
  }
  return new NextResponse(null, { status: 204 });
}
