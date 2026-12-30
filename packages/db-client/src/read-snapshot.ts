// 認証・資格判定と一覧を同じ時点で読み取る。
export const readSnapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
