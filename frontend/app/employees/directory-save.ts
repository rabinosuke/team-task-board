import { grantMessages } from "./grant-result";

export const directoryMessages = {
  ...grantMessages,
  inviting: "招待メールを送信中です。",
  invited: "招待メールを送信しました。",
  inviteChanged: "社員情報または招待状況が変わったため、送信しませんでした。",
  inviteUnknown: "送信結果を確認できません。再送する前に招待状況を確認してください。",
  registering: "社員を登録中です。",
  registered: "社員の登録は完了しています。",
  replayed: "前回の社員登録は完了しています。",
  duplicate: "この社員IDはすでに登録されています。",
  invalid: "登録内容を確認してください。入力を修正すると再度登録できます。",
  reused: "別の登録に使われた操作です。一覧を確認してください。",
  uncertain: "登録結果を確認できません。登録済みの可能性があります。",
};

export type DirectoryStage = keyof typeof directoryMessages;
export type AccessDenied = "forbidden" | "login";
export function isSaving(stage?: DirectoryStage) {
  return stage === "inviting" || stage === "saving" || stage === "registering";
}
