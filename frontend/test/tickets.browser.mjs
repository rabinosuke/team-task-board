import { registerRecoveryTests } from "./ticket-recovery.mjs";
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
  await signIn(page, code);
  await page.getByRole("link", { name: /画面回帰テスト/ }).click();
  await button(page, "担当者別").waitFor();
  return page;
}

async function signIn(page, code) {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.locator('[name="companyId"]').fill(company);
  await page.locator('[name="employeeId"]').fill(code);
  await page.locator('[name="password"]').fill(password);
  await button(page, "ログイン").click();
  await page.getByRole("link", { name: /画面回帰テスト/ }).waitFor();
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
        member: (code = "one") => login(browser, code, errors),
        detail: async id => (await get("/tickets/" + id)).ticket,
      });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}

// 長い列では、移動先の中央へスクロールすると押下後に別のカードからドラッグが始まる。
// IDで対象を選び、移動元と同じ高さで隣の列に落とす。実際の更新先も確認する。
async function dragBoardCard(page, id, target) {
  const article = page.getByRole("article").filter({ has: page.locator(`[data-ticket-id="${id}"]`) });
  await article.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const from = await article.boundingBox();
  const to = await target.boundingBox();
  assert.ok(from && to);
  const y = from.y + from.height / 2;
  assert.ok(y >= to.y && y < to.y + to.height);
  const sent = page.waitForRequest(r => r.method() === "PATCH" && r.url().endsWith("/status"));
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x + to.width / 2, y, { steps: 12 });
  } finally {
    await page.mouse.up();
  }
  assert.ok((await sent).url().endsWith(`/tickets/${id}/status`), "ドラッグしたチケットと更新先が異なる");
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
  await dragBoardCard(page, id, target);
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

scenario("チーム設定で権限を指定・解除し、一般メンバーの申請履歴とボタンに反映する", async ({ page, member, board, root, get }) => {
  const other = await member();
  const link = p => p.getByRole("link", { name: "チーム設定" });
  assert.equal(await link(other).count(), 0);
  assert.equal((await other.request.get(root + "/settings")).status(), 403);
  await other.goto(board.replace(/board$/, "settings"), { waitUntil: "networkidle" });
  await other.getByText("チームリーダーのみ設定できます。").waitFor();
  await link(page).click();
  const approval = page.getByRole("combobox", { name: "起票申請の承認", exact: true });
  await approval.selectOption("all_members");
  await page.getByText(/差し戻し理由や修正前/).waitFor();
  await approval.selectOption("selected_members");
  const selected = page.getByLabel("操作を選択");
  const names = page.getByRole("checkbox", { name: /同じ名前［/ });
  assert.equal(await names.count(), 2);
  const label = await names.first().getAttribute("aria-label");
  await names.first().check();
  await page.getByLabel("メンバー検索").fill("該当なし");
  await page.getByText("該当するメンバーはいません。").waitFor();
  await selected.selectOption("assign");
  await selected.selectOption("approve");
  assert.ok(await names.first().isChecked());
  await button(page, "キャンセル").click();
  assert.ok(!await names.first().isChecked());
  assert.equal(await approval.inputValue(), "leaders");
  await page.setViewportSize({ width: 390, height: 844 });
  await approval.selectOption("selected_members");
  await names.first().check();
  await names.last().check();
  await page.getByText(/過去の申請履歴も閲覧できるようになる人/).waitFor();
  assert.ok((await page.getByText(/過去の申請履歴も閲覧できるようになる人/).innerText()).includes(label));
  await page.getByLabel("起票方法").selectOption("selected_direct");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const save = button(page, "変更を保存");
  await save.click();
  await page.getByText("チーム設定を保存しました。").waitFor();
  const updated = await get("/settings");
  assert.equal(updated.members.filter(m => m.permissions.includes("approve")).length, 2);
  assert.equal((await (await other.request.get(root + "/requests")).json()).canReview, true);
  await other.goto(board, { waitUntil: "networkidle" });
  assert.equal(await other.getByRole("button", { name: /新規起票/ }).count(), 0);
  await other.getByRole("link", { name: "起票申請" }).click();
  await other.getByRole("button", { name: /申請履歴/ }).waitFor();
  await approval.selectOption("leaders");
  await page.getByLabel("起票方法").selectOption("approval_required");
  await names.first().uncheck();
  await names.last().uncheck();
  await page.getByText(/他の人の申請履歴が見られなくなる人/).waitFor();
  await save.click();
  await page.getByText("チーム設定を保存しました。").waitFor();
  assert.equal((await (await other.request.get(root + "/requests")).json()).canReview, false);
  await other.goto(board, { waitUntil: "networkidle" });
  await button(other, "＋ 新規起票（承認が必要）").waitFor();
});

scenario("設定の競合は差分だけ復元し、応答喪失と保存後の取得失敗では再送しない", async ({ page, root, api, get }) => {
  await page.getByRole("link", { name: "チーム設定" }).click();
  const edit = page.getByRole("combobox", { name: "チケットの編集", exact: true });
  const archive = page.getByLabel("操作を選択");
  const save = button(page, "変更を保存");
  await edit.selectOption("all_members");
  const before = await get("/settings");
  const external = await api.patch(root + "/settings", { data: {
    version: before.version, expectedViewerEmployeeId: before.team.viewerEmployeeId, rules: { reassignScope: "all_members" }, permissions: [],
  } });
  assert.equal(external.status(), 200);
  await save.click();
  await button(page, "変更案を復元").click();
  assert.equal(await edit.inputValue(), "all_members");
  assert.equal(await page.getByRole("combobox", { name: "担当者の変更", exact: true }).inputValue(), "all_members");
  assert.equal((await get("/settings")).rules.editScope, "leaders");
  let patches = 0;
  let failedRead = false;
  await page.route("**/settings", async route => {
    if (route.request().method() === "GET") {
      if (patches === 2 && !failedRead) {
        failedRead = true;
        return route.fulfill({ status: 503 });
      }
      return route.continue();
    }
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    patches++;
    if (patches === 1) return route.abort("failed");
    return route.fulfill({ status: 204 });
  });
  await save.click();
  await button(page, "最新の設定を取得").click();
  await page.getByText("変更内容はすでに反映されています。").waitFor();
  assert.equal(patches, 1);
  await archive.selectOption("archive");
  await page.getByRole("checkbox", { name: /同じ名前［/ }).first().check();
  await save.click();
  await button(page, "最新の設定を取得").click();
  await page.getByText(/保存しました。設定の読み込みに失敗/).waitFor();
  await button(page, "最新の設定を取得").click();
  await page.getByText("保存済みの設定を読み込みました。").waitFor();
  assert.equal(patches, 2);
  assert.equal((await get("/settings")).version, before.version + 3);
});

async function cancelBack(page) {
  const prompted = page.waitForEvent("dialog", { timeout: 5000 });
  await page.evaluate(() => history.back());
  const dialog = await prompted;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.dismiss();
}

scenario("設定を破棄して戻った後は未保存の変更を残さず、別画面で保存した設定を表示する", async ({ page, root, api, get }) => {
  const settings = page.getByRole("link", { name: "チーム設定" });
  const edit = page.getByRole("combobox", { name: "チケットの編集", exact: true });
  const before = await get("/settings");
  await settings.click();
  await edit.selectOption(before.rules.editScope === "all_members" ? "leaders" : "all_members");
  page.once("dialog", prompt => prompt.accept());
  await page.getByRole("link", { name: "ボードに戻る" }).click();
  await settings.click();
  await edit.waitFor();
  assert.equal(await edit.inputValue(), before.rules.editScope);
  assert.ok(await button(page, "変更を保存").isDisabled());

  await edit.selectOption("selected_members");
  await cancelBack(page);
  assert.equal(await edit.inputValue(), "selected_members");
  page.once("dialog", prompt => prompt.accept());
  await page.goBack();
  await settings.waitFor();
  const other = await api.patch(root + "/settings", { data: {
    version: before.version, expectedViewerEmployeeId: before.team.viewerEmployeeId, rules: { editScope: "leaders" }, permissions: [],
  } });
  assert.equal(other.status(), 200);
  await settings.click();
  await edit.waitFor();
  assert.equal(await edit.inputValue(), "leaders");
  assert.ok(await button(page, "変更を保存").isDisabled());
});

scenario("一般メンバーに9種類をまとめて付与・解除し、ボードと詳細の操作を照合する", async ({ page, board, get, root, member, create }) => {
  const user = await member();
  const viewer = async path => {
    const response = await user.request.get(root + path);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const id = (await viewer("/board")).team.viewerEmployeeId;
  const leader = (await get("/board")).team.viewerEmployeeId;
  const assigned = await create("権限確認・担当済み", { assigneeEmployeeId: leader, attachments: sample });
  const free = await create("権限確認・空き");
  await page.getByRole("link", { name: "チーム設定" }).click();
  const getScope = name => page.getByRole("combobox", { name, exact: true });
  await getScope("起票方法").selectOption("approval_required");
  for (const name of ["起票申請の承認", "チケットの編集", "担当者の変更"]) {
    await getScope(name).selectOption("selected_members");
  }
  await page.getByRole("checkbox", { name: "未割当を自分で引き受ける" }).uncheck();
  const selection = getScope("操作を選択");
  const label = (await get("/settings")).members.find(m => m.employeeId === id).name;
  const codes = await selection.locator("option").evaluateAll(options => options.map(o => o.value));
  assert.equal(codes.length, 9);
  for (const granted of [true, false]) {
    for (const code of codes) {
      await selection.selectOption(code);
      await page.getByRole("checkbox", { name: label, exact: true }).setChecked(granted);
    }
    const saved = page.waitForResponse(r => r.url() === root + "/settings" && r.request().method() === "PATCH");
    await button(page, "変更を保存").click();
    assert.equal((await saved).status(), 200);
    await page.getByText("チーム設定を保存しました。").waitFor();
    const snapshot = await get("/settings");
    const persisted = snapshot.members.find(m => m.employeeId === id).permissions;
    assert.deepEqual(persisted.sort(), granted ? [...codes].sort() : []);
    assert.equal((await viewer("/requests")).canReview, granted);
    const detail = (await viewer("/tickets/" + assigned)).ticket;
    assert.equal(detail.canChangeStatus, granted);
    assert.equal(detail.canEdit, granted);
    assert.equal(detail.canArchive, granted);
    assert.equal(detail.assignment.canReassign, granted);
    assert.equal(detail.assignment.canUnassign, granted);
    assert.equal(detail.attachments[0].canDelete, granted);
    const unassigned = (await viewer("/tickets/" + free)).ticket;
    assert.equal(unassigned.assignment.canAssign, granted);
    assert.equal(unassigned.assignment.canClaim, false);
    await user.goto(board, { waitUntil: "networkidle" });
    await button(user, granted ? "＋ 新規起票" : "＋ 新規起票（承認が必要）").waitFor();
    await button(user, "権限確認・担当済み").click();
    const detailPanel = panel(user);
    await button(detailPanel, "old.txtをダウンロード").waitFor();
    for (const name of ["編集", "アーカイブする", "引き継ぐ", "未割当に戻す", "old.txtを削除", "完了"]) {
      assert.equal(await button(detailPanel, name).isVisible(), granted, name);
    }
    await button(detailPanel, "閉じる").click();
    await button(user, "権限確認・空き").click();
    await detailPanel.getByText("添付資料はありません。").waitFor();
    assert.equal(await button(detailPanel, "割り振る").isVisible(), granted);
    assert.equal(await button(detailPanel, "自分が引き受ける").count(), 0);
    await button(detailPanel, "閉じる").click();
  }
});

async function updateSettings({ api, root }, rules, permissions = []) {
  const current = await api.get(root + "/settings");
  assert.equal(current.status(), 200);
  const { team, version } = await current.json();
  const response = await api.patch(root + "/settings", { data: {
    version, expectedViewerEmployeeId: team.viewerEmployeeId, rules, permissions,
  } });
  assert.equal(response.status(), 200);
  return response.json();
}

scenario("承認権限を解除後、履歴で戻っても他人の申請を表示しない", async ctx => {
  const { member, root, get } = ctx;
  const reviewer = await member();
  const applicant = await member("two");
  const id = (await (await reviewer.request.get(root + "/board")).json()).team.viewerEmployeeId;
  const permission = { employeeId: id, code: "approve", granted: true };
  await updateSettings(ctx, { approvalScope: "selected_members", creationMode: "approval_required" }, [permission]);
  const title = "権限切り替え・申請一覧";
  const result = await applicant.request.post(root + "/tickets", {
    headers: { "Idempotency-Key": crypto.randomUUID() }, multipart: { title, expectedMode: "request" },
  });
  assert.equal(result.status(), 201);
  const request = (await result.json()).ticket;
  await reviewer.getByRole("link", { name: "起票申請" }).click();
  await button(reviewer, title).waitFor();
  await reviewer.getByRole("link", { name: "ボードに戻る" }).click();
  await button(reviewer, "担当者別").waitFor();
  await updateSettings(ctx, { creationMode: "selected_direct" }, [{ ...permission, granted: false }]);
  assert.ok((await get("/requests")).requests.some(row => row.id === request.id));
  assert.equal((await reviewer.request.get(root + "/requests/" + request.id)).status(), 404);
  await reviewer.goBack();
  await reviewer.getByRole("heading", { name: "起票申請" }).waitFor();
  await reviewer.getByRole("button", { name: /自分の申請/, pressed: true }).waitFor();
  assert.equal(await button(reviewer, title).isVisible(), false);
  assert.equal(await reviewer.getByRole("button", { name: /承認待ち|申請履歴/ }).count(), 0);
  await reviewer.goForward();
  await button(reviewer, "担当者別").waitFor();
  assert.equal(await reviewer.getByRole("button", { name: /新規起票/ }).count(), 0);
});

scenario("起票中の権限変更は入力を残し、キャンセル時に最新のボタンへ更新する", async ctx => {
  await updateSettings(ctx, { creationMode: "all_direct" });
  const user = await ctx.member();
  await button(user, "＋ 新規起票").click();
  const dialog = panel(user);
  await dialog.locator("[name=title]").fill("未保存の起票");
  await updateSettings(ctx, { creationMode: "selected_direct" });
  await button(dialog, "起票").click();
  await dialog.getByText("起票する権限がありません。").waitFor();
  assert.equal(await dialog.locator("[name=title]").inputValue(), "未保存の起票");
  await button(dialog, "キャンセル").click();
  await button(user, "＋ 新規起票").waitFor({ state: "hidden" });
  assert.equal((await (await user.request.get(ctx.root + "/board")).json()).team.ticketPermissions.mode, "forbidden");
});

scenario("同じ社員の再ログインでは起票内容と添付を保持し、別の社員には引き継がない", async ({ page, board, dialog }) => {
  const tab = await page.context().newPage();
  const open = button(page, "＋ 新規起票");
  await open.click();
  const field = name => dialog.locator('[name="' + name + '"]');
  await field("title").fill("再ログイン前の起票");
  await field("description").fill("保存前の説明");
  await field("attachments").setInputFiles(sample);

  async function recheck(code) {
    const release = Promise.withResolvers();
    const path = url => url.pathname === "/api" + new URL(board).pathname;
    await page.route(path, async route => {
      await release.promise;
      await route.continue();
    }, { times: 1 });
    const refresh = page.waitForRequest(r => path(new URL(r.url())) && r.method() === "GET");
    // 履歴用に残る非表示のチーム一覧を除き、表示中のボードの読み込みを待つ。
    const loading = page.getByRole("status").filter({ hasText: "最新の情報を読み込み中…" });
    try {
      await signIn(tab, code);
      await refresh;
      await loading.waitFor();
      assert.equal(await dialog.isVisible(), false);
    } finally {
      release.resolve();
    }
    await page.bringToFront();
    await loading.waitFor({ state: "hidden" });
    await page.getByText("チーム一覧に戻る", { exact: true }).waitFor();
  }

  await recheck("leader");
  assert.ok(await dialog.isVisible());
  assert.equal(await field("title").inputValue(), "再ログイン前の起票");
  assert.equal(await field("description").inputValue(), "保存前の説明");
  assert.deepEqual(await field("attachments").evaluate(el => Array.from(el.files, file => file.name)), [sample.name]);
  await recheck("second");
  assert.equal(await dialog.count(), 0);
  await open.click();
  assert.equal(await field("title").inputValue(), "");
  assert.equal(await field("description").inputValue(), "");
  assert.equal(await field("attachments").evaluate(el => el.files.length), 0);
  await button(dialog, "キャンセル").click();
});

scenario("設定の再取得で未編集なら表示と版を更新し、編集中は変更案を保つ", async ctx => {
  const { page, root, get, member } = ctx;
  const second = await member("second");
  const other = { root, api: second.request };
  await updateSettings(other, { editScope: "leaders", reassignScope: "leaders" });
  await page.getByRole("link", { name: "チーム設定" }).click();
  const edit = page.getByRole("combobox", { name: "チケットの編集", exact: true });
  const assign = page.getByRole("combobox", { name: "担当者の変更", exact: true });
  const save = button(page, "変更を保存");
  async function refocus() {
    const checked = page.waitForResponse(r => r.url() === root + "/settings" && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await checked).status(), 200);
    await edit.waitFor();
  }
  assert.equal(await edit.inputValue(), "leaders");
  const latest = await updateSettings(other, { editScope: "all_members" });
  await refocus();
  assert.equal(await edit.inputValue(), "all_members");
  assert.ok(await save.isDisabled());
  await assign.selectOption("selected_members");
  const saved = page.waitForResponse(r => r.url() === root + "/settings" && r.request().method() === "PATCH");
  await save.click();
  const response = await saved;
  assert.equal(response.request().postDataJSON().version, latest.version);
  assert.equal(response.status(), 200);
  await page.getByText("チーム設定を保存しました。").waitFor();

  await assign.selectOption("all_members");
  await updateSettings(other, { editScope: "leaders" });
  await refocus();
  assert.equal(await assign.inputValue(), "all_members");
  assert.ok(await save.isEnabled());
  await button(page, "キャンセル").click();
  assert.equal(await edit.inputValue(), "leaders");
  assert.equal(await assign.inputValue(), (await get("/settings")).rules.reassignScope);
  assert.ok(await save.isDisabled());
});

scenario("他タブで別のリーダー・一般メンバーに交代すると古い設定を破棄する", async ctx => {
  const { page, get, root } = ctx;
  const before = await updateSettings(ctx, { editScope: "leaders" });
  await page.getByRole("link", { name: "チーム設定" }).click();
  const edit = page.getByRole("combobox", { name: "チケットの編集", exact: true });
  await edit.selectOption("all_members");
  const tab = await page.context().newPage();
  async function switchLogin(code) {
    const checked = page.waitForResponse(r => r.url() === root + "/settings" && r.request().method() === "GET");
    await signIn(tab, code);
    await page.bringToFront();
    await checked;
  }
  await switchLogin("second");
  await page.getByRole("button", { name: "変更を保存", disabled: true }).waitFor();
  assert.equal(await edit.inputValue(), "leaders");
  assert.notEqual((await get("/settings")).team.viewerEmployeeId, before.team.viewerEmployeeId);
  assert.equal((await get("/settings")).version, before.version);
  await edit.selectOption("all_members");
  await switchLogin("one");
  await page.getByText("チームリーダーのみ設定できます。").waitFor();
  assert.equal(await edit.count(), 0);
  assert.equal((await page.request.get(root + "/settings")).status(), 403);
});

scenario("承認範囲の切替と、個別指定のエラー位置、保存中の離脱を確認する", async ctx => {
  const { page, get } = ctx;
  const person = (await get("/settings")).members.find(m => m.role === "member");
  await updateSettings(ctx, { approvalScope: "all_members" },
    [{ employeeId: person.employeeId, code: "approve", granted: true }]);
  await page.getByRole("link", { name: "チーム設定" }).click();
  const choose = page.getByLabel("操作を選択");
  await choose.selectOption("assign");
  await page.getByRole("combobox", { name: "起票申請の承認", exact: true }).selectOption("selected_members");
  const summary = page.getByRole("heading", { name: "変更内容" }).locator("..");
  assert.ok((await summary.innerText()).includes(person.name));
  const check = page.getByRole("checkbox", { name: person.name, exact: true });
  await check.check();
  const submitted = Promise.withResolvers(), release = Promise.withResolvers();
  let attempts = 0;
  await page.route("**/api/teams/*/settings", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 400, json: {
      issue: { field: "permissions", index: 0 }, message: "指定を確認してください。",
    } });
    submitted.resolve();
    await release.promise;
    return route.continue();
  });
  await button(page, "変更を保存").click();
  // Next.js の画面遷移通知も alert なので、設定フォーム内の入力エラーだけを読む。
  const alert = page.locator("form").getByRole("alert");
  await alert.waitFor();
  assert.equal(await alert.innerText(), "割り振り（" + person.name + "）　指定を確認してください。");
  assert.ok(await check.isChecked());
  await button(page, "変更を保存").click();
  await submitted.promise;
  try {
    assert.equal(await page.getByRole("link", { name: "ボードに戻る" }).count(), 0);
    await cancelBack(page);
    await button(page, "保存中…").waitFor();
    assert.equal(await button(page, "保存中…").isDisabled(), true);
  } finally {
    release.resolve();
  }
  await page.getByText("チーム設定を保存しました。").waitFor();
  assert.equal(attempts, 2);
  assert.equal((await get("/settings")).rules.approvalScope, "selected_members");
});

async function openMemberDirectory(page) {
  await page.getByRole("link", { name: "チーム設定", exact: true }).click();
  await page.getByRole("link", { name: "メンバー管理", exact: true }).click();
  await page.getByRole("heading", { name: "メンバー管理", exact: true }).waitFor();
}

scenario("メンバーの追加を取り消し、担当を引き継いでから除外・再加入して個別権限をリセットする", async ctx => {
  const { page, get, create, detail, dialog } = ctx;
  const initial = await get("/members");
  const target = initial.candidates.find(row => row.name === "追加確認");
  assert.ok(target && !target.returning);
  const leader = initial.team.viewerEmployeeId;
  await openMemberDirectory(page);
  const addTab = button(page, "メンバーを追加");
  const remove = button(page, "チームから外す");
  const row = page.getByRole("button", { name: /追加確認/ });
  const add = button(page, "チームに追加");
  await addTab.click();
  await page.getByRole("searchbox").fill("追加確認");
  await row.click();
  await add.click();
  await button(dialog, "キャンセル").click();
  assert.equal((await get("/members")).version, initial.version);
  await add.click();
  await button(dialog, "追加を確定").click();
  await page.getByText("追加確認さんを追加しました。").waitFor();
  const id = await create("引き継ぎ対象・メンバー管理", { assigneeEmployeeId: target.employeeId });
  await updateSettings(ctx, {}, [{ employeeId: target.employeeId, code: "edit", granted: true }]);
  await button(page, "一覧を更新").click();
  const task = page.getByRole("button", { name: /引き継ぎ対象・メンバー管理/ });
  await task.waitFor();
  assert.ok(await remove.isDisabled());
  await task.click();
  await dialog.getByLabel("引き継ぎ先").selectOption(leader);
  await button(dialog, "引き継ぐ").click();
  await dialog.getByText("自分の担当になりました。").waitFor();
  assert.equal((await detail(id)).assigneeEmployeeId, leader);
  await button(dialog, "閉じる").click();
  await page.getByText(/引き継ぎが必要なチケット\s*0件/).waitFor();
  assert.ok(await page.getByRole("heading", { name: "メンバー管理" }).evaluate(el => el === document.activeElement));
  await remove.click();
  await page.keyboard.press("Escape");
  await remove.click();
  await button(dialog, "除外を確定").click();
  await page.getByText("追加確認さんをチームから外しました。").waitFor();
  assert.ok(!(await get("/members")).members.some(m => m.employeeId === target.employeeId));
  await addTab.click();
  await row.click();
  await page.getByText(/以前の個別権限はリセット/).waitFor();
  await add.click();
  await button(dialog, "追加を確定").click();
  await page.getByText("追加確認さんを追加しました。").waitFor();
  const rejoined = (await get("/members")).members.find(m => m.employeeId === target.employeeId);
  assert.equal(rejoined.role, "member");
  assert.deepEqual(rejoined.permissions, []);
});

scenario("除外直前の新規担当を検出し、一般メンバーへのログイン交代で社員一覧を隠す", async ctx => {
  const { page, get, create, member, dialog, root } = ctx;
  const target = (await get("/members")).candidates.find(m => m.name === "除外競合確認");
  assert.ok(target);
  await changeRole(page, root, target.employeeId, "add");
  assert.ok(!(await get("/members")).handoffs.some(t => t.assigneeEmployeeId === target.employeeId));
  const ordinary = await member();
  await openMemberDirectory(page);
  await ordinary.goto(page.url(), { waitUntil: "networkidle" });
  await ordinary.getByText("チームリーダーのみ設定できます。").waitFor();
  assert.equal((await ordinary.request.get(root + "/members")).status(), 403);
  await page.getByRole("button", { name: /除外競合確認/ }).click();
  await button(page, "チームから外す").click();
  await create("確定直前に担当", { assigneeEmployeeId: target.employeeId });
  await button(dialog, "除外を確定").click();
  await page.getByText("担当チケットを引き継いでください。").waitFor();
  await page.getByRole("button", { name: /確定直前に担当/ }).waitFor();
  assert.ok(await button(page, "チームから外す").isDisabled());
  const tab = await page.context().newPage();
  await signIn(tab, "one");
  await page.bringToFront();
  await page.getByText("チームリーダーのみ設定できます。").waitFor();
  assert.equal(await page.getByRole("searchbox").count(), 0);
});

scenario("メンバー追加の応答が途切れても再送せず、最新一覧で結果を確認する", async ({ page, get, dialog }) => {
  const before = await get("/members");
  let patches = 0;
  await page.route("**/api/teams/*/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    patches++;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    return route.abort("failed");
  });
  await openMemberDirectory(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "メンバーを追加").click();
  await page.getByRole("button", { name: /元担当者/ }).click();
  await button(page, "チームに追加").click();
  await button(dialog, "追加を確定").click();
  await page.getByText(/保存結果を確認できません/).waitFor();
  await button(page, "在籍メンバー").click();
  await page.getByRole("button", { name: /元担当者/ }).waitFor();
  assert.equal(patches, 1);
  assert.equal((await get("/members")).version, before.version + 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});

scenario("スマホで担当中のメンバーの役割を往復し、個別権限と申請履歴の範囲を確認する", async ctx => {
  const { page, get, member, root, dialog, create, detail } = ctx;
  const person = await member();
  const employeeId = (await (await person.request.get(root + "/board")).json()).team.viewerEmployeeId;
  await updateSettings(ctx, { approvalScope: "leaders", editScope: "selected_members" },
    ["approve", "edit"].map(code => ({ employeeId, code, granted: true })));
  const ticket = await create("役割変更中の担当", { assigneeEmployeeId: employeeId });
  const before = await get("/members");
  const target = before.members.find(m => m.employeeId === employeeId);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMemberDirectory(page);
  await page.getByRole("button").filter({ hasText: target.name }).click();
  assert.ok(await button(page, "チームから外す").isDisabled());
  const promote = button(page, "リーダーに変更");
  await promote.click();
  await dialog.getByText(/過去の申請履歴も閲覧できるように/).waitFor();
  // 同名のどちらが先のテストで割り振りを付与された場合も、各指定を独立に確認する。
  await dialog.getByText(/起票申請の承認/).waitFor();
  await dialog.getByText(/チケットの編集/).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await get("/members")).version, before.version);
  await promote.click();
  const gate = Promise.withResolvers();
  let attempts = 0;
  await page.route("**/api/teams/*/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    attempts++;
    await gate.promise;
    return route.continue();
  });
  await button(dialog, "変更を確定").click();
  try {
    await button(dialog, "保存中…").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await button(dialog, "キャンセル").isDisabled());
    await cancelBack(page);
    assert.ok(await button(dialog, "保存中…").isDisabled());
  } finally {
    gate.resolve();
  }
  const demote = button(page, "メンバーに変更");
  await demote.waitFor();
  assert.equal((await person.request.get(root + "/settings")).status(), 200);
  const after = await get("/members");
  assert.equal(after.version, before.version + 1);
  assert.deepEqual(after.members.find(m => m.employeeId === employeeId), { ...target, role: "leader" });
  await demote.click();
  await dialog.getByText(/申請履歴を閲覧できなく/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await button(dialog, "変更を確定").click();
  await promote.waitFor();
  assert.equal((await person.request.get(root + "/settings")).status(), 403);
  assert.equal((await detail(ticket)).assigneeEmployeeId, employeeId);
  assert.equal(attempts, 2);
  assert.deepEqual(await get("/members"), { ...before, version: before.version + 2 });
});

scenario("別のリーダーとの競合・役割変更の応答喪失で上書きや自動再送をしない", async ctx => {
  const { page, member, root, get, dialog } = ctx;
  const second = await member("second");
  const before = await get("/members");
  const target = before.members.find(m => m.name === "副責任者");
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /副責任者/ }).click();
  const demote = button(page, "メンバーに変更");
  await demote.click();
  const saved = await updateSettings({ api: second.request, root }, { selfAssignEnabled: !before.rules.selfAssignEnabled });
  await button(dialog, "変更を確定").click();
  await page.getByText(/所属または設定が変わりました/).waitFor();
  assert.equal((await get("/members")).version, saved.version);
  let sent = 0;
  await page.route("**/api/teams/*/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    sent++;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    if (sent === 1) return route.abort("failed");
    return route.fulfill({ status: 204 });
  });
  await demote.click();
  await button(dialog, "変更を確定").click();
  await page.getByText(/保存結果を確認できません/).waitFor();
  await button(page, "リーダーに変更").click();
  await button(dialog, "変更を確定").click();
  await demote.waitFor();
  const latest = await get("/members");
  assert.equal(sent, 2);
  assert.equal(latest.version, saved.version + 2);
  assert.deepEqual(latest.members.find(m => m.employeeId === target.employeeId), target);
});

scenario("自分をメンバーに戻すとボードへ移り、履歴でも管理画面を開けず、最後の1人は保護される", async ctx => {
  const { page, member, root, board, dialog } = ctx;
  const successor = await member("second");
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /自分/ }).click();
  await button(page, "メンバーに変更").click();
  await dialog.getByText(/確定後、ボードに戻ります/).waitFor();
  await button(dialog, "変更を確定").click();
  await page.waitForURL(board);
  await button(page, "担当者別").waitFor();
  assert.equal(await page.getByRole("link", { name: "チーム設定" }).count(), 0);
  assert.equal((await page.request.get(root + "/members")).status(), 403);
  await page.goBack();
  await page.getByText("チームリーダーのみ設定できます。").waitFor();
  assert.equal(await page.getByRole("combobox").count(), 0);
  await openMemberDirectory(successor);
  await successor.getByRole("button", { name: /自分/ }).click();
  await successor.getByText(/先に別のメンバーをリーダーにしてください/).waitFor();
  assert.ok(await button(successor, "メンバーに変更").isDisabled());
  assert.ok(await button(successor, "チームから外す").isDisabled());
  await successor.getByRole("button", { name: /^責任者/ }).click();
  await button(successor, "リーダーに変更").click();
  await button(panel(successor), "変更を確定").click();
  await successor.getByText("責任者さんをリーダーに変更しました。", { exact: true }).waitFor();
  assert.equal((await page.request.get(root + "/members")).status(), 200);
});

async function changeRole(page, root, employeeId, action) {
  const path = root + "/members";
  const { version, team } = await (await page.request.get(path)).json();
  const response = await page.request.patch(path, {
    data: { version, expectedViewerEmployeeId: team.viewerEmployeeId, employeeId, action },
  });
  assert.equal(response.status(), 200);
}

scenario("引き継ぎ先が利用開始前なら追加だけでき、昇格できない", async ({ page, dialog, get }) => {
  await openMemberDirectory(page);
  await button(page, "メンバーを追加").click();
  await page.getByRole("button", { name: /利用開始待ちの社員/ }).click();
  await button(page, "チームに追加").click();
  await button(dialog, "追加を確定").click();
  const promote = button(page, "リーダーに変更");
  await promote.waitFor();
  assert.ok(await promote.isDisabled());
  await page.getByText(/利用開始後にリーダー/).waitFor();
  assert.equal((await get("/members")).members.find(m => m.name === "利用開始待ちの社員").role, "member");
});

scenario("引き継ぎ開始と確定のボタンは重ならず、連続クリックで保存されない", async ({ page, get, dialog }) => {
  const before = await get("/members");
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /副責任者/ }).click();
  const start = button(page, "メンバーに変更");
  for (const [width, height] of [[1280, 500], [768, 520], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await start.scrollIntoViewIfNeeded();
    const box = await start.boundingBox();
    await start.click();
    const confirm = await button(dialog, "変更を確定").boundingBox();
    // スクロール位置によって縦方向で重なっても、横方向では必ず離す。
    assert.ok(box.x + box.width <= confirm.x || confirm.x + confirm.width <= box.x);
    await button(dialog, "キャンセル").click();
    await start.dblclick();
    if (await dialog.isVisible()) await button(dialog, "キャンセル").click();
  }
  assert.equal((await get("/members")).version, before.version);
});

scenario("引き継ぎ確認中の権限再取得に失敗しても再試行できる", async ({ page, root, dialog }) => {
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /副責任者/ }).click();
  await button(page, "メンバーに変更").click();
  await dialog.waitFor();
  await page.route(root + "/members", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const retry = button(page, "再試行");
  await retry.waitFor();
  assert.equal(await page.locator('dialog[open][aria-labelledby="member-confirm"]').count(), 0);
  await retry.click();
  await button(dialog, "キャンセル").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await button(page, "メンバーに変更").evaluate(el => el === document.activeElement));
});

scenario("引き継ぎの保存応答待ちに一覧が先に更新されても選択操作を再開しない", async ({ page, get, root, dialog }) => {
  const before = await get("/members");
  const target = before.members.find(m => m.name === "副責任者");
  const gate = Promise.withResolvers();
  const saved = Promise.withResolvers();
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /副責任者/ }).click();
  await button(page, "メンバーに変更").click();
  await page.route(root + "/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    const response = await route.fetch();
    saved.resolve(response.status());
    await gate.promise;
    return route.fulfill({ response });
  });
  try {
    await button(dialog, "変更を確定").click();
    assert.equal(await saved.promise, 200);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: /副責任者.*メンバー/, includeHidden: true }).waitFor({ state: "attached" });
    assert.ok(await button(dialog, "保存中…").isVisible());
    assert.ok(await button(dialog, "キャンセル").isDisabled());
  } finally {
    gate.resolve();
    await dialog.waitFor({ state: "hidden" });
    await changeRole(page, root, target.employeeId, "promote");
  }
});

