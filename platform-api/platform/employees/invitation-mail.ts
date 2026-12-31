import nodemailer from "nodemailer";
import { inviteHours } from "@team-task-board/contracts/invitations";

type Recipient = { companyCode: string; employeeCode: string; email: string };

// リンクは管理者のリクエストヘッダーから組み立てない。開発時の宛先はDocker内のMailpit。
export async function sendInvitationMail(recipient: Recipient, token: string) {
  const { SMTP_HOST: host, SMTP_PORT, SMTP_USER: user, SMTP_PASSWORD: pass,
    INVITATION_ORIGIN: origin, INVITATION_FROM: from } = process.env;
  const port = Number(SMTP_PORT);
  if (!origin || !host || !from || !Number.isInteger(port) || port < 1 || port > 65535 ||
      Boolean(user) !== Boolean(pass)) throw new Error("招待メールの設定が不足しています。");
  const url = new URL("/set-password", origin);
  const local = host === "mailpit" && url.hostname === "localhost";
  if (!local && url.protocol !== "https:") throw new Error("招待先のURLを確認してください。");
  url.hash = "invite=" + token;
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: !local && port !== 465,
    auth: user && pass ? { user, pass } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const info = await transport.sendMail({
      from, to: { name: "", address: recipient.email },
      subject: "Team Task Board への招待",
      text: [
        "Team Task Board に招待されました。", "",
        "会社ID　" + recipient.companyCode,
        "社員ID　" + recipient.employeeCode, "",
        "以下のリンクから初回パスワードを設定してください。",
        url.href, "",
        "このリンクは発行から" + inviteHours + "時間以内に1回だけ使用できます。",
        "期限が切れた場合は会社管理者に再発行を依頼してください。",
        "心当たりがない場合は、このメールを破棄してください。",
      ].join("\n"),
    });
    if (info.accepted.length !== 1) throw new Error("メールを受け付けられませんでした。");
  } finally {
    transport.close();
  }
}
