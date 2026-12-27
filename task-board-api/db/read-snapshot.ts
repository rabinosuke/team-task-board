// 複数の検索から一つの応答を組み立てるとき、途中の更新を混ぜない。
export const readSnapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