scenario("引き継ぎの成功表示は別のリーダーが役割を戻したら消える", async ({ page, root, get, dialog, member }) => {
  const second = await member("second");
  const target = (await get("/members")).members.find(m => m.role === "member" && m.isActivated);
  await openMemberDirectory(page);
  await page.getByRole("button").filter({ hasText: target.name }).click();
  await button(page, "リーダーに変更").click();
  await button(dialog, "変更を確定").click();
  const notice = page.getByText(/さんをリーダーに変更しました。/);
  await notice.waitFor();
  await changeRole(second, root, target.employeeId, "demote");
  await button(page, "一覧を更新").click();
  await button(page, "リーダーに変更").waitFor();
  assert.equal(await notice.count(), 0);
});

scenario("引き継ぎで自分の変更前に通信が切れたら、リーダーのまま保存結果を確認する", async ({ page, root, get, dialog }) => {
  const before = await get("/members");
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /自分/ }).click();
  await button(page, "メンバーに変更").click();
  let sent = 0;
  await page.route(root + "/members", route => {
    if (route.request().method() !== "PATCH") return route.continue();
    sent++;
    return route.abort("failed");
  });
  await button(dialog, "変更を確定").click();
  await page.getByText(/保存結果を確認できません/).waitFor();
  assert.equal(sent, 1);
  assert.deepEqual(await get("/members"), before);
});

scenario("引き継ぎで自分を変更した後に応答が途切れても再送せずボードへ戻る", async ({ page, root, board, dialog, get, member }) => {
  const second = await member("second");
  const viewer = (await get("/members")).team.viewerEmployeeId;
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /自分/ }).click();
  await button(page, "メンバーに変更").click();
  let sent = 0;
  await page.route(root + "/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    sent++;
    const response = await route.fetch();
    assert.equal(response.status(), 204);
    return route.abort("failed");
  });
  try {
    await button(dialog, "変更を確定").click();
    await page.waitForURL(board);
    await button(page, "担当者別").waitFor();
    assert.equal(sent, 1);
    assert.equal((await get("/board")).team.role, "member");
  } finally {
    await changeRole(second, root, viewer, "promote");
  }
});

scenario("引き継ぎの確認中に別のリーダーが変更すると見出しにフォーカスが戻る", async ({ page, root, dialog, member, get }) => {
  const second = await member("second");
  const target = (await get("/members")).members.find(m => m.role === "member" && m.isActivated);
  await openMemberDirectory(page);
  await page.getByRole("button").filter({ hasText: target.name }).click();
  await button(page, "リーダーに変更").click();
  await dialog.waitFor();
  await changeRole(second, root, target.employeeId, "promote");
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText(/一覧が変わりました/).waitFor();
    assert.equal(await dialog.count(), 0);
    assert.ok(await page.getByRole("heading", { name: "メンバー管理" }).evaluate(el => el === document.activeElement));
  } finally {
    await changeRole(second, root, target.employeeId, "demote");
  }
});

scenario("引き継ぎで旧データの未開始リーダーを総数と利用開始済みに分ける", async ({ page, root, get }) => {
  const before = await get("/members");
  const members = before.members.map(m => m.name === "副責任者" ? { ...m, isActivated: false } : m);
  await openMemberDirectory(page);
  await page.getByText(/リーダー 2人/, { exact: false }).waitFor();
  await page.route(root + "/members", route => route.fulfill({ json: { ...before, members } }), { times: 1 });
  await button(page, "一覧を更新").click();
  await page.getByRole("button", { name: /副責任者.*利用開始前/ }).waitFor();
  assert.match(await page.locator("header").innerText(), /リーダー 2人（利用開始済み1人）/);
  await page.getByRole("button", { name: /自分/ }).click();
  assert.ok(await button(page, "メンバーに変更").isDisabled());
  assert.ok(await button(page, "チームから外す").isDisabled());
});

for (const [code, role] of [["second", "別のリーダー"], ["one", "一般メンバー"]]) {
  scenario("引き継ぎで社員交代の再確認中に前の社員の204が届いても移動しない（" + role + "）", async ({ page, root, member, get, dialog }) => {
    const second = await member("second");
    const before = await get("/members");
    const viewer = before.team.viewerEmployeeId;
    await openMemberDirectory(page);
    const directory = page.url();
    await page.getByRole("button", { name: /自分/ }).click();
    await button(page, "メンバーに変更").click();
    const committed = Promise.withResolvers();
    const releaseSave = Promise.withResolvers();
    const checking = Promise.withResolvers();
    const releaseRead = Promise.withResolvers();
    await page.route(root + "/members", async route => {
      const response = await route.fetch();
      if (route.request().method() === "PATCH") {
        committed.resolve(response.status());
        await releaseSave.promise;
      } else {
        checking.resolve(response.status());
        await releaseRead.promise;
      }
      await route.fulfill({ response }).catch(() => {}); // 新しい確認で古いGETが中止されることがある。
    });
    try {
      await button(dialog, "変更を確定").click();
      assert.equal(await committed.promise, 204);
      const tab = await page.context().newPage();
      await signIn(tab, code);
      await page.bringToFront();
      assert.equal(await checking.promise, code === "second" ? 200 : 403);
      await page.getByText(/チーム設定の閲覧権限を確認中/).waitFor();
      const saved = page.waitForResponse(r => r.url() === root + "/members" && r.request().method() === "PATCH");
      releaseSave.resolve();
      await saved;
      // 先着した204を処理し終えてから新しい本人の確認を完了させる。
      await page.locator("a[aria-disabled=true]").waitFor({ state: "detached" });
      releaseRead.resolve();
      if (code === "second") await page.getByRole("button", { name: /副責任者.*自分/ }).waitFor();
      else await page.getByText("チームリーダーのみ設定できます。").waitFor();
      assert.equal(page.url(), directory);
      assert.equal(await dialog.count(), 0);
      assert.notEqual((await get("/board")).team.viewerEmployeeId, viewer);
    } finally {
      releaseSave.resolve();
      releaseRead.resolve();
      await changeRole(second, root, viewer, "promote");
    }
  });
}

for (const timing of ["応答喪失", "404が先着", "通常の204", "本人ID欠落後に再試行"]) {
  scenario("自己脱退の保存後は再送せずチーム一覧へ戻る（" + timing + "）", async ({ page, member, root, get }) => {
    const id = (await get("/members")).candidates.find(m => m.name === "脱退確認").employeeId;
    await changeRole(page, root, id, "add");
    await changeRole(page, root, id, "promote");
    const self = await member("leaver");
    const before = await get("/members");
    assert.ok(!before.handoffs.some(ticket => ticket.assigneeEmployeeId === id));
    await openMemberDirectory(self);
    await self.getByRole("button", { name: /自分/ }).click();
    await button(self, "チームから外す").click();
    const committed = Promise.withResolvers();
    const gate = Promise.withResolvers();
    let sent = 0;
    if (timing === "本人ID欠落後に再試行") {
      await self.route(base + "/api/teams", route => route.fulfill({
        json: { teams: [], permissions: { isCompanyAdmin: false, canCreateTeam: false } },
      }), { times: 1 });
    }
    await self.route(root + "/members", async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      sent++;
      const response = await route.fetch();
      committed.resolve(response.status());
      if (timing === "応答喪失") return route.abort("failed");
      if (timing === "404が先着") await gate.promise;
      await route.fulfill({ response }).catch(() => {}); // 脱退を先に確認して移動した場合は送信先が既に閉じている。
    });
    try {
      await button(panel(self), "除外を確定").click();
      assert.equal(await committed.promise, 204);
      if (timing === "404が先着") {
        const check = self.waitForResponse(r => r.url() === root + "/members" && r.request().method() === "GET");
        await self.evaluate(() => window.dispatchEvent(new Event("focus")));
        assert.equal((await check).status(), 404); // PATCHを保留したまま所属の確認だけで移動できる。
      }
      if (timing === "本人ID欠落後に再試行") {
        await button(self, "再試行").waitFor();
        assert.match(self.url(), /\/members$/);
        await button(self, "再試行").click();
      }
      await self.waitForURL(base + "/");
      await self.getByRole("heading", { name: "チーム一覧" }).waitFor();
      assert.equal(sent, 1);
      assert.equal((await get("/members")).version, before.version + 1);
      assert.equal((await self.request.get(root + "/members")).status(), 404);
      const current = await (await self.request.get(base + "/api/teams")).json();
      assert.equal(current.viewerEmployeeId, id);
      assert.deepEqual(current.teams, []);
    } finally {
      gate.resolve();
      if ((await get("/members")).members.some(m => m.employeeId === id)) {
        await changeRole(page, root, id, "remove");
      }
    }
  });
}

scenario("同じ版の再取得で分かった担当を遅い役割変更応答で消さない", async ({ page, get, root, dialog, create }) => {
  const target = (await get("/members")).members.find(m => m.name === "副責任者");
  const release = Promise.withResolvers();
  const saved = Promise.withResolvers();
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /副責任者/ }).click();
  await button(page, "メンバーに変更").click();
  await page.route(root + "/members", async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    const response = await route.fetch();
    saved.resolve(response);
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await button(dialog, "変更を確定").click();
    const response = await saved.promise;
    assert.equal(response.status(), 200);
    const title = "保存応答を待つ間に割り当て";
    const id = await create(title, { assigneeEmployeeId: target.employeeId });
    const latest = await get("/members");
    assert.equal(latest.version, (await response.json()).version);
    assert.ok(latest.handoffs.some(t => t.id === id));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const ticket = page.getByText(title, { exact: true });
    await ticket.waitFor({ state: "attached" });
    release.resolve();
    await button(page, "リーダーに変更").waitFor();
    assert.ok(await ticket.isVisible());
    assert.ok(await button(page, "チームから外す").isDisabled());
  } finally {
    release.resolve();
    if ((await get("/members")).members.find(m => m.employeeId === target.employeeId).role === "member") {
      await changeRole(page, root, target.employeeId, "promote");
    }
  }
});

scenario("自己降格後の403と所属確認の間に再昇格したら管理画面を読み直す", async ({ page, get, root, dialog, member }) => {
  const second = await member("second");
  const viewer = (await get("/members")).team.viewerEmployeeId;
  await openMemberDirectory(page);
  const directory = page.url();
  await page.getByRole("button", { name: /自分/ }).click();
  await button(page, "メンバーに変更").click();
  const statuses = [];
  let saves = 0;
  await page.route(root + "/members", async route => {
    const response = await route.fetch();
    if (route.request().method() === "GET") statuses.push(response.status());
    else saves++;
    await route.fulfill({ response });
  });
  await page.route(base + "/api/teams", async route => {
    await changeRole(second, root, viewer, "promote");
    await route.continue();
  }, { times: 1 });
  try {
    await button(dialog, "変更を確定").click();
    await dialog.waitFor({ state: "hidden" });
    await button(page, "一覧を更新").or(page.getByText(/チームリーダーのみ設定できます/)).waitFor();
    assert.deepEqual(statuses, [403, 200]);
    assert.equal(saves, 1);
    assert.equal(page.url(), directory);
    assert.ok(await button(page, "一覧を更新").isVisible());
  } finally {
    const current = await (await second.request.get(root + "/members")).json();
    if (current.members.find(m => m.employeeId === viewer).role === "member") {
      await changeRole(second, root, viewer, "promote");
    }
  }
});

scenario("引き継ぎ詳細は再試行と遅い一覧更新の後にもフォーカスを戻す", async ({ page, get, root, create, dialog }) => {
  const viewer = (await get("/members")).team.viewerEmployeeId;
  const title = "詳細を閉じたときの確認";
  await create(title, { assigneeEmployeeId: viewer });
  await openMemberDirectory(page);
  await page.getByRole("button", { name: /自分/ }).click();
  const opener = page.getByRole("button").filter({ hasText: title });
  await opener.click();
  await dialog.getByRole("heading", { name: title }).waitFor();
  await page.route(root + "/members", route => route.fulfill({ status: 503 }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(page, "再試行").click();
  await dialog.getByRole("heading", { name: title }).waitFor();
  const focusedInside = await dialog.evaluate(el => el.contains(document.activeElement));

  const release = Promise.withResolvers();
  await page.route(root + "/members", async route => {
    await release.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await button(dialog, "閉じる").click();
    await page.getByText(/チーム設定の閲覧権限を確認中/).waitFor();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  } finally {
    release.resolve();
  }
  await opener.waitFor();
  assert.ok(await opener.evaluate(el => el === document.activeElement));
  assert.ok(focusedInside);
});

scenario("役割変更後は開いたままのチケット詳細と申請詳細にも現在の権限を反映する", async ctx => {
  const { page, root, member, dialog, board, get, create, open, detail } = ctx;
  const second = await member("second");
  const applicant = await member("one");
  const viewer = (await get("/members")).team.viewerEmployeeId;
  const original = (await get("/settings")).rules;
  // 降格後も承認は可能。割り振りと編集、アーカイブはリーダーの間だけ許可する。
  await updateSettings(ctx, { approvalScope: "all_members", editScope: "leaders", creationMode: "approval_required" });
  const title = "権限の再表示テスト";
  const ticket = await create(title);
  const result = await applicant.request.post(root + "/tickets", {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    multipart: { title: "申請詳細の再表示", expectedMode: "request" },
  });
  assert.equal(result.status(), 201);
  const request = (await result.json()).ticket;
  await open(title);
  const requests = await page.context().newPage();
  requests.setDefaultTimeout(12000);
  await requests.goto(board.replace(/board$/, "requests"), { waitUntil: "networkidle" });
  await button(requests, "申請詳細の再表示").click();
  const approval = panel(requests);
  const select = approval.locator("select");
  await select.waitFor();
  const controls = async () => [
    await button(dialog, "編集").isVisible(),
    await button(dialog, "アーカイブする").isVisible(),
    await select.isVisible(),
  ];
  assert.deepEqual(await controls(), [true, true, true]);
  const tab = await page.context().newPage();
  try {
    for (const role of ["member", "leader"]) {
      const leader = role === "leader";
      await changeRole(second, root, viewer, leader ? "promote" : "demote");
      await signIn(tab, "leader");
      await page.bringToFront();
      for (const view of [page, requests]) {
        await view.getByText(leader ? "リーダー" : "メンバー", { exact: true }).first().waitFor();
      }
      await dialog.getByRole("heading", { name: title, exact: true }).waitFor();
      await button(approval, "承認する").waitFor();
      const now = await detail(ticket);
      const pending = (await get("/requests/" + request.id)).request;
      assert.equal(pending.canReview, true);
      assert.deepEqual([now.canEdit, now.canArchive, pending.assigneeOptions.length > 0], [leader, leader, leader]);
      assert.deepEqual(await controls(), [leader, leader, leader]);
    }
  } finally {
    if ((await get("/board")).team.role === "member") await changeRole(second, root, viewer, "promote");
    await updateSettings(ctx, original);
  }
});

for (const [source, label] of [["completed", "完了済み"], ["archived", "アーカイブ"]]) {
  scenario(label + "一覧で開いた詳細も役割変更後に更新する", async ({ page, board, root, api, member, dialog, get, create, detail }) => {
    const second = await member("second");
    const viewer = (await get("/members")).team.viewerEmployeeId;
    const title = label + "詳細の役割確認";
    const id = await create(title);
    const archived = source === "archived";
    const url = root + "/tickets/" + id;
    const result = archived
      ? await api.patch(url + "/archive", { data: { action: "archive", expectedArchivedAt: null } })
      : await api.patch(url + "/status", { data: { expectedWorkStatus: "todo", expectedAssigneeEmployeeId: null, workStatus: "done" } });
    assert.equal(result.status(), 200);
    await page.goto(board.replace(/board$/, source), { waitUntil: "networkidle" });
    await button(page, title).click();
    const action = button(dialog, archived ? "アーカイブを解除する" : "アーカイブする");
    await action.waitFor();
    try {
      await changeRole(second, root, viewer, "demote");
      const tab = await page.context().newPage();
      await signIn(tab, "leader");
      await page.bringToFront();
      await page.getByText("メンバー", { exact: true }).first().waitFor();
      await dialog.getByRole("heading", { name: title, exact: true }).waitFor();
      assert.equal((await detail(id)).canArchive, false);
      assert.equal(await action.count(), 0);
    } finally {
      await changeRole(second, root, viewer, "promote");
    }
  });
}

const grantApi = base + "/api/team-creation-grants";
const employeeApi = base + "/api/employees";
const employeeAction = (page, code) => page.getByRole("listitem")
  .filter({ has: page.getByText(code, { exact: true }) }).getByRole("button");

async function openEmployees(page) {
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "社員管理", exact: true }).click();
  await page.getByRole("searchbox").waitFor();
}

scenario("社員管理で同名の社員を選び、付与・解除を本人のチーム一覧で確認する", async ({ page, member, dialog }) => {
  const ordinary = await member("one");
  const showTeams = async expected => {
    await ordinary.goto(base + "/", { waitUntil: "networkidle" });
    assert.equal(await ordinary.getByRole("link", { name: "社員管理" }).count(), 0);
    assert.equal(await ordinary.getByRole("link", { name: "チームを作成", exact: true }).count(), expected ? 1 : 0);
    assert.equal((await (await ordinary.request.get(base + "/api/teams")).json()).permissions.canCreateTeam, expected);
  };
  await showTeams(false);
  await openEmployees(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole("searchbox").fill("同じ名前");
  assert.equal(await page.getByRole("listitem").count(), 2);
  const start = employeeAction(page, "one");
  await start.click();
  const confirm = button(dialog, "付与を確定");
  const a = await start.boundingBox(), b = await confirm.boundingBox();
  assert.ok(a.x >= b.x + b.width);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await start.evaluate(el => el === document.activeElement));
  await start.click();
  await button(dialog, "キャンセル").click();
  await showTeams(false);
  await start.click();
  await confirm.click();
  await page.getByText(/チーム作成権限を付与しました/).waitFor();
  await showTeams(true);
  await page.getByRole("button", { name: /^付与済み/ }).click();
  assert.equal(await page.getByRole("listitem").count(), 1);
  await start.click();
  await button(dialog, "解除を確定").click();
  await page.getByText(/チーム作成権限を解除しました/).waitFor();
  await page.getByText("条件に一致する社員はいません。").waitFor();
  await showTeams(false);
  await ordinary.goto(base + "/employees");
  await ordinary.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
  assert.equal(await ordinary.getByRole("listitem").count(), 0);
});

scenario("社員管理で本人の権限が競合した場合も、応答喪失時も更新を再送しない", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const employeeId = (await (await api.get(employeeApi)).json()).viewerEmployeeId;
  const action = employeeAction(page, "leader");
  await action.click();
  const change = { employeeId, expectedViewerEmployeeId: employeeId, action: "grant" };
  assert.equal((await api.patch(grantApi, { data: change })).status(), 204);
  const statuses = [];
  await page.route(grantApi, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    const response = await route.fetch();
    statuses.push(response.status());
    if (statuses.length === 2) return route.abort("failed");
    await route.fulfill({ response });
  });
  await button(dialog, "付与を確定").click();
  await page.getByText(/社員情報または権限が変わりました/).waitFor();
  assert.equal((await (await api.get(base + "/api/teams")).json()).permissions.canCreateTeam, true);
  await action.click();
  await button(dialog, "解除を確定").click();
  await page.getByText(/保存結果を確認できません/).waitFor();
  assert.equal(await action.innerText(), "付与する");
  assert.equal((await (await api.get(base + "/api/teams")).json()).permissions.canCreateTeam, false);
  assert.deepEqual(statuses, [409, 204]);
});

scenario("社員管理で一覧の本人不一致を検出し、再試行後に一般社員に交代したら表示を破棄する", async ({ page, dialog }) => {
  await openEmployees(page);
  const action = employeeAction(page, "waiting");
  await action.click();
  await page.route(grantApi, route => route.fulfill({
    json: { viewerEmployeeId: crypto.randomUUID(), grantedEmployeeIds: [] },
  }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(page, "再試行").waitFor();
  assert.equal(await page.getByRole("listitem").count(), 0);
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.locator("main li").count(), 0);
  await button(page, "再試行").click();
  await action.waitFor();
  assert.equal(await dialog.count(), 0);
  // 本人交代が確認されない一時的な取得失敗では、再試行後に同じ確認を続けられる。
  await action.click();
  await page.route(grantApi, route => route.fulfill({ status: 503 }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(page, "再試行").click();
  await button(dialog, "キャンセル").click();
  assert.ok(await action.evaluate(el => el === document.activeElement));
  const tab = await page.context().newPage();
  await signIn(tab, "one");
  await page.bringToFront();
  await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
  assert.equal(await page.locator("li").count(), 0);
  await page.goBack();
  await page.goForward();
  await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
  assert.equal(await page.locator("li").count(), 0);
});

scenario("社員管理で保存中の離脱を取り消し、再取得が先着しても一度だけ変更する", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const target = employeeAction(page, "two");
  const release = Promise.withResolvers();
  const changed = Promise.withResolvers();
  let saves = 0;
  await page.route(grantApi, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    saves++;
    const response = await route.fetch();
    changed.resolve(response.status());
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await target.click();
    await button(dialog, "付与を確定").dblclick();
    assert.equal(await changed.promise, 204);
    assert.ok(await button(dialog, "キャンセル").isDisabled());
    await cancelBack(page);
    const read = page.waitForResponse(r => r.url() === grantApi && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await read;
    await button(dialog, "保存中…").waitFor();
    assert.ok(await button(dialog, "保存中…").isDisabled());
  } finally {
    release.resolve();
  }
  await page.getByText(/チーム作成権限を付与しました/).waitFor();
  assert.equal(saves, 1);
  const directory = await (await api.get(employeeApi)).json();
  const employeeId = directory.employees.find(row => row.employeeCode === "two").employeeId;
  assert.equal((await api.patch(grantApi, { data: {
    employeeId, expectedViewerEmployeeId: directory.viewerEmployeeId, action: "revoke",
  } })).status(), 204);
});

scenario("社員管理の保存中に再取得が失敗しても離脱を制御し、履歴復帰で保存中を残さない", async ({ page, dialog, api }) => {
  await openEmployees(page);
  const start = employeeAction(page, "waiting");
  const release = Promise.withResolvers();
  const committed = Promise.withResolvers();
  let saves = 0;
  await page.route(grantApi, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    saves++;
    const response = await route.fetch();
    committed.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await start.click();
    await button(dialog, "付与を確定").click();
    assert.equal(await committed.promise, 204);
    await page.route(employeeApi, route => route.fulfill({ status: 503 }));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(page, "再試行").waitFor();
    assert.equal(await page.locator('a[href="/"]:visible').count(), 0);
    assert.match(await page.locator("main").innerText(), /保存中/);
    await cancelBack(page);
    await button(page, "再試行").waitFor();
    await page.unroute(employeeApi);
    const prompt = page.waitForEvent("dialog", { timeout: 5000 });
    await page.evaluate(() => history.back());
    const confirm = await prompt;
    assert.equal(confirm.type(), "beforeunload");
    await confirm.accept();
    await page.waitForURL(base + "/");
  } finally {
    release.resolve();
  }
  await page.goForward();
  await start.waitFor();
  assert.equal(await start.innerText(), "解除する");
  assert.equal(await dialog.count(), 0);
  assert.equal(saves, 1);
  const data = await (await api.get(employeeApi)).json();
  const employeeId = data.employees.find(row => row.employeeCode === "waiting").employeeId;
  assert.equal((await api.patch(grantApi, { data: {
    employeeId, expectedViewerEmployeeId: data.viewerEmployeeId, action: "revoke",
  } })).status(), 204);
});

scenario("チーム一覧の表示中に他タブでログイン交代すると両方のボタンを再判定する", async ({ page, api }) => {
  const data = await (await api.get(employeeApi)).json();
  const employeeId = data.employees.find(row => row.employeeCode === "second").employeeId;
  const change = { employeeId, expectedViewerEmployeeId: data.viewerEmployeeId };
  assert.equal((await api.patch(grantApi, { data: { ...change, action: "grant" } })).status(), 204);
  await page.goto(base + "/", { waitUntil: "networkidle" });
  const admin = page.getByRole("link", { name: "社員管理", exact: true });
  const create = page.getByRole("link", { name: "チームを作成", exact: true });
  await admin.waitFor();
  assert.equal(await create.count(), 0);
  const tab = await page.context().newPage();
  try {
    await signIn(tab, "second");
    await page.bringToFront();
    await create.waitFor({ timeout: 5000 });
    assert.equal(await admin.count(), 0);
    const current = await (await api.get(base + "/api/teams")).json();
    assert.equal(current.viewerEmployeeId, employeeId);
    assert.deepEqual(current.permissions, { isCompanyAdmin: false, canCreateTeam: true });
  } finally {
    await signIn(tab, "leader");
    await page.bringToFront();
    assert.equal((await api.patch(grantApi, { data: { ...change, action: "revoke" } })).status(), 204);
  }
  await admin.waitFor();
  assert.equal(await create.count(), 0);
});

scenario("社員管理の確定後に一覧が読めなくても保存済み・競合・結果不明を区別して再送しない", async ({ page, dialog }) => {
  await openEmployees(page);
  const row = employeeAction(page, "two");
  const statuses = [204, 409, 0, 204];
  const messages = [/保存済み/, /変更済み.*保存されませんでした/, /保存結果を確認できません/, /保存済み/];
  let saves = 0, failRead = false;
  await page.route(employeeApi, route => {
    if (!failRead) return route.continue();
    failRead = false;
    return route.fulfill({ status: 503 });
  });
  await page.route(grantApi, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    const status = statuses[saves++];
    const response = status === 204 ? await route.fetch() : null;
    failRead = true;
    if (!status) return route.abort("failed");
    return response ? route.fulfill({ response }) : route.fulfill({ status });
  });
  for (const [index, message] of messages.entries()) {
    await row.click();
    await button(dialog, index === 0 ? "付与を確定" : "解除を確定").click();
    const retry = button(page, "再試行");
    await retry.waitFor();
    assert.match(await page.locator("main").innerText(), message);
    assert.equal(await page.getByRole("listitem").count(), 0);
    await retry.click();
    await row.waitFor();
    assert.equal(await row.innerText(), index === 3 ? "付与する" : "解除する");
    assert.equal(saves, index + 1);
  }
});

scenario("社員管理の再取得後に検索位置を復元し作成権限の効果を案内する", async ({ page, dialog }) => {
  await openEmployees(page);
  const search = page.getByRole("searchbox");
  await search.fill("one");
  await search.evaluate(el => el.setSelectionRange(1, 2));
  const loaded = page.waitForResponse(r => r.url() === employeeApi);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await loaded;
  await search.waitFor();
  assert.deepEqual(await search.evaluate(el => [el === document.activeElement, el.value, el.selectionStart, el.selectionEnd]),
    [true, "one", 1, 2]);
  await employeeAction(page, "one").click();
  assert.match(await dialog.innerText(), /作成した本人が最初のリーダー/);
  await page.keyboard.press("Escape");
  assert.ok(await employeeAction(page, "one").evaluate(el => el === document.activeElement));
});

scenario("社員管理の保存中にセッションが切れたら離脱警告を解除してログインに戻る", async ({ page, dialog }) => {
  await openEmployees(page);
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const warnings = [];
  page.on("dialog", async warning => {
    warnings.push(warning.type());
    await warning.dismiss();
  });
  await page.route(grantApi, async route => {
    if (route.request().method() === "GET") return route.continue();
    started.resolve();
    await release.promise;
    await route.fulfill({ status: 401 }).catch(() => {});
  });
  try {
    await employeeAction(page, "waiting").click();
    await button(dialog, "付与を確定").click();
    await started.promise;
    await page.route(employeeApi, route => route.fulfill({ status: 401 }));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForURL(base + "/login", { timeout: 5000 });
    assert.deepEqual(warnings, []);
    await button(page, "ログイン").waitFor();
  } finally {
    release.resolve();
  }
});

scenario("社員管理で片方が通信断でも権限喪失を優先し、復帰後に確認を再開しない", async ({ page, dialog }) => {
  await openEmployees(page);
  for (const [denied, offline] of [[employeeApi, grantApi], [grantApi, employeeApi]]) {
    const action = employeeAction(page, "waiting");
    await action.click();
    await button(dialog, "キャンセル").waitFor();
    await page.route(denied, route => route.fulfill({ status: 403 }), { times: 1 });
    await page.route(offline, route => route.abort("failed"), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(page, "再試行").waitFor();
    assert.match(await page.locator("main").innerText(), /会社管理者のみ/);
    assert.equal(await page.locator("main li").count(), 0);
    await button(page, "再試行").click();
    await page.getByRole("searchbox").waitFor();
    assert.equal(await dialog.count(), 0);
  }
});

scenario("社員管理の本人交代中に一覧が揃わなければ前の保存と検索条件を破棄する", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const data = await (await api.get(employeeApi)).json();
  const nextViewer = data.employees.find(row => row.employeeCode === "second").employeeId;
  const search = page.getByRole("searchbox");
  let saves = 0;
  for (const partial of [false, true]) {
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    await page.route(grantApi, async route => {
      if (route.request().method() === "GET") {
        return partial ? route.fulfill({ status: 503 }) : route.continue();
      }
      saves++;
      started.resolve();
      await release.promise;
      await route.fulfill({ status: 204 }).catch(() => {});
    });
    try {
      await search.fill("waiting");
      await employeeAction(page, "waiting").click();
      await button(dialog, "付与を確定").click();
      await started.promise;
      await page.route(employeeApi, route => route.fulfill({
        json: { ...data, viewerEmployeeId: nextViewer },
      }), { times: 1 });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button(page, "再試行").waitFor();
      assert.doesNotMatch(await page.locator("main").innerText(), /保存中|保存済み/);
      assert.equal(await page.locator("main li").count(), 0);
      assert.equal(await page.locator('a[href="/"]:visible').count(), 1);
    } finally {
      release.resolve();
      await page.unroute(grantApi);
    }
    await button(page, "再試行").click();
    await search.waitFor();
    assert.equal(await search.inputValue(), "");
    assert.equal(await dialog.count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /保存済み|付与しました/);
  }
  assert.equal(saves, 2);
});

scenario("社員管理の長い一覧で復帰後も同じ社員の行と操作位置を保つ", async ({ page, api }) => {
  const data = await (await api.get(employeeApi)).json();
  const extra = Array.from({ length: 100 }, (_, i) => ({
    employeeId: crypto.randomUUID(), employeeCode: "extra" + i, name: "一覧確認" + i,
  }));
  let employees = [...data.employees, ...extra];
  await page.route(employeeApi, route => route.fulfill({ json: { ...data, employees } }));
  await openEmployees(page);
  const action = employeeAction(page, "extra50");
  await action.focus();
  const top = await action.evaluate(el => {
    el.scrollIntoView({ block: "center" });
    return el.getBoundingClientRect().top;
  });
  assert.ok(await page.evaluate(() => scrollY > 1000));
  for (const retry of [false, true]) {
    // 再取得で行の順番が変わっても、旧スクロール量だけで位置を決めない。
    employees = employees.filter(row => row.employeeCode !== (retry ? "extra2" : "extra1"));
    if (retry) await page.route(employeeApi, route => route.fulfill({ status: 503 }), { times: 1 });
    const read = page.waitForResponse(r => r.url() === employeeApi && r.status() === 200);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    if (retry) await button(page, "再試行").click();
    await read;
    await page.waitForFunction(count => document.querySelectorAll("main li").length === count, employees.length);
    await action.waitFor();
    assert.ok(Math.abs(await action.evaluate(el => el.getBoundingClientRect().top) - top) <= 1);
    assert.ok(await action.evaluate(el => el === document.activeElement));
  }

  // 別の社員の一覧も十分に長い場合に、ブラウザが前のスクロール量を残さないこと。
  const viewerEmployeeId = data.employees.find(row => row.employeeCode === "second").employeeId;
  await page.route(employeeApi, route => route.fulfill({ json: { viewerEmployeeId, employees } }), { times: 1 });
  await page.route(grantApi, route => route.fulfill({
    json: { viewerEmployeeId, grantedEmployeeIds: [] },
  }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("listitem").filter({ has: page.getByText("second", { exact: true }) })
    .getByText("自分", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(await action.evaluate(el => el === document.activeElement), false);
});

scenario("社員管理のログイン通知後に両方の取得が失敗したら本人を再確認するまで保存案内を隠す", async ({ page, dialog }) => {
  await openEmployees(page);
  const release = Promise.withResolvers(), started = Promise.withResolvers();
  let saves = 0;
  await page.route(grantApi, async route => {
    if (route.request().method() === "GET") return route.fulfill({ status: 503 });
    saves++;
    started.resolve();
    await release.promise;
    await route.fulfill({ status: 204 });
  });
  await page.route(employeeApi, route => route.fulfill({ status: 503 }));
  const answer = page.locator("main").getByRole("alert");
  try {
    await employeeAction(page, "waiting").click();
    await button(dialog, "付与を確定").click();
    await started.promise;
    await page.evaluate(() => {
      const channel = new BroadcastChannel("team-task-board-login");
      channel.postMessage("login");
      channel.close();
    });
    await answer.waitFor();
    assert.doesNotMatch(await answer.innerText(), /保存中|保存済み/);
  } finally {
    release.resolve();
  }
  await page.locator('a[href="/"]:visible').waitFor();
  assert.doesNotMatch(await answer.innerText(), /保存中|保存済み/);
  await page.unroute(employeeApi);
  await page.unroute(grantApi);
  await button(page, "再試行").click();
  await page.getByRole("searchbox").waitFor();
  assert.equal(saves, 1);
});

// 一方の応答を保留し、もう一方の判定を受けた直後に次の操作を行う。
async function withPendingDirectoryRead(page, first, status, check) {
  const other = first === employeeApi ? grantApi : employeeApi;
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  let held = false;
  async function hold(route) {
    if (held) return route.continue();
    held = true;
    pending.resolve();
    const delayed = await release.promise;
    await route.fulfill({ status: delayed }).catch(() => {});
  }
  // 最後の経路を解除すると保留中の通信も再開されるため、検証の最後まで登録を残す。
  await page.route(other, hold);
  await page.route(first, route => route.fulfill({ status }), { times: 1 });
  const received = page.waitForResponse(r => r.url() === first && r.status() === status);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await Promise.all([received, pending.promise]);
    await check(release.resolve);
  } finally {
    release.resolve(503);
    await page.unroute(other, hold);
  }
}

scenario("社員管理で403が先着したら、次の取得が先に完了しても以前の確認に戻らない", async ({ page, dialog }) => {
  await openEmployees(page);
  const search = page.getByRole("searchbox");
  for (const first of [employeeApi, grantApi]) {
    await search.fill("waiting");
    await employeeAction(page, "waiting").click();
    await button(dialog, "キャンセル").waitFor();
    await withPendingDirectoryRead(page, first, 403, async release => {
      await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor({ timeout: 3000 });
      assert.equal(await page.locator("main li").count(), 0);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await search.waitFor();
      release(401);
      await page.waitForLoadState("networkidle");
      assert.equal(page.url(), base + "/employees");
      assert.equal(await search.inputValue(), "");
      assert.equal(await dialog.count(), 0);
    });
  }
});

scenario("社員管理で401が先着したら、もう一方が保留中でもログインへ戻る", async ({ page, dialog }) => {
  await openEmployees(page);
  await employeeAction(page, "waiting").click();
  await button(dialog, "キャンセル").waitFor();
  await withPendingDirectoryRead(page, grantApi, 401, async () => {
    await page.waitForURL(base + "/login", { timeout: 4000 });
    await button(page, "ログイン").waitFor();
  });
});

scenario("社員管理で保存中に403を受けたら遅い保存結果を破棄し、同じ取得の401を優先する", async ({ page, dialog }) => {
  await openEmployees(page);
  const saving = Promise.withResolvers(), releaseSave = Promise.withResolvers();
  let saves = 0;
  await page.route(grantApi, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    saves++;
    saving.resolve();
    await releaseSave.promise;
    await route.fulfill({ status: 204 }).catch(() => {});
  });
  try {
    await employeeAction(page, "waiting").click();
    await button(dialog, "付与を確定").click();
    await saving.promise;
    await withPendingDirectoryRead(page, employeeApi, 403, async release => {
      await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor({ timeout: 3000 });
      assert.equal(await page.locator("main li").count(), 0);
      assert.equal(await page.locator('a[href="/"]:visible').count(), 1);
      releaseSave.resolve();
      release(401);
      await page.waitForURL(base + "/login", { timeout: 4000 });
      assert.equal(saves, 1);
    });
  } finally {
    releaseSave.resolve();
  }
});

scenario("社員管理の確認中に上の行が増減しても、再試行とキャンセル後に操作元の位置を保つ", async ({ page, api, dialog }) => {
  const data = await (await api.get(employeeApi)).json();
  const extra = Array.from({ length: 30 }, (_, i) => ({
    employeeId: crypto.randomUUID(), employeeCode: "row" + i, name: "位置確認" + i,
  }));
  const original = [...data.employees, ...extra];
  let employees = original;
  await page.route(employeeApi, route => route.fulfill({ json: { ...data, employees } }));
  await openEmployees(page);
  const code = "row15";
  const trigger = employeeAction(page, code);
  const row = page.locator("main li").filter({ has: page.getByText(code, { exact: true }) });
  for (const mobile of [true, false]) {
    await page.setViewportSize(mobile ? { width: 320, height: 580 } : { width: 1280, height: 860 });
    await trigger.evaluate(el => el.scrollIntoView({ block: "center" }));
    const top = await row.evaluate(el => el.getBoundingClientRect().top);
    await trigger.click();
    await button(dialog, "キャンセル").waitFor();
    employees = mobile ? [{ employeeId: crypto.randomUUID(), employeeCode: "added", name: "追加" }, ...original] : original;
    if (!mobile) await page.route(employeeApi, route => route.fulfill({ status: 503 }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    if (!mobile) await button(page, "再試行").click();
    await page.waitForFunction(count => document.querySelectorAll("main li").length === count, employees.length);
    await button(dialog, "キャンセル").waitFor();
    assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
    assert.ok(Math.abs(await row.evaluate(el => el.getBoundingClientRect().top) - top) <= 1);
    if (mobile) await page.keyboard.press("Escape");
    else await button(dialog, "キャンセル").click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    assert.ok(Math.abs(await row.evaluate(el => el.getBoundingClientRect().top) - top) <= 1);
  }
});

async function fillEmployee(page, code, name = "登録 花子", email = "hanako@example.test") {
  const dialog = panel(page);
  await button(page, "社員を追加").click();
  await dialog.getByLabel("社員ID", { exact: true }).fill(code);
  await dialog.getByLabel("氏名", { exact: true }).fill(name);
  await dialog.getByLabel("メールアドレス", { exact: true }).fill(email);
}

async function registeredEmployee(api, code) {
  const directory = await (await api.get(employeeApi)).json();
  const rows = directory.employees.filter(row => row.employeeCode === code);
  assert.equal(rows.length, 1);
  assert.equal("email" in rows[0], false);
  const grants = await (await api.get(grantApi)).json();
  assert.equal(grants.grantedEmployeeIds.includes(rows[0].employeeId), false);
  return rows[0];
}

scenario("社員登録の入力エラー・キャンセル・Escと未保存時の離脱、狭い画面でも検索条件を保持する", async ({ page, dialog }) => {
  await openEmployees(page);
  const open = button(page, "社員を追加");
  let posts = 0;
  page.on("request", r => { if (r.url() === employeeApi && r.method() === "POST") posts++; });
  await page.getByRole("searchbox").fill("waiting");
  for (const [width, height] of [[1280, 800], [320, 568], [740, 360]]) {
    await page.setViewportSize({ width, height });
    await open.click();
    assert.equal(await dialog.getByLabel("社員ID", { exact: true }).inputValue(), "");
    assert.equal(await dialog.getByLabel("氏名", { exact: true }).inputValue(), "");
    assert.equal(await dialog.getByLabel("メールアドレス").inputValue(), "");
    assert.equal(await dialog.getByRole("alert").count(), 0);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
    await dialog.getByLabel("メールアドレス").fill("incomplete");
    await button(dialog, "登録する").click();
    assert.equal(await dialog.getByRole("alert").count(), 3);
    assert.ok(await dialog.getByLabel("社員ID", { exact: true }).evaluate(el => document.activeElement === el));
    if (width === 1280) {
      await cancelBack(page);
      assert.equal(await dialog.getByLabel("メールアドレス").inputValue(), "incomplete");
    }
    if (width === 320) await page.keyboard.press("Escape");
    else await button(dialog, "キャンセル").click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await open.evaluate(el => el === document.activeElement));
    assert.equal(await page.getByRole("searchbox").inputValue(), "waiting");
  }
  assert.equal(posts, 0);
});

scenario("社員登録で重複を訂正し、フィルターを解除して新しい社員を選べる", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await page.setViewportSize({ width: 360, height: 700 });
  await page.getByRole("searchbox").fill("leader");
  await page.getByRole("button", { name: /^付与済み/ }).click();
  await fillEmployee(page, "leader");
  await button(dialog, "登録する").click();
  await dialog.getByText("この社員IDはすでに登録されています。").waitFor();
  assert.ok(await dialog.getByLabel("社員ID", { exact: true }).evaluate(el => el === document.activeElement));
  assert.equal(await dialog.getByLabel("氏名", { exact: true }).inputValue(), "登録 花子");
  await dialog.getByLabel("社員ID", { exact: true }).fill(" 00004 ");
  await button(dialog, "登録する").click();
  await page.getByText(/00004.*未招待で登録しました/).waitFor();
  assert.equal(await page.getByRole("searchbox").inputValue(), "");
  assert.equal((await registeredEmployee(api, "00004")).name, "登録 花子");
  await employeeAction(page, "00004").click();
  await button(dialog, "付与を確定").waitFor();
  await button(dialog, "キャンセル").click();
});

scenario("社員登録の応答喪失後にだけ同一操作で再送し、新規の登録では操作IDを変える", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const keys = [], results = [];
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    results.push([response.status(), response.headers()["idempotency-replayed"]]);
    if (keys.length === 1) return route.abort();
    await route.fulfill({ response });
  });
  await fillEmployee(page, "00005");
  await button(dialog, "登録する").click();
  await dialog.getByText(/登録結果を確認できません/).waitFor();
  assert.equal(keys.length, 1);
  assert.equal(await dialog.getByLabel("社員ID", { exact: true }).isEditable(), false);
  await registeredEmployee(api, "00005");
  await button(dialog, "同じ内容で再送").click();
  await page.getByText(/00005.*前回の操作で登録済み/).waitFor();
  await registeredEmployee(api, "00005");
  await fillEmployee(page, "00006");
  await button(dialog, "登録する").click();
  await page.getByText(/00006.*未招待で登録しました/).waitFor();
  assert.deepEqual(results, [[204, undefined], [204, "true"], [204, undefined]]);
  assert.ok(keys[0] && keys[0] === keys[1] && keys[1] !== keys[2]);
});

