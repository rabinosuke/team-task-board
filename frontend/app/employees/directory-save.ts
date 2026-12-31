import { grantMessages } from "./grant-result";

export const directoryMessages = {
  ...grantMessages,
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
  return stage === "saving" || stage === "registering";
}
