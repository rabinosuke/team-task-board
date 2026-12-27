import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

// 実DBに書き込むので、テスト用Composeのローカルポートと使い捨ての会社に限定する。
const { chromium } = createRequire(import.meta.url)("playwright");
const { BROWSER_TEST_CODE: company, BROWSER_TEST_PASSWORD: password } = process.env;
assert.ok(company?.startsWith("test-") && password);
const base = "http://localhost:3407";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const panel = page => page.locator("dialog[open]");
const sample = { name: "old.txt", mimeType: "text/plain", buffer: Buffer.from("test") };

async function login(browser, code, errors) {
  const context = await browser.newContext({ viewport: { width: code === "one" ? 390 : 1280, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.locator('[name="companyId"]').fill(company);
  await page.locator('[name="employeeId"]').fill(code);
  await page.locator('[name="password"]').fill(password);
  await button(page, "ログイン").click();
  await page.getByRole("link", { name: /画面回帰テスト/ }).click();
  await button(page, "担当者別").waitFor();
  return page;
}

async function checkCancel(page, direct) {
  const open = button(page, direct ? "＋ 新規起票" : "＋ 新規起票（承認が必要）");
  const dialog = panel(page);
  const field = name => dialog.locator('[name="' + name + '"]');
  for (const close of ["キャンセル", "起票パネルを閉じる", "Escape"]) {
    await open.click();
    await field("title").fill("破棄するタイトル");
    await field("description").fill("破棄する説明");
    await field("dueDate").fill("2027-01-30");
    await field("attachments").setInputFiles(sample);
    if (direct) await field("assigneeEmployeeId").selectOption({ index: 1 });
    if (close === "Escape") await page.keyboard.press("Escape");
    else await button(dialog, close).click();
    await open.click();
    for (const name of ["title", "description", "dueDate", "attachments", ...(direct ? ["assigneeEmployeeId"] : [])]) {
      assert.equal(await field(name).inputValue(), "", close + " 後の " + name);
    }
    await button(dialog, "キャンセル").click();
  }
}

// DBに保存した最初の応答だけを落とす。実際の通信と再送時のキーを確認する。
async function dropFirstResponse(page, pattern, expectedStatus) {
  const sent = [];
  await page.route(pattern, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    sent.push({ key: route.request().headers()["idempotency-key"], status: response.status() });
    if (sent.length === 1) return route.abort("failed");
    return route.fulfill({ response });
  });
  return () => {
    assert.equal(sent.length, 2);
    assert.ok(sent[0].key);
    assert.equal(sent[0].status, expectedStatus);
    assert.deepEqual(sent[1], sent[0]);
  };
}

async function checkNames(select) {
  await select.waitFor();
  const labels = await select.locator("option").allTextContents();
  const shared = labels.filter(label => label.startsWith("同じ名前"));
  assert.equal(shared.length, 2);
  assert.notEqual(shared[0], shared[1]);
}

test("起票・添付の再送、完了後の再開とアーカイブ、申請の承認", { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const errors = [];
  try {
    const page = await login(browser, "leader", errors);
    const member = await login(browser, "one", errors);
    await checkCancel(page, true);
    await checkCancel(member, false);

    const dialog = panel(page);
    const verifyCreate = await dropFirstResponse(page, "**/api/teams/*/tickets", 201);
    await button(page, "＋ 新規起票").click();
    await checkNames(dialog.locator("select"));
    await dialog.locator("[name=title]").fill("再送確認");
    await button(dialog, "起票").click();
    await dialog.getByText(/送信結果が不明/).waitFor();
    assert.equal(await dialog.locator("[name=title]").inputValue(), "再送確認");
    await button(dialog, "起票").click();
    await page.getByText(/受付済みの起票です/).waitFor();
    await button(page, "再送確認").click();
    verifyCreate();
    await dialog.getByText("添付資料はありません。").waitFor();
    await checkNames(dialog.getByLabel("割り振り先"));
    await dialog.getByText("未割当", { exact: true }).waitFor();

    const verifyAdd = await dropFirstResponse(page, "**/tickets/*/attachments", 200);
    await dialog.locator('input[type="file"]').setInputFiles(sample);
    await button(dialog, "追加する").click();
    await dialog.getByText(/追加結果が不明/).waitFor();
    await button(dialog, "追加する").click();
    await dialog.getByText(/受付済みの操作です/).waitFor();
    verifyAdd();
    assert.equal(await button(dialog, "old.txtをダウンロード").count(), 1);

    // 保存が完了して詳細が取得できなかった応答では、更新を再送せずGETだけ行う。
    let changes = 0;
    await page.route("**/tickets/*/status", async route => {
      const response = await route.fetch();
      changes++;
      if (changes === 1 && response.ok()) return route.fulfill({ status: 204 });
      return route.fulfill({ response });
    });
    await button(dialog, "作業中").click();
    await dialog.getByText(/保存しました。最新の詳細/).waitFor();
    assert.equal(await button(dialog, "作業中").getAttribute("aria-pressed"), "true");
    assert.equal(changes, 1);
    await button(dialog, "完了").click();
    await dialog.getByText(/ステータスを「完了」に変更しました/).waitFor();
    await button(dialog, "閉じる").click();
    await page.getByRole("link", { name: /完了済みをすべて見る/ }).click();
    await page.getByRole("heading", { name: "完了済みチケット一覧" }).waitFor();
    await button(page.locator("main:visible"), "再送確認").click();
    await button(dialog, "未着手").click();
    await dialog.getByText(/ボードで確認できます/).waitFor();
    await button(dialog, "アーカイブする").click();
    await dialog.getByText(/アーカイブ一覧で確認できます/).waitFor();
    assert.equal(await dialog.getByText(/ボードで確認できます/).count(), 0);
    await button(dialog, "アーカイブを解除する").click();
    await dialog.getByText(/ボードで確認できます/).waitFor();

    await button(member, "＋ 新規起票（承認が必要）").click();
    await panel(member).locator("[name=title]").fill("申請確認");
    await button(panel(member), "起票を申請する").click();
    await member.getByText(/起票を申請しました/).waitFor();
    await page.goto(member.url().replace(/board$/, "requests"), { waitUntil: "networkidle" });
    await button(page, "申請確認").click();
    await checkNames(dialog.locator("select"));
    await button(dialog, "承認する").click();
    await dialog.getByText(/承認しました。ボード/).waitFor();
    await page.goto(member.url(), { waitUntil: "networkidle" });
    await button(page, "申請確認").waitFor();
    assert.equal(await button(page, "再送確認").count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

// 同じ検証用チームに、シナリオごとに異なるタイトルでチケットを用意する。
function scenario(name, run) {
  test(name, { timeout: 90000 }, async () => {
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    const errors = [];
    try {
      const page = await login(browser, "leader", errors);
      const board = page.url();
      const root = base + "/api" + new URL(board).pathname.replace(/\/board$/, "");
      const api = page.request;
      async function get(path) {
        const r = await api.get(root + path);
        assert.equal(r.status(), 200);
        return r.json();
      }
      async function create(title, options = {}) {
        const r = await api.post(root + "/tickets", {
          headers: { "Idempotency-Key": crypto.randomUUID() },
          multipart: { title, expectedMode: "direct", ...options },
        });
        assert.equal(r.status(), 201);
        return (await r.json()).ticket.id;
      }
      async function open(title) {
        await page.goto(board, { waitUntil: "networkidle" });
        await button(page, title).click();
        await button(panel(page), "編集").waitFor();
      }
      await run({
        page, board, api, root, create, get, open, dialog: panel(page),
        member: () => login(browser, "one", errors),
        detail: async id => (await get("/tickets/" + id)).ticket,
      });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}

scenario("画面離脱で入力を破棄し、別のチケットに遅れた応答を適用しない", async ({ page, dialog, create, detail }) => {
  const first = await create("遅延A");
  const second = await create("遅延B");
  const reopen = async () => {
    await page.goBack();
    await page.getByRole("link", { name: /画面回帰テスト/ }).click();
    await button(page, "遅延B").waitFor();
  };
  await button(page, "＋ 新規起票").click();
  await dialog.locator("[name=title]").fill("破棄する");
  await dialog.locator("[name=attachments]").setInputFiles(sample);
  await reopen();
  await button(page, "＋ 新規起票").click();
  assert.equal(await dialog.locator("[name=title]").inputValue(), "");
  assert.equal(await dialog.locator("[name=attachments]").inputValue(), "");
  await button(dialog, "キャンセル").click();

  const saved = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  await page.route("**/tickets/" + first + "/status", async route => {
    const response = await route.fetch();
    saved.resolve(response.status());
    await release.promise;
    await route.fulfill({ response });
    delivered.resolve();
  });
  await button(page, "遅延A").click();
  await button(dialog, "作業中").click();
  assert.equal(await saved.promise, 200);
  await reopen();
  await button(page, "遅延B").click();
  await button(dialog, "完了").waitFor();
  release.resolve();
  await delivered.promise;
  await button(dialog, "完了").click();
  await dialog.getByText(/ステータスを「完了」/).waitFor();
  assert.equal((await detail(first)).workStatus, "in_progress");
  assert.equal((await detail(second)).workStatus, "done");
});

scenario("ドラッグ確定までカードを開かず、保存後の再読込失敗でも保存済みと伝える", async ({ page, create, dialog, detail }) => {
  const title = "移動中のカード";
  const id = await create(title);
  await page.reload({ waitUntil: "networkidle" });
  const release = Promise.withResolvers();
  let changes = 0;
  await page.route("**/tickets/" + id + "/status", async route => {
    changes++;
    if (changes === 1) {
      await release.promise;
      return route.continue();
    }
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.fulfill({ status: 204 });
  });
  const card = button(page, title);
  const target = page.locator('section[aria-label="作業中"]');
  await card.dragTo(target);
  await page.getByText("ステータスを保存中…").waitFor();
  assert.equal(await card.isDisabled(), true);
  release.resolve();
  await button(target, title).click();
  await button(dialog, "完了").waitFor();
  assert.equal(await button(dialog, "作業中").getAttribute("aria-pressed"), "true");
  await page.route("**/tickets/" + id, route => route.fulfill({ status: 503 }), { times: 1 });
  await button(dialog, "完了").click();
  await button(dialog, "再試行").waitFor();
  await dialog.getByText("保存しました。", { exact: true }).waitFor();
  await button(dialog, "再試行").click();
  await button(dialog, "完了").waitFor();
  assert.equal(changes, 2);
  assert.equal((await detail(id)).workStatus, "done");
});

scenario("長い説明とアーカイブ競合時の入力復元、編集前の担当・添付選択を保持", async ({ create, open, detail, dialog, root, api }) => {
  const description = "作業記録を確認しました。".repeat(16000);
  const id = await create("長文", { description });
  await open("長文");
  const pick = dialog.getByLabel("割り振り先");
  await pick.selectOption({ index: 1 });
  const selected = await pick.inputValue();
  await dialog.locator('input[type="file"]').setInputFiles(sample);
  await button(dialog, "編集").click();
  await button(dialog, "キャンセル").click();
  assert.equal(await pick.inputValue(), selected);
  await button(dialog, "追加する").waitFor();
  await button(dialog, "キャンセル").click();
  await button(dialog, "編集").click();
  await dialog.locator("[name=title]").fill("長文の変更");
  await button(dialog, "保存する").click();
  await dialog.getByText("チケットを保存しました。").waitFor();
  assert.equal((await detail(id)).description, description);
  await button(dialog, "編集").click();
  await dialog.locator("[name=description]").fill("消さない下書き");
  await dialog.locator("[name=dueDate]").fill("2028-02-29");
  const other = await api.patch(root + "/tickets/" + id + "/archive", {
    data: { action: "archive", expectedArchivedAt: null },
  });
  assert.equal(other.status(), 200);
  await button(dialog, "保存する").click();
  await button(dialog, "アーカイブを解除する").click();
  await button(dialog, "編集").waitFor();
  await dialog.getByText("保存されなかった入力内容").click();
  await button(dialog, "入力を復元して編集").click();
  assert.equal(await dialog.locator("[name=description]").inputValue(), "消さない下書き");
  await button(dialog, "保存する").click();
  await dialog.getByText("チケットを保存しました。").waitFor();
  assert.equal((await detail(id)).dueDate, "2028-02-29");
});

scenario("応答喪失後のキャンセル・削除・同一操作の再送、同名ファイルの識別", async ({ page, create, open, dialog, api, root, detail }) => {
  const id = await create("添付の確認");
  await open("添付の確認");
  const area = dialog.locator('section[aria-label="添付資料"]');
  const select = files => area.locator('input[type=file]').setInputFiles(files);
  const add = () => button(area, "追加する").click();
  const endpoint = "/tickets/" + id + "/attachments";
  const remove = async file => assert.equal((await api.delete(root + endpoint + "/" + file.id)).status(), 200);

  await dropFirstResponse(page, "**" + endpoint, 200);
  await select(sample);
  await add();
  await area.getByText(/追加結果が不明/).waitFor();
  await button(area, "キャンセル").click();
  await button(area, "old.txtを削除").waitFor();
  assert.equal(await area.getByText(/再送できます/).count(), 0);
  assert.equal((await detail(id)).attachments.length, 1);
  await button(area, "old.txtを削除").click();
  await remove((await detail(id)).attachments[0]);
  await button(dialog, "作業中").click();
  await area.getByText("添付資料はありません。").waitFor();
  assert.equal(await button(area, "削除する").count(), 0);

  const verify = await dropFirstResponse(page, "**" + endpoint, 200);
  await select(sample);
  await add();
  await area.getByText(/追加結果が不明/).waitFor();
  await remove((await detail(id)).attachments[0]);
  await add();
  await area.getByText(/受付済みの操作です/).waitFor();
  verify();
  assert.equal(await area.getByText("添付資料を追加しました。").count(), 0);
  assert.equal((await detail(id)).attachments.length, 0);

  const names = ['企画"初版".txt', "企画%22初版%22.txt", "添付.txt", "添付.txt"];
  await select(names.map((name, index) => ({ ...sample, name, buffer: Buffer.from(String(index)) })));
  await add();
  await area.getByText("添付資料を追加しました。").waitFor();
  assert.deepEqual((await detail(id)).attachments.map(x => x.fileName).sort(), names.sort());
  assert.equal(await area.getByRole("button", { name: /同名の2件目.*を削除/ }).count(), 1);
});

scenario("担当変更後の絞り込みと、別のメンバーが引き受けたカードを同期する", async ({ page, dialog, member, board }) => {
  const other = await member();
  await button(page, "＋ 新規起票").click();
  await dialog.locator("[name=title]").fill("引受確認");
  await button(dialog, "起票").click();
  await button(page, "引受確認").click();
  await button(dialog, "自分が引き受ける").click();
  await dialog.getByText(/自分の担当になりました/).waitFor();
  await button(dialog, "閉じる").click();
  await button(page, "自分の担当").click();
  await button(page, "引受確認").waitFor();
  assert.equal(await page.getByText(/現在の絞り込みの対象外/).count(), 0);
  await button(page, "引受確認").click();
  await button(dialog, "未割当に戻す").click();
  await dialog.getByText(/^未割当に戻しました。現在の絞り込みの対象外/).waitFor();
  await button(dialog, "閉じる").click();
  await button(page, "未割当").click();
  await button(page, "引受確認").waitFor();

  await other.goto(board, { waitUntil: "networkidle" });
  await button(other, "引受確認").click();
  await button(panel(other), "自分が引き受ける").click();
  await panel(other).getByText(/自分の担当になりました/).waitFor();
  await button(page, "引受確認").click();
  await dialog.getByLabel("引き継ぎ先").waitFor();
  await button(dialog, "閉じる").click();
  await button(page, "引受確認").waitFor({ state: "detached" });
});

scenario("承認前の選択、同名の申請者、再送時の案内、タブとキーボードの復帰", async ({ page, dialog, member, board }) => {
  const person = await member();
  const form = panel(person);
  const replay = await dropFirstResponse(person, "**/api/teams/*/tickets", 201);
  await button(person, "＋ 新規起票（承認が必要）").click();
  await form.locator("[name=title]").fill("再送前に承認");
  await button(form, "起票を申請する").click();
  await form.getByText(/送信結果が不明/).waitFor();
  const go = () => page.getByRole("link", { name: "起票申請" }).click();
  await go();
  const open = button(page, "再送前に承認");
  await open.click();
  await button(dialog, "承認する").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await open.evaluate(el => document.activeElement === el));
  await open.click();
  await dialog.getByText(/^申請者\s+同じ名前［[0-9a-f]{8}］$/).waitFor();
  const select = dialog.locator("select");
  await select.selectOption({ index: 1 });
  const value = await select.inputValue();
  await button(dialog, "差し戻す").click();
  await button(dialog, "キャンセル").click();
  assert.equal(await select.inputValue(), value);
  await button(dialog, "承認する").click();
  await dialog.getByText(/承認しました。ボード/).waitFor();
  await page.locator('main:visible li button').filter({ hasText: "再送前に承認" }).waitFor({ state: "detached" });
  await button(dialog, "閉じる").click();
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1");
  await page.getByRole("button", { name: /申請履歴/ }).click();
  await page.getByRole("link", { name: /ボードに戻る/ }).click();
  await button(page, "再送前に承認").waitFor();
  await go();
  await page.getByRole("button", { name: /承認待ち/, pressed: true }).waitFor();

  await button(form, "起票を申請する").click();
  await person.getByText(/受付済みのため/).waitFor();
  replay();
  assert.equal(await person.getByText(/承認待ちです/).count(), 0);
  assert.equal(person.url(), board);
});

scenario("取り下げはダブルクリックで確定せず、再提出の競合時は入力と添付を復元できる", async ({ member, board, root, api, get }) => {
  const person = await member();
  const form = panel(person);
  const requests = board.replace(/board$/, "requests");
  const send = async title => {
    await person.goto(board, { waitUntil: "networkidle" });
    await button(person, "＋ 新規起票（承認が必要）").click();
    await form.locator("[name=title]").fill(title);
    await button(form, "起票を申請する").click();
    await person.getByText(/起票を申請しました/).waitFor();
    return (await get("/requests")).requests.find(row => row.title === title).id;
  };
  const withdraw = await send("取り下げ確認");
  await person.goto(requests, { waitUntil: "networkidle" });
  await button(person, "取り下げ確認").click();
  await button(form, "取り下げる").dblclick({ delay: 70 });
  assert.equal((await get("/requests/" + withdraw)).request.status, "pending");
  assert.ok(await button(form, "取り下げを確定").isDisabled());
  await form.getByRole("checkbox").check();
  await button(form, "取り下げを確定").click();
  await form.getByText(/取り下げました。/).waitFor();

  const path = "/requests/" + await send("再提出の競合");
  const current = async () => (await get(path)).request;
  const sendBack = async () => {
    const result = await api.patch(root + path, { data: {
      action: "return", version: (await current()).version, reason: "再確認",
    } });
    assert.equal(result.status(), 200);
  };
  await sendBack();
  await person.goto(requests, { waitUntil: "networkidle" });
  await button(person, "再提出の競合").click();
  await form.locator("[name=description]").fill("手元の下書き");
  await form.locator("[name=attachments]").setInputFiles(sample);
  const alternate = await person.request.post(root + path + "/resubmit", { multipart: {
    title: "再提出の競合", description: "別タブ", dueDate: "", version: (await current()).version,
  } });
  assert.equal(alternate.status(), 200);
  await sendBack();
  await button(form, "再提出する").click();
  await button(form, "入力と添付を復元").click();
  assert.equal(await form.locator("[name=description]").inputValue(), "手元の下書き");
  assert.equal(await form.locator("[name=attachments]").evaluate(el => el.files[0].name), sample.name);
  await button(form, "再提出する").click();
  await form.getByText(/再提出しました/).waitFor();
  assert.equal((await current()).description, "手元の下書き");
  assert.equal((await current()).attachments.length, 1);
});

scenario("脱退後の完了分は未割当で再開し、再提出できない申請を理由付きで却下する", async ({ page, board, dialog, get }) => {
  const title = "完了後の脱退";
  assert.equal(await button(page, title).count(), 0);
  await page.goto(board.replace(/board$/, "completed"), { waitUntil: "networkidle" });
  await button(page, title).click();
  await button(dialog, "作業中").click();
  await dialog.getByText(/チームを離れていたため未割当に戻しました/).waitFor();
  await page.goto(board, { waitUntil: "networkidle" });
  await button(page, "未割当").click();
  await button(page.locator('section[aria-label="作業中"]'), title).waitFor();

  const request = (await get("/requests")).requests.find(row => row.title === "差し戻し後の脱退");
  assert.equal(request.status, "returned");
  await page.goto(board.replace(/board$/, "requests"), { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /申請履歴/ }).click();
  await button(page, request.title).click();
  await dialog.locator("textarea[name=reason]").fill("要件終了");
  assert.equal(await button(dialog, "承認する").count(), 0);
  await button(dialog, "却下する").click();
  await dialog.getByText(/却下しました。/).waitFor();
  const updated = (await get("/requests/" + request.id)).request;
  assert.equal(updated.status, "rejected");
  assert.equal(updated.events.at(-1).reason, "要件終了");
});

scenario("本文の上限ちょうどで起票・編集ができ、1バイト超過ではDBを更新しない", async ({ create, root, api, detail }) => {
  const title = "バイト数確認";
  const description = "a".repeat(1_000_000 - Buffer.byteLength(title));
  const id = await create(title, { description });
  const expected = { title, description, dueDate: null };
  const changes = { ...expected, description: "b" + description.slice(1) };
  const edit = data => api.patch(root + "/tickets/" + id, { data });
  assert.equal((await edit({ expected, changes })).status(), 200);
  assert.equal((await edit({ expected: changes, changes: { ...expected, description: description + "x" } })).status(), 400);
  const ticket = await detail(id);
  assert.equal(ticket.description === changes.description, true);
  assert.equal(ticket.events.filter(event => event.eventType === "edited").length, 1);
});