scenario("社員登録の連続クリック、保存中の離脱、一覧先着と保存後の取得失敗で再送しない", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const release = Promise.withResolvers(), committed = Promise.withResolvers();
  let saves = 0;
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    saves++;
    const response = await route.fetch();
    committed.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await fillEmployee(page, "00007");
    await button(dialog, "登録する").dblclick();
    assert.equal(await committed.promise, 204);
    await page.keyboard.press("Escape");
    assert.ok(await button(dialog, "キャンセル").isDisabled());
    await cancelBack(page);
    const read = page.waitForResponse(r => r.url() === employeeApi && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await read;
    await button(dialog, "登録中…").waitFor();
    assert.equal(await dialog.getByLabel("氏名", { exact: true }).isEditable(), false);
    await page.route(grantApi, route => route.fulfill({ status: 503 }), { times: 1 });
  } finally {
    release.resolve();
  }
  await page.getByText("社員の登録は完了しています。").waitFor();
  assert.equal(await dialog.count(), 0);
  await button(page, "再試行").click();
  await page.getByText(/00007.*未招待で登録しました/).waitFor();
  await registeredEmployee(api, "00007");
  assert.equal(saves, 1);
});

scenario("社員登録の再確認が一時失敗したら入力を戻し、権限喪失なら他方の取得を待たずに破棄する", async ({ page, dialog }) => {
  await openEmployees(page);
  for (const first of [grantApi, employeeApi]) {
    await fillEmployee(page, "00008");
    await page.route(first, route => route.fulfill({ status: 503 }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(page, "再試行").click();
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel("社員ID", { exact: true }).inputValue(), "00008");
    await withPendingDirectoryRead(page, first, 403, async () => {
      await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor({ timeout: 3000 });
      assert.equal(await page.locator("input[name=employeeCode]").count(), 0);
      await button(page, "再試行").click();
      await button(page, "社員を追加").click();
      assert.equal(await dialog.getByLabel("社員ID", { exact: true }).inputValue(), "");
      await button(dialog, "キャンセル").click();
    });
  }
});

scenario("社員登録を送信した後の別タブログインで遅延した成功応答と入力を破棄する", async ({ page, dialog }) => {
  await openEmployees(page);
  const other = await page.context().newPage();
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    pending.resolve();
    await release.promise;
    await route.fulfill({ status: 204 }).catch(() => {});
  });
  try {
    await fillEmployee(page, "00009");
    await button(dialog, "登録する").click();
    await pending.promise;
    await signIn(other, "one");
    await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
    assert.equal(await page.locator("input[name=employeeCode]").count(), 0);
  } finally {
    release.resolve();
  }
  await signIn(other, "leader");
  await button(page, "社員を追加").waitFor();
  assert.doesNotMatch(await page.locator("main").innerText(), /00009|登録しました/);
  assert.equal(await dialog.count(), 0);
});

scenario("社員登録でセッション切れと権限不足を検出したら入力を消し、離脱警告を解除する", async ({ page, dialog }) => {
  await openEmployees(page);
  for (const status of [403, 401]) {
    await fillEmployee(page, "00010");
    await page.route(employeeApi, route => route.fulfill({ status }), { times: 1 });
    await button(dialog, "登録する").click();
    if (status === 403) {
      await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
      assert.equal(await page.locator("input[name=employeeCode]").count(), 0);
      await button(page, "再試行").click();
    } else {
      await page.waitForURL(base + "/login");
    }
  }
});

scenario("社員登録の上限をNginx経由で保存し、一覧を再取得してもメールは表示しない", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const code = "0".repeat(64), name = "𠮷".repeat(100);
  const email = "a".repeat(64) + "@" + ("b".repeat(62) + ".").repeat(2) + "c".repeat(63);
  await fillEmployee(page, code, name, email);
  await button(dialog, "登録する").click();
  await page.getByText(/未招待で登録しました/).waitFor();
  assert.equal((await registeredEmployee(api, code)).name, name);
  await page.setViewportSize({ width: 320, height: 640 });
  await employeeAction(page, code).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.getByText(email).count(), 0);
});

scenario("社員登録の結果が不明なとき一覧へ戻るとGETだけを実行し、別の登録に入力を引き継がない", async ({ page, api, dialog }) => {
  await openEmployees(page);
  let saves = 0;
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    saves++;
    const response = await route.fetch();
    assert.equal(response.status(), 204);
    await route.abort();
  });
  await fillEmployee(page, "00011");
  await button(dialog, "登録する").click();
  await button(dialog, "一覧に戻る").click();
  await employeeAction(page, "00011").waitFor();
  await registeredEmployee(api, "00011");
  await button(page, "社員を追加").click();
  assert.equal(await dialog.getByLabel("社員ID", { exact: true }).inputValue(), "");
  assert.equal(await dialog.getByRole("alert").count(), 0);
  assert.equal(saves, 1);
  await button(dialog, "キャンセル").click();
});

scenario("社員登録で編集中と保存中に履歴移動を許可し、復帰後は入力を破棄して確定した社員だけを表示する", async ({ page, dialog, api }) => {
  await openEmployees(page);
  const release = Promise.withResolvers(), committed = Promise.withResolvers();
  let saves = 0;
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    saves++;
    const response = await route.fetch();
    committed.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  for (const saving of [false, true]) {
    try {
      await fillEmployee(page, saving ? "00013" : "00012");
      if (saving) {
        await button(dialog, "登録する").click();
        assert.equal(await committed.promise, 204);
      }
      const prompt = page.waitForEvent("dialog", { timeout: 5000 });
      await page.evaluate(() => history.back());
      const warning = await prompt;
      assert.equal(warning.type(), "beforeunload");
      await warning.accept();
      await page.waitForURL(base + "/");
    } finally {
      if (saving) release.resolve();
    }
    await page.goForward();
    await button(page, "社員を追加").waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await employeeAction(page, "00012").count(), 0);
    await button(page, "社員を追加").click();
    assert.equal(await dialog.getByLabel("氏名", { exact: true }).inputValue(), "");
    await button(dialog, "キャンセル").click();
  }
  await employeeAction(page, "00013").waitFor();
  await registeredEmployee(api, "00013");
  assert.equal(saves, 1);
});

scenario("社員登録の再確認①② 空白・不可視文字を検査し、既存IDは一覧と権限確認の両方で区別する", async ({ page, api, dialog }) => {
  const data = await (await api.get(employeeApi)).json();
  const legacy = ["REV 17", "REV  17", "REV\u200b17", "REV〔U+200B〕17"].map(employeeCode => ({
    employeeCode, name: "識別 花子", employeeId: crypto.randomUUID(),
  }));
  legacy.push({ employeeCode: "REV-name", name: "\u200b", employeeId: crypto.randomUUID() });
  const seen = [];
  let posts = 0;
  await page.route(employeeApi, route => {
    if (route.request().method() === "POST") {
      posts++;
      return route.fulfill({ status: 400 });
    }
    return route.fulfill({ json: { ...data, employees: [...data.employees, ...legacy] } });
  });
  await openEmployees(page);
  await page.getByRole("searchbox").fill("識別 花子");
  const rows = page.getByRole("listitem");
  assert.equal(await rows.count(), 4);
  assert.equal(new Set(await rows.allInnerTexts()).size, 4);
  for (const label of ["REV 17", "REV〔空白〕〔空白〕17", "REV〔U+200B〕17", "REV〔U+3014〕U+200B〕17"]) {
    const action = employeeAction(page, label);
    assert.equal(await action.getAttribute("aria-label"), "識別 花子（" + label + "）の権限を付与");
    await action.click();
    await button(dialog, "付与を確定").waitFor();
    seen.push(await dialog.innerText());
    assert.ok((await dialog.innerText()).includes(label));
    await button(dialog, "キャンセル").click();
  }
  assert.equal(new Set(seen).size, 4);
  await page.getByRole("searchbox").fill("REV-name");
  assert.match(await rows.innerText(), /氏名を表示できません/);
  for (const query of ["REV  17", "REV〔空白〕〔空白〕17"]) {
    await page.getByRole("searchbox").fill(query);
    assert.equal(await rows.count(), 1);
    assert.equal(await employeeAction(page, "REV〔空白〕〔空白〕17").count(), 1);
  }
  await fillEmployee(page, "REV  19", "\u200b");
  await button(dialog, "登録する").click();
  assert.equal(await dialog.locator("input[aria-invalid=true]").count(), 2);
  await dialog.getByLabel("社員ID", { exact: true }).fill("\u2060");
  await button(dialog, "登録する").click();
  assert.equal(await dialog.locator("input[aria-invalid=true]").count(), 2);
  assert.equal(posts, 0);
});

scenario("社員登録の再確認③④ 応答喪失から一覧へ戻り、取得失敗後も結果不明を保持して両方の条件を解除する", async ({ page, dialog, api }) => {
  await openEmployees(page);
  const code = "review-03";
  await page.getByRole("searchbox").fill("leader");
  await page.getByRole("button", { name: /^付与済み/ }).click();
  let posts = 0;
  await page.route(employeeApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    const saved = await route.fetch();
    assert.equal(saved.status(), 204);
    await route.abort();
  });
  await fillEmployee(page, code);
  await button(dialog, "登録する").click();
  await button(dialog, "一覧に戻る").waitFor();
  await page.route(grantApi, r => r.fulfill({ status: 503 }), { times: 1 });
  await button(dialog, "一覧に戻る").click();
  await button(page, "再試行").waitFor();
  const warning = await page.locator("main").getByRole("alert").innerText();
  assert.match(warning, /登録結果を確認できません/);
  assert.match(warning, /社員一覧と権限を確認できません/);
  assert.doesNotMatch(warning, /review-03|登録 花子/);
  await button(page, "再試行").click();
  await button(page, "社員を追加").waitFor();
  assert.equal(await page.getByRole("searchbox").inputValue(), "");
  assert.equal(await page.getByRole("button", { name: /^すべて/ }).getAttribute("aria-pressed"), "true");
  assert.equal(await employeeAction(page, code).count(), 1);
  assert.match(await page.locator("main").getByRole("alert").innerText(), /review-03.*一覧にあります/);
  assert.doesNotMatch(await page.locator("main").innerText(), /未招待で登録しました/);
  // 一度一覧を確認しても登録の成否は不明。再度のタブ復帰で他方が失敗しても案内を保つ。
  await page.route(employeeApi, r => r.fulfill({ status: 503 }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(page, "再試行").waitFor();
  const repeat = await page.locator("main").getByRole("alert").innerText();
  assert.match(repeat, /登録結果を確認できません/);
  assert.doesNotMatch(repeat, /review-03|登録 花子/);
  await button(page, "再試行").click();
  await employeeAction(page, code).waitFor();
  assert.match(await page.locator("main").getByRole("alert").innerText(), /review-03.*一覧にあります/);
  assert.equal(posts, 1);
  await registeredEmployee(api, code);
});

scenario("社員登録の再確認③ 応答がないままEscで閉じ、未反映を未登録と断定しない", async ({ page, dialog }) => {
  await openEmployees(page);
  await page.getByRole("searchbox").fill("leader");
  let posts = 0;
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    return route.abort();
  });
  await fillEmployee(page, "review-missing");
  await button(dialog, "登録する").click();
  await button(dialog, "一覧に戻る").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "社員を追加").waitFor();
  assert.equal(await page.getByRole("searchbox").inputValue(), "");
  assert.match(await page.locator("main").getByRole("alert").innerText(), /review-missing.*一覧にありません/);
  assert.equal(posts, 1);
});

scenario("社員登録の再確認⑤ 他の操作による重複後は、入力を直して取り消しても一覧を再取得する", async ({ page, api, dialog }) => {
  await openEmployees(page);
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  const search = page.getByRole("searchbox");
  let reads = 0;
  page.on("request", r => { if (r.url() === employeeApi && r.method() === "GET") reads++; });
  await fillEmployee(page, "review-normal");
  await button(dialog, "キャンセル").click();
  assert.equal(reads, 0);
  await page.getByRole("button", { name: /^未付与/ }).click();
  for (const code of ["review-cancel", "review-esc"]) {
    await search.fill(code);
    assert.equal(await employeeAction(page, code).count(), 0);
    await fillEmployee(page, code);
    const other = await api.post(employeeApi, { headers: { "Idempotency-Key": crypto.randomUUID() },
      data: { expectedViewerEmployeeId: viewerEmployeeId, employeeCode: code, name: "先に登録", email: "first@example.test" } });
    assert.equal(other.status(), 204);
    await button(dialog, "登録する").click();
    await dialog.getByText("この社員IDはすでに登録されています。").waitFor();
    if (code === "review-esc") {
      await dialog.getByLabel("社員ID", { exact: true }).fill("訂正中");
      await page.keyboard.press("Escape");
    } else await button(dialog, "キャンセル").click();
    await button(page, "社員を追加").waitFor();
    assert.equal(await search.inputValue(), code);
    assert.equal(await page.getByRole("button", { name: /^未付与/ }).getAttribute("aria-pressed"), "true");
    assert.equal(reads, code === "review-cancel" ? 1 : 2);
    assert.equal(await employeeAction(page, code).count(), 1);
    assert.ok(await button(page, "社員を追加").evaluate(el => el === document.activeElement));
  }
});

scenario("社員登録の再確認⑥ タブ復帰・取得失敗後の再試行で入力位置を復元し、新しい入力エラーを優先する", async ({ page, dialog }) => {
  await openEmployees(page);
  await fillEmployee(page, "review-06");
  for (const [field, retry] of [["氏名", false], ["メールアドレス", true]]) {
    const input = dialog.getByLabel(field, { exact: true });
    await input.focus();
    await input.evaluate(el => el.setSelectionRange(1, 3, "backward"));
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    await page.route(grantApi, async route => {
      started.resolve();
      await release.promise;
      if (retry) return route.fulfill({ status: 503 });
      await route.continue();
    }, { times: 1 });
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await started.promise;
      await dialog.waitFor({ state: "hidden" });
    } finally { release.resolve(); }
    if (retry) await button(page, "再試行").click();
    await dialog.waitFor();
    assert.deepEqual(await input.evaluate(el => [
      el === document.activeElement, el.selectionStart, el.selectionEnd, el.selectionDirection,
    ]), [true, 1, 3, "backward"]);
  }
  await dialog.getByLabel("社員ID", { exact: true }).fill("leader");
  await button(dialog, "登録する").click();
  await dialog.getByText("この社員IDはすでに登録されています。").waitFor();
  assert.ok(await dialog.getByLabel("社員ID", { exact: true }).evaluate(el => el === document.activeElement));
  await page.keyboard.press("Escape");
  await button(page, "社員を追加").waitFor();
  assert.ok(await button(page, "社員を追加").evaluate(el => el === document.activeElement));
});

scenario("社員登録の追加検証①⑥ 旧IDをNFC検索で両方探し、権限確認と空白だけの旧氏名を区別できる", async ({ page, api, dialog }) => {
  const data = await (await api.get(employeeApi)).json();
  const legacy = ["ガ-99", "カ\u3099-99"].map(employeeCode => ({
    employeeCode, employeeId: crypto.randomUUID(), name: "同姓 確認",
  }));
  legacy.push({ employeeCode: "old-blank", employeeId: crypto.randomUUID(), name: "　" });
  await page.route(employeeApi, route => route.fulfill({ json: { ...data, employees: [...data.employees, ...legacy] } }));
  await openEmployees(page);
  const search = page.getByRole("searchbox"), rows = page.getByRole("listitem");
  for (const query of ["ガ-99", "カ\u3099-99"]) {
    await search.fill(query);
    assert.equal(await rows.count(), 2);
    assert.equal(new Set((await rows.allInnerTexts()).map(s => s.normalize("NFC"))).size, 2);
  }
  const confirmations = [];
  for (const trigger of await rows.getByRole("button").all()) {
    await trigger.click();
    confirmations.push((await dialog.innerText()).normalize("NFC"));
    await button(dialog, "キャンセル").click();
  }
  assert.equal(new Set(confirmations).size, 2);
  await search.fill("old-blank");
  await employeeAction(page, "old-blank").click();
  assert.match(await dialog.innerText(), /氏名を表示できません/);
  await button(dialog, "キャンセル").click();
});

scenario("社員登録で空白・ソフトハイフンが違う人を候補と確認で区別し、選んだ社員だけを追加する", async ({ page, api, dialog, get }) => {
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  const ids = [];
  for (const [employeeCode, name] of [["name01", "候補検証 花子"], ["name02", "候補検証  花子"], ["name03", "候補検証 花\u00ad子"]]) {
    const response = await api.post(employeeApi, { headers: { "Idempotency-Key": crypto.randomUUID() },
      data: { expectedViewerEmployeeId: viewerEmployeeId, employeeCode, name, email: employeeCode + "@example.test" } });
    assert.equal(response.status(), 204);
    const employee = await registeredEmployee(api, employeeCode);
    assert.equal(employee.name, name);
    ids.push(employee.employeeId);
  }
  await openMemberDirectory(page);
  await button(page, "メンバーを追加").click();
  await page.getByRole("searchbox").fill("候補検証");
  const rows = page.getByRole("listitem");
  assert.equal(await rows.count(), ids.length);
  // 内部の文字列だけが違っても、利用者には同じ氏名に見える。識別表示を直接確認する。
  for (const id of ids) {
    const label = "［" + id.slice(0, 8) + "］";
    const row = rows.filter({ hasText: label });
    assert.equal(await row.count(), 1);
    await row.getByRole("button").click();
    await button(page, "チームに追加").click();
    assert.ok((await dialog.innerText()).includes(label));
    await button(dialog, id === ids.at(-1) ? "追加を確定" : "キャンセル").click();
  }
  await dialog.waitFor({ state: "hidden" });
  const { members } = await get("/members");
  assert.deepEqual(members.map(row => row.employeeId).filter(id => ids.includes(id)), [ids.at(-1)]);
});

scenario("社員登録の追加検証③ 改行入りの貼り付け・ドロップ・文字挿入は変換前に止める", async ({ page, dialog }) => {
  await openEmployees(page);
  let posts = 0;
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    return route.fulfill({ status: 400 });
  });
  await fillEmployee(page, "original");
  for (const field of ["社員ID", "氏名", "メールアドレス"]) {
    const input = dialog.getByLabel(field, { exact: true }), original = await input.inputValue();
    for (const how of ["paste", "drop", "insert"]) {
      await input.selectText();
      if (how === "insert") await page.keyboard.insertText("上段\n下段");
      else assert.ok(await input.evaluate((el, how) => {
        const data = new DataTransfer();
        data.setData("text/plain", "上段\r\n下段");
        const event = how === "paste" ? new ClipboardEvent(how, { bubbles: true, cancelable: true, clipboardData: data })
          : new DragEvent(how, { bubbles: true, cancelable: true, dataTransfer: data });
        return !el.dispatchEvent(event);
      }, how));
      assert.equal(await input.inputValue(), original);
      await button(dialog, "登録する").click();
      assert.match(await dialog.getByRole("alert").innerText(), /改行/);
      assert.equal(posts, 0);
      await input.fill("");
      await input.fill(original);
    }
  }
  await button(dialog, "登録する").click();
  await dialog.getByText("登録内容を確認してください。").waitFor();
  assert.equal(posts, 1);
});

scenario("社員登録の追加検証④ 低い画面で通信エラーを表示し、復帰後にEnterだけで再送しない", async ({ page, dialog }) => {
  await openEmployees(page);
  let status = 503, posts = 0;
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    return route.fulfill({ status, json: { code: "operation_reused" } });
  });
  for (const [width, height, result] of [[740, 360, 503], [320, 568, 503], [320, 568, 400], [740, 360, 409]]) {
    await page.setViewportSize({ width, height });
    status = result;
    await fillEmployee(page, "error-04");
    await dialog.getByLabel("メールアドレス").press("Enter");
    const warning = dialog.getByRole("alert");
    const visible = async () => {
      await warning.waitFor();
      assert.ok(await warning.evaluate(el => {
        const dialog = el.closest("dialog"), d = dialog.getBoundingClientRect();
        const controls = [el, ...dialog.querySelectorAll("button")];
        return el === document.activeElement && controls.every(control => {
          const r = control.getBoundingClientRect();
          return r.top >= d.top && r.bottom <= d.bottom;
        });
      }));
    };
    await visible();
    const count = posts;
    await page.route(grantApi, r => r.fulfill({ status: 503 }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(page, "再試行").click();
    await visible();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button(page, "社員を追加").waitFor();
    assert.equal(posts, count);
  }
});

scenario("社員登録で低い画面のダブルクリックを即時503後の再送に使わず、明示した再送だけ同じ操作で受け付ける", async ({ page, dialog, api }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await openEmployees(page);
  const code = "retry-click", keys = [];
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    return keys.length <= 2 ? route.fulfill({ status: 503 }) : route.continue();
  });
  await fillEmployee(page, code);
  const submit = button(dialog, "登録する");
  await submit.scrollIntoViewIfNeeded();
  const before = await submit.boundingBox();
  await submit.dblclick({ delay: 85 });
  const retry = button(dialog, "同じ内容で再送");
  await retry.waitFor();
  assert.equal(keys.length, 1);
  // タッチ操作の連打も含め、元の位置に再送や一覧へ戻る操作を置かない。
  for (const control of await dialog.getByRole("button").all()) {
    const after = await control.boundingBox();
    assert.ok(after.x + after.width <= before.x || after.x >= before.x + before.width ||
      after.y + after.height <= before.y || after.y >= before.y + before.height);
  }
  await retry.dblclick({ delay: 85 });
  await retry.waitFor();
  assert.equal(keys.length, 2);
  await retry.press("Enter");
  await page.getByText(/retry-click.*未招待で登録しました/).waitFor();
  assert.ok(keys[0]);
  assert.deepEqual(keys, [keys[0], keys[0], keys[0]]);
  await registeredEmployee(api, code);
});

scenario("社員登録で即時400の後は連打やEnterで再送せず、入力の修正後に新しい操作で送る", async ({ page, dialog }) => {
  await openEmployees(page);
  const keys = [];
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({ status: 400 });
  });
  for (const [width, height] of [[740, 360], [320, 568]]) {
    await page.setViewportSize({ width, height });
    keys.length = 0;
    await fillEmployee(page, "invalid-click");
    const submit = button(dialog, "登録する");
    await submit.dblclick({ delay: 85 });
    await dialog.getByRole("alert").waitFor();
    assert.equal(keys.length, 1);
    assert.ok(await submit.isDisabled());
    const input = dialog.getByLabel("氏名", { exact: true });
    await input.press("Enter");
    assert.equal(keys.length, 1);
    await input.fill("訂正後");
    await submit.click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(keys.length, 2);
    assert.notEqual(keys[0], keys[1]);
    await button(dialog, "キャンセル").click();
  }
});

scenario("社員登録の追加検証⑤ 即時の重複応答でも連続送信せず、社員IDの訂正で解除する", async ({ page, dialog }) => {
  await openEmployees(page);
  const keys = [];
  await page.route(employeeApi, route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({ status: 409, json: { code: "employee_code_taken" } });
  });
  await fillEmployee(page, "ガ-99");
  const submit = button(dialog, "登録する");
  await submit.dblclick({ delay: 85 });
  await dialog.getByRole("alert").waitFor();
  assert.equal(keys.length, 1);
  const code = dialog.getByLabel("社員ID", { exact: true });
  for (const value of [" ガ-99 ", "カ\u3099-99"]) {
    await code.fill(value);
    assert.ok(await submit.isDisabled());
    await code.press("Enter");
    assert.equal(keys.length, 1);
  }
  await code.fill("別ID");
  await submit.click();
  await dialog.getByRole("alert").waitFor();
  assert.equal(new Set(keys).size, 2);
});

const csvApi = employeeApi + "/import";
const csvColumns = "社員ID,氏名,メールアドレス\r\n";

async function selectCsv(dialog, data) {
  const picker = dialog.locator('input[type="file"]');
  await picker.setInputFiles({
    name: "社員.csv", mimeType: "text/csv",
    buffer: Buffer.isBuffer(data) ? data : Buffer.from("\ufeff" + csvColumns + data),
  });
  await dialog.getByRole("heading", { name: "取込内容の確認" }).waitFor();
}

scenario("社員CSVの行エラーを訂正して登録し、結果から選択と一覧に戻る", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByRole("searchbox").fill("leader");
  const sent = [];
  page.on("request", request => { if (request.url() === csvApi) sent.push(request.method()); });
  await button(page, "CSVで登録").click();
  const download = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "テンプレートをダウンロード" }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "社員登録テンプレート.csv");
  const { readFile } = await import("node:fs/promises");
  assert.equal(await readFile(await file.path(), "utf8"), "\ufeff" + csvColumns);
  await selectCsv(dialog, "leader,既存,old@example.test\nガ,社員,bad\nカ\u3099,同名,ok@example.test\n\n");
  await dialog.getByText(/2行目.*登録済み/).waitFor();
  await dialog.getByText(/3行目.*メールアドレス.*重複/).waitFor();
  await dialog.getByText(/4行目.*重複/).waitFor();
  await dialog.getByText(/5行目.*3列/).waitFor();
  assert.ok(await button(dialog, "登録する").isDisabled());
  const chooser = page.waitForEvent("filechooser");
  await button(dialog, "CSVを選び直す").click();
  await (await chooser).setFiles({ name: "修正.csv", mimeType: "text/csv",
    buffer: Buffer.from(csvColumns + '000csv01,"鈴木, 一",first@example.test\r\n000csv02,佐藤,second@example.test\r\n') });
  await dialog.getByText("鈴木, 一", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("alert").count(), 0);
  assert.deepEqual(sent, []);
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  await button(dialog, "登録する").click();
  await dialog.getByText("2人を登録しました。").waitFor();
  assert.equal((await registeredEmployee(api, "000csv01")).name, "鈴木, 一");
  await registeredEmployee(api, "000csv02");
  await button(dialog, "閉じる").click();
  await button(dialog, "CSVファイルを選択").waitFor();
  assert.equal(await dialog.locator("input").inputValue(), "");
  await page.keyboard.press("Escape");
  await employeeAction(page, "000csv02").waitFor();
  assert.equal(await page.getByRole("searchbox").inputValue(), "");
  assert.equal(await page.getByText("first@example.test").count(), 0);
  assert.deepEqual(sent, ["POST"]);
});

