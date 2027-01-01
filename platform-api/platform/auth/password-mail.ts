import nodemailer from "nodemailer";
import { inviteHours } from "@team-task-board/contracts/invitations";
import { resetMinutes, resetReceipt } from "@team-task-board/contracts/password";

type Recipient = { companyCode: string; employeeCode: string; email: string };

// リンクはリクエストヘッダーから組み立てない。開発時の宛先はDocker内のMailpit。
async function sendPasswordMail(email: string, fragment: string, subject: string, text: (link: string) => string) {
  const { SMTP_HOST: host, SMTP_PORT, SMTP_USER: user, SMTP_PASSWORD: pass,
    INVITATION_ORIGIN: origin, INVITATION_FROM: from } = process.env;
  const port = Number(SMTP_PORT);
  if (!origin || !host || !from || !Number.isInteger(port) || port < 1 || port > 65535 ||
      Boolean(user) !== Boolean(pass)) throw new Error("メールの設定が不足しています。");
  const url = new URL("/set-password", origin);
  const local = host === "mailpit" && url.hostname === "localhost";
  if (!local && url.protocol !== "https:") throw new Error("設定画面のURLを確認してください。");
  url.hash = fragment;
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: !local && port !== 465,
    auth: user && pass ? { user, pass } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const info = await transport.sendMail({
      from, to: { name: "", address: email }, subject, text: text(url.href),
    });
    if (info.accepted.length !== 1) throw new Error("メールを受け付けられませんでした。");
  } finally {
    transport.close();
  }
}

export function sendInvitationMail(recipient: Recipient, token: string) {
  return sendPasswordMail(recipient.email, "invite=" + token, "Team Task Board への招待", link => [
    "Team Task Board に招待されました。", "",
    "会社ID　" + recipient.companyCode,
    "社員ID　" + recipient.employeeCode, "",
    "以下のリンクから初回パスワードを設定してください。",
    link, "",
    "このリンクは発行から" + inviteHours + "時間以内に1回だけ使用できます。",
    "期限が切れた場合は会社管理者に再発行を依頼してください。",
    "心当たりがない場合は、このメールを破棄してください。",
  ].join("\n"));
}

export function sendPasswordResetMail(email: string, token: string, operationId: string) {
  return sendPasswordMail(email, "reset=" + token, "Team Task Board パスワード再設定", link => [
    "パスワードの再設定を受け付けました。", "",
    "受付番号　" + resetReceipt(operationId),
    "申込み画面の受付番号と一致することを確認してください。", "",
    "以下のリンクから新しいパスワードを設定してください。",
    link, "",
    "このリンクは発行から" + resetMinutes + "分以内に1回だけ使用できます。",
    "再発行した場合は、その申込みの受付番号と一致するメールをお使いください。",
    "心当たりがない場合は、このメールを破棄してください。",
  ].join("\n"));
}
