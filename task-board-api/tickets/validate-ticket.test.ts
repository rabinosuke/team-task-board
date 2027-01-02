import { expect, test } from "vitest";
import { checkTicketContent, MAX_CONTENT_BYTES } from "@team-task-board/board-contracts/tickets";
import { ATTACHMENT_ACCEPT, setAttachments, checkAttachments } from "@team-task-board/board-contracts/attachments";
import { validateTicket } from "./validate-ticket";

function validate(files: (File | string)[]) {
  const form = new FormData();
  form.set("title", "資料の確認");
  for (const file of files) form.append("attachments", file);
  return validateTicket(form, { mode: "direct", canAssign: false });
}

test("5件まで受け付け、画面とAPIで同じ拡張子を扱う", async () => {
  const files = [
    new File(["%PDF-1.7"], "資料.PDF"),
    new File([Buffer.from("89504e470d0a1a0a", "hex")], "図.png"),
    new File([Buffer.from("ffd8ff", "hex")], "写真.jpg"),
    new File([Buffer.from("ffd8ff", "hex")], "写真.JPEG"),
    new File(["メモ"], "メモ.txt"),
  ];
  expect(ATTACHMENT_ACCEPT).toBe(".pdf,.png,.jpg,.jpeg,.txt");
  expect(checkAttachments(files).ok).toBe(true);
  const result = await validate(files);
  if (!result.ok) throw new Error(result.message);
  expect(result.value.attachments.map(({ mediaType }) => mediaType)).toEqual([
    "application/pdf", "image/png", "image/jpeg", "image/jpeg", "text/plain",
  ]);

  const six = [...files, files[4]];
  expect(checkAttachments(six).ok).toBe(false);
  expect(await validate(six)).toMatchObject({ ok: false, status: 400 });
});

test("1ファイル10MBを境に画面とAPIの両方で判定する", async () => {
  const limit = new File([new Uint8Array(10_000_000).fill(65)], "上限.txt");
  const over = new File([limit, "a"], "超過.txt");
  expect(checkAttachments([limit]).ok).toBe(true);
  expect((await validate([limit])).ok).toBe(true);
  expect(checkAttachments([over]).ok).toBe(false);
  expect(await validate([over])).toMatchObject({ ok: false, status: 400 });
});

test("未対応の拡張子・不正なファイル名・ファイル以外を拒否する", async () => {
  for (const name of ["資料.csv", "資料.txt.zip", "a/b.txt"]) {
    const file = new File(["資料"], name);
    expect(checkAttachments([file]).ok).toBe(false);
    expect((await validate([file])).ok).toBe(false);
  }
  expect((await validate(["文字列"])).ok).toBe(false);
});

test("拡張子だけ合っていても内容が異なる添付はAPIで拒否する", async () => {
  for (const file of [
    new File(["本文"], "図.png"),
    new File(["本文"], "写真.jpg"),
    new File(["本文"], "資料.pdf"),
    new File([new Uint8Array([0xff])], "不正な文字.txt"),
    new File(["a\0b"], "バイナリ.txt"),
  ]) {
    expect(checkAttachments([file]).ok).toBe(true);
    expect(await validate([file])).toMatchObject({ ok: false, status: 400 });
  }
});

test("名前に引用符や%22があっても、3種類のアップロードで使う共通形式では区別できる", async () => {
  const form = new FormData();
  form.set("title", "ファイル名");
  const names = ['企画"初版".txt', "企画%22初版%22.txt", "資料100%.txt"];
  setAttachments(form, names.map(name => new File(["本文"], name)));
  const restored = await new Request("http://localhost/", { method: "POST", body: form }).formData();
  const result = await validateTicket(restored, { mode: "direct", canAssign: false });
  if (!result.ok) throw new Error(result.message);
  expect(result.value.attachments.map(item => item.file.name)).toEqual(names);
  form.set("attachments", new File(["本文"], "folder%2Fname.txt"));
  expect((await validateTicket(form, { mode: "request", canAssign: false })).ok).toBe(false);
});

test("本文の上限はUTF-8バイトで測る。改行形式で合否を変えず、既存の長い本文は短縮可能", () => {
  const valid = { title: "あ", description: "a".repeat(MAX_CONTENT_BYTES - 6) + "\nb", dueDate: null };
  const over = { ...valid, description: valid.description + "!" };
  expect(checkTicketContent(valid).ok).toBe(true);
  expect(checkTicketContent({ ...valid, description: valid.description.replace("\n", "\r\n") }).ok).toBe(true);
  expect(checkTicketContent(over).ok).toBe(false);
  expect(checkTicketContent(over, { ...over, description: over.description + "!" }).ok).toBe(true);
});

test("新しいタイトルの改行は空白除去の前に拒否し、既存の改行入りタイトルはそのまま保持できる", async () => {
  const original = { title: "旧タイトル", description: null, dueDate: null };
  for (const newline of ["\r", "\n", "\r\n", "\u2028", "\u2029"]) {
    for (const title of [newline + "題", "前" + newline + "後", "題" + newline]) {
      const input = { ...original, title, description: "説明\n2行目" };
      expect(checkTicketContent(input, original).ok).toBe(false);
      expect(checkTicketContent(input, { ...original, title })).toEqual({ ok: true, value: input });
      const form = new FormData();
      form.set("title", title);
      for (const mode of ["request", "direct"] as const) {
        expect(await validateTicket(form, { mode, canAssign: false })).toMatchObject({ ok: false, status: 400 });
      }
    }
  }
});