scenario("社員CSVの確認後に別の登録が確定しても新規分を残さず行番号を示す", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  await selectCsv(dialog, "csv-ok,対象,ok@example.test\ncsv-race,競合,other@example.test");
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  const manual = await api.post(employeeApi, {
    data: { expectedViewerEmployeeId: viewerEmployeeId, employeeCode: "csv-race", name: "先行", email: "other@example.test" },
    headers: { "Idempotency-Key": crypto.randomUUID() },
  });
  assert.equal(manual.status(), 204);
  await button(dialog, "登録する").click();
  await dialog.getByText(/3行目.*登録済み/).waitFor();
  assert.ok(await button(dialog, "登録する").isDisabled());
  await button(dialog, "キャンセル").click();
  await employeeAction(page, "csv-race").waitFor();
  const { employees } = await (await api.get(employeeApi)).json();
  assert.equal(employees.some(row => row.employeeCode === "csv-ok"), false);
  assert.equal(employees.find(row => row.employeeCode === "csv-race").name, "先行");
});

scenario("社員CSVの応答喪失後に明示再送し、再取得失敗後も結果を戻す", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  await selectCsv(dialog, "csv-retry,再送,again@example.test");
  const check = await dropFirstResponse(page, csvApi, 204);
  await button(dialog, "登録する").click();
  await dialog.getByText(/登録結果を確認できません/).waitFor();
  await registeredEmployee(api, "csv-retry");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(dialog, "同じ内容で再送").waitFor();
  await page.route(grantApi, route => route.abort(), { times: 1 });
  await button(dialog, "同じ内容で再送").click();
  await page.getByText("前回の社員登録は完了しています。").waitFor();
  await button(page, "再試行").click();
  await dialog.getByText(/1人は前回の操作で登録済み/).waitFor();
  await registeredEmployee(api, "csv-retry");
  check();
});

scenario("社員CSVの即時失敗時は自動再送せず別タブで社員が変わればファイルを破棄する", async ({ page, dialog }) => {
  await openEmployees(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await button(page, "CSVで登録").click();
  await selectCsv(dialog, "csv-expire,交代,expired@example.test");
  let calls = 0;
  await page.route(csvApi, route => {
    calls++;
    return route.fulfill({ status: 503 });
  });
  await button(dialog, "登録する").dblclick({ delay: 80 });
  await dialog.getByRole("alert").waitFor();
  await page.keyboard.press("Enter");
  assert.equal(calls, 1);
  const other = await page.context().newPage();
  await signIn(other, "one");
  await page.getByText("社員管理は会社管理者のみ利用できます。").waitFor();
  assert.equal(await page.locator('input[type="file"]').count(), 0);
  await signIn(other, "leader");
  await button(page, "CSVで登録").click();
  await button(dialog, "CSVファイルを選択").waitFor();
  assert.doesNotMatch(await dialog.innerText(), /csv-expire|expired@|結果を確認できません/);
  assert.equal(calls, 1);
});

scenario("社員CSVのShift_JISをブラウザとAPIで同じ値に復元する", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  await selectCsv(dialog, Buffer.from("8ed088f549442c8e8196bc2c8381815b838b83418368838c83580d0a3031302c8e5293632c6140622e6a70", "hex"));
  await dialog.getByText("山田", { exact: true }).waitFor();
  await button(dialog, "登録する").click();
  await dialog.getByText("1人を登録しました。").waitFor();
  assert.equal((await registeredEmployee(api, "010")).name, "山田");
});

scenario("社員CSVの上限1MiBと千人をNginx経由で一括登録し超過分を拒否する", async ({ api }) => {
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  const post = data => api.post(csvApi, { data: Buffer.from(data), headers: {
    "Content-Type": "text/csv", "Idempotency-Key": crypto.randomUUID(), "X-Expected-Viewer-Employee-Id": viewerEmployeeId,
  } });
  const full = csvColumns + Array.from({ length: 1000 }, (_, i) => "csv-bulk-" + i + ",一括,a" + i + "@example.test").join("\n");
  const limit = full + " ".repeat(1024 * 1024 - Buffer.byteLength(full));
  assert.equal((await post(full + "\nextra,余分,extra@example.test")).status(), 400);
  assert.equal((await post(limit + "\n")).status(), 413);
  assert.equal((await post(limit)).status(), 204);
  const { employees } = await (await api.get(employeeApi)).json();
  assert.equal(employees.filter(row => row.employeeCode.startsWith("csv-bulk-")).length, 1000);
});

scenario("社員CSVの結果不明で両方の操作を表示し、一覧に戻ると社員IDの照合件数だけを案内する", async ({ page, dialog }) => {
  await openEmployees(page);
  const posts = [];
  await page.route(csvApi, async route => {
    posts.push(route.request().headers()["idempotency-key"]);
    if (posts.length === 1) assert.equal((await route.fetch()).status(), 204);
    await route.abort();
  });
  for (const [i, width, height] of [[1, 640, 360], [2, 320, 480]]) {
    await page.setViewportSize({ width, height });
    await page.getByRole("searchbox").fill("leader");
    await button(page, "CSVで登録").click();
    await selectCsv(dialog, ["a", "b", "c"].map(code => "check-" + i + code + ",確認,check@example.test").join("\n"));
    await button(dialog, "登録する").press("Enter");
    const alert = dialog.getByRole("alert");
    await alert.waitFor();
    assert.ok(await alert.evaluate(node => document.activeElement === node));
    for (const element of [alert, button(dialog, "同じ内容で再送"), button(dialog, "一覧に戻る")]) {
      assert.ok(await element.evaluate(node => {
        const modal = node.closest("dialog").getBoundingClientRect(), rect = node.getBoundingClientRect();
        return rect.top >= modal.top && rect.bottom <= modal.bottom;
      }));
    }
    await page.keyboard.press("Enter");
    if (i === 1) await button(dialog, "一覧に戻る").click();
    else await page.keyboard.press("Escape");
    await page.locator("main").getByText(/登録結果を確認できません。現在の一覧/).waitFor();
    assert.match(await page.locator("main").getByRole("alert").innerText(), i === 1 ? /3件中3件/ : /3件中0件/);
    assert.equal(await page.getByRole("searchbox").inputValue(), "");
    assert.equal(posts.length, i);
  }
  assert.equal(new Set(posts).size, 2);
});

scenario("社員CSVの保存を保留中は再送と取り消しを止め、サーバーの入力エラーも対象行に戻す", async ({ page, dialog }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  const source = "csv-01a,確認,a@example.test\ncsv-01b,確認,b@example.test";
  await selectCsv(dialog, source);
  await cancelBack(page);
  const release = Promise.withResolvers(), posted = Promise.withResolvers();
  const keys = [];
  await page.route(csvApi, async route => {
    keys.push(route.request().headers()["idempotency-key"]);
    posted.resolve();
    await release.promise;
    if (keys.length > 1) return route.fulfill({ status: 401 });
    await route.fulfill({ status: 400, json: { code: "invalid_csv", issues: [{ line: 3, code: "email" }] } });
  });
  try {
    await button(dialog, "登録する").dblclick();
    await posted.promise;
    await page.keyboard.press("Escape");
    await cancelBack(page);
    const read = page.waitForResponse(employeeApi);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await read;
    await button(dialog, "登録中…").waitFor();
    assert.ok(await button(dialog, "キャンセル").isDisabled());
    assert.ok(await dialog.locator('input[type="file"]').isDisabled());
    assert.equal(keys.length, 1);
  } finally {
    release.resolve();
  }
  await dialog.getByRole("alert").waitFor();
  assert.match(await dialog.getByRole("alert").innerText(), /3行目.*メールアドレス/);
  assert.ok(await button(dialog, "登録する").isDisabled());
  await selectCsv(dialog, source.replace("b@example", "changed@example"));
  await button(dialog, "登録する").click();
  await page.waitForURL(base + "/login");
  assert.equal(keys.length, 2);
  assert.equal(new Set(keys).size, 2);
});

// 一度復帰しても、開いている同じCSVの保存結果を次の取得失敗で失わない。
async function failCsvRefresh(page) {
  await page.route(grantApi, route => route.fulfill({ status: 503 }), { times: 1 });
  const failed = page.waitForResponse(r => r.url() === grantApi && r.status() === 503);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await failed;
  await button(page, "再試行").waitFor();
  return page.locator("main").getByRole("alert").innerText();
}

scenario("社員CSVの登録成功と一覧の再失敗を区別して閉じた後は案内を残さない", async ({ page, dialog, api }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  await selectCsv(dialog, "csv-persist,保存確認,user@example.test");
  let posts = 0;
  page.on("request", req => { if (req.url() === csvApi) posts++; });
  await page.route(grantApi, route => route.abort(), { times: 1 });
  await button(dialog, "登録する").click();
  const saved = "社員の登録は完了しています。";
  await page.getByText(saved).waitFor();
  await button(page, "再試行").click();
  await dialog.getByText("1人を登録しました。").waitFor();
  const failure = await failCsvRefresh(page);
  assert.ok(failure.includes(saved));
  assert.doesNotMatch(failure, /csv-persist|保存確認|user@/);
  await button(page, "再試行").click();
  await button(dialog, "閉じる").click();
  await button(dialog, "CSVファイルを選択").waitFor();
  assert.ok(!(await failCsvRefresh(page)).includes(saved));
  await button(page, "再試行").click();
  await button(dialog, "キャンセル").click();
  await registeredEmployee(api, "csv-persist");
  assert.equal(posts, 1);
});

scenario("社員CSVの競合後も新しい重複を全行に表示して再取得失敗中の案内を保持する", async ({ page, dialog, api }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  const codes = ["csv-first", "csv-next"];
  await selectCsv(dialog, codes.map(code => code + ",同名,csv@example.test").join("\n"));
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  async function add(employeeCode) {
    const response = await api.post(employeeApi, { headers: { "Idempotency-Key": crypto.randomUUID() },
      data: { expectedViewerEmployeeId: viewerEmployeeId, employeeCode, name: "別の登録", email: "other@example.test" } });
    assert.equal(response.status(), 204);
  }
  await add(codes[0]);
  await button(dialog, "登録する").click();
  await dialog.getByText(/2行目.*登録済み/).waitFor();
  assert.equal(await dialog.getByRole("listitem").count(), 1);
  await add(codes[1]);
  const failure = await failCsvRefresh(page);
  await button(page, "再試行").click();
  await dialog.getByText(/2行目.*登録済み/).waitFor();
  assert.equal(await dialog.getByRole("listitem").count(), 2);
  assert.match(await dialog.getByRole("alert").innerText(), /3行目.*登録済み/);
  assert.match(failure, /すでに登録されています/);
  assert.ok(await button(dialog, "登録する").isDisabled());
  await selectCsv(dialog, "csv-corrected,修正後,ok@example.test");
  assert.ok(await button(dialog, "登録する").isEnabled());
  assert.doesNotMatch(await failCsvRefresh(page), /すでに登録されています/);
  await button(page, "再試行").click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await button(page, "CSVで登録").evaluate(node => node === document.activeElement));
});

async function checkCsvAlert(dialog, labels) {
  const alert = dialog.getByRole("alert");
  await alert.waitFor();
  for (const element of [alert, ...labels.map(label => button(dialog, label))]) {
    assert.ok(await element.evaluate(node => {
      const modal = node.closest("dialog").getBoundingClientRect(), rect = node.getBoundingClientRect();
      return rect.top >= modal.top && rect.bottom <= modal.bottom && rect.left >= modal.left && rect.right <= modal.right;
    }), await element.innerText());
  }
  assert.ok(await alert.evaluate(node => node === document.activeElement));
}

scenario("社員CSVの選択エラーでも再選択とキャンセルを同時に表示する", async ({ page, dialog }) => {
  await openEmployees(page);
  let posts = 0;
  await page.route(csvApi, route => {
    posts++;
    return route.fulfill({ status: posts % 2 ? 413 : 400, json: { code: "invalid_csv", issues: [{ line: 99, code: "name" }] } });
  });
  for (const [width, height] of [[640, 320], [320, 480]]) {
    await page.setViewportSize({ width, height });
    await button(page, "CSVで登録").click();
    for (const source of ["local", "413", "400"]) {
      const before = posts;
      if (source === "local") {
        await dialog.locator("input[type=file]").setInputFiles({
          name: "容量超過.csv", mimeType: "text/csv", buffer: Buffer.alloc(1024 * 1024 + 1, 65),
        });
      } else {
        await selectCsv(dialog, "csv-small,確認,a@example.test");
        await button(dialog, "登録する").press("Enter");
      }
      for (const retry of [false, true]) {
        if (retry) {
          await failCsvRefresh(page);
          await button(page, "再試行").click();
        }
        await checkCsvAlert(dialog, ["CSVファイルを選択", "キャンセル"]);
        assert.match(await dialog.getByRole("alert").innerText(), source === "400" ? /選び直し/ : /1 MiB/);
        await page.keyboard.press("Enter");
        assert.equal(posts, before + (source === "local" ? 0 : 1));
      }
      if (source === "local") {
        await button(dialog, "キャンセル").click();
        await dialog.waitFor({ state: "hidden" });
        assert.ok(await button(page, "CSVで登録").evaluate(node => node === document.activeElement));
        await button(page, "CSVで登録").click();
      }
    }
    const chooser = page.waitForEvent("filechooser");
    await button(dialog, "CSVファイルを選択").click();
    await (await chooser).setFiles({ name: "訂正.csv", mimeType: "text/csv", buffer: Buffer.from(csvColumns + "csv-ok2,確認,b@example.test") });
    await button(dialog, "登録する").waitFor();
    assert.ok(await button(dialog, "登録する").isEnabled());
    assert.equal(await dialog.getByRole("alert").count(), 0);
    await button(dialog, "キャンセル").click();
    await button(page, "CSVで登録").waitFor();
  }
  assert.equal(posts, 4);
});

scenario("社員CSVの破損箇所と不正な社員IDの末尾を識別して送信を止める", async ({ page, dialog, api }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  let posts = 0;
  page.on("request", req => { if (req.url() === csvApi) posts++; });
  const damaged = Buffer.concat([Buffer.from(csvColumns + 'csv-bad,"田中\r\n花子",a@b.'), Buffer.from([0xff])]);
  await selectCsv(dialog, damaged);
  const alert = dialog.getByRole("alert");
  assert.match(await alert.innerText(), /3行目.*UTF-8/);
  assert.doesNotMatch(await alert.innerText(), /引用符/);
  const { viewerEmployeeId } = await (await api.get(employeeApi)).json();
  const reply = await api.post(csvApi, { data: damaged, headers: {
    "Content-Type": "text/csv", "Idempotency-Key": crypto.randomUUID(), "X-Expected-Viewer-Employee-Id": viewerEmployeeId,
  } });
  assert.equal(reply.status(), 400);
  assert.deepEqual(await reply.json(), { code: "invalid_csv", issues: [{ line: 3, code: "encoding" }] });
  const longCode = "A".repeat(127) + "𠮷".repeat(100) + "B".repeat(126) + "\t";
  await selectCsv(dialog, "leader\t,入力,a@b.jp\nleader\ufeff,入力,b@b.jp\nleader,既存,c@b.jp\n" + longCode + ",長いID,d@b.jp");
  await dialog.getByText("leader〔U+0009〕", { exact: true }).waitFor();
  await dialog.getByText("leader〔U+FEFF〕", { exact: true }).waitFor();
  await dialog.getByText("A".repeat(127) + "…" + "B".repeat(126) + "〔U+0009〕", { exact: true }).waitFor();
  assert.doesNotMatch(await alert.innerText(), /[23]行目.*登録済み/);
  assert.match(await alert.innerText(), /4行目.*登録済み/);
  assert.ok(await button(dialog, "登録する").isDisabled());
  assert.equal(posts, 0);
});

scenario("社員CSVの入力不備と操作欄は低い画面でも再試行前後に一緒に見える", async ({ page, dialog }) => {
  await openEmployees(page);
  let posts = 0;
  await page.route(csvApi, route => {
    posts++;
    return route.fulfill({ status: 400, json: { code: "invalid_csv", issues: [{ line: 3, code: "email" }] } });
  });
  for (const [width, height] of [[640, 320], [320, 480]]) {
    await page.setViewportSize({ width, height });
    await button(page, "CSVで登録").click();
    await selectCsv(dialog, "csv-view1,確認,a@example.test\ncsv-view2,確認,b@example.test");
    await button(dialog, "登録する").press("Enter");
    const alert = dialog.getByRole("alert");
    for (const again of [false, true]) {
      if (again) {
        await failCsvRefresh(page);
        await button(page, "再試行").click();
      }
      await alert.waitFor();
      assert.match(await alert.innerText(), /3行目.*メールアドレス/);
      await checkCsvAlert(dialog, ["CSVを選び直す", "キャンセル", "登録する"]);
      await page.keyboard.press("Enter");
      assert.ok(await button(dialog, "登録する").isDisabled());
    }
    await button(dialog, "キャンセル").click();
  }
  assert.equal(posts, 2);
});

scenario("社員CSVの複合エラーと破損行に具体的な理由を表示し送信しない", async ({ page, dialog }) => {
  await openEmployees(page);
  await button(page, "CSVで登録").click();
  let posts = 0;
  page.on("request", req => { if (req.url() === csvApi) posts++; });
  const duplicate = "カ\u3099,名前,a@example.test\nガ,別名,b@example.test\n";
  await selectCsv(dialog, duplicate + 'A　B,名前,c@example.test\n"不正');
  const alert = dialog.getByRole("alert");
  for (const pattern of [/2行目.*重複/, /3行目.*重複/, /4行目.*半角スペース1個/, /5行目.*引用符/]) {
    assert.match(await alert.innerText(), pattern);
  }
  await selectCsv(dialog, Buffer.concat([Buffer.from(csvColumns + duplicate), Buffer.from([0xff])]));
  assert.match(await alert.innerText(), /4行目.*UTF-8/);
  assert.ok(await button(dialog, "登録する").isDisabled());
  assert.equal(posts, 0);
});

const invitationApi = employeeApi + "/invitations";

async function openInvitations(page, api) {
  const employeeCode = "inv-" + crypto.randomUUID().slice(0, 8);
  const email = crypto.randomUUID() + "@example.test";
  const directory = await (await api.get(employeeApi)).json();
  const response = await api.post(employeeApi, {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    data: { expectedViewerEmployeeId: directory.viewerEmployeeId, employeeCode, name: "招待 花子", email },
  });
  assert.equal(response.status(), 204);
  await openEmployees(page);
  await page.getByRole("link", { name: "招待管理", exact: true }).click();
  const search = page.getByRole("searchbox");
  await search.fill(employeeCode);
  const row = page.getByRole("listitem").filter({ hasText: email });
  await row.getByText("未招待", { exact: true }).waitFor();
  return { row, search, start: row.getByRole("button"), employeeCode, email };
}

async function invitationLink(api, email) {
  const mailbox = "http://localhost:8407/api/v1/";
  const messages = (await (await api.get(mailbox + "messages")).json()).messages;
  const found = messages.filter(m => m.To.some(recipient => recipient.Address === email));
  assert.equal(found.length, 1);
  const mail = await (await api.get(mailbox + "message/" + found[0].ID)).json();
  assert.ok(mail.Text.includes(company));
  const url = mail.Text.match(/http:\/\/localhost:3407\/set-password#invite=[\w-]{43}/)?.[0];
  assert.ok(url);
  return url;
}

scenario("招待管理で絞り込み・送信・受信・初回設定・社員ログインと使用済みリンクを確認する", async ({ page, api, dialog }) => {
  const { row, start, email, employeeCode } = await openInvitations(page, api);
  await page.getByRole("button", { name: /^未招待1$/ }).click();
  await start.click();
  await dialog.getByText(email, { exact: true }).waitFor();
  await button(dialog, "招待メールを送る").click();
  await page.getByText("招待メールを送信しました。").waitFor();
  assert.equal(await row.count(), 0);
  await page.getByRole("button", { name: /^招待済み1$/ }).click();
  await row.getByText("設定待ち").waitFor();
  assert.equal(await start.count(), 0);
  const link = await invitationLink(api, email);
  const guest = await page.context().browser().newContext({ viewport: { width: 360, height: 640 } });
  try {
    const signup = await guest.newPage();
    signup.setDefaultTimeout(9000);
    const chosen = crypto.randomUUID();
    let attempts = 0;
    signup.on("request", req => {
      if (req.url().endsWith("/api/auth/activate")) attempts++;
    });
    await signup.goto(link, { waitUntil: "networkidle" });
    const passwordInput = signup.getByLabel("新しいパスワード");
    const repeat = signup.getByLabel("確認用パスワード");
    await passwordInput.fill(chosen);
    await repeat.fill(chosen + "x");
    await button(signup, "設定する").click();
    await signup.getByText("パスワードが一致しません。").waitFor();
    assert.ok(await repeat.evaluate(el => el === document.activeElement));
    for (const type of ["paste", "drop", "beforeinput"]) {
      await repeat.fill(chosen);
      await repeat.evaluate((el, event) => {
        const transfer = new DataTransfer();
        transfer.setData("text/plain", "改\n行");
        const opts = { bubbles: true, cancelable: true };
        el.dispatchEvent(event === "paste" ? new ClipboardEvent(event, { ...opts, clipboardData: transfer })
          : event === "drop" ? new DragEvent(event, { ...opts, dataTransfer: transfer })
          : new InputEvent(event, { ...opts, data: "改\n行" }));
      }, type);
      assert.equal(await repeat.inputValue(), "");
      await button(signup, "設定する").click();
    }
    assert.equal(attempts, 0);
    await repeat.fill(chosen);
    await button(signup, "設定する").click();
    await signup.getByText("パスワードを設定しました", { exact: true }).waitFor();
    assert.equal(attempts, 1);
    assert.equal((await signup.request.get(base + "/api/auth/session")).status(), 401);
    await signup.locator('[name="companyId"]').fill(company);
    await signup.locator('[name="employeeId"]').fill(employeeCode);
    await signup.locator('[name="password"]').fill(chosen);
    await button(signup, "ログイン").click();
    await signup.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
    await signup.goto(link, { waitUntil: "networkidle" });
    await passwordInput.fill(chosen);
    await repeat.fill(chosen);
    await button(signup, "設定する").click();
    await signup.getByText(/リンクが無効/).waitFor();
  } finally {
    await guest.close();
  }
  await button(page, "一覧を更新").click();
  await page.getByRole("button", { name: /^利用開始済み1$/ }).click();
  await row.getByText("利用開始済み").waitFor();
  assert.equal(await start.count(), 0);
  await registeredEmployee(api, employeeCode);
});

scenario("招待管理の連続クリック・復帰・取り消しと別タブの社員交代を確認する", async ({ page, api, dialog }) => {
  const { start, email } = await openInvitations(page, api);
  let posts = 0;
  page.on("request", req => { if (req.method() === "POST" && req.url() === invitationApi) posts++; });
  for (const [width, height] of [[1280, 780], [320, 540], [640, 360]]) {
    await page.setViewportSize({ width, height });
    await start.scrollIntoViewIfNeeded();
    const box = await start.boundingBox();
    await start.dblclick();
    const confirm = button(dialog, "招待メールを送る");
    await confirm.waitFor();
    const send = await confirm.boundingBox();
    assert.ok(send.x + send.width <= box.x || send.y + send.height <= box.y || box.y + box.height <= send.y);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (width === 320) {
      await page.route(invitationApi, route => route.fulfill({ status: 503 }), { times: 1 });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button(page, "再試行").click();
      await confirm.waitFor();
    }
    if (width === 1280) await button(dialog, "キャンセル").click();
    else await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await start.evaluate(el => el === document.activeElement));
  }
  await start.click();
  const tab = await page.context().newPage();
  try {
    await signIn(tab, "one");
    await page.bringToFront();
    await page.getByText("招待管理は会社管理者のみ利用できます。").waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await page.getByText(email).count(), 0);
    await signIn(tab, "leader");
    await page.bringToFront();
    await page.getByRole("searchbox").waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(posts, 0);
  } finally {
    await tab.close();
  }
});

scenario("招待管理の送信後に応答が消えても一覧取得だけを再試行する", async ({ page, api, dialog }) => {
  const { start, row, email, search } = await openInvitations(page, api);
  let posts = 0, failRead = true;
  await page.route(invitationApi, async route => {
    if (route.request().method() === "POST") {
      posts++;
      const response = await route.fetch();
      assert.equal(response.status(), 204);
      return route.abort("failed");
    }
    if (posts && failRead) {
      failRead = false;
      return route.fulfill({ status: 503 });
    }
    return route.continue();
  });
  await start.click();
  await button(dialog, "招待メールを送る").click();
  await page.getByRole("alert").getByText(/送信結果を確認できません/).waitFor();
  await button(page, "再試行").click();
  await row.getByText("設定待ち").waitFor();
  assert.equal(await search.inputValue(), "");
  await page.getByRole("status").getByText(/送信結果を確認できません/).waitFor();
  assert.equal(posts, 1);
  await invitationLink(api, email);
});

scenario("招待管理で送信中の再取得・Esc・多重送信を抑止し、確定後の一覧取得失敗と区別する", async ({ page, api, dialog }) => {
  const { start, row } = await openInvitations(page, api);
  let posts = 0, done = false;
  const { promise, resolve } = Promise.withResolvers();
  await page.route(invitationApi, async route => {
    if (route.request().method() === "POST") {
      posts++;
      const response = await route.fetch();
      await promise;
      done = true;
      return route.fulfill({ response });
    }
    if (done) return route.fulfill({ status: 503 });
    return route.continue();
  });
  await start.click();
  await button(dialog, "招待メールを送る").dblclick();
  try {
    await button(dialog, "送信中…").waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(dialog, "送信中…").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await button(dialog, "キャンセル").isDisabled());
    assert.ok(await button(dialog, "送信中…").isDisabled());
    assert.equal(await page.locator("main a[href]").count(), 0);
  } finally {
    resolve();
  }
  await button(page, "再試行").waitFor();
  await page.getByRole("alert").getByText("招待メールを送信しました。").waitFor();
  await page.unroute(invitationApi);
  await button(page, "再試行").click();
  await row.getByText("設定待ち").waitFor();
  await page.getByRole("status").getByText("招待メールを送信しました。").waitFor();
  assert.equal(posts, 1);
});

scenario("招待管理の期限切れは再発行でき、別タブで確定したら開いていた確認を破棄する", async ({ page, api, dialog }) => {
  await openEmployees(page);
  await page.getByRole("link", { name: "招待管理", exact: true }).click();
  const row = page.getByRole("listitem").filter({ hasText: "waiting" });
  await row.getByText("期限切れ").waitFor();
  const data = await (await api.get(invitationApi)).json();
  const target = data.employees.find(e => e.employeeCode === "waiting");
  assert.ok(target.expired);
  await row.getByRole("button", { name: /再発行/ }).click();
  await button(dialog, "再発行して送る").waitFor();
  const tab = await page.context().newPage();
  try {
    await tab.goto(base + "/employees/invitations", { waitUntil: "networkidle" });
    const same = tab.getByRole("listitem").filter({ hasText: "waiting" });
    await same.getByRole("button", { name: /再発行/ }).click();
    await button(panel(tab), "再発行して送る").click();
    await same.getByText("設定待ち").waitFor();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await row.getByText("設定待ち").waitFor();
    assert.equal(await dialog.count(), 0);
    await page.getByText(/招待状況が変わったため/).waitFor();
    assert.ok(await page.getByRole("heading", { name: "招待管理" }).evaluate(el => el === document.activeElement));
    const after = (await (await api.get(invitationApi)).json()).employees.find(e => e.employeeId === target.employeeId);
    assert.notEqual(after.invitedAt, target.invitedAt);
    assert.equal(after.expired, false);
    await invitationLink(api, target.email);
  } finally {
    await tab.close();
  }
});

// 実際の画面で通信順・版・旧データを固定し、一覧の復帰と送信回数を確認する。
function invitationFixture(name = "管理者") {
  const viewerEmployeeId = crypto.randomUUID();
  return { viewerEmployeeId, employees: [
    { employeeId: viewerEmployeeId, employeeCode: "admin", name, email: "admin@example.test",
      invitedAt: null, status: "active", expired: false },
    { employeeId: crypto.randomUUID(), employeeCode: "001", name: "対象社員", email: "one@example.test",
      invitedAt: null, status: "uninvited", expired: false },
  ] };
}

async function checkLateDenial(page, mode, status, first) {
  const before = invitationFixture(), after = invitationFixture("次の管理者");
  const releasePost = Promise.withResolvers(), releaseRead = Promise.withResolvers();
  let switched = false, posts = 0;
  async function respond(route) {
    if (route.request().method() === "POST") {
      posts++;
      await releasePost.promise;
      return route.fulfill({ status });
    }
    const data = switched ? after : before;
    if (switched) await releaseRead.promise;
    return route.fulfill({ json: route.request().url() === grantApi
      ? { viewerEmployeeId: data.viewerEmployeeId, grantedEmployeeIds: [] } : data });
  }
  const invite = mode === "招待";
  const path = invite ? invitationApi : employeeApi;
  const endpoints = invite ? [path] : [path, grantApi, csvApi];
  for (const url of endpoints) await page.route(url, respond);
  try {
    await page.goto(base + (invite ? "/employees/invitations" : "/employees"), { waitUntil: "networkidle" });
    const dialog = panel(page);
    if (invite) await page.getByRole("button", { name: /招待する/ }).click();
    else if (mode === "CSV") {
      await button(page, "CSVで登録").click();
      await selectCsv(dialog, "A2,確認,test@example.test");
    } else await fillEmployee(page, "A2");
    const sent = page.waitForRequest(req => endpoints.includes(req.url()) && req.method() === "POST");
    await button(dialog, invite ? "招待メールを送る" : "登録する").click();
    const request = await sent;
    switched = true;
    const read = page.waitForRequest(req => req.url() === path && req.method() === "GET");
    await page.evaluate(() => {
      const channel = new BroadcastChannel("team-task-board-login");
      channel.postMessage("login");
      channel.close();
    });
    await read;
    await page.getByText("社員情報を確認中…").waitFor();
    const next = page.getByText("次の管理者", { exact: true });
    if (first === "POST") {
      releasePost.resolve();
      assert.equal((await request.response()).status(), status);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      releaseRead.resolve();
    } else {
      releaseRead.resolve();
      await next.waitFor();
      releasePost.resolve();
    }
    await next.waitFor();
    await page.waitForLoadState("networkidle");
    assert.ok(await next.isVisible());
    assert.equal(await dialog.count(), 0);
    assert.equal(await page.locator("main").getByRole("alert").count(), 0);
    assert.equal(posts, 1);
  } finally {
    releaseRead.resolve();
    releasePost.resolve();
    for (const url of endpoints) await page.unroute(url, respond);
  }
}

scenario("招待管理の本人確認中に前の管理者の拒否が届いても新しい一覧を表示する", async ({ page }) => {
  for (const mode of ["招待", "手入力", "CSV"]) {
    await checkLateDenial(page, mode, 403, "POST");
    await checkLateDenial(page, mode, 401, "POST");
    await checkLateDenial(page, mode, 403, "GET");
  }
});

scenario("招待管理の送信結果不明は別の確認を開いて取り消しても消えない", async ({ page, dialog }) => {
  const data = invitationFixture();
  data.employees.push({ ...data.employees[1], employeeId: crypto.randomUUID(), employeeCode: "002", email: "two@example.test" });
  let posts = 0, fail = false;
  await page.route(invitationApi, route => {
    if (route.request().method() === "GET") return route.fulfill(fail ? { status: 503 } : { json: data });
    posts++;
    return route.abort("failed");
  });
  await page.goto(base + "/employees/invitations", { waitUntil: "networkidle" });
  const first = page.getByRole("button", { name: /招待する.*001/ });
  const second = page.getByRole("button", { name: /招待する.*002/ });
  await first.click();
  await button(dialog, "招待メールを送る").click();
  const message = page.getByRole("status").filter({ hasText: /送信結果を確認できません/ });
  await message.waitFor();
  for (const opener of [second, first]) {
    await opener.click();
    await dialog.waitFor();
    if (opener === second) await page.keyboard.press("Escape");
    else await button(dialog, "キャンセル").click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await opener.evaluate(el => el === document.activeElement));
    assert.ok(await message.isVisible());
    assert.match(await message.innerText(), /001/);
  }
  fail = true;
  await button(page, "一覧を更新").click();
  await page.getByRole("alert").getByText(/送信結果を確認できません/).waitFor();
  fail = false;
  await button(page, "再試行").click();
  await message.waitFor();
  assert.equal(posts, 1);
});

scenario("招待管理の送信成功は同じ発行回だけに表示し、再取得失敗でも復活しない", async ({ page, dialog }) => {
  const message = page.getByText("招待メールを送信しました。", { exact: true });
  for (const change of ["再発行", "利用開始", "期限切れ", "宛先変更", "最初の取得前に再発行", "日時欠落"]) {
    const data = invitationFixture(), row = data.employees[1];
    const sent = "2026-12-01T00:00:00.000Z", later = "2026-12-05T00:00:00.000Z";
    let posts = 0, fail = false;
    await page.route(invitationApi, route => {
      if (route.request().method() === "GET") return route.fulfill(fail ? { status: 503 } : { json: data });
      posts++;
      row.status = "invited";
      row.invitedAt = change === "最初の取得前に再発行" ? later : sent;
      return route.fulfill({ status: 204, headers: change === "日時欠落" ? {} : { "Invitation-Sent-At": sent } });
    });
    await page.goto(base + "/employees/invitations", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /招待する/ }).click();
    await button(dialog, "招待メールを送る").click();
    await page.getByText("設定待ち").waitFor();
    if (change === "日時欠落") {
      assert.ok(await page.getByText(/送信結果を確認できません/).isVisible());
    } else {
      if (row.invitedAt === sent) {
        await message.waitFor();
        if (change === "利用開始") row.status = "active";
        if (change === "期限切れ") row.expired = true;
        if (change === "宛先変更") row.email = "updated@example.test";
        if (change === "再発行") row.invitedAt = later;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByRole("searchbox").waitFor();
      }
      assert.equal(await message.count(), 0, change);
      fail = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button(page, "再試行").waitFor();
      assert.equal(await message.count(), 0);
      fail = false;
      await button(page, "再試行").click();
      await page.getByRole("searchbox").waitFor();
      assert.equal(await message.count(), 0);
    }
    assert.equal(posts, 1);
    await page.unroute(invitationApi);
  }
});

