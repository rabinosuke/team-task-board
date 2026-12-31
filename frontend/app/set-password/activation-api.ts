export async function activate(token: string, password: string, confirmation: string, signal: AbortSignal) {
  try {
    const response = await fetch("/api/auth/activate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password, confirmation }), cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
    if (response.status === 204) return "done";
    if (response.status === 400) return "rejected";
    if (response.status === 410) return "invalid";
  } catch {
    // 応答が届かなければ利用開始済みの場合もある。
  }
  return "uncertain";
}
