import { NextResponse } from "next/server";

export function attachmentResponse(file: { fileName: string; bytes: Buffer<ArrayBuffer> }) {
  // 日本語のファイル名を保ち、ブラウザ内で実行せずダウンロードさせる。
  const name = encodeURIComponent(file.fileName).replace(/['()*]/g, (char) =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return new NextResponse(file.bytes, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${name}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