scenario("招待管理の長い宛先でも小画面で確認の先頭からボタンまで読める", async ({ page, dialog }) => {
  const data = invitationFixture();
  const row = data.employees[1];
  row.name = "苗".repeat(100);
  row.employeeCode = "ID".repeat(32);
  row.email = "a".repeat(64) + "@" + "b".repeat(62) + "." + "c".repeat(62) + "." + "d".repeat(63);
  await page.route(invitationApi, route => route.fulfill({ json: data }));
  await page.goto(base + "/employees/invitations", { waitUntil: "networkidle" });
  for (const [width, height] of [[320, 480], [640, 320]]) {
    await page.setViewportSize({ width, height });
    const start = page.getByRole("button", { name: /招待する/ });
    await start.click();
    await dialog.getByText(row.employeeCode, { exact: true }).waitFor();
    assert.ok(await dialog.evaluate(el => el.scrollTop === 0 && el.scrollWidth === el.clientWidth &&
      el.querySelector("h2").getBoundingClientRect().top >= el.getBoundingClientRect().top));
    await page.keyboard.press("Tab");
    assert.ok(await button(dialog, "キャンセル").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Tab");
    assert.ok(await button(dialog, "招待メールを送る").evaluate(el =>
      el === document.activeElement && el.getBoundingClientRect().bottom <= innerHeight));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await start.evaluate(el => el === document.activeElement));
  }
});

const activateApi = base + "/api/auth/activate";
async function enterInitialPassword(page) {
  await page.goto(base + "/set-password#invite=" + crypto.randomUUID() + "x".repeat(7), { waitUntil: "networkidle" });
  const value = crypto.randomUUID();
  await page.locator('[name="password"]').fill(value);
  await page.locator('[name="confirmation"]').fill(value);
  return value;
}

scenario("招待管理からの初回設定で即時に応答を失っても連打やEnterで再送しない", async ({ page }) => {
  for (const failure of ["通信断", "503"]) {
    let posts = 0;
    await page.route(activateApi, route => {
      if (++posts > 1) return route.fulfill({ status: 410 });
      return failure === "通信断" ? route.abort("failed") : route.fulfill({ status: 503 });
    });
    const value = await enterInitialPassword(page);
    const submit = button(page, "設定する");
    await submit.dblclick({ delay: 100 });
    await page.keyboard.press("Enter");
    assert.equal(posts, 1);
    await page.getByText(/設定結果を確認できません/).waitFor();
    assert.ok(await submit.isDisabled());
    await button(page, "入力を見直す").click();
    assert.ok(await page.locator('[name="password"]').inputValue() === value);
    assert.equal(posts, 1);
    await submit.click();
    await page.getByText(/リンクが無効/).waitFor();
    assert.equal(posts, 2);
    await page.unroute(activateApi);
  }
});

scenario("招待管理からの初回設定で入力不備なら修正でき、無効なリンクは入力を消す", async ({ page }) => {
  let posts = 0;
  await page.route(activateApi, route => route.fulfill({ status: ++posts === 1 ? 400 : 410 }));
  const value = await enterInitialPassword(page);
  const submit = button(page, "設定する");
  await submit.dblclick({ delay: 100 });
  await page.locator("form").getByRole("alert").waitFor();
  assert.match(await page.locator("form").getByRole("alert").innerText(), /修正/);
  assert.equal(await page.locator("input").count(), 2);
  assert.ok(await submit.isDisabled());
  assert.equal(posts, 1);
  for (const name of ["password", "confirmation"]) {
    const field = page.locator('[name="' + name + '"]');
    assert.ok(await field.inputValue() === value);
    await field.fill(value + "A");
  }
  await submit.click();
  await page.getByText(/リンクが無効/).waitFor();
  assert.equal(await page.locator("input").count(), 0);
  assert.equal(posts, 2);
});

scenario("招待管理からの設定完了は成功直後のログイン画面で一度だけ表示する", async ({ page }) => {
  const message = page.getByText("パスワードを設定しました", { exact: true });
  await page.goto(base + "/login#password-set", { waitUntil: "networkidle" });
  assert.ok(!await message.isVisible());
  await page.route(activateApi, route => route.fulfill({ status: 204 }));
  await enterInitialPassword(page);
  await button(page, "設定する").click();
  await message.waitFor();
  assert.equal(page.url(), base + "/login");
  await page.reload({ waitUntil: "networkidle" });
  assert.ok(!await message.isVisible());
});

scenario("招待管理で送信応答より先に利用開始を確認したら取得失敗時にも古い成功を出さない", async ({ page, api, dialog }) => {
  const { start, row, employeeCode, email } = await openInvitations(page, api);
  const saved = Promise.withResolvers(), release = Promise.withResolvers();
  let posts = 0, failRead = false;
  await page.route(invitationApi, async route => {
    if (route.request().method() === "GET") return failRead ? route.fulfill({ status: 503 }) : route.continue();
    posts++;
    const response = await route.fetch();
    saved.resolve(response);
    await release.promise;
    return route.fulfill({ response });
  });
  const guest = await page.context().browser().newContext();
  try {
    await start.click();
    await button(dialog, "招待メールを送る").click();
    const response = await saved.promise;
    assert.equal(response.status(), 204);
    const link = new URL(await invitationLink(api, email));
    const token = new URLSearchParams(link.hash.slice(1)).get("invite");
    const chosen = crypto.randomUUID();
    const activation = await guest.request.post(activateApi, { headers: { Origin: base }, data: { token, password: chosen, confirmation: chosen } });
    assert.equal(activation.status(), 204);

    // DBは確定済み。送信元の画面に204を返す前に、同じ発行回の利用開始を一覧で確認する。
    const read = page.waitForResponse(r => r.url() === invitationApi && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const target = (await (await read).json()).employees.find(e => e.employeeCode === employeeCode);
    assert.equal(target.invitedAt, response.headers()["invitation-sent-at"]);
    assert.equal(target.status, "active");
    await row.getByText("利用開始済み").waitFor();
    assert.ok(await button(dialog, "送信中…").isDisabled());
    failRead = true;
  } finally {
    release.resolve();
    await guest.close();
  }
  await button(page, "再試行").waitFor();
  const alert = page.locator("main").getByRole("alert");
  assert.match(await alert.innerText(), /社員一覧と権限を確認できません/);
  assert.doesNotMatch(await alert.innerText(), /送信しました|送信中|送信結果/);
  failRead = false;
  await button(page, "再試行").click();
  await row.getByText("利用開始済み").waitFor();
  assert.equal(await page.getByText("招待メールを送信しました。").count(), 0);
  assert.equal(posts, 1);
});

scenario("招待管理で宛先の確認が取り消されたときは前回の送信結果と対象を区別する", async ({ page, dialog }) => {
  for (const [outcome, code] of [["不明", "001"], ["不明", "002"], ["成功", "002"], ["競合", "002"]]) {
    const data = invitationFixture(), first = data.employees[1];
    const second = { ...first, employeeId: crypto.randomUUID(), employeeCode: "002", email: "two@example.test" };
    data.employees.push(second);
    let posts = 0;
    await page.route(invitationApi, route => {
      if (route.request().method() === "GET") return route.fulfill({ json: data });
      posts++;
      if (outcome === "不明") return route.abort("failed");
      if (outcome === "競合") return route.fulfill({ status: 409 });
      first.status = "invited";
      first.invitedAt = new Date().toISOString();
      return route.fulfill({ status: 204, headers: { "Invitation-Sent-At": first.invitedAt } });
    });
    await page.goto(base + "/employees/invitations", { waitUntil: "networkidle" });
    const opener = id => page.getByRole("button", { name: new RegExp("招待する.*" + id) });
    await opener("001").click();
    await button(dialog, "招待メールを送る").click();
    const status = page.locator("main").getByRole("status");
    const expected = outcome === "不明" ? /送信結果を確認できません/ : outcome === "成功" ? /送信しました/ : /送信しませんでした/;
    await status.filter({ hasText: expected }).waitFor();
    await opener(code).click();
    await button(dialog, "キャンセル").waitFor();
    const changed = code === "001" ? first : second;
    changed.status = "invited";
    changed.invitedAt = new Date().toISOString();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("listitem").filter({ hasText: changed.email }).getByText("設定待ち").waitFor();
    assert.equal(await dialog.count(), 0);
    const closed = status.filter({ hasText: "確認画面を閉じました" });
    assert.equal(await closed.count(), 1);
    assert.ok(await closed.getByText(code, { exact: true }).isVisible());
    assert.doesNotMatch(await closed.innerText(), /送信しませんでした|送信しました/);
    const previous = status.filter({ hasText: "前回の送信結果" });
    assert.match(await previous.innerText(), expected);
    assert.ok(await previous.getByText("001", { exact: true }).isVisible());
    assert.equal(await status.count(), 2);
    assert.equal(posts, 1);
    await button(page, "一覧を更新").click();
    await page.getByRole("searchbox").waitFor();
    assert.equal(await closed.count(), 0);
    assert.equal(await status.filter({ hasText: expected }).count(), outcome === "不明" ? 1 : 0);
    assert.equal(posts, 1);
    await page.unroute(invitationApi);
  }
});

const forgotApi = base + "/api/auth/forgot-password";
const resetApi = base + "/api/auth/reset-password";
const acceptedReset = "該当するアカウントがある場合、登録済みのメールアドレスに再設定メールを送信します";

async function readReceipt(page) {
  const text = await page.getByText(/^受付番号　/).innerText();
  assert.match(text, /^受付番号　[0-9A-F]{4}(-[0-9A-F]{4}){2}$/);
  return text;
}

async function resetLink(api, email, receipt) {
  const mailbox = "http://localhost:8407/api/v1/";
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const messages = (await (await api.get(mailbox + "messages")).json()).messages;
    const found = messages.filter(m => m.Subject === "Team Task Board パスワード再設定" &&
      m.To.some(recipient => recipient.Address === email));
    if (found.length) {
      assert.equal(found.length, 1);
      const mail = await (await api.get(mailbox + "message/" + found[0].ID)).json();
      assert.ok(!mail.Text.includes(company));
      assert.ok(mail.Text.includes(receipt));
      const link = mail.Text.match(/http:\/\/localhost:3407\/set-password#reset=[\w-]{43}/)?.[0];
      assert.ok(link);
      return link;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail("再設定メールが届きませんでした");
}

async function enterResetCodes(page, employeeId, companyId = company) {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "パスワードを忘れた方" }).click();
  await page.waitForURL(base + "/forgot-password", { waitUntil: "networkidle" });
  await page.getByLabel("会社ID").fill(companyId);
  await page.getByLabel("社員ID").fill(employeeId);
}

scenario("パスワード再設定の実メールから新しいパスワードでログインし、別端末と使用済みリンクを確認する", async ({ page, api, dialog, board, root }) => {
  const { start, row, employeeCode, email } = await openInvitations(page, api);
  await start.click();
  await button(dialog, "招待メールを送る").click();
  await row.getByText("設定待ち").waitFor();
  const invite = new URL(await invitationLink(api, email));
  const old = crypto.randomUUID(), chosen = crypto.randomUUID();
  const browser = page.context().browser();
  const guest = await browser.newContext({ viewport: { width: 360, height: 640 } });
  const previous = await browser.newContext();
  try {
    const signup = await guest.newPage();
    signup.setDefaultTimeout(12000);
    const activate = await previous.request.post(activateApi, {
      headers: { Origin: base }, data: { token: invite.hash.slice("#invite=".length), password: old, confirmation: old },
    });
    assert.equal(activate.status(), 204);
    const credentials = { companyId: company, employeeId: employeeCode, password: old };
    assert.equal((await previous.request.post(base + "/api/auth/login", { data: credentials })).status(), 200);
    const sessionStatus = async ctx => (await ctx.request.get(base + "/api/auth/session")).status();
    await enterResetCodes(signup, employeeCode);
    await signup.getByLabel("社員ID").press("Enter");
    await signup.getByText(acceptedReset, { exact: true }).waitFor();
    const link = await resetLink(api, email, await readReceipt(signup));
    assert.equal(await sessionStatus(previous), 200);
    const directory = await (await api.get(employeeApi)).json();
    const employee = directory.employees.find(row => row.employeeCode === employeeCode);
    await changeRole(page, root, employee.employeeId, "add");
    // 先行ケースで起票方法が変わっても、この社員は必ず下書きの途中で失効を確認できる。
    await updateSettings({ api, root }, {}, [{ employeeId: employee.employeeId, code: "create_direct", granted: true }]);
    assert.equal((await guest.request.post(base + "/api/auth/login", { data: credentials })).status(), 200);
    const viewer = await (await guest.request.get(root + "/board")).json();
    assert.equal(viewer.team.viewerEmployeeId, employee.employeeId);
    assert.equal(viewer.team.ticketPermissions.mode, "direct");
    const tab = await guest.newPage(), device = await previous.newPage();
    for (const other of [tab, device]) {
      other.setDefaultTimeout(12000);
      await other.goto(board, { waitUntil: "networkidle" });
      await button(other, "＋ 新規起票").click();
      await panel(other).locator('[name="title"]').fill("再設定前の下書き");
    }
    let posts = 0;
    signup.on("request", req => { if (req.url() === resetApi) posts++; });
    await signup.goto(link, { waitUntil: "networkidle" });
    await signup.getByRole("heading", { name: "パスワード再設定", exact: true }).waitFor();
    await signup.reload({ waitUntil: "networkidle" });
    const first = signup.getByLabel("新しいパスワード"), repeat = signup.getByLabel("確認用パスワード");
    await first.fill(chosen);
    await repeat.fill(old);
    await button(signup, "設定する").click();
    await signup.getByText("パスワードが一致しません。").waitFor();
    assert.ok(await repeat.evaluate(el => el === document.activeElement));
    assert.equal(posts, 0);
    await repeat.fill(chosen);
    await repeat.press("Enter");
    const notice = signup.getByText("パスワードを設定しました", { exact: true });
    await notice.waitFor();
    assert.equal(posts, 1);
    assert.equal(signup.url(), base + "/login");
    // 通知で同一ブラウザの別タブを、復帰で別端末をそれぞれ再確認する。
    await tab.waitForURL(base + "/login");
    await device.evaluate(() => window.dispatchEvent(new Event("focus")));
    await device.waitForURL(base + "/login");
    for (const other of [tab, device]) {
      assert.equal(await panel(other).count(), 0);
      assert.equal(await other.getByRole("button", { name: /新規起票/ }).count(), 0);
    }
    await signup.reload({ waitUntil: "networkidle" });
    assert.ok(!await notice.isVisible());
    assert.equal(await sessionStatus(guest), 401);
    assert.equal(await sessionStatus(previous), 401);
    assert.equal(await sessionStatus(page.context()), 200);
    assert.equal((await previous.request.post(base + "/api/auth/login", { data: credentials })).status(), 401);
    await signup.getByLabel("会社ID").fill(company);
    await signup.getByLabel("社員ID").fill(employeeCode);
    await signup.getByLabel("パスワード", { exact: true }).fill(chosen);
    await button(signup, "ログイン").click();
    await signup.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
    await signup.goto(link, { waitUntil: "networkidle" });
    await first.fill(old);
    await repeat.fill(old);
    await button(signup, "設定する").click();
    await signup.getByText(/リンクが無効/).waitFor();
    assert.equal(await signup.locator("input").count(), 0);
    await signup.getByRole("link", { name: "再設定を申し込む" }).click();
    await signup.getByRole("heading", { name: "パスワード再設定の申込み" }).waitFor();
    assert.equal(await sessionStatus(guest), 200);
  } finally {
    await previous.close();
    await guest.close();
  }
});

scenario("パスワード再設定の申込みで改行・空欄・即時の入力不備と通信断から復帰する", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 420 });
  const sent = [], keys = [];
  await page.route(forgotApi, route => {
    keys.push(route.request().headers()["idempotency-key"]);
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) return route.fulfill({ status: 400 });
    if (sent.length === 2) return route.abort();
    return route.fulfill({ status: 202 });
  });
  await enterResetCodes(page, "002", "0001");
  const field = page.getByLabel("社員ID"), submit = button(page, "再設定メールを送る");
  for (const type of ["paste", "drop", "beforeinput"]) {
    await field.fill("002");
    await field.evaluate((el, event) => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", "0\n03");
      const opts = { bubbles: true, cancelable: true };
      el.dispatchEvent(event === "paste" ? new ClipboardEvent(event, { ...opts, clipboardData: transfer })
        : event === "drop" ? new DragEvent(event, { ...opts, dataTransfer: transfer })
        : new InputEvent(event, { ...opts, data: "0\n03" }));
    }, type);
    assert.equal(await field.inputValue(), "");
    await submit.click();
  }
  await field.fill("　");
  await submit.click();
  await page.getByText("社員IDを1行で入力してください。").waitFor();
  assert.equal(sent.length, 0);
  await field.fill("002");
  await submit.dblclick({ delay: 80 });
  await page.getByText(/修正すると再度申し込めます/).waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal(await field.inputValue(), "002");
  assert.deepEqual(sent, [{ companyId: "0001", employeeId: "002" }]);
  await field.fill(" 003 ");
  await submit.dblclick({ delay: 80 });
  await page.getByText(/受付結果を確認できません/).waitFor();
  const receipt = await readReceipt(page);
  await page.keyboard.press("Enter");
  assert.ok(await field.isDisabled());
  assert.equal(sent.length, 2);
  await button(page, "入力を見直す").click();
  assert.equal(sent.length, 2);
  assert.ok(await page.getByLabel("会社ID").evaluate(el => el === document.activeElement));
  await field.press("Enter");
  const feedback = page.getByText(acceptedReset, { exact: true });
  await feedback.waitFor();
  assert.ok(await feedback.evaluate(el => el === document.activeElement && el.getBoundingClientRect().top >= 0));
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], { companyId: "0001", employeeId: " 003 " });
  assert.deepEqual(sent[2], sent[1]);
  assert.ok(keys[0] && keys[1] && keys[0] !== keys[1]);
  assert.equal(keys[1], keys[2]);
  assert.equal(await readReceipt(page), receipt);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("link", { name: "もう一度申し込む" }).click();
  await field.waitFor();
  assert.equal(await field.inputValue(), "");
  await page.getByLabel("会社ID").fill("0001");
  await field.fill(" 003 ");
  await submit.click();
  await feedback.waitFor();
  assert.notEqual(keys[2], keys[3]);
});

scenario("パスワード再設定の申込みは応答保留中の再送と離脱を防ぎ、未登録でも同じ案内を出す", async ({ page }) => {
  const sent = Promise.withResolvers(), release = Promise.withResolvers();
  let requests = 0;
  await page.route(forgotApi, async route => {
    requests++;
    const response = await route.fetch();
    sent.resolve(response.status());
    await release.promise;
    await route.fulfill({ response });
  });
  await enterResetCodes(page, "unknown-" + crypto.randomUUID());
  const submit = button(page, "再設定メールを送る");
  await submit.click();
  assert.equal(await sent.promise, 202);
  await page.locator("form").evaluate(el => el.requestSubmit());
  await page.keyboard.press("Enter");
  assert.ok(await page.getByLabel("会社ID").isDisabled());
  assert.equal(await page.getByText("ログイン画面へ").getAttribute("href"), null);
  const warning = page.waitForEvent("dialog");
  page.once("dialog", d => d.dismiss());
  const reloading = page.reload().catch(() => {});
  assert.equal((await warning).type(), "beforeunload");
  await reloading;
  release.resolve();
  await page.getByText(acceptedReset, { exact: true }).waitFor();
  assert.equal(requests, 1);
});

scenario("パスワード再設定のリンク切替で前の入力を消し、設定結果不明と無効を区別する", async ({ page }) => {
  const first = page.getByLabel("新しいパスワード"), repeat = page.getByLabel("確認用パスワード");
  const chosen = await enterInitialPassword(page);
  const secret = crypto.randomUUID() + "x".repeat(7);
  await page.goto(base + "/set-password#reset=" + secret);
  await page.getByRole("heading", { name: "パスワード再設定", exact: true }).waitFor();
  assert.equal(await first.inputValue(), "");
  assert.equal(await repeat.inputValue(), "");
  let posts = 0;
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route(resetApi, async route => {
    assert.ok(route.request().postDataJSON().token === secret);
    posts++;
    if (posts === 1) {
      pending.resolve();
      await release.promise;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ status: 410 });
  });
  await first.fill(chosen);
  await repeat.fill(chosen);
  await button(page, "設定する").click();
  await pending.promise;
  await page.locator("form").evaluate(el => el.requestSubmit());
  assert.ok(await first.isDisabled());
  release.resolve();
  await page.getByText(/設定結果を確認できません/).waitFor();
  await page.keyboard.press("Enter");
  await button(page, "入力を見直す").click();
  assert.equal(posts, 1);
  assert.ok(await first.inputValue() === chosen);
  await button(page, "設定する").click();
  await page.getByText(/リンクが無効/).waitFor();
  assert.equal(await first.count(), 0);
  assert.equal(posts, 2);
  await page.goto(base + "/set-password#reset=broken");
  await page.getByRole("link", { name: "再設定を申し込む" }).waitFor();
  assert.equal(await first.count(), 0);
});

scenario("パスワード再設定でIDの上限と容量超過を区別し、修正後だけ送信できる", async ({ page, api }) => {
  const limit = "𠮷".repeat(1024);
  let sent = 0;
  page.on("request", req => { if (req.url() === forgotApi) sent++; });
  await enterResetCodes(page, limit + "0");
  const field = page.getByLabel("社員ID"), submit = button(page, "再設定メールを送る");
  await submit.click();
  await page.getByText("社員IDは1024文字以内で入力してください。").waitFor();
  assert.equal(sent, 0);
  assert.equal(await field.inputValue(), limit + "0");
  await page.route(forgotApi, route => route.fulfill({ status: 413 }), { times: 1 });
  await field.fill("001");
  await submit.click();
  await page.getByText(/入力が大きすぎる/).waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal(await page.getByText(/受信箱/).count(), 0);
  await field.fill(limit);
  const request = page.waitForRequest(forgotApi);
  await submit.click();
  assert.equal((await request).postDataJSON().employeeId, limit);
  await page.getByText(acceptedReset, { exact: true }).waitFor();
  await readReceipt(page);
  assert.equal(sent, 2);
  for (const [employeeId, status] of [["\"\\".repeat(512), 202], [limit + "0", 400], ["字".repeat(350000), 413]]) {
    const response = await api.post(forgotApi, {
      headers: { Origin: base, "Idempotency-Key": crypto.randomUUID() },
      data: { companyId: company, employeeId },
    });
    assert.equal(response.status(), status);
  }
});

scenario("パスワード再設定に備え、ボード復帰時の再確認中だけ起票を隠し、本人なら下書きを維持する", async ({ page, board, dialog }) => {
  await button(page, "＋ 新規起票").click();
  const field = dialog.locator('[name="title"]');
  await field.fill("復帰前の下書き");
  const release = Promise.withResolvers();
  await page.route(base + "/api" + new URL(board).pathname, async route => {
    await release.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.getByRole("status").filter({ hasText: "最新の情報を読み込み中…" }).waitFor();
    assert.ok(!await field.isVisible());
  } finally {
    release.resolve();
  }
  await field.waitFor();
  assert.equal(await field.inputValue(), "復帰前の下書き");
});

async function pauseBoard(page, board, dialog) {
  const release = Promise.withResolvers();
  const pending = page.getByRole("status").filter({ hasText: "最新の情報を読み込み中…" });
  const path = new URL(board).pathname;
  // ボードも申請一覧も本人を確認する業務データのGETを保留する。
  await page.route(base + "/api" + path, async route => {
    await release.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await pending.waitFor();
    assert.equal(await dialog.isVisible(), false);
    const modal = await page.locator("dialog:modal").count();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    assert.equal(modal, 0, "再確認中はネイティブのモーダルも解除する");
  } finally {
    release.resolve();
  }
  await pending.waitFor({ state: "hidden" });
  await dialog.waitFor();
}

async function selectDraft(field) {
  await field.focus();
  await field.evaluate(el => el.setSelectionRange(1, 4, "backward"));
}

async function checkDraft(field, value) {
  assert.equal(await field.inputValue(), value);
  assert.deepEqual(await field.evaluate(el =>
    [el === document.activeElement, el.selectionStart, el.selectionEnd, el.selectionDirection]), [true, 1, 4, "backward"]);
}

async function checkCreationMode({ api, root }, actor, code, mode) {
  const { employees } = await (await api.get(employeeApi)).json();
  const target = employees.find(row => row.employeeCode === code);
  assert.ok(target);
  const result = await actor.request.get(root + "/board");
  assert.equal(result.status(), 200);
  const { team } = await result.json();
  assert.equal(team.viewerEmployeeId, target.employeeId);
  assert.equal(team.ticketPermissions.mode, mode);
}

scenario("再確認中のEscで起票の下書きと添付を消さず、編集位置も復元する", async ctx => {
  const { page, board, dialog } = ctx;
  await checkCreationMode(ctx, page, "leader", "direct");
  const sent = [];
  page.on("request", request => { if (request.method() === "POST") sent.push(request.url()); });
  await button(page, "＋ 新規起票").click();
  const title = dialog.locator('[name="title"]'), description = dialog.locator('[name="description"]');
  const file = dialog.locator('[name="attachments"]');
  await title.fill("再確認前のタイトル");
  await description.fill("本文の下書き");
  await file.setInputFiles(sample);
  for (const field of [title, description]) {
    const value = await field.inputValue();
    await selectDraft(field);
    await pauseBoard(page, board, dialog);
    await checkDraft(field, value);
    assert.deepEqual(await file.evaluate(el => Array.from(el.files, f => f.name)), [sample.name]);
  }
  assert.equal(sent.length, 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button(page, "＋ 新規起票").click();
  assert.equal(await title.inputValue(), "");
  assert.equal(await file.evaluate(el => el.files.length), 0);
});

scenario("再確認中のEscでチケット詳細の編集を破棄しない", async ({ page, board, dialog, create, open }) => {
  const title = "再確認中の編集" + crypto.randomUUID();
  await create(title);
  await open(title);
  await button(dialog, "編集").click();
  const input = dialog.locator('[name="title"]');
  await input.fill("変更前の下書き");
  await selectDraft(input);
  await pauseBoard(page, board, dialog);
  await checkDraft(input, "変更前の下書き");
  await page.keyboard.press("Escape");
  await button(dialog, "編集").waitFor();
});

scenario("再設定の確定後に応答を待たず履歴で戻っても別タブの失効を通知する", async ({ page, api, dialog }) => {
  const { start, row, employeeCode, email } = await openInvitations(page, api);
  await start.click();
  await button(dialog, "招待メールを送る").click();
  await row.getByText("設定待ち").waitFor();
  const invite = new URL(await invitationLink(api, email));
  const guest = await page.context().browser().newContext();
  guest.setDefaultTimeout(10000);
  const release = Promise.withResolvers();
  try {
    const password = crypto.randomUUID();
    assert.equal((await guest.request.post(activateApi, {
      headers: { Origin: base }, data: { token: invite.hash.slice("#invite=".length), password, confirmation: password },
    })).status(), 204);
    assert.equal((await guest.request.post(base + "/api/auth/login", {
      data: { companyId: company, employeeId: employeeCode, password },
    })).status(), 200);
    const tab = await guest.newPage(), reset = await guest.newPage();
    await tab.goto(base + "/", { waitUntil: "networkidle" });
    await tab.getByRole("heading", { name: "チーム一覧" }).waitFor();
    await enterResetCodes(reset, employeeCode);
    await button(reset, "再設定メールを送る").click();
    await reset.getByText(acceptedReset).waitFor();
    const link = await resetLink(api, email, await readReceipt(reset));
    // 同じ文書の別用途のリンクに戻る。戻り先に完了表示やパスワードを持ち込まない。
    await reset.goto(invite.href, { waitUntil: "networkidle" });
    await reset.goto(link, { waitUntil: "networkidle" });
    const committed = Promise.withResolvers();
    await reset.route(resetApi, async route => {
      const response = await route.fetch();
      committed.resolve(response.status());
      await release.promise;
      await route.fulfill({ response }).catch(() => {});
    });
    const next = crypto.randomUUID();
    await reset.getByLabel("新しいパスワード").fill(next);
    await reset.getByLabel("確認用パスワード").fill(next);
    await button(reset, "設定する").click();
    assert.equal(await committed.promise, 204);
    await reset.goBack({ waitUntil: "commit" });
    await reset.getByRole("heading", { name: "初回パスワード設定", exact: true }).waitFor();
    assert.equal((await guest.request.get(base + "/api/auth/session")).status(), 401);
    release.resolve();
    await tab.waitForURL(base + "/login");
    assert.equal(await reset.getByLabel("新しいパスワード").inputValue(), "");
    assert.ok(reset.url() === invite.href);
    assert.equal(await reset.getByText("パスワードを設定しました").count(), 0);
  } finally {
    release.resolve();
    await guest.close();
  }
});

for (const [label, path] of [["再設定申込み", forgotApi], ["再設定", resetApi], ["初回設定", activateApi]]) {
  scenario("送信元の拒否を結果不明と区別する " + label, async ({ page }) => {
    let calls = 0;
    await page.route(path, route => {
      calls++;
      return route.fulfill({ status: 403 });
    });
    if (path === forgotApi) {
      await enterResetCodes(page, "001");
      await button(page, "再設定メールを送る").click();
    } else {
      const purpose = path === resetApi ? "reset" : "invite";
      await page.goto(base + "/set-password#" + purpose + "=" + "a".repeat(43), { waitUntil: "networkidle" });
      const value = crypto.randomUUID();
      await page.getByLabel("新しいパスワード").fill(value);
      await page.getByLabel("確認用パスワード").fill(value);
      await button(page, "設定する").click();
    }
    const alert = page.locator("main [role=alert]");
    await alert.waitFor();
    assert.match(await alert.innerText(), /このページからの送信は許可されていません/);
    assert.ok(await alert.evaluate(el => document.activeElement === el));
    assert.equal(await page.getByText(/受付番号|受信箱|結果を確認できません|ログインをお試し/).count(), 0);
    await page.keyboard.press("Enter");
    assert.equal(calls, 1);
    await page.getByRole("link", { name: "ログイン画面へ" }).click();
    await page.waitForURL(base + "/login");
  });
}

scenario("再確認中のEscで起票申請の差し戻し理由を消さない", async ctx => {
  const { page, root, member, dialog, board, get } = ctx;
  const applicant = await member("one");
  const { creationMode } = (await get("/settings")).rules;
  if (creationMode !== "approval_required") await updateSettings(ctx, { creationMode: "approval_required" });
  try {
    await checkCreationMode(ctx, applicant, "one", "request");
    const title = "申請の再確認" + crypto.randomUUID();
    const response = await applicant.request.post(root + "/tickets", {
      headers: { "Idempotency-Key": crypto.randomUUID() }, multipart: { title, expectedMode: "request" },
    });
    assert.equal(response.status(), 201);
    const id = (await response.json()).ticket.id;
    const requests = board.replace(/board$/, "requests");
    await page.goto(requests, { waitUntil: "networkidle" });
    await button(page, title).click();
    await button(dialog, "差し戻す").click();
    const field = dialog.locator('[name="reason"]');
    await field.fill("説明を追記してください");
    await selectDraft(field);
    await pauseBoard(page, requests, dialog);
    await checkDraft(field, "説明を追記してください");
    assert.equal((await get("/requests/" + id)).request.status, "pending");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  } finally {
    if (creationMode !== "approval_required") await updateSettings(ctx, { creationMode });
  }
});

const teamsApi = base + "/api/teams";
const createLink = page => page.getByRole("link", { name: "チームを作成", exact: true });
const teamField = page => page.getByRole("textbox", { name: "チーム名", exact: true });

async function changeCreationRight(api, id, grant) {
  const { viewerEmployeeId, grantedEmployeeIds } = await (await api.get(grantApi)).json();
  if (grantedEmployeeIds.includes(id) === grant) return;
  const response = await api.patch(grantApi, {
    data: { expectedViewerEmployeeId: viewerEmployeeId, employeeId: id, action: grant ? "grant" : "revoke" },
  });
  assert.equal(response.status(), 204);
}

async function openCreation(ctx, run) {
  const actor = await ctx.member("one");
  const current = await (await actor.request.get(teamsApi)).json();
  const id = current.viewerEmployeeId;
  await changeCreationRight(ctx.api, id, true);
  try {
    await actor.goto(base + "/", { waitUntil: "networkidle" });
    await createLink(actor).click();
    await teamField(actor).waitFor();
    await run(actor, id);
  } finally {
    await changeCreationRight(ctx.api, id, current.permissions.canCreateTeam);
  }
}

scenario("チーム作成は未所属から同名でも新しいボードを開き、初期設定と作成者が一致する", async ({ page, api, dialog }) => {
  const { start, row, employeeCode, email } = await openInvitations(page, api);
  await start.click();
  await button(dialog, "招待メールを送る").click();
  await row.getByText("設定待ち").waitFor();
  const url = new URL(await invitationLink(api, email));
  const guest = await page.context().browser().newContext({ viewport: { width: 360, height: 680 } });
  guest.setDefaultTimeout(12000);
  try {
    const value = crypto.randomUUID();
    const client = guest.request;
    assert.equal((await client.post(activateApi, {
      headers: { Origin: base }, data: { token: url.hash.slice("#invite=".length), password: value, confirmation: value },
    })).status(), 204);
    assert.equal((await client.post(base + "/api/auth/login", {
      data: { companyId: company, employeeId: employeeCode, password: value },
    })).status(), 200);
    const initial = await (await client.get(teamsApi)).json();
    assert.deepEqual(initial.teams, []);
    assert.equal(initial.permissions.canCreateTeam, false);
    const actor = await guest.newPage();
    await actor.goto(base + "/teams/new");
    await actor.getByText(/チームを作成できません/).waitFor();
    assert.equal(await teamField(actor).count(), 0);
    await changeCreationRight(api, initial.viewerEmployeeId, true);
    const ids = new Set();
    const name = "𠮷".repeat(90) + "  か\u3099開発";
    for (let i = 0; i < 2; i++) {
      await actor.goto(base + "/", { waitUntil: "networkidle" });
      await createLink(actor).click();
      await teamField(actor).fill("　" + name + " ");
      const posted = actor.waitForResponse(r => r.url() === teamsApi && r.request().method() === "POST");
      await teamField(actor).press("Enter");
      const response = await posted;
      assert.equal(response.status(), 201);
      const { teamId } = await response.json();
      ids.add(teamId);
      await actor.waitForURL(base + "/teams/" + teamId + "/board");
      await button(actor, "＋ 新規起票").waitFor();
      assert.equal(await actor.getByRole("heading", { level: 1 }).textContent(), name);
      assert.ok(await actor.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const settings = await (await client.get(teamsApi + "/" + teamId + "/settings")).json();
      assert.equal(settings.team.viewerEmployeeId, initial.viewerEmployeeId);
      assert.equal(settings.team.role, "leader");
      assert.equal(settings.members.length, 1);
      assert.deepEqual(settings.rules, { creationMode: "all_direct", selfAssignEnabled: true, approvalScope: "leaders",
        editScope: "leaders", reassignScope: "leaders" });
    }
    assert.equal(ids.size, 2);
    assert.deepEqual(new Set((await (await client.get(teamsApi)).json()).teams.map(t => t.teamId)), ids);
  } finally { await guest.close(); }
});

scenario("チーム作成の入力検査、取り消し、履歴復帰、再確認時の編集位置と権限解除", ctx => openCreation(ctx, async (page, id) => {
  const input = teamField(page);
  let sent = 0;
  page.on("request", req => { if (req.url() === teamsApi && req.method() === "POST") sent++; });
  await page.setViewportSize({ width: 320, height: 420 });
  for (const text of ["　", "\u200b\u3099", "𠮷".repeat(101)]) {
    await input.fill(text);
    await input.press("Enter");
    await page.getByText(/表示できる文字を含め/).waitFor();
    assert.ok(await input.evaluate(el => document.activeElement === el));
    assert.equal(await input.inputValue(), text);
  }
  await input.fill("総務チーム");
  for (const type of ["paste", "drop", "beforeinput"]) {
    await input.evaluate((el, type) => {
      el.setSelectionRange(0, 2);
      const data = new DataTransfer();
      data.setData("text/plain", "上\n下");
      const options = { bubbles: true, cancelable: true };
      const event = type === "paste" ? new ClipboardEvent(type, { ...options, clipboardData: data })
        : type === "drop" ? new DragEvent(type, { ...options, dataTransfer: data })
        : new InputEvent(type, { ...options, data: "上\n下" });
      if (el.dispatchEvent(event)) throw new Error("改行の入力を中止していません");
    }, type);
    await page.getByText(/改行は使えません/).waitFor();
    assert.equal(await input.inputValue(), "総務チーム");
    assert.ok(await button(page, "作成する").isDisabled());
    await input.press("Enter");
    await input.evaluate(el => el.form.requestSubmit());
    assert.equal(sent, 0);
    await input.fill("修正中");
    assert.ok(await button(page, "作成する").isEnabled());
    await input.fill("総務チーム");
  }
  await input.fill("原稿の下書き");
  await cancelBack(page);
  await selectDraft(input);
  const get = page.waitForResponse(r => r.url() === teamsApi);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await get;
  await input.waitFor();
  await checkDraft(input, "原稿の下書き");
  await button(page, "キャンセル").click();
  await createLink(page).click();
  assert.equal(await input.inputValue(), "");
  await input.fill("破棄する");
  await input.press("Escape");
  await createLink(page).click();
  assert.equal(await input.inputValue(), "");
  await input.fill("履歴の下書き");
  page.once("dialog", dialog => dialog.accept());
  await page.goBack();
  await createLink(page).waitFor();
  await page.goForward();
  assert.equal(await input.inputValue(), "");
  await input.fill("権限の確認");
  await changeCreationRight(ctx.api, id, false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText(/チームを作成できません/).waitFor();
  assert.equal(await input.count(), 0);
  await changeCreationRight(ctx.api, id, true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await input.inputValue(), "");
  assert.equal(sent, 0);
}));

scenario("チーム作成の応答喪失後の再送と作成後の取得失敗を分ける", ctx => openCreation(ctx, async page => {
  const name = "確認-" + crypto.randomUUID();
  const sent = [];
  let failRead = false;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") {
      if (!failRead) return route.continue();
      failRead = false;
      return route.abort();
    }
    const response = await route.fetch();
    const { teamId } = await response.json();
    sent.push({ key: route.request().headers()["idempotency-key"], teamId, replay: response.headers()["idempotency-replayed"] });
    if (sent.length === 1) return route.abort();
    failRead = true;
    return route.fulfill({ response });
  });
  await page.setViewportSize({ width: 360, height: 380 });
  await teamField(page).fill(name);
  await button(page, "作成する").dblclick();
  const retry = button(page, "同じ内容で再試行");
  await retry.waitFor();
  await page.keyboard.press("Enter");
  assert.equal(sent.length, 1);
  assert.equal(await teamField(page).inputValue(), name);
  for (const part of [page.locator("main [role=alert]"), retry, button(page, "チーム一覧で確認")]) {
    assert.ok(await part.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    }));
  }
  await retry.click();
  await page.getByText(/チームは作成済みです/).waitFor();
  assert.equal(sent.length, 2);
  assert.ok(sent[0].key && sent[0].teamId);
  assert.deepEqual(sent[1], { ...sent[0], replay: "true" });
  await button(page, "再試行").click();
  await page.waitForURL(base + "/teams/" + sent[0].teamId + "/board");
  const { teams } = await (await page.request.get(teamsApi)).json();
  assert.equal(teams.filter(t => t.name === name).length, 1);
  assert.equal(sent.length, 2);
}));

