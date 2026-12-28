// 同じオリジンの他タブに再確認のきっかけだけを送る。本人情報はAPIで取得する。
const channelName = "team-task-board-login";

export function notifyLogin() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage("login");
  channel.close();
}

export function listenForLogin(check: () => void) {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = () => check();
  return () => channel.close();
}
