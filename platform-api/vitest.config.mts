import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // tsconfig.json の設定を使い、@/ で始まる import の場所を解決する。
    tsconfigPaths: true,
  },
  test: {
    // API側のテストをNode.js上で実行する。
    environment: "node",
  },
});