scenario("チーム作成の保存中は再確認と離脱の取り消し後にも再送しない", ctx => openCreation(ctx, async page => {
  const release = Promise.withResolvers(), committed = Promise.withResolvers();
  let count = 0;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    count++;
    const response = await route.fetch();
    committed.resolve(await response.json());
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await teamField(page).fill("連続作成" + crypto.randomUUID());
    await button(page, "作成する").dblclick();
    const { teamId } = await committed.promise;
    assert.ok(teamId);
    await cancelBack(page);
    const resumed = page.waitForResponse(r => r.url() === teamsApi && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await resumed;
    await button(page, "作成中…").waitFor();
    assert.ok(await button(page, "キャンセル").isDisabled());
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    assert.equal(count, 1);
    release.resolve();
    await page.waitForURL(base + "/teams/" + teamId + "/board");
    assert.equal(count, 1);
  } finally { release.resolve(); }
}));

for (const reply of [201, 403]) {
  scenario("チーム作成の保存と社員交代が重なっても前の応答で移動しない " + reply, ctx => openCreation(ctx, async page => {
    const posted = Promise.withResolvers(), release = Promise.withResolvers(), finish = Promise.withResolvers();
    const checking = Promise.withResolvers(), resume = Promise.withResolvers();
    let hold = false;
    await page.route(teamsApi, async route => {
      if (route.request().method() === "POST") {
        const response = reply === 201 ? await route.fetch() : null;
        posted.resolve(response?.status() ?? reply);
        await release.promise;
        await route.fulfill(response ? { response } : { status: reply }).catch(() => {});
        finish.resolve();
        return;
      }
      if (hold) {
        checking.resolve();
        await resume.promise;
      }
      await route.continue().catch(() => {});
    });
    try {
      await teamField(page).fill("交代前" + crypto.randomUUID());
      await button(page, "作成する").click();
      assert.equal(await posted.promise, reply);
      const tab = await page.context().newPage();
      hold = true;
      await signIn(tab, "second");
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await checking.promise;
      if (reply === 403) {
        release.resolve();
        await finish.promise;
      }
      resume.resolve();
      await page.getByText(/チームを作成できません/).waitFor();
      release.resolve();
      await finish.promise;
      assert.equal(await teamField(page).count(), 0);
      assert.equal(page.url(), base + "/teams/new");
      assert.equal((await (await page.request.get(teamsApi)).json()).permissions.canCreateTeam, false);
    } finally { resume.resolve(); release.resolve(); }
  }));
}

scenario("チーム作成の再確認に失敗しても下書きを保ち、セッション切れなら破棄してログインへ戻る", ctx => openCreation(ctx, async page => {
  const input = teamField(page);
  const warnings = [];
  page.on("dialog", async d => { warnings.push(d.type()); await d.dismiss(); });
  await input.fill("途中のチーム名");
  await selectDraft(input);
  await page.route(teamsApi, route => route.abort(), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button(page, "再試行").waitFor();
  assert.equal(await input.count(), 0);
  await button(page, "再試行").click();
  await input.waitFor();
  await checkDraft(input, "途中のチーム名");
  await page.context().clearCookies();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForURL(base + "/login");
  assert.deepEqual(warnings, []);
}));

scenario("チーム作成は保存直前の権限解除を拒否し再付与されても前の入力を復元しない", ctx => openCreation(ctx, async (page, id) => {
  const before = await (await page.request.get(teamsApi)).json();
  await teamField(page).fill("登録しないチーム");
  await changeCreationRight(ctx.api, id, false);
  const posted = page.waitForResponse(r => r.request().method() === "POST" && r.url() === teamsApi);
  await button(page, "作成する").click();
  assert.equal((await posted).status(), 403);
  await page.getByText(/チームを作成できません/).waitFor();
  assert.deepEqual((await (await page.request.get(teamsApi)).json()).teams, before.teams);
  await changeCreationRight(ctx.api, id, true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await teamField(page).inputValue(), "");
}));

// 更新の確定、権限確認、ブラウザへの応答を別々に進める。
const teamResponse = (page, method) => page.waitForResponse(r => r.url() === teamsApi && r.request().method() === method);
const focusCreation = page => page.evaluate(() => window.dispatchEvent(new Event("focus")));

scenario("チーム作成の修正確認・確定後に権限を失っても同じ本人なら保存したボードを開く", ctx => openCreation(ctx, async (page, id) => {
  const stored = Promise.withResolvers(), release = Promise.withResolvers();
  let posts = 0;
  await page.route(teamsApi, async route => {
    if (route.request().method() === "GET") return route.continue();
    posts++;
    const response = await route.fetch();
    stored.resolve(await response.json());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await teamField(page).fill("確定後の解除");
    await button(page, "作成する").click();
    const { teamId } = await stored.promise;
    await changeCreationRight(ctx.api, id, false);
    const read = teamResponse(page, "GET");
    await focusCreation(page);
    const current = await (await read).json();
    assert.equal(current.permissions.canCreateTeam, false);
    assert.equal(current.teams.find(team => team.teamId === teamId)?.role, "leader");
    await page.getByRole("status").filter({ hasText: "作成中…" }).waitFor();
    assert.equal(await teamField(page).count(), 0);
    assert.equal(await page.getByText(/チームを作成できません/).count(), 0);
    await page.keyboard.press("Escape");
    release.resolve();
    await page.waitForURL(base + "/teams/" + teamId + "/board");
    assert.equal(posts, 1);
  } finally { release.resolve(); }
}));

scenario("チーム作成の修正確認・単独の401は一覧を待たずにログインへ移動する", ctx => openCreation(ctx, async page => {
  await teamField(page).fill("期限切れ");
  await page.context().clearCookies();
  let reads = 0;
  const warnings = [];
  page.on("dialog", async dialog => { warnings.push(dialog.type()); await dialog.dismiss(); });
  await page.route(teamsApi, route => {
    if (route.request().method() === "POST") return route.continue();
    reads++;
    return route.abort();
  });
  const posted = teamResponse(page, "POST");
  await button(page, "作成する").click();
  assert.equal((await posted).status(), 401);
  await page.getByRole("heading", { name: "社員ログイン" }).or(button(page, "再試行")).waitFor();
  assert.equal(reads, 0);
  await page.waitForURL(base + "/login");
  assert.deepEqual(warnings, []);
}));

for (const status of [401, 403]) {
  scenario("チーム作成の修正確認・本人再確認中の拒否は最新の作成権限を優先 " + status, ctx => openCreation(ctx, async (page, id) => {
    const rejected = Promise.withResolvers(), release = Promise.withResolvers();
    const checking = Promise.withResolvers(), resume = Promise.withResolvers();
    let posts = 0;
    await page.route(teamsApi, async route => {
      if (route.request().method() === "POST") {
        posts++;
        const response = status === 403 ? await route.fetch() : null;
        rejected.resolve(response?.status() ?? status);
        await release.promise;
        return route.fulfill(response ? { response } : { status });
      }
      const response = await route.fetch();
      checking.resolve(await response.json());
      await resume.promise;
      await route.fulfill({ response }).catch(() => {});
    });
    try {
      await teamField(page).fill("破棄する下書き");
      await changeCreationRight(ctx.api, id, false);
      const posted = teamResponse(page, "POST");
      await button(page, "作成する").click();
      assert.equal(await rejected.promise, status);
      await changeCreationRight(ctx.api, id, true);
      const read = teamResponse(page, "GET");
      await focusCreation(page);
      assert.equal((await checking.promise).permissions.canCreateTeam, true);
      release.resolve();
      assert.equal((await posted).status(), status);
      await page.getByText("チーム情報を確認中…").waitFor();
      assert.equal(await teamField(page).count(), 0);
      resume.resolve();
      assert.equal((await read).status(), 200);
      await teamField(page).or(page.getByText(/チームを作成できません/)).waitFor();
      assert.ok(await teamField(page).isVisible());
      assert.equal(await teamField(page).inputValue(), "");
      assert.equal(posts, 1);
    } finally { release.resolve(); resume.resolve(); }
  }));
}

scenario("チーム作成の修正確認・別タブで社員交代して取得に失敗したら前の結果を伏せる", ctx => openCreation(ctx, async (page, id) => {
  await page.route(teamsApi, route => route.request().method() === "GET" ? route.abort() : route.continue());
  await teamField(page).fill("前の人のチーム");
  await button(page, "作成する").click();
  await page.getByText(/チームは作成済み/).waitFor();
  const tab = await page.context().newPage();
  const failed = page.waitForEvent("requestfailed", req => req.url() === teamsApi);
  await signIn(tab, "second");
  await page.bringToFront();
  await failed;
  assert.notEqual((await (await page.request.get(teamsApi)).json()).viewerEmployeeId, id);
  await button(page, "再試行").waitFor();
  assert.equal(await page.locator("main [role=alert]").innerText(), "チーム情報を確認できませんでした。");
  await page.unroute(teamsApi);
  await button(page, "再試行").click();
  await page.getByText(/チームを作成できません/).waitFor();
  assert.equal(await teamField(page).count(), 0);
}));

scenario("チーム作成の修正確認・即時の503で再試行を連打しても1回だけ再送する", ctx => openCreation(ctx, async page => {
  const sent = [];
  await page.route(teamsApi, async route => {
    if (route.request().method() === "GET") return route.continue();
    sent.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({ status: 503 });
  });
  await page.setViewportSize({ width: 360, height: 380 });
  await teamField(page).fill("再試行");
  await button(page, "作成する").click();
  const retry = button(page, "同じ内容で再試行");
  await retry.waitFor();
  const checked = teamResponse(page, "GET");
  await retry.dblclick({ delay: 120 });
  await checked;
  await retry.waitFor();
  await page.keyboard.press("Enter");
  assert.equal(sent.length, 2);
  assert.equal(new Set(sent).size, 1);
  await retry.click();
  await retry.waitFor();
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent).size, 1);
}));

async function addNamedTeam(page, expectedViewerEmployeeId, name) {
  const response = await page.request.post(teamsApi, {
    headers: { "Idempotency-Key": crypto.randomUUID() }, data: { name, expectedViewerEmployeeId },
  });
  assert.equal(response.status(), 201);
  return (await response.json()).teamId;
}

scenario("チーム作成の修正確認・結果不明から一覧に戻って同名チームを区別する", ctx => openCreation(ctx, async (page, id) => {
  const name = "営業" + crypto.randomUUID();
  const old = await addNamedTeam(page, id, name);
  await page.reload({ waitUntil: "networkidle" });
  let created;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    created = (await (await route.fetch()).json()).teamId;
    return route.abort();
  });
  await teamField(page).fill(name);
  await button(page, "作成する").click();
  await button(page, "チーム一覧で確認").click();
  await page.waitForURL(base + "/");
  await createLink(page).waitFor();
  const links = page.getByRole("link", { name: new RegExp(name) });
  assert.equal(await links.count(), 2);
  assert.equal(new Set(await links.evaluateAll(nodes => nodes.map(el => el.getAttribute("aria-label")))).size, 2);
  const notice = page.getByRole("main").getByRole("status");
  assert.match(await notice.innerText(), /同名のチームが2件/);
  assert.match(await notice.innerText(), /作成結果は未確認/);
  for (const teamId of [old, created]) {
    const row = page.getByRole("listitem").filter({ has: page.locator('a[href="/teams/' + teamId + '/board"]') });
    assert.ok((await row.innerText()).includes(teamId.slice(0, 8)));
    assert.ok((await row.getByRole("link").getAttribute("aria-label")).includes(teamId.slice(0, 8)));
  }
  assert.ok((await notice.innerText()).includes(created.slice(0, 8)));
  assert.ok(!(await notice.innerText()).includes(old.slice(0, 8)));
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await notice.count(), 0);
}));

scenario("チーム作成の修正確認・結果不明のまま未掲載なら処理中の可能性を案内する", ctx => openCreation(ctx, async page => {
  await page.route(teamsApi, route => route.request().method() === "POST" ? route.abort() : route.continue());
  await teamField(page).fill("未掲載" + crypto.randomUUID());
  await button(page, "作成する").click();
  await button(page, "同じ内容で再試行").waitFor();
  await page.keyboard.press("Escape");
  await createLink(page).waitFor();
  assert.match(await page.getByRole("main").innerText(), /処理中の可能性/);
}));

scenario("チーム作成の修正確認・すべての利用先で連続空白と結合文字を表示する", ctx => openCreation(ctx, async (page, id) => {
  const name = "開  発か\u3099";
  const teamId = await addNamedTeam(page, id, name);
  for (const path of ["board", "settings", "members", "completed", "archived", "requests"]) {
    await page.goto(base + "/teams/" + teamId + "/" + path, { waitUntil: "networkidle" });
    assert.ok((await page.locator("main").innerText()).includes(name), path);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
}));

scenario("チーム作成の修正確認・初期表示と余白選択後のEscで取り消す", ctx => openCreation(ctx, async page => {
  let posts = 0;
  page.on("request", r => { if (r.url() === teamsApi && r.method() === "POST") posts++; });
  for (const edit of [false, true]) {
    if (edit) {
      await teamField(page).fill("破棄する");
      await page.mouse.click(5, 5);
    }
    assert.ok(await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", isComposing: true, bubbles: true, cancelable: true,
    }))));
    assert.ok(await teamField(page).isVisible());
    await page.keyboard.press("Escape");
    await page.waitForURL(base + "/", { timeout: 4000 });
    await createLink(page).click();
    assert.equal(await teamField(page).inputValue(), "");
  }
  assert.equal(posts, 0);
}));

scenario("チーム作成の修正確認・一覧への移動が遅れても再送や取り消しを再開しない", ctx => openCreation(ctx, async page => {
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  let posts = 0;
  await page.route(teamsApi, route => {
    if (route.request().method() === "GET") return route.continue();
    posts++;
    return route.fulfill({ status: 503 });
  });
  await teamField(page).fill("移動を確認");
  await button(page, "作成する").click();
  await button(page, "同じ内容で再試行").waitFor();
  await page.route(teamsApi, async route => {
    started.resolve();
    await resume.promise;
    await route.continue().catch(() => {});
  });
  try {
    await button(page, "チーム一覧で確認").click();
    await started.promise;
    assert.equal(await button(page, "同じ内容で再試行").count(), 0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    assert.equal(posts, 1);
    resume.resolve();
    await createLink(page).waitFor();
    assert.match(await page.getByRole("main").innerText(), /処理中の可能性/);
    assert.equal(posts, 1);
  } finally { resume.resolve(); }
}));

// 一覧の応答を作ってから保留する。要求自体を遅らせると交代後の社員で取得されてしまう。
scenario("チーム作成の再確認・社員交代前に取得した一覧と結果を表示しない", ctx => openCreation(ctx, async (page, id) => {
  const name = "交代前" + crypto.randomUUID();
  const held = Promise.withResolvers(), resume = Promise.withResolvers();
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    return route.abort();
  });
  await teamField(page).fill(name);
  await button(page, "作成する").click();
  await button(page, "チーム一覧で確認").waitFor();
  const created = (await (await page.request.get(teamsApi)).json()).teams.find(team => team.name === name);
  assert.ok(created);
  await page.route(teamsApi, async route => {
    const response = await route.fetch();
    assert.ok((await response.text()).includes(name));
    held.resolve();
    await resume.promise;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  try {
    await button(page, "チーム一覧で確認").click();
    await held.promise;
    const tab = await page.context().newPage();
    const read = teamResponse(page, "GET");
    await signIn(tab, "second");
    const current = await (await read).json();
    await page.bringToFront();
    assert.notEqual(current.viewerEmployeeId, id);
    assert.ok(!current.teams.some(t => t.teamId === created.teamId));
    await page.evaluate(name => {
      window.previousTeamShown = false;
      new MutationObserver(() => {
        if (document.body.innerText.includes(name)) window.previousTeamShown = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    }, name);
    resume.resolve();
    await page.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
    const main = page.getByRole("main");
    assert.ok(!(await main.innerText()).includes(name));
    assert.equal(await page.evaluate(() => window.previousTeamShown), false);
    assert.equal(await main.getByRole("status").count(), 0);
    assert.equal(await createLink(page).isVisible(), current.permissions.canCreateTeam);
    const links = await main.locator('a[href$="/board"]').evaluateAll(nodes => nodes.map(el => el.pathname));
    assert.deepEqual(links.sort(), current.teams.map(t => "/teams/" + t.teamId + "/board").sort());
  } finally { resume.resolve(); }
}));

scenario("チーム作成の再確認・初回確定後の再送が403でも本人に増えた同名チームを案内する", ctx => openCreation(ctx, async (page, id) => {
  const name = "再送拒否" + crypto.randomUUID();
  const old = await addNamedTeam(page, id, name);
  await page.reload({ waitUntil: "networkidle" });
  const sent = [];
  let created;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    sent.push({ status: response.status(), key: route.request().headers()["idempotency-key"] });
    if (sent.length === 1) {
      created = (await response.json()).teamId;
      return route.abort();
    }
    return route.fulfill({ response });
  });
  await teamField(page).fill(name);
  await button(page, "作成する").click();
  await button(page, "同じ内容で再試行").waitFor();
  await changeCreationRight(ctx.api, id, false);
  const read = teamResponse(page, "GET");
  await button(page, "同じ内容で再試行").click();
  const current = await (await read).json();
  assert.equal(current.viewerEmployeeId, id);
  assert.equal(current.permissions.canCreateTeam, false);
  assert.ok(sent[0].key);
  assert.deepEqual(sent, [{ status: 201, key: sent[0].key }, { status: 403, key: sent[0].key }]);
  assert.deepEqual(current.teams.filter(t => t.name === name).map(t => t.teamId).sort(), [old, created].sort());
  await button(page, "チーム一覧で確認").waitFor({ timeout: 4000 });
  assert.equal(await button(page, "同じ内容で再試行").count(), 0);
  await button(page, "チーム一覧で確認").click();
  await page.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
  const text = await page.getByRole("main").getByRole("status").innerText();
  assert.match(text, /作成結果は未確認.*同名のチームが2件/);
  assert.ok(text.includes(created.slice(0, 8)) && !text.includes(old.slice(0, 8)));
  assert.equal(sent.length, 2);
}));

scenario("チーム作成の再確認・移動先を開くリンクでも結果を一度だけ案内する", ctx => openCreation(ctx, async page => {
  const name = "移動先" + crypto.randomUUID();
  const held = Promise.withResolvers(), resume = Promise.withResolvers();
  let posts = 0;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    await route.fetch();
    return route.abort();
  });
  await teamField(page).fill(name);
  await button(page, "作成する").click();
  await button(page, "チーム一覧で確認").waitFor();
  await page.route(teamsApi, async route => {
    held.resolve();
    await resume.promise;
    await route.continue().catch(() => {});
  }, { times: 1 });
  try {
    await button(page, "チーム一覧で確認").click();
    await held.promise;
    await page.getByRole("link", { name: "移動先を開く" }).click();
  } finally { resume.resolve(); }
  await page.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
  const main = page.getByRole("main");
  assert.ok((await main.innerText()).includes(name));
  assert.match(await main.innerText(), /作成結果は未確認.*送信前の一覧になかった/);
  assert.equal(page.url(), base + "/");
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await main.getByRole("status").count(), 0);
  assert.equal(posts, 1);
}));

for (const reason of ["権限解除", "一覧取得失敗"]) {
  scenario("チーム作成の再確認・結果不明と" + reason + "が重なってもEscで一覧確認", ctx => openCreation(ctx, async (page, id) => {
    let posts = 0;
    if (reason === "権限解除") await changeCreationRight(ctx.api, id, false);
    await page.route(teamsApi, route => {
      if (route.request().method() === "POST") {
        posts++;
        return route.abort();
      }
      // 作成画面での確認だけを失敗させる。一覧へ移った後のGETは復旧済み。
      return reason === "一覧取得失敗" && page.url().endsWith("/teams/new") ? route.abort() : route.continue();
    });
    await teamField(page).fill("未確認の入力" + crypto.randomUUID());
    await button(page, "作成する").click();
    await button(page, "チーム一覧で確認").waitFor();
    assert.match(await page.getByRole("main").getByRole("alert").innerText(), reason === "権限解除" ? /再送できません/ : /チーム情報を確認できません/);
    assert.equal(await button(page, "同じ内容で再試行").count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForURL(base + "/", { timeout: 4000 });
    await page.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
    assert.match(await page.getByRole("main").innerText(), /作成結果は未確認.*処理中の可能性/);
    assert.equal(posts, 1);
  }));
}

// 新しい文書では最初の描画から監視する。移動完了後にフォーカスを戻すだけでは一瞬の誤表示を見落とす。
function watchPreviousTeam(name) {
  window.previousTeamShown = false;
  new MutationObserver(() => {
    if (document.body?.innerText.includes(name)) window.previousTeamShown = true;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

for (const action of ["作成成功", "キャンセル", "Esc"]) {
  scenario("チーム作成の移動確認・" + action + "直後の社員交代で前の画面を出さない", ctx => openCreation(ctx, async (page, id) => {
    const board = action === "作成成功";
    const name = "交代前の所属" + crypto.randomUUID();
    if (!board) await addNamedTeam(page, id, name);
    await teamField(page).fill(board ? name : "取り消す下書き");
    const path = url => board ? /^\/api\/teams\/[^/]+\/board$/.test(url.pathname) : url.href === teamsApi;
    const held = Promise.withResolvers(), resume = Promise.withResolvers();
    let posts = 0;
    page.on("request", req => { if (req.url() === teamsApi && req.method() === "POST") posts++; });
    await page.addInitScript(watchPreviousTeam, name);
    await page.route(path, async route => {
      const response = await route.fetch();
      held.resolve({ status: response.status(), containsName: (await response.text()).includes(name) });
      await resume.promise;
      await route.fulfill({ response }).catch(() => {});
    }, { times: 1 });
    try {
      if (action === "Esc") await page.keyboard.press("Escape");
      else await button(page, board ? "作成する" : action).click({ noWaitAfter: true });
      assert.deepEqual(await held.promise, { status: 200, containsName: true });
      const previous = await (await page.request.get(teamsApi)).json();
      const team = previous.teams.find(t => t.name === name);
      assert.equal(team?.role, "leader");
      const tab = await page.context().newPage();
      await signIn(tab, "second");
      const current = await (await page.request.get(teamsApi)).json();
      assert.notEqual(current.viewerEmployeeId, id);
      assert.ok(!current.teams.some(t => t.teamId === team.teamId));
      await page.bringToFront();
      resume.resolve();
      await page.waitForURL(board ? base + "/teams/" + team.teamId + "/board" : base + "/");
      const main = page.getByRole("main");
      await main.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(await page.evaluate(() => window.previousTeamShown), false, "交代前のチーム名が表示された");
      assert.ok(!(await main.innerText()).includes(name));
      assert.equal(posts, board ? 1 : 0);
      if (board) {
        assert.equal(await main.getByRole("heading", { level: 1 }).innerText(), "チームが見つかりません");
        assert.equal(await main.getByRole("link", { name: "チーム設定" }).count(), 0);
        assert.equal(await button(page, "＋ 新規起票").count(), 0);
      } else {
        const links = await main.locator('a[href$="/board"]').evaluateAll(nodes => nodes.map(el => el.pathname));
        assert.deepEqual(links.sort(), current.teams.map(t => "/teams/" + t.teamId + "/board").sort());
        assert.equal(await createLink(page).isVisible(), current.permissions.canCreateTeam);
      }
    } finally { resume.resolve(); }
  }));
}

for (const [width, height, stored] of [[768, 500, false], [1280, 480, true]]) {
  scenario("チーム作成の移動確認・初回の連打で一覧へ移動しない " + width, ctx => openCreation(ctx, async page => {
    await page.setViewportSize({ width, height });
    const name = "連続操作" + crypto.randomUUID();
    const keys = [];
    let listRequests = 0;
    page.on("request", r => { if (new URL(r.url()).pathname === "/") listRequests++; });
    page.on("framenavigated", frame => {
      if (frame === page.mainFrame() && frame.url() === base + "/") listRequests++;
    });
    await page.route(teamsApi, async route => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      if (keys.length === 1 && !stored) return route.fulfill({ status: 503 });
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      if (keys.length === 1) return route.abort();
      return route.fulfill({ response });
    });
    await teamField(page).fill(name);
    const ready = teamResponse(page, "GET");
    await button(page, "作成する").dblclick({ delay: 120 });
    assert.equal((await ready).status(), 200);
    const retry = button(page, "同じ内容で再試行");
    await retry.or(page.getByRole("heading", { name: "チーム一覧", exact: true })).waitFor();
    assert.equal(listRequests, 0, "2回目のクリックで一覧を開いた");
    assert.equal(page.url(), base + "/teams/new");
    assert.ok(await retry.isVisible());
    assert.equal(await teamField(page).inputValue(), name);
    assert.equal(keys.length, 1);
    assert.ok(keys[0]);
    const matches = async () => (await (await page.request.get(teamsApi)).json()).teams.filter(t => t.name === name);
    assert.equal((await matches()).length, stored ? 1 : 0);
    if (stored) {
      await button(page, "チーム一覧で確認").click();
      await page.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
      assert.match(await page.getByRole("main").getByRole("status").innerText(), /送信前の一覧になかった/);
      assert.equal(keys.length, 1);
    } else {
      await retry.click();
      await page.waitForURL(/\/teams\/[^/]+\/board$/);
      assert.deepEqual(keys, [keys[0], keys[0]]);
    }
    assert.equal((await matches()).length, 1);
  }));
}

scenario("チーム作成の移動確認・入力拒否の直後に訂正した名前で送信できる", ctx => openCreation(ctx, async page => {
  // 連打を防ぐ時間内でも、明示的な訂正後は新しい操作として受け付ける。
  const before = "修正前" + crypto.randomUUID();
  const after = "修正後" + crypto.randomUUID();
  const sent = [];
  await page.route(teamsApi, async route => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    sent.push({ name: request.postDataJSON().name, key: request.headers()["idempotency-key"] });
    if (sent.length === 1) return route.fulfill({ status: 400 });
    return route.continue();
  });
  const field = teamField(page);
  await field.fill(before);
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  await field.press("Enter");
  const submit = button(page, "作成する");
  await page.getByRole("main").getByRole("alert").waitFor();
  assert.ok(await submit.isDisabled());
  await field.press("Enter");
  await field.fill(after);
  assert.ok(await submit.isEnabled());
  const posted = teamResponse(page, "POST");
  await field.press("Enter");
  await page.clock.resume();
  assert.equal((await posted).status(), 201);
  assert.deepEqual(sent.map(item => item.name), [before, after]);
  assert.ok(sent[0].key && sent[1].key && sent[0].key !== sent[1].key);
  await page.getByRole("heading", { name: after, exact: true }).waitFor();
  const { teams } = await (await page.request.get(teamsApi)).json();
  assert.deepEqual(teams.filter(t => t.name === before || t.name === after).map(t => t.name), [after]);
}));

// 文書そのものは取得可能なまま、表示に必要な読み取りだけを失敗させる。
// 旧実装では再取得の失敗ごとに文書が開き直されるため、障害は2回までに制限する。
for (const mode of ["一覧", "ボード", "同名の結果確認"]) {
  scenario("チーム作成の表示前の取得障害・" + mode + "を手動で再試行する", ctx => openCreation(ctx, async (page, id) => {
    const board = mode === "ボード", review = mode === "同名の結果確認";
    const name = "手動再試行" + crypto.randomUUID();
    if (!board) await addNamedTeam(page, id, name);
    const keys = [];
    let created;
    await page.route(teamsApi, async route => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      created = (await response.json()).teamId;
      if (review) return route.abort();
      await route.fulfill({ response });
    });
    if (board || review) await teamField(page).fill(name);
    if (review) {
      await button(page, "作成する").click();
      await button(page, "チーム一覧で確認").waitFor();
    }

    let documents = 0, reads = 0, navigations = 0;
    const target = path => board ? path.endsWith("/board") : path === "/";
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    await page.route(url => target(url.pathname) || (board ? false : url.pathname === "/api/teams"), async route => {
      const req = route.request();
      if (req.isNavigationRequest()) {
        documents++;
        return route.continue();
      }
      if (req.method() !== "GET") return route.fallback();
      if (req.headers().rsc === "1") {
        if (review && ++navigations === 1) return route.continue();
      } else if (!new URL(req.url()).pathname.startsWith("/api/")) return route.continue();
      reads++;
      if (reads === 1) return route.fulfill({ status: 503, body: "unavailable" });
      if (reads === 2) {
        held.resolve();
        await release.promise;
        return route.abort();
      }
      return route.continue();
    });
    const retry = button(page, "再試行");
    const main = page.getByRole("main");
    const title = main.getByRole("heading", { name: board ? name : "チーム一覧", exact: true });
    try {
      if (review) await page.keyboard.press("Escape");
      else await button(page, board ? "作成する" : "キャンセル").click({ noWaitAfter: true });
      await Promise.race([retry.waitFor(), held.promise]);
      assert.equal(reads, 1, "操作前に再取得が繰り返された");
      assert.equal(documents, review ? 0 : 1);
      assert.ok(!(await main.innerText()).includes(name));
      assert.equal(await main.getByRole("link").count(), 0);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await retry.dblclick();
      await held.promise;
      assert.equal(reads, 2);
      assert.ok(!(await retry.isVisible()));
      release.resolve();
      await retry.waitFor();
      assert.equal(reads, 2);
      assert.ok(!(await main.innerText()).includes(name));
      await retry.click();
      await title.waitFor();
      assert.equal(reads, 3);
      assert.equal(documents, review ? 0 : 1);
      assert.ok((await main.innerText()).includes(name));
      if (review) {
        const notice = await main.getByRole("status").innerText();
        assert.match(notice, /同名のチームが2件/);
        assert.ok(notice.includes(created.slice(0, 8)));
        await page.reload({ waitUntil: "networkidle" });
        await title.waitFor();
        assert.equal(await main.getByRole("status").count(), 0);
      }
      const { teams } = await (await page.request.get(teamsApi)).json();
      assert.equal(teams.filter(t => t.name === name).length, review ? 2 : 1);
      assert.equal(keys.length, board || review ? 1 : 0);
      if (keys.length) assert.ok(keys[0]);
    } finally { release.resolve(); }
  }));
}

scenario("チーム作成の表示前の取得障害・本人の再試行まで起票の入力と添付を隠す", async ({ page, dialog, root }) => {
  await button(page, "＋ 新規起票").click();
  const title = dialog.locator("[name=title]");
  await title.fill("一時障害前の入力");
  await dialog.locator("[name=attachments]").setInputFiles(sample);
  let calls = 0;
  await page.route(root + "/board", route => {
    calls++;
    if (calls <= 2) return route.fulfill({ status: 503 });
    return route.continue();
  });
  const retry = button(page, "再試行");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await retry.waitFor();
  assert.equal(await page.locator("dialog:modal").count(), 0);
  assert.equal(await title.isVisible(), false);
  assert.equal(await button(page, "＋ 新規起票").count(), 0);
  await retry.dblclick({ delay: 120 });
  await retry.or(button(page, "＋ 新規起票")).waitFor();
  assert.equal(calls, 2);
  await retry.press("Enter");
  await title.waitFor();
  assert.equal(await title.inputValue(), "一時障害前の入力");
  assert.deepEqual(await dialog.locator("[name=attachments]").evaluate(el => Array.from(el.files, f => f.name)), [sample.name]);
  assert.equal(calls, 3);
  await button(dialog, "キャンセル").click();
});

scenario("チーム作成の表示前の取得障害・再試行中に社員が交代したら古い案内を捨てる", ctx => openCreation(ctx, async (page, id) => {
  const name = "交代する社員" + crypto.randomUUID();
  let posts = 0;
  await page.route(teamsApi, async route => {
    if (route.request().method() === "GET") return route.continue();
    posts++;
    assert.equal((await route.fetch()).status(), 201);
    await route.abort();
  });
  await teamField(page).fill(name);
  await button(page, "作成する").click();
  await button(page, "チーム一覧で確認").waitFor();
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  let reads = 0;
  await page.route(teamsApi, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    reads++;
    if (reads === 1) return route.abort();
    if (reads > 2) return route.continue();
    const response = await route.fetch();
    held.resolve((await response.text()).includes(name));
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await button(page, "チーム一覧で確認").click();
    await button(page, "再試行").waitFor();
    await page.evaluate(watchPreviousTeam, name);
    await button(page, "再試行").click();
    assert.ok(await held.promise);
    const tab = await page.context().newPage();
    const current = teamResponse(page, "GET");
    await signIn(tab, "second");
    assert.notEqual((await (await current).json()).viewerEmployeeId, id);
    release.resolve();
    await page.bringToFront();
    const main = page.getByRole("main");
    await main.getByRole("heading", { name: "チーム一覧", exact: true }).waitFor();
    assert.equal(await main.getByRole("status").count(), 0);
    assert.equal(await page.evaluate(() => window.previousTeamShown), false);
    assert.equal(posts, 1);
  } finally { release.resolve(); }
}));

// 一覧が正常に読めても、開いたままの詳細の権限・候補は別の応答で決まる。
async function recoveryItem(ctx, source, page = ctx.page) {
  const { root, api, create, board } = ctx;
  const title = "再表示の確認" + crypto.randomUUID();
  let id;
  if (source === "requests") {
    const applicant = await ctx.member("two");
    const result = await applicant.request.post(root + "/tickets", {
      headers: { "Idempotency-Key": crypto.randomUUID() }, multipart: { title, expectedMode: "request" },
    });
    assert.equal(result.status(), 201);
    id = (await result.json()).ticket.id;
  } else {
    id = await create(title);
    if (source !== "board") {
      const archived = source === "archived";
      const result = await api.patch(root + "/tickets/" + id + (archived ? "/archive" : "/status"), {
        data: archived ? { action: "archive", expectedArchivedAt: null }
          : { expectedWorkStatus: "todo", expectedAssigneeEmployeeId: null, workStatus: "done" },
      });
      assert.equal(result.status(), 200);
    }
  }
  const location = board.replace(/board$/, source);
  const list = root + (source === "board" || source === "requests" ? "/" : "/tickets/") + source;
  const detail = root + (source === "requests" ? "/requests/" : "/tickets/") + id;
  await page.goto(location, { waitUntil: "networkidle" });
  const card = button(page, title);
  await card.waitFor();
  return { id, card, location, list, detail, title };
}

for (const action of ["起票", "詳細", "ドラッグ", "申請承認"]) {
  scenario("一覧と詳細の復帰・再ログイン後に旧401を受け取る " + action, async ctx => {
    const { page, dialog, root } = ctx;
    const approval = action === "申請承認";
    if (approval) await updateSettings(ctx, { creationMode: "approval_required" });
    const row = await recoveryItem(ctx, approval ? "requests" : "board");
    const target = action === "起票" ? root + "/tickets" : approval ? row.detail : row.detail + "/status";
    if (action === "起票") {
      await button(page, "＋ 新規起票").click();
      await dialog.locator("[name=title]").fill("失効前の起票");
    } else if (action !== "ドラッグ") {
      await row.card.click();
      await button(dialog, approval ? "承認する" : "作業中").waitFor();
    }

    const denied = Promise.withResolvers(), release = Promise.withResolvers();
    const checked = Promise.withResolvers(), resume = Promise.withResolvers();
    let writes = 0;
    await page.route(target, async route => {
      if (route.request().method() === "GET") return route.continue();
      writes++;
      const response = await route.fetch();
      denied.resolve(response.status());
      await release.promise;
      await route.fulfill({ response }).catch(() => {});
    });
    await page.route(row.list, async route => {
      const response = await route.fetch();
      checked.resolve(response.status());
      await resume.promise;
      await route.fulfill({ response }).catch(() => {});
    });
    try {
      await page.context().clearCookies();
      const received = page.waitForResponse(r => r.url() === target && r.status() === 401);
      if (action === "ドラッグ") {
        await dragBoardCard(page, row.id, page.locator('section[aria-label="作業中"]'));
      } else {
        await button(dialog, action === "起票" ? "起票" : approval ? "承認する" : "作業中").click();
      }
      assert.equal(await Promise.race([denied.promise, received]), 401);
      const tab = await page.context().newPage();
      await signIn(tab, "leader");
      const waitForCheck = action === "起票" || action === "ドラッグ";
      // 確認完了後と、確認より先に古い拒否が届く順番の両方を試す。
      assert.equal(await checked.promise, 200);
      if (waitForCheck) {
        resume.resolve();
        await page.getByRole("status").filter({ hasText: "最新の情報を読み込み中" }).waitFor({ state: "hidden" });
      }
      release.resolve();
      await received;
      resume.resolve();
      // 応答受信だけでは画面遷移がまだ始まっていない。操作終了かログイン画面の描画まで待つ。
      const ended = page.getByText("ログイン状態の再確認に伴い、前の操作を終了しました。", { exact: true });
      await ended.or(page.getByRole("heading", { name: "社員ログイン" })).first().waitFor();
      assert.equal(await ended.isVisible(), true, "古い401でログインに戻った");
      assert.equal(page.url(), row.location);
      assert.equal((await tab.request.get(row.list)).status(), 200);
      assert.equal(writes, 1);
      if (action === "起票") {
        assert.equal(await dialog.count(), 1);
        assert.equal(await dialog.locator("[name=title]").inputValue(), "失効前の起票");
      }
    } finally {
      resume.resolve();
      release.resolve();
    }
  });
}

for (const source of ["board", "completed", "archived", "requests"]) {
  scenario("一覧と詳細の復帰・一般メンバーのまま権限を解除 " + source, async ctx => {
    const user = await ctx.member();
    const employeeId = (await (await user.request.get(ctx.root + "/board")).json()).team.viewerEmployeeId;
    const approval = source === "requests", archive = source === "archived";
    const code = approval ? "assign" : archive ? "archive" : "edit";
    const rules = approval ? { approvalScope: "all_members", creationMode: "approval_required" } : { editScope: "selected_members" };
    const set = granted => updateSettings(ctx, rules, [{ employeeId, code, granted }]);
    await set(true);
    const row = await recoveryItem(ctx, source, user);
    await row.card.click();
    const dialog = panel(user);
    const control = approval ? dialog.locator("select") : button(dialog, archive ? "アーカイブを解除する" : "編集");
    await control.waitFor();
    if (source === "board") {
      await control.click();
      await dialog.locator("input[name=title]").fill("権限解除前の入力");
    }
    await set(false);
    const current = await (await user.request.get(row.detail)).json();
    assert.equal(approval ? current.request.assigneeOptions.length > 0 :
      archive ? current.ticket.canArchive : current.ticket.canEdit, false);
    let reads = 0;
    await user.route(row.detail, route => { reads++; return route.continue(); });
    const refresh = user.waitForResponse(r => r.url() === row.list);
    await user.evaluate(() => window.dispatchEvent(new Event("focus")));
    await (await refresh).finished();
    await user.waitForLoadState("networkidle");
    await dialog.waitFor();
    assert.equal(await control.isVisible(), false, "解除した操作が残っている");
    assert.equal(await button(dialog, "保存する").isVisible(), false);
    assert.equal(reads, 1);
  });
}

for (const source of ["completed", "archived", "requests"]) {
  scenario("一覧と詳細の復帰・一覧だけの503で操作と入力を保つ " + source, async ctx => {
    const { page, dialog } = ctx;
    const approval = source === "requests", archive = source === "archived";
    if (approval) await updateSettings(ctx, { creationMode: "approval_required" });
    const row = await recoveryItem(ctx, source);
    await row.card.click();
    const action = button(dialog, archive ? "アーカイブを解除する" : approval ? "差し戻す" : "編集");
    await action.waitFor();
    const field = dialog.locator(approval ? "[name=reason]" : "input[name=title]");
    if (!archive) {
      await action.click();
      await field.fill("保存前の入力内容");
      await selectDraft(field);
    }
    let docs = 0, reads = 0, writes = 0;
    const navigated = Promise.withResolvers();
    page.on("request", req => {
      if (req.isNavigationRequest()) { docs++; navigated.resolve(); }
      if (req.method() !== "GET") writes++;
    });
    await page.route(row.list, r => {
      if (r.request().isNavigationRequest()) return r.continue();
      reads++;
      return reads === 1 ? r.fulfill({ status: 503 }) : r.continue();
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const retry = button(page, "再試行");
    await Promise.race([retry.waitFor(), navigated.promise]);
    assert.equal(docs, 0, "一覧取得失敗で文書を開き直した");
    assert.equal(await dialog.count(), 0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await retry.click();
    await dialog.waitFor();
    if (archive) await action.waitFor();
    else await checkDraft(field, "保存前の入力内容");
    assert.deepEqual({ docs, reads, writes }, { docs: 0, reads: 2, writes: 0 });
  });
}

for (const source of ["board", "requests"]) {
  scenario("一覧と詳細の復帰・保存直後の取得失敗でも保存済みを明示 " + source, async ctx => {
    const { page, dialog, root } = ctx;
    const approval = source === "requests";
    if (approval) await updateSettings(ctx, { creationMode: "approval_required" });
    const row = await recoveryItem(ctx, source);
    const title = "登録済みの確認" + crypto.randomUUID();
    if (approval) {
      await row.card.click();
      await button(dialog, "承認する").waitFor();
    } else {
      await button(page, "＋ 新規起票").click();
      await dialog.locator("input[name=title]").fill(title);
    }
    const target = approval ? row.detail : root + "/tickets";
    let writes = 0, reads = 0;
    await page.route(target, async route => {
      if (route.request().method() === "GET") return route.continue();
      writes++;
      const response = await route.fetch();
      assert.equal(response.status(), approval ? 200 : 201);
      return approval ? route.fulfill({ status: 204 }) : route.fulfill({ response });
    });
    const nav = Promise.withResolvers();
    page.on("request", req => { if (req.isNavigationRequest()) nav.resolve(); });
    await page.route(row.list, route => {
      if (route.request().isNavigationRequest()) return route.continue();
      return ++reads <= 2 ? route.fulfill({ status: 503 }) : route.continue();
    });
    await button(dialog, approval ? "承認する" : "起票").click();
    const retry = button(page, "再試行");
    await Promise.race([nav.promise, retry.waitFor()]);
    for (let i = 1; i <= 2; i++) {
      assert.equal(await retry.isVisible(), true);
      assert.match(await page.locator("main:visible").innerText(), /保存済み|保存しました/);
      assert.equal(reads, i);
      await retry.click();
      if (i === 1) await retry.waitFor();
    }
    if (approval) {
      await dialog.waitFor();
      assert.equal((await ctx.get("/requests/" + row.id)).request.status, "approved");
    } else {
      await button(page, title).waitFor();
      const tickets = (await ctx.get("/board")).columns.flatMap(c => c.tickets);
      assert.equal(tickets.filter(t => t.title === title).length, 1);
    }
    assert.deepEqual([writes, reads], [1, 3]);
  });
}

scenario("一覧と詳細の復帰・詳細だけが失敗しても編集開始時の比較元と入力を残す", async ctx => {
  const { page, api, dialog } = ctx;
  const row = await recoveryItem(ctx, "board");
  await row.card.click();
  await button(dialog, "編集").click();
  const field = dialog.locator("input[name=title]");
  await field.fill("編集中の修正");
  await selectDraft(field);
  const changed = await api.patch(row.detail, { data: {
    expected: { title: row.title, description: null, dueDate: null },
    changes: { title: "別の社員の変更", description: null, dueDate: null },
  } });
  assert.equal(changed.status(), 200);
  let reads = 0;
  await page.route(row.detail, route => {
    if (route.request().method() === "GET" && ++reads === 1) return route.fulfill({ status: 503 });
    return route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const retry = button(page, "再試行");
  await retry.waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.getByText(/保存しました/).count(), 0);
  await retry.click();
  await field.waitFor();
  await checkDraft(field, "編集中の修正");
  assert.equal(reads, 2);
  const save = page.waitForResponse(r => r.url() === row.detail && r.request().method() === "PATCH");
  await button(dialog, "保存する").click();
  assert.equal((await save).status(), 409);
  await dialog.getByText("保存されなかった入力内容").waitFor();
  assert.equal((await ctx.detail(row.id)).title, "別の社員の変更");
});

scenario("一覧と詳細の復帰・社員交代後の取得障害中に前の人の起票結果を表示しない", async ctx => {
  const { page, dialog, root } = ctx;
  const row = await recoveryItem(ctx, "board");
  const target = root + "/tickets";
  const title = "前の人の起票" + crypto.randomUUID();
  await button(page, "＋ 新規起票").click();
  await dialog.locator("input[name=title]").fill(title);
  const saved = Promise.withResolvers(), release = Promise.withResolvers();
  let writes = 0, reads = 0;
  await page.route(target, async route => {
    writes++;
    const response = await route.fetch();
    saved.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  await page.route(row.list, route => ++reads === 1 ? route.fulfill({ status: 503 }) : route.continue());
  try {
    const received = page.waitForResponse(r => r.url() === target && r.status() === 201);
    await button(dialog, "起票").click();
    assert.equal(await saved.promise, 201);
    const tab = await page.context().newPage();
    await signIn(tab, "one");
    const retry = button(page, "再試行");
    await retry.waitFor();
    release.resolve();
    await (await received).finished();
    await page.waitForLoadState("networkidle");
    assert.doesNotMatch(await page.locator("body").innerText(), /保存しました|保存済み|起票しました/);
    await retry.click();
    await button(page, title).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /保存しました|保存済み|起票しました/);
    assert.deepEqual({ writes, reads }, { writes: 1, reads: 2 });
  } finally {
    release.resolve();
  }
});

scenario("一覧と詳細の復帰・権限解除を確認後に届く保存成功で編集権限を戻さない", async ctx => {
  const user = await ctx.member();
  const employeeId = (await (await user.request.get(ctx.root + "/board")).json()).team.viewerEmployeeId;
  const grant = granted => updateSettings(ctx, { editScope: "selected_members" }, [{ employeeId, code: "edit", granted }]);
  await grant(true);
  const row = await recoveryItem(ctx, "board", user);
  await row.card.click();
  const dialog = panel(user);
  const edit = button(dialog, "編集");
  await edit.click();
  const title = "保存後に権限解除" + crypto.randomUUID();
  await dialog.locator("input[name=title]").fill(title);
  const saved = Promise.withResolvers(), release = Promise.withResolvers();
  let writes = 0;
  await user.route(row.detail, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    writes++;
    const response = await route.fetch();
    saved.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await button(dialog, "保存する").click();
    assert.equal(await saved.promise, 200);
    await grant(false);
    const verified = user.waitForResponse(r => r.url() === row.detail && r.request().method() === "GET");
    await user.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await (await verified).json()).ticket.canEdit, false);
    await dialog.waitFor();
    const updated = user.waitForResponse(r => r.url() === row.list);
    release.resolve();
    await (await updated).finished();
    await user.waitForLoadState("networkidle");
    await dialog.waitFor();
    assert.equal(await edit.isVisible(), false, "遅れた保存応答で編集ボタンが戻った");
    assert.equal(await button(dialog, "保存する").isVisible(), false);
    assert.equal((await ctx.detail(row.id)).title, title);
    assert.equal(writes, 1);
  } finally {
    release.resolve();
  }
});

scenario("一覧と詳細の復帰・編集中に別の社員がアーカイブしたら解除後に入力を復元できる", async ctx => {
  const user = await ctx.member();
  await updateSettings(ctx, { editScope: "all_members" });
  const row = await recoveryItem(ctx, "board", user);
  const dialog = panel(user);
  await row.card.click();
  await button(dialog, "編集").click();
  const values = { title: "入力中のタイトル", description: "書きかけの説明", dueDate: "2028-02-29" };
  const field = name => dialog.locator('[name="' + name + '"]');
  for (const [name, value] of Object.entries(values)) await field(name).fill(value);
  let writes = 0;
  user.on("request", r => { if (r.method() !== "GET") writes++; });
  async function change(data) {
    const result = await ctx.api.patch(row.detail + "/archive", { data });
    assert.equal(result.status(), 200);
    const checked = user.waitForResponse(r => r.url() === row.detail);
    await user.evaluate(() => window.dispatchEvent(new Event("focus")));
    await (await checked).finished();
    await dialog.waitFor();
    return (await result.json()).ticket.archivedAt;
  }
  const archivedAt = await change({ action: "archive", expectedArchivedAt: null });
  assert.equal(await button(dialog, "保存する").count(), 0);
  const summary = dialog.getByText("保存されなかった入力内容");
  assert.equal(await summary.count(), 1, "編集中の入力内容が消えた");
  await summary.click();
  const restore = button(dialog, "入力を復元して編集");
  assert.equal(await restore.count(), 0);
  await change({ action: "restore", expectedArchivedAt: archivedAt });
  await restore.click();
  for (const [name, value] of Object.entries(values)) assert.equal(await field(name).inputValue(), value);
  assert.equal(writes, 0);
  assert.equal((await ctx.detail(row.id)).title, row.title);
});

// 同じ会社での一括実行と個別実行で、各ケースの開始状態をそろえる。
const sortField = page => page.getByRole("combobox", { name: "並び順", exact: true });

async function prepareSort(ctx, page = ctx.page) {
  const path = ctx.root + "/board";
  const response = await page.request.get(path);
  assert.equal(response.status(), 200);
  const board = await response.json();
  const expectedViewerEmployeeId = board.team.viewerEmployeeId;
  const write = (sortOrder, expectedSortOrder = "newest_first") => page.request.patch(path, {
    data: { expectedViewerEmployeeId, expectedSortOrder, sortOrder },
  });
  if (board.sortOrder !== "newest_first") {
    assert.equal((await write("newest_first", board.sortOrder)).status(), 204);
    await page.reload();
  }
  await waitForSort(page, "newest_first");
  return { path, write, expectedViewerEmployeeId };
}

async function waitForSort(page, order, disabled = false) {
  // 詳細モーダルの背後にある選択欄も含め、履歴用に隠れた別画面は除く。
  await page.waitForFunction(({ order, disabled }) => Array.from(document.querySelectorAll("main label select"))
    .some(el => el.checkVisibility() && el.labels[0]?.textContent.includes("並び順") &&
      el.value === order && el.disabled === disabled), { order, disabled });
}

scenario("カードの並び順・通常と担当者別で同一期限と期限なしを並べ、再ログインしても自分の設定を保つ", async ctx => {
  const { page, dialog } = ctx;
  const { path, expectedViewerEmployeeId } = await prepareSort(ctx);
  const prefix = "確認用" + crypto.randomUUID();
  const ids = [];
  for (const [i, dueDate] of ["2028-03-01", "", "2028-01-10", "2028-03-01"].entries()) {
    ids.push(await ctx.create(prefix + i, { dueDate, assigneeEmployeeId: expectedViewerEmployeeId }));
  }
  const before = await ctx.detail(ids[0]);
  const other = await ctx.member("one");
  const otherOrder = (await (await other.request.get(path)).json()).sortOrder;
  await page.reload();
  await waitForSort(page, "newest_first");
  const cards = async (indices, root = page) => {
    const actual = await root.locator('section[aria-label="未着手"] [data-ticket-id]')
      .evaluateAll(elements => elements.map(el => el.dataset.ticketId));
    assert.deepEqual(actual.filter(id => ids.includes(id)), indices.map(i => ids[i]));
  };
  const writes = [];
  page.on("request", r => { if (r.url() === path && r.method() === "PATCH") writes.push(r.postDataJSON()); });
  await cards([3, 2, 1, 0]);
  await sortField(page).selectOption("oldest_first");
  await waitForSort(page, "oldest_first");
  await cards([0, 1, 2, 3]);
  await button(page, "担当者別").click();
  await button(page, "自分の担当").click();
  const mine = page.locator('section[aria-label="自分"]');
  await cards([0, 1, 2, 3], mine);
  await sortField(page).selectOption("due_soonest");
  await waitForSort(page, "due_soonest");
  await cards([2, 3, 0, 1], mine);
  await button(page, prefix + 2).click();
  await button(dialog, "閉じる").click();
  assert.equal(await button(page, "自分の担当").getAttribute("aria-pressed"), "true");
  await button(page, "通常").click();
  await cards([2, 3, 0, 1]);
  assert.deepEqual(writes, [
    { expectedViewerEmployeeId, expectedSortOrder: "newest_first", sortOrder: "oldest_first" },
    { expectedViewerEmployeeId, expectedSortOrder: "oldest_first", sortOrder: "due_soonest" },
  ]);
  assert.deepEqual(await ctx.detail(ids[0]), before);
  assert.equal((await (await other.request.get(path)).json()).sortOrder, otherOrder);
  await signIn(page, "leader");
  await page.goto(ctx.board);
  await waitForSort(page, "due_soonest");
  assert.equal(await button(page, "すべて").getAttribute("aria-pressed"), "true");
  await cards([2, 3, 0, 1]);
  await page.setViewportSize({ width: 390, height: 760 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await sortField(page).selectOption("newest_first");
  await waitForSort(page, "newest_first");
  await cards([3, 2, 1, 0]);
});

scenario("カードの並び順・他の画面で先に変えた設定を上書きしない", async ctx => {
  const { page } = ctx;
  const { write, path } = await prepareSort(ctx);
  assert.equal((await write("due_soonest")).status(), 204);
  const result = page.waitForResponse(r => r.url() === path && r.request().method() === "PATCH");
  await sortField(page).selectOption("oldest_first");
  assert.equal((await result).status(), 409);
  await waitForSort(page, "due_soonest");
  await page.getByRole("alert").filter({ hasText: "別の画面で並び順" }).waitFor();
  assert.equal((await ctx.get("/board")).sortOrder, "due_soonest");
  assert.equal((await write("newest_first", "due_soonest")).status(), 204);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await waitForSort(page, "newest_first");
});

for (const lost of [false, true]) {
  scenario("カードの並び順・" + (lost ? "応答喪失" : "確定") + "の後に一覧取得が失敗しても再送しない", async ctx => {
    const { page } = ctx;
    const { path } = await prepareSort(ctx);
    let writes = 0, reads = 0, documents = 0;
    page.on("request", r => { if (r.isNavigationRequest()) documents++; });
    await page.route(path, async route => {
      if (route.request().method() === "GET") return ++reads === 1 ? route.fulfill({ status: 503 }) : route.continue();
      writes++;
      const response = await route.fetch();
      assert.equal(response.status(), 204);
      return lost ? route.abort("failed") : route.fulfill({ response });
    });
    await sortField(page).selectOption("oldest_first");
    const retry = button(page, "再試行");
    await retry.waitFor();
    assert.equal((await page.locator("body").innerText()).includes("保存しました"), !lost);
    assert.equal(await sortField(page).count(), 0);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await retry.click();
    await waitForSort(page, "oldest_first");
    if (lost) await page.getByRole("alert").filter({ hasText: "保存結果が不明" }).waitFor();
    assert.equal((await ctx.get("/board")).sortOrder, "oldest_first");
    assert.deepEqual({ writes, reads, documents }, { writes: 1, reads: 2, documents: 0 });
  });
}

for (const failed of [false, true]) {
  scenario("カードの並び順・保存保留中の連続操作を防ぎ、社員交代後は古い応答を破棄する・" +
    (failed ? "本人確認に失敗中" : "本人確認済み"), async ctx => {
    const { page } = ctx;
    const { path, expectedViewerEmployeeId } = await prepareSort(ctx);
    const other = await prepareSort(ctx, await ctx.member());
    assert.notEqual(other.expectedViewerEmployeeId, expectedViewerEmployeeId);
    assert.equal((await other.write("oldest_first")).status(), 204);
    const hold = await holdSortResponse(page, path, "PATCH");
    let writes = 0;
    page.on("request", r => { if (r.url() === path && r.method() === "PATCH") writes++; });
    try {
      const field = sortField(page);
      await field.selectOption("due_soonest");
      assert.equal(await hold.captured, 204);
      assert.equal(await field.isDisabled(), true);
      await field.evaluate(el => { el.value = "oldest_first"; el.dispatchEvent(new Event("change", { bubbles: true })); });
      const ended = page.waitForEvent(failed ? "requestfinished" : "requestfailed",
        r => r.url() === path && r.method() === "PATCH");
      if (failed) await page.route(path, route => route.fulfill({ status: 503 }), { times: 2 });
      const check = page.waitForResponse(r => r.url() === path && r.status() === 200 && r.request().method() === "GET");
      await signIn(await page.context().newPage(), "one");
      if (failed) {
        const retry = button(page, "再試行");
        await retry.waitFor();
        hold.release();
        await ended;
        const again = page.waitForResponse(r => r.url() === path && r.status() === 503);
        await retry.click();
        await again;
        await retry.waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /保存しました|並び順|反映中/);
        await retry.click();
      }
      const next = await (await check).json();
      assert.equal(next.team.viewerEmployeeId, other.expectedViewerEmployeeId);
      assert.equal(next.sortOrder, "oldest_first");
      await page.locator("main:visible header").getByText("メンバー", { exact: true }).waitFor();
      await waitForSort(page, next.sortOrder);
      if (!failed) {
        hold.release();
        await ended;
      }
      await waitForSort(page, "oldest_first");
      assert.equal((await ctx.get("/board")).sortOrder, next.sortOrder);
      assert.doesNotMatch(await page.locator("body").innerText(), /並び順を保存|反映中|前の操作/);
      assert.equal(writes, 1);
    } finally { hold.release(); }
  });
}

scenario("カードの並び順・起票とステータス変更後も選択した順と絞り込みを保持する", async ctx => {
  const { page, dialog } = ctx;
  const { path } = await prepareSort(ctx);
  const title = "並び順を保持" + crypto.randomUUID();
  await button(page, "未割当").click();
  await sortField(page).selectOption("due_soonest");
  await waitForSort(page, "due_soonest");
  await button(page, "＋ 新規起票").click();
  await dialog.locator("input[name=title]").fill(title);
  await dialog.locator("input[name=dueDate]").fill("2028-01-01");
  await button(dialog, "起票").click();
  await button(page, title).click();
  const latest = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
  await button(dialog, "作業中").click();
  const result = await (await latest).json();
  await button(dialog, "閉じる").click();
  const column = page.locator('section[aria-label="作業中"]');
  await button(column, title).waitFor();
  assert.equal(await button(page, "未割当").getAttribute("aria-pressed"), "true");
  assert.equal(await sortField(page).inputValue(), "due_soonest");
  assert.equal(result.sortOrder, "due_soonest");
  const ids = result.columns.find(c => c.workStatus === "in_progress").tickets
    .filter(t => !t.assigneeEmployeeId).map(t => t.id);
  assert.deepEqual(await column.locator("[data-ticket-id]").evaluateAll(els => els.map(el => el.dataset.ticketId)), ids);
});

scenario("カードの並び順・本人再確認の前に送った変更が後から確定しても保存し直さない", async ctx => {
  const { page } = ctx;
  const { path } = await prepareSort(ctx);
  const entered = Promise.withResolvers(), send = Promise.withResolvers();
  let writes = 0, reads = 0;
  await page.route(path, async route => {
    if (route.request().method() === "GET") {
      reads++;
      return route.continue();
    }
    writes++;
    entered.resolve();
    await send.promise;
    return route.continue();
  });
  try {
    await sortField(page).selectOption("oldest_first");
    await entered.promise;
    const checked = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await (await checked).json()).sortOrder, "newest_first");
    await sortField(page).waitFor();
    assert.equal(await sortField(page).isDisabled(), true);
    send.resolve();
    await waitForSort(page, "oldest_first");
    assert.deepEqual({ writes, reads }, { writes: 1, reads: 2 });
  } finally {
    send.resolve();
  }
});

for (const renew of [false, true]) {
  scenario("カードの並び順・" + (renew ? "再ログイン後の古い401ではボードに留まる" : "失効中はログインに戻る"), async ctx => {
    const { page } = ctx;
    const { path } = await prepareSort(ctx);
    const hold = await holdSortResponse(page, path, "PATCH");
    let writes = 0;
    page.on("request", r => { if (r.url() === path && r.method() === "PATCH") writes++; });
    try {
      await page.context().clearCookies();
      await sortField(page).selectOption("due_soonest");
      assert.equal(await hold.captured, 401);
      if (renew) {
        const confirmed = page.waitForResponse(r => r.url() === path && r.status() === 200);
        await signIn(await page.context().newPage(), "leader");
        await (await confirmed).finished();
        await sortField(page).waitFor();
      }
      hold.release();
      if (renew) {
        await page.getByText(/前の操作を終了しました/).waitFor();
        assert.equal(page.url(), ctx.board);
        await waitForSort(page, "newest_first");
      } else {
        await page.getByRole("heading", { name: "社員ログイン" }).waitFor();
      }
      assert.equal(writes, 1);
    } finally {
      hold.release();
    }
  });
}

// ボードのGETとPATCHは同じURL。サーバーでの確定と画面への到達を分けて観測する。
async function holdSortResponse(page, path, method) {
  const captured = Promise.withResolvers(), resume = Promise.withResolvers();
  let held = false;
  await page.route(path, async route => {
    if (held || route.request().method() !== method) return route.fallback();
    held = true;
    const response = await route.fetch();
    captured.resolve(response.status());
    const override = await resume.promise;
    if (override === "abort") return route.abort("failed").catch(() => {});
    // 中継サーバー由来のエラーでは、成功したAPIの本文やヘッダーを混ぜない。
    const reply = typeof override === "object" && override !== null
      ? override : { response, status: override ?? response.status() };
    await route.fulfill(reply).catch(() => {});
  });
  return { captured: captured.promise, release: resume.resolve };
}

const sortSaved = page => page.getByText("並び順を保存しました。", { exact: true });

for (const stage of ["PATCH", "GET"]) {
  scenario("カードの並び順・重なり・" + stage + "の応答待ちに開いた詳細の編集権限を再確認する", async ctx => {
    const user = await ctx.member();
    const { path, expectedViewerEmployeeId } = await prepareSort(ctx, user);
    const permit = granted => updateSettings(ctx, { editScope: "selected_members" }, [
      { employeeId: expectedViewerEmployeeId, code: "edit", granted },
    ]);
    await permit(true);
    const row = await recoveryItem(ctx, "board", user);
    const dialog = panel(user);
    const hold = await holdSortResponse(user, path, stage);
    let reads = 0, writes = 0;
    user.on("request", req => {
      if (req.url() === row.detail && req.method() === "GET") reads++;
      if (req.method() === "PATCH") writes++;
    });
    try {
      await sortField(user).selectOption("oldest_first");
      assert.equal(await hold.captured, stage === "PATCH" ? 204 : 200);
      await row.card.click();
      await button(dialog, "編集").click();
      await dialog.locator("[name=title]").fill("権限変更前");
      await permit(false);
      const current = await (await user.request.get(row.detail)).json();
      assert.equal(current.ticket.canEdit, false);
      const refreshed = user.waitForResponse(r => r.url() === path && r.request().method() === "GET");
      hold.release();
      assert.equal((await (await refreshed).json()).sortOrder, "oldest_first");
      await waitForSort(user, "oldest_first");
      await dialog.waitFor();
      assert.equal(await button(dialog, "保存する").isVisible(), false, "権限を失った編集欄が残った");
      assert.equal(await button(dialog, "編集").isVisible(), false);
      assert.deepEqual({ reads, writes }, { reads: 2, writes: 1 });
      assert.equal((await ctx.detail(row.id)).title, row.title);
    } finally { hold.release(); }
  });
}

scenario("カードの並び順・重なり・詳細の再確認に失敗しても再試行で編集内容と選択を戻す", async ctx => {
  const { page, dialog } = ctx;
  const { path } = await prepareSort(ctx);
  const row = await recoveryItem(ctx, "board");
  const hold = await holdSortResponse(page, path, "PATCH");
  let reads = 0, details = 0, writes = 0;
  page.on("request", req => {
    if (req.method() === "PATCH") writes++;
    if (req.url() === path && req.method() === "GET") reads++;
    if (req.url() === row.detail && req.method() === "GET") details++;
  });
  try {
    await sortField(page).selectOption("oldest_first");
    assert.equal(await hold.captured, 204);
    await row.card.click();
    await button(dialog, "編集").click();
    const field = dialog.locator("input[name=title]");
    const draft = "再確認中のタイトル";
    await field.fill(draft);
    await selectDraft(field);
    await page.route(row.detail, route => route.fulfill({ status: 503 }), { times: 1 });
    hold.release();
    const retry = button(page, "再試行");
    await retry.waitFor();
    assert.equal(await dialog.count(), 0);
    assert.match(await page.locator("main:visible h1").innerText(), /保存しました/);
    const checking = await holdSortResponse(page, row.detail, "GET");
    try {
      await retry.click();
      assert.equal(await checking.captured, 200);
      assert.equal(await dialog.count(), 0);
    } finally { checking.release(); }
    await waitForSort(page, "oldest_first");
    await dialog.waitFor();
    await checkDraft(field, draft);
    assert.deepEqual({ writes, reads, details }, { writes: 1, reads: 2, details: 3 });
    assert.equal((await ctx.detail(row.id)).title, row.title);
  } finally { hold.release(); }
});

for (const failed of [false, true]) {
  scenario("カードの並び順・重なり・起票の再取得が引き継いでも新しいカードが届くまで再選択を止める・" +
    (failed ? "再試行" : "成功"), async ctx => {
    const { page, dialog } = ctx;
    const { path } = await prepareSort(ctx);
    const title = "反映中の起票" + crypto.randomUUID();
    const writes = [];
    let creates = 0;
    page.on("request", req => {
      if (req.method() === "PATCH" && req.url() === path) writes.push(req.postDataJSON());
      if (req.method() === "POST" && req.url() === ctx.root + "/tickets") creates++;
    });
    const first = await holdSortResponse(page, path, "GET");
    const field = sortField(page);
    await field.selectOption("due_soonest");
    assert.equal(await first.captured, 200);
    const second = await holdSortResponse(page, path, "GET");
    try {
      const aborted = page.waitForEvent("requestfailed", req => req.url() === path && req.method() === "GET");
      await button(page, "＋ 新規起票").click();
      await dialog.locator("[name=title]").fill(title);
      await button(dialog, "起票").click();
      assert.equal(await second.captured, 200);
      first.release();
      await aborted;
      await page.getByText("起票しました。", { exact: true }).waitFor();
      assert.equal((await ctx.get("/board")).sortOrder, "due_soonest");
      assert.equal(await field.inputValue(), "newest_first");
      assert.equal(await field.isDisabled(), true, "後続の取得中に再選択できた");
      assert.equal(await sortSaved(page).isVisible(), false);
      assert.equal(await button(page, title).count(), 0);
      second.release(failed ? 503 : 200);
      if (failed) {
        const retry = button(page, "再試行");
        await retry.waitFor();
        assert.equal(await field.isVisible(), false);
        assert.match(await page.locator("main:visible h1").innerText(), /保存しました/);
        await retry.click();
      }
      await waitForSort(page, "due_soonest");
      await button(page, title).waitFor();
      await sortSaved(page).waitFor();
      const saved = page.waitForResponse(r => r.url() === path && r.request().method() === "PATCH");
      await field.selectOption("oldest_first");
      assert.equal((await saved).status(), 204);
      await waitForSort(page, "oldest_first");
      assert.deepEqual(writes.map(row => row.expectedSortOrder), ["newest_first", "due_soonest"]);
      assert.equal(creates, 1);
    } finally {
      first.release();
      second.release();
    }
  });
}

for (const mode of ["保存応答後に取得", "先に復帰", "先に復帰して再取得失敗"]) {
  scenario("カードの並び順・重なり・他画面で変更済みのとき古い成功を出さない・" + mode, async ctx => {
    const { page } = ctx;
    const { path, write } = await prepareSort(ctx);
    const hold = await holdSortResponse(page, path, "PATCH");
    const field = sortField(page);
    let writes = 0;
    page.on("request", r => { if (r.url() === path && r.method() === "PATCH") writes++; });
    try {
      await field.selectOption("oldest_first");
      assert.equal(await hold.captured, 204);
      assert.equal((await write("due_soonest", "oldest_first")).status(), 204);
      if (mode !== "保存応答後に取得") {
        const checked = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        assert.equal((await (await checked).json()).sortOrder, "due_soonest");
        await waitForSort(page, "due_soonest", true);
      }
      const fail = mode === "先に復帰して再取得失敗";
      if (fail) await page.route(path, route => route.fulfill({ status: 503 }), { times: 1 });
      const next = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
      hold.release();
      assert.equal((await next).status(), fail ? 503 : 200);
      if (fail) {
        const retry = button(page, "再試行");
        await retry.waitFor();
        assert.doesNotMatch(await page.locator("main:visible").innerText(), /保存しました/);
        await retry.click();
      }
      await waitForSort(page, "due_soonest");
      assert.equal(await sortSaved(page).isVisible(), false, "現在の順に古い保存成功が表示された");
      assert.equal(writes, 1);
      assert.equal((await ctx.get("/board")).sortOrder, "due_soonest");
    } finally { hold.release(); }
  });
}

// 最初のGET中断と、後続GETの画面反映は別のタイミング。後続を保留したまま操作を調べる。
for (const mode of ["並び順が引き継ぐ", "並び順が引き継いで再試行", "移動が引き継ぐ"]) {
  scenario("カードの並び順・再確認・ドラッグ後の操作制限・" + mode, async ctx => {
    const { page } = ctx;
    const { path } = await prepareSort(ctx);
    const title = "移動と並び順" + crypto.randomUUID();
    const id = await ctx.create(title);
    await page.reload();
    await waitForSort(page, "newest_first");
    const todo = page.locator('section[aria-label="未着手"]');
    const doing = page.locator('section[aria-label="作業中"]');
    const done = page.locator('section[aria-label="完了"]');
    const card = button(todo, title);
    const moves = [];
    let writes = 0, reads = 0;
    page.on("request", r => {
      if (r.url() === path && r.method() === "PATCH") writes++;
      if (r.url() === path && r.method() === "GET") reads++;
      if (r.url() === ctx.root + "/tickets/" + id + "/status" && r.method() === "PATCH") {
        moves.push(r.postDataJSON().expectedWorkStatus);
      }
    });
    const patch = await holdSortResponse(page, path, "PATCH");
    const first = await holdSortResponse(page, path, "GET");
    const moveLast = mode === "移動が引き継ぐ";
    const retry = mode.endsWith("再試行");
    let second;
    try {
      await sortField(page).selectOption("oldest_first");
      assert.equal(await patch.captured, 204);
      if (moveLast) {
        patch.release();
        assert.equal(await first.captured, 200);
        second = await holdSortResponse(page, path, "GET");
      }
      const aborted = page.waitForEvent("requestfailed", r => r.url() === path && r.method() === "GET");
      await dragBoardCard(page, id, doing);
      await page.getByText(/「作業中」に移動しました/).waitFor();
      if (!moveLast) {
        assert.equal(await first.captured, 200);
        assert.equal(await card.isDisabled(), true);
        second = await holdSortResponse(page, path, "GET");
        patch.release();
      }
      assert.equal(await second.captured, 200);
      first.release();
      await aborted;
      assert.equal((await ctx.detail(id)).workStatus, "in_progress");
      await waitForSort(page, "newest_first", true);
      assert.equal(await card.isDisabled(), true, "一覧更新前にカードを開ける");
      assert.equal(await todo.locator("article").filter({ has: button(page, title) }).getAttribute("draggable"), "false");
      assert.deepEqual(moves, ["todo"]);
      second.release(retry ? 503 : 200);
      if (retry) {
        const again = button(page, "再試行");
        await again.waitFor();
        assert.equal(await card.isVisible(), false);
        assert.match(await page.locator("main:visible h1").innerText(), /保存しました/);
        await again.click();
      }
      await waitForSort(page, "oldest_first");
      const moved = button(doing, title);
      await moved.waitFor();
      assert.equal(await moved.getAttribute("data-ticket-id"), id);
      assert.equal(await moved.isEnabled(), true);
      assert.deepEqual({ writes, reads, moves }, { writes: 1, reads: retry ? 3 : 2, moves: ["todo"] });
      await dragBoardCard(page, id, done);
      await button(done, title).waitFor();
      assert.deepEqual(moves, ["todo", "in_progress"]);
      assert.equal((await ctx.detail(id)).workStatus, "done");
    } finally {
      patch.release();
      first.release();
      second?.release();
    }
  });
}

for (const [first, change] of [
  ["復帰", "別の順"], ["復帰", "同じ値に戻す"], ["復帰", "変更なし"],
  ["保存", "別の順"], ["保存", "同じ値に戻す"],
]) {
  scenario("カードの並び順・再確認・詳細だけ503・" + first + "が先・" + change, async ctx => {
    const { page, dialog } = ctx;
    const { path, write } = await prepareSort(ctx);
    const row = await recoveryItem(ctx, "board");
    const patch = await holdSortResponse(page, path, "PATCH");
    const changed = change !== "変更なし";
    let writes = 0, reads = 0, details = 0;
    page.on("request", r => {
      if (r.method() === "PATCH") writes++;
      if (r.url() === path && r.method() === "GET") reads++;
      if (r.url() === row.detail && r.method() === "GET") details++;
    });
    try {
      await sortField(page).selectOption("oldest_first");
      assert.equal(await patch.captured, 204);
      await row.card.click();
      await button(dialog, "編集").click();
      const field = dialog.locator("input[name=title]");
      const draft = "再確認中の下書き";
      await field.fill(draft);
      await selectDraft(field);
      if (changed) assert.equal((await write("due_soonest", "oldest_first")).status(), 204);
      const received = page.waitForEvent("requestfinished", r => r.url() === path && r.method() === "PATCH");
      const board = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
      const failed = page.waitForResponse(r => r.url() === row.detail && r.status() === 503);
      await page.route(row.detail, route => route.fulfill({ status: 503 }), { times: 1 });
      if (first === "復帰") await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      else patch.release();
      assert.equal((await (await board).json()).sortOrder, changed ? "due_soonest" : "oldest_first");
      await failed;
      const retry = button(page, "再試行");
      await retry.waitFor();
      assert.equal(await dialog.count(), 0);
      if (first === "復帰") patch.release();
      await received;
      // 応答後のエラー表示と手動再試行後の案内をそれぞれ検証する。
      const heading = page.locator("main:visible h1");
      if (!changed) await heading.filter({ hasText: "保存しました" }).waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const message = await heading.innerText();
      if (change === "同じ値に戻す") assert.equal((await write("oldest_first", "due_soonest")).status(), 204);
      const latest = page.waitForResponse(r => r.url() === path && r.request().method() === "GET");
      await retry.click();
      const result = await (await latest).json();
      assert.equal(result.sortOrder, change === "別の順" ? "due_soonest" : "oldest_first");
      await waitForSort(page, result.sortOrder);
      await dialog.waitFor();
      await checkDraft(field, draft);
      const ids = await page.locator('main:visible [data-ticket-id]').evaluateAll(els => els.map(el => el.dataset.ticketId));
      assert.deepEqual(ids, result.columns.flatMap(c => c.tickets.map(t => t.id)));
      assert.deepEqual({ writes, reads, details }, { writes: 1, reads: 2, details: 3 });
      assert.equal((await ctx.detail(row.id)).title, row.title);
      assert.deepEqual({ failed: message.includes("保存しました"), success: await sortSaved(page).isVisible() },
        { failed: !changed, success: !changed });
    } finally { patch.release(); }
  });
}

// 確定後に応答を失ったときも、未確定の503でも、再送せず新しい一覧で確認する。
for (const [view, mode] of [
  ["通常", "応答喪失"], ["担当者別", "応答喪失"], ["通常", "保存前の503"],
  ["担当者別", "一覧の再試行"], ["通常", "並び順の取得中"], ["通常", "復帰が引き継ぐ"],
]) {
  scenario("ドラッグの結果確認・" + view + "・" + mode, async ctx => {
    const { page } = ctx;
    const { path, expectedViewerEmployeeId } = await prepareSort(ctx);
    const title = "移動結果の確認" + crypto.randomUUID();
    const id = await ctx.create(title, { assigneeEmployeeId: expectedViewerEmployeeId });
    const statusPath = ctx.root + "/tickets/" + id + "/status";
    const saved = mode !== "保存前の503";
    const sorting = mode === "並び順の取得中";
    const retry = mode === "一覧の再試行";
    const focus = mode === "復帰が引き継ぐ";
    await page.reload();
    await waitForSort(page, "newest_first");
    if (view === "担当者別") await button(page, view).click();
    await button(page, "自分の担当").click();
    const root = view === "担当者別" ? page.locator('section[aria-label="自分"]') : page;
    const column = label => root.locator(`section[aria-label="${label}"]`);
    const old = button(column("未着手"), title);
    const moves = [];
    let reads = 0, sorts = 0, documents = 0, serverStatus;
    const interrupted = Promise.withResolvers();
    page.on("requestfailed", r => {
      if (r.url() === path && r.method() === "GET") interrupted.resolve();
    });
    page.on("request", r => {
      if (r.resourceType() === "document") documents++;
      if (r.url() === path && r.method() === "GET") reads++;
      if (r.url() === path && r.method() === "PATCH") sorts++;
      if (r.url() === statusPath && r.method() === "PATCH") moves.push(r.postDataJSON());
    });
    await page.route(statusPath, async route => {
      if (!saved) return route.fulfill({ status: 503 });
      const response = await route.fetch();
      serverStatus = response.status();
      await route.abort("failed");
    }, { times: 1 });
    let previous, check, recovery;
    try {
      if (sorting) {
        previous = await holdSortResponse(page, path, "GET");
        await sortField(page).selectOption("oldest_first");
        assert.equal(await previous.captured, 200);
      }
      check = await holdSortResponse(page, path, "GET");
      const ended = page.waitForEvent(saved ? "requestfailed" : "requestfinished",
        r => r.url() === statusPath && r.method() === "PATCH");
      await dragBoardCard(page, id, column("作業中"));
      await ended;
      if (saved) assert.equal(serverStatus, 200);
      const alert = page.getByRole("alert").filter({ hasText: "保存結果" });
      await alert.waitFor();
      assert.equal(await old.isDisabled(), true, "移動結果の確認前に詳細が開ける");
      assert.equal(await check.captured, 200);
      if (previous) {
        previous.release();
        await interrupted.promise;
      }
      assert.equal(await old.isDisabled(), true);
      const article = page.getByRole("article").filter({ has: page.locator(`[data-ticket-id="${id}"]`) });
      assert.equal(await article.getAttribute("draggable"), "false");
      assert.equal(await sortField(page).isDisabled(), true);
      assert.equal(moves.length, 1);
      if (focus || retry) {
        recovery = await holdSortResponse(page, path, "GET");
        if (focus) {
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          assert.equal(await recovery.captured, 200);
          check.release();
          await interrupted.promise;
        } else {
          check.release(503);
          const again = button(page, "再試行");
          await again.waitFor();
          assert.doesNotMatch(await page.locator("main:visible").innerText(), /保存しました/);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          assert.equal(reads, 1);
          await again.click();
          assert.equal(await recovery.captured, 200);
        }
        assert.equal(await old.isVisible(), false);
        recovery.release();
      } else {
        check.release();
      }
      await waitForSort(page, sorting ? "oldest_first" : "newest_first");
      const current = button(column(saved ? "作業中" : "未着手"), title);
      await current.waitFor();
      assert.equal(await current.getAttribute("data-ticket-id"), id);
      assert.equal(await current.isEnabled(), true);
      assert.equal(await article.getAttribute("draggable"), "true");
      assert.equal(await button(page, "自分の担当").getAttribute("aria-pressed"), "true");
      assert.equal(await alert.isVisible(), true);
      assert.doesNotMatch(await alert.innerText(), /再読み込みしてください/);
      const expected = saved ? "in_progress" : "todo";
      const detail = await ctx.detail(id);
      assert.equal(detail.workStatus, expected);
      assert.equal(detail.assigneeEmployeeId, expectedViewerEmployeeId);
      assert.equal(detail.events.filter(e => e.eventType === "status_changed").length, saved ? 1 : 0);
      assert.deepEqual({ moves: moves.length, reads, sorts, documents }, {
        moves: 1, reads: sorting || retry || focus ? 2 : 1, sorts: sorting ? 1 : 0, documents: 0,
      });
      // 操作再開後に初めて本人が行う次の移動は、確認した列・担当者を比較元にする。
      const next = page.waitForResponse(r => r.url() === statusPath && r.request().method() === "PATCH");
      await dragBoardCard(page, id, column("完了"));
      assert.equal((await next).status(), 200);
      await button(column("完了"), title).waitFor();
      assert.deepEqual(moves.map(m => m.expectedWorkStatus), ["todo", expected]);
      assert.equal(moves[1].expectedAssigneeEmployeeId, expectedViewerEmployeeId);
    } finally {
      previous?.release();
      check?.release();
      recovery?.release();
    }
  });
}

// 全体レビューで見つかった、保存と復帰が重なる経路を通常の回帰試験でも通す。
async function refocusAndRead(page, url) {
  const response = page.waitForResponse(r => r.url() === url && r.request().method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const result = await response;
  assert.equal(result.status(), 200);
  await result.finished();
  await panel(page).waitFor();
  return result.json();
}

scenario("全体確認・アーカイブ連打では解除せず、別操作でだけ解除する", async ctx => {
  const { page, dialog } = ctx;
  const row = await recoveryItem(ctx, "board");
  await row.card.click();
  const actions = [];
  page.on("request", r => {
    if (r.url() === row.detail + "/archive" && r.method() === "PATCH") actions.push(r.postDataJSON().action);
  });
  await button(dialog, "アーカイブする").dblclick({ delay: 130 });
  await page.waitForFunction(() => !document.querySelector("dialog[open] button")?.disabled);
  assert.deepEqual(actions, ["archive"]);
  assert.deepEqual((await ctx.detail(row.id)).events.map(e => e.eventType), ["created", "archived"]);
  await button(dialog, "アーカイブを解除する").click();
  await button(dialog, "アーカイブする").waitFor();
  assert.deepEqual(actions, ["archive", "restore"]);
  assert.equal((await ctx.detail(row.id)).archivedAt, null);
});

scenario("全体確認・起票の即時503で連打から再送せず、明示再送は同一操作にする", async ctx => {
  const { page, dialog, root } = ctx;
  const title = "明示再送" + crypto.randomUUID(), keys = [];
  await button(page, "＋ 新規起票").click();
  await dialog.locator("[name=title]").fill(title);
  await page.route(root + "/tickets", async route => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length === 1) return route.fulfill({ status: 503 });
    return route.continue();
  });
  await button(dialog, "起票").dblclick({ delay: 145 });
  await page.waitForFunction(() => !document.querySelector("dialog[open] fieldset")?.disabled);
  assert.equal(keys.length, 1);
  await dialog.getByText(/再送する前に/).waitFor();
  await button(dialog, "起票").click();
  await button(page, title).waitFor();
  assert.ok(keys[0]);
  assert.deepEqual(keys, [keys[0], keys[0]]);
  assert.equal((await ctx.get("/board")).columns[0].tickets.filter(t => t.title === title).length, 1);
});

scenario("全体確認・編集送信中にアーカイブと復帰が先着しても解除後に入力を戻せる", async ctx => {
  const { page, dialog, api } = ctx;
  const row = await recoveryItem(ctx, "board");
  await row.card.click();
  await button(dialog, "編集").click();
  const fields = { title: "保存中の文章", description: "保存中の説明", dueDate: "2028-02-29" };
  const field = name => dialog.locator('[name="' + name + '"]');
  for (const [key, value] of Object.entries(fields)) await field(key).fill(value);
  const stopped = Promise.withResolvers(), resume = Promise.withResolvers();
  await page.route(row.detail, async route => {
    if (route.request().method() === "PATCH") {
      stopped.resolve();
      await resume.promise;
    }
    await route.continue();
  });
  try {
    await button(dialog, "保存する").click();
    await stopped.promise;
    const archived = await api.patch(row.detail + "/archive", { data: { action: "archive", expectedArchivedAt: null } });
    assert.equal(archived.status(), 200);
    assert.ok((await refocusAndRead(page, row.detail)).ticket.archivedAt);
    await button(dialog, "アーカイブを解除する").waitFor();
    const finish = page.waitForResponse(r => r.url() === row.detail && r.request().method() === "PATCH");
    resume.resolve();
    assert.equal((await finish).status(), 403);
    await page.waitForFunction(() => document.querySelector("dialog[open] button")?.disabled === false);
    assert.equal(await button(dialog, "入力を復元して編集").count(), 0);
    await button(dialog, "アーカイブを解除する").click();
    await button(dialog, "編集").waitFor();
    assert.equal(await dialog.getByText("保存されなかった入力内容").count(), 1);
    await dialog.getByText("保存されなかった入力内容").click();
    await button(dialog, "入力を復元して編集").click();
    for (const [key, value] of Object.entries(fields)) assert.equal(await field(key).inputValue(), value);
    assert.equal((await ctx.detail(row.id)).title, row.title);
  } finally { resume.resolve(); }
});

scenario("全体確認・送信前の再差し戻しで最新版と下書きと添付を分ける", async ctx => {
  const { root, api, board } = ctx;
  const user = await ctx.member();
  const employeeId = (await (await user.request.get(root + "/board")).json()).team.viewerEmployeeId;
  await updateSettings(ctx, { creationMode: "approval_required" }, [{ employeeId, code: "create_direct", granted: false }]);
  const viewer = (await (await user.request.get(root + "/board")).json()).team;
  assert.equal(viewer.viewerEmployeeId, employeeId);
  assert.equal(viewer.ticketPermissions.mode, "request");
  const title = "再提出前の復帰" + crypto.randomUUID();
  const first = await user.request.post(root + "/tickets", {
    headers: { "Idempotency-Key": crypto.randomUUID() }, multipart: { title, expectedMode: "request" },
  });
  assert.equal(first.status(), 201);
  const path = "/requests/" + (await first.json()).ticket.id;
  const current = async () => (await ctx.get(path)).request;
  const sendBack = async () => {
    const result = await api.patch(root + path, { data: {
      action: "return", version: (await current()).version, reason: "再確認",
    } });
    assert.equal(result.status(), 200);
  };
  await sendBack();
  await user.goto(board.replace(/board$/, "requests"));
  // 承認権限も持つ申請者の初期表示は「承認待ち」。自分の差し戻しを明示的に開く。
  await user.getByRole("button", { name: /^自分の申請/ }).click();
  await button(user.getByRole("region", { name: "自分の申請" }), title).click();
  const dialog = panel(user);
  const text = dialog.locator("[name=description]"), files = dialog.locator("[name=attachments]");
  await text.fill("保存前の入力");
  await files.setInputFiles(sample);
  const other = await user.request.post(root + path + "/resubmit", { multipart: {
    title, description: "他の画面の値", dueDate: "", version: (await current()).version,
  } });
  assert.equal(other.status(), 200);
  await sendBack();
  const latest = (await refocusAndRead(user, root + path)).request;
  assert.equal(await text.inputValue(), "他の画面の値");
  assert.equal(await button(dialog, "入力と添付を復元").count(), 1);
  await button(dialog, "入力と添付を復元").click();
  assert.equal(await text.inputValue(), "保存前の入力");
  assert.equal(await files.evaluate(input => input.files[0].name), sample.name);
  assert.equal((await current()).version, latest.version);
  const result = user.waitForResponse(r => r.url() === root + path + "/resubmit");
  await button(dialog, "再提出する").click();
  assert.equal((await result).status(), 200);
  assert.equal((await current()).description, "保存前の入力");
});

for (const order of ["再確認後", "再確認中"]) {
  scenario("全体確認・チーム設定で同じ社員の" + order + "に古い401が届く", async ctx => {
    const { page, root } = ctx;
    const prior = await updateSettings(ctx, { editScope: "leaders" });
    await page.getByRole("link", { name: "チーム設定" }).click();
    const edit = page.getByRole("combobox", { name: "チケットの編集", exact: true });
    const save = button(page, "変更を保存");
    await edit.selectOption("all_members");
    const url = page.url(), path = root + "/settings";
    const denied = await holdSortResponse(page, path, "PATCH");
    const read = await holdSortResponse(page, path, "GET");
    try {
      await page.context().clearCookies();
      await save.click();
      assert.equal(await denied.captured, 401);
      await signIn(await page.context().newPage(), "leader");
      assert.equal(await read.captured, 200);
      if (order === "再確認後") {
        read.release();
        await edit.waitFor();
        assert.equal(await edit.inputValue(), "all_members");
      }
      const received = page.waitForResponse(r => r.url() === path && r.status() === 401);
      denied.release();
      await received;
      read.release();
      const ended = page.getByText("ログイン状態の再確認に伴い、前の操作を終了しました。", { exact: true });
      await ended.or(page.getByRole("heading", { name: "社員ログイン" })).first().waitFor();
      assert.equal(page.url(), url);
      assert.equal(await edit.inputValue(), "all_members");
      assert.ok(await save.isEnabled());
      const current = await ctx.get("/settings");
      assert.equal(current.team.viewerEmployeeId, prior.team.viewerEmployeeId);
      assert.equal(current.rules.editScope, "leaders");
    } finally { denied.release(); read.release(); }
  });
}

scenario("全体確認・既存タイトルの改行を説明だけの編集で変えない", async ctx => {
  const { dialog, page, board } = ctx;
  const ticket = (await ctx.get("/tickets/completed")).tickets.find(t => t.title === "既存\nタイトル");
  assert.ok(ticket);
  await page.goto(board.replace(/board$/, "completed"));
  await page.locator('[data-ticket-id="' + ticket.id + '"]').click();
  await button(dialog, "編集").click();
  await dialog.locator("[name=description]").fill("説明だけを変更");
  const result = page.waitForResponse(r => r.url() === ctx.root + "/tickets/" + ticket.id && r.request().method() === "PATCH");
  await button(dialog, "保存する").click();
  assert.equal((await result).status(), 200);
  const saved = await ctx.detail(ticket.id);
  assert.equal(saved.title, ticket.title);
  assert.deepEqual(saved.events.at(-1).fields, ["description"]);
});

scenario("全体確認・起票の単一行に改行を入れても以前の値を送信しない", async ({ page, dialog, root }) => {
  await button(page, "＋ 新規起票").click();
  const title = dialog.locator("[name=title]");
  let writes = 0;
  page.on("request", r => { if (r.url() === root + "/tickets" && r.method() === "POST") writes++; });
  for (const event of ["paste", "drop", "beforeinput"]) {
    await title.fill("以前の入力");
    await title.evaluate((el, type) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "前\n後");
      const init = { bubbles: true, cancelable: true };
      el.dispatchEvent(type === "paste" ? new ClipboardEvent(type, { ...init, clipboardData: dt })
        : type === "drop" ? new DragEvent(type, { ...init, dataTransfer: dt })
        : new InputEvent(type, { ...init, data: "前\n後" }));
    }, event);
    assert.equal(await title.inputValue(), "");
    await button(dialog, "起票").click();
    assert.equal(await title.evaluate(el => el.validity.valid), false);
  }
  assert.equal(writes, 0);
  const valid = "修正したタイトル" + crypto.randomUUID();
  await title.fill(valid);
  await button(dialog, "起票").click();
  await button(page, valid).waitFor();
  assert.equal(writes, 1);
});

for (const operation of ["起票", "添付", "起票後の一覧失敗"]) {
  scenario("全体確認・応答喪失で全体を閉じた後はGETだけで確認 " + operation, async ctx => {
    const { page, root, dialog } = ctx;
    const attach = operation === "添付", fail = operation === "起票後の一覧失敗";
    const title = operation + crypto.randomUUID();
    let path = root + "/tickets";
    if (attach) {
      const id = await ctx.create(title);
      await ctx.open(title);
      path += "/" + id + "/attachments";
      await dialog.locator('input[type="file"]').setInputFiles(sample);
    } else {
      await button(page, "自分の担当").click();
      await button(page, "＋ 新規起票").click();
      await dialog.locator("[name=title]").fill(title);
    }
    let reads = 0, writes = 0;
    await page.route(root + "/board", route => {
      reads++;
      return fail && reads === 1 ? route.fulfill({ status: 503 }) : route.continue();
    });
    page.on("request", r => { if (r.url() === path && r.method() === "POST") writes++; });
    await dropFirstResponse(page, path, attach ? 200 : 201);
    await button(dialog, attach ? "追加する" : "起票").click();
    await dialog.getByText(/結果が不明/).waitFor();
    const ticket = (await ctx.get("/board")).columns[0].tickets.find(t => t.title === title);
    assert.ok(ticket);
    assert.equal(ticket.hasAttachments, attach);
    const read = page.waitForResponse(r => r.url() === root + "/board" && r.request().method() === "GET", { timeout: 4000 });
    if (fail) await page.keyboard.press("Escape");
    else await button(dialog, attach ? "閉じる" : "キャンセル").click();
    assert.equal((await read).status(), fail ? 503 : 200);
    if (fail) {
      await page.getByRole("heading", { name: "情報を取得できませんでした" }).waitFor();
      await button(page, "再試行").click();
    }
    const card = page.getByRole("article").filter({ has: button(page, title) });
    await card.waitFor();
    if (attach) await card.getByRole("img", { name: "添付資料あり" }).waitFor();
    else await page.getByText(/起票結果が不明/).waitFor();
    assert.deepEqual([reads, writes], [fail ? 2 : 1, 1]);
  });
}

scenario("全体確認・別画面で解除されたら詳細の古いアーカイブ案内を消す", async ctx => {
  const { page, api, dialog } = ctx;
  const row = await recoveryItem(ctx, "board");
  await row.card.click();
  await button(dialog, "アーカイブする").click();
  const notice = dialog.getByText("アーカイブしました。アーカイブ一覧で確認できます。");
  await notice.waitFor();
  const old = await ctx.detail(row.id);
  const restored = await api.patch(row.detail + "/archive", { data: { action: "restore", expectedArchivedAt: old.archivedAt } });
  assert.equal(restored.status(), 200);
  assert.equal((await refocusAndRead(page, row.detail)).ticket.archivedAt, null);
  await button(dialog, "アーカイブする").waitFor();
  assert.equal(await notice.count(), 0);
});

scenario("全体確認・社員ログインの応答待ちに入力や再送を許さない", async ({ page, get }) => {
  const original = (await get("/board")).team.viewerEmployeeId;
  await page.context().clearCookies();
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  const input = name => page.locator('[name="' + name + '"]');
  const url = base + "/api/auth/login";
  const hold = await holdSortResponse(page, url, "POST");
  let requests = 0;
  page.on("request", r => { if (r.url() === url && r.method() === "POST") requests++; });
  try {
    await input("companyId").fill(company);
    await input("employeeId").fill("leader");
    await input("password").fill(password);
    await button(page, "ログイン").click();
    assert.equal(await hold.captured, 200);
    for (const field of ["companyId", "employeeId", "password"]) assert.ok(await input(field).isDisabled(), field);
    await page.keyboard.press("Enter");
    hold.release();
    await page.getByRole("link", { name: /画面回帰テスト/ }).waitFor();
    assert.equal(requests, 1);
    assert.equal((await get("/board")).team.viewerEmployeeId, original);
  } finally { hold.release(); }
});

scenario("全体確認・社員IDの改行をブラウザの変換前に拒否する", async ({ page }) => {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  const employee = page.locator('[name="employeeId"]');
  await employee.fill("以前の社員");
  await page.keyboard.insertText("lea\nder");
  assert.equal(await employee.inputValue(), "");
  assert.match(await page.locator("form:visible").getByRole("alert").innerText(), /改行/);
  await employee.fill("leader");
  assert.equal(await employee.inputValue(), "leader");
  await page.locator('[name="companyId"]').fill(company);
  await page.locator('[name="password"]').fill(password);
  const path = base + "/api/auth/login";
  await page.route(path, route => route.fulfill({ status: 401 }), { times: 1 });
  await button(page, "ログイン").click();
  await page.locator("form:visible").getByRole("alert").filter({ hasText: "確認してください" }).waitFor();
  assert.ok(await employee.isEditable());
  await button(page, "ログイン").click();
  await page.getByRole("link", { name: /画面回帰テスト/ }).waitFor();
});

scenario("全体確認・添付の削除権限を再付与しても以前の確認を復活させない", async ctx => {
  const user = await ctx.member(), dialog = panel(user);
  const employeeId = (await (await user.request.get(ctx.root + "/board")).json()).team.viewerEmployeeId;
  const grant = granted => updateSettings(ctx, { editScope: "leaders" }, [{ employeeId, code: "delete_attachment", granted }]);
  await grant(true);
  const title = "権限の付け直し" + crypto.randomUUID();
  const id = await ctx.create(title, { attachments: sample });
  const path = ctx.root + "/tickets/" + id;
  await user.goto(ctx.board);
  await button(user, title).click();
  const start = button(dialog, "old.txtを削除"), confirm = button(dialog, "削除する");
  await start.click();
  await confirm.waitFor();
  await grant(false);
  assert.equal((await refocusAndRead(user, path)).ticket.attachments[0].canDelete, false);
  assert.equal(await confirm.count(), 0);
  await grant(true);
  assert.equal((await refocusAndRead(user, path)).ticket.attachments[0].canDelete, true);
  await start.waitFor();
  assert.equal(await confirm.count(), 0);
  assert.equal(await dialog.getByText("この資料は削除できなくなりました。").count(), 0);
  await start.click();
  await confirm.waitFor();
  assert.equal((await ctx.detail(id)).attachments.length, 1);
});

registerRecoveryTests({
  scenario, button, panel, sample, updateSettings, refocusAndRead, recoveryItem,
  holdResponse: holdSortResponse, dragBoardCard, signIn,
});
