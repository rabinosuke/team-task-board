import assert from "node:assert/strict";
import { registerNextActionTests } from "./ticket-next-action.mjs";

// テストの途中で保存と読み取りの順序を入れ替える。サーバーでの確定と画面への反映を分ける。
export function registerRecoveryTests({
  scenario, button, panel, sample, updateSettings, refocusAndRead, recoveryItem,
  holdResponse, dragBoardCard, signIn,
}) {
  async function applicant(ctx) {
    const user = await ctx.member();
    const team = async () => (await (await user.request.get(ctx.root + "/board")).json()).team;
    const { viewerEmployeeId: employeeId } = await team();
    await updateSettings(ctx, { creationMode: "approval_required", approvalScope: "leaders" }, [
      { employeeId, code: "create_direct", granted: false },
    ]);
    assert.equal((await team()).ticketPermissions.mode, "request");
    return { user, employeeId };
  }

  async function submitRequest(ctx, user, title, attachment = sample) {
    const result = await user.request.post(ctx.root + "/tickets", {
      headers: { "Idempotency-Key": crypto.randomUUID() },
      multipart: { title, expectedMode: "request", ...(attachment && { attachments: attachment }) },
    });
    assert.equal(result.status(), 201);
    return (await result.json()).ticket.id;
  }

  async function sendBack(ctx, path) {
    const { version } = (await ctx.get(path)).request;
    const result = await ctx.api.patch(ctx.root + path, { data: { action: "return", version, reason: "修正" } });
    assert.equal(result.status(), 200);
  }

  async function openMine(ctx, user, title) {
    await user.goto(ctx.board.replace(/board$/, "requests"));
    await user.getByRole("button", { name: /^自分の申請/ }).click();
    await button(user.getByRole("region", { name: "自分の申請" }), title.replace(/\n/g, " ")).click();
    await button(panel(user), "再提出する").waitFor();
  }

  for (const testCase of ["旧タイトル", "競合応答を喪失", "承認権限の変更", "承認待ち", "資料の削除"]) {
    scenario("復帰確認・申請の下書き・" + testCase, async ctx => {
      const { user, employeeId } = await applicant(ctx);
      const legacy = testCase === "旧タイトル";
      const title = legacy ? "旧行A\n旧行B" : "再提出" + crypto.randomUUID();
      const id = legacy ? (await ctx.get("/requests")).requests.find(row => row.title === title).id
        : await submitRequest(ctx, user, title);
      const path = "/requests/" + id;
      const url = ctx.root + path;
      const current = async () => (await ctx.get(path)).request;
      if (!legacy) await sendBack(ctx, path);
      await openMine(ctx, user, title);
      const dialog = panel(user);
      const text = dialog.locator("[name=description]");
      const files = dialog.locator("[name=attachments]");
      const input = dialog.locator("[name=title]");
      const restore = button(dialog, "入力と添付を復元");
      const submit = button(dialog, "再提出する");
      await text.fill("編集中の入力");
      await files.setInputFiles({ ...sample, name: "new.txt" });
      const checkDraft = async () => {
        assert.equal(await text.inputValue(), "編集中の入力");
        assert.equal(await files.evaluate(el => el.files[0]?.name), "new.txt");
        assert.equal(await files.evaluate(el => el.files[0]?.text()), sample.buffer.toString());
      };
      const original = await current();
      if (testCase === "承認権限の変更") {
        for (const granted of [true, false]) {
          await updateSettings(ctx, { approvalScope: "selected_members" }, [{ employeeId, code: "approve", granted }]);
          const list = user.waitForResponse(r => r.url() === ctx.root + "/requests");
          await user.evaluate(() => window.dispatchEvent(new Event("focus")));
          assert.equal((await (await list).json()).canReview, granted);
          await user.locator('section[aria-label="自分の申請"]').waitFor();
          assert.equal(await dialog.count(), 1);
          assert.equal((await current()).version, original.version);
          await checkDraft();
        }
        return;
      }
      const deleted = testCase === "資料の削除" ? original.attachments[0].id : null;
      if (deleted) await dialog.locator('[name="remove"]').check();
      const other = await user.request.post(url + "/resubmit", { multipart: {
        title: "最新版", description: "別画面", dueDate: "", version: original.version, ...(deleted ? { remove: deleted } : {}),
      } });
      assert.equal(other.status(), 200);
      let writes = 0;
      user.on("request", r => { if (r.url() === url + "/resubmit") writes++; });
      if (testCase === "承認待ち") {
        const conflict = user.waitForResponse(r => r.url() === url + "/resubmit");
        await submit.click();
        assert.equal((await conflict).status(), 409);
        const summary = dialog.getByText("再提出されなかった入力内容", { exact: true });
        await summary.waitFor();
        assert.equal((await refocusAndRead(user, url)).request.status, "pending");
        assert.equal(await summary.count(), 1);
        assert.equal(await restore.count() + await submit.count(), 0);
      }
      await sendBack(ctx, path);
      const latest = await current();
      if (testCase === "競合応答を喪失") {
        const received = Promise.withResolvers(), release = Promise.withResolvers();
        await user.route(url + "/resubmit", async route => {
          received.resolve((await route.fetch()).status());
          await release.promise;
          await route.abort("failed");
        }, { times: 1 });
        try {
          await submit.click();
          assert.equal(await received.promise, 409);
          assert.equal((await refocusAndRead(user, url)).request.version, latest.version);
          assert.equal(await text.isDisabled(), true);
        } finally { release.resolve(); }
        await dialog.getByText(/保存結果を確認できません/).waitFor();
      } else if (deleted) {
        const download = user.waitForResponse(r => r.url().endsWith("/attachments/" + deleted));
        await button(dialog, "old.txtをダウンロード").click();
        assert.equal((await download).status(), 404);
        const read = user.waitForResponse(r => r.url() === url);
        await button(dialog, "再読み込み").click();
        assert.equal((await (await read).json()).request.version, latest.version);
      } else {
        assert.equal((await refocusAndRead(user, url)).request.version, latest.version);
      }
      await submit.waitFor();
      assert.equal(await text.inputValue(), "別画面");
      assert.equal(await restore.count(), 1);
      await restore.click();
      await checkDraft();
      assert.equal(await input.inputValue(), title);
      assert.equal(await dialog.locator('[name="remove"]:checked').count(), 0);
      if (legacy) {
        await submit.click();
        await dialog.getByRole("alert").filter({ hasText: "改行" }).waitFor();
        assert.equal(writes, 0);
        await input.fill("訂正済み");
      }
      assert.equal((await current()).version, latest.version);
      const sent = writes;
      assert.equal(sent, ["競合応答を喪失", "承認待ち"].includes(testCase) ? 1 : 0);
      const saved = user.waitForResponse(r => r.url() === url + "/resubmit");
      await submit.click();
      assert.equal((await saved).status(), 200);
      await dialog.getByText("再提出しました。承認待ちです。", { exact: true }).waitFor();
      assert.equal((await current()).description, "編集中の入力");
      assert.equal(writes, sent + 1);
      await sendBack(ctx, path);
      assert.equal((await refocusAndRead(user, url)).request.status, "returned");
      await submit.waitFor();
      assert.equal(await dialog.getByText(/再提出しました。承認待ち/).count(), 0);
    });
  }

  for (const [from, to] of [["direct", "request"], ["request", "direct"], ["direct", "forbidden"], ["request", "forbidden"]]) {
    scenario("復帰確認・起票結果の確認先 " + from + " → " + to, async ctx => {
      const { user, employeeId } = await applicant(ctx);
      const modes = { direct: "all_direct", request: "approval_required", forbidden: "selected_direct" };
      await updateSettings(ctx, { creationMode: modes[from] });
      await user.goto(ctx.board);
      const dialog = panel(user);
      const title = "起票の確認先" + crypto.randomUUID();
      const before = await (await user.request.get(ctx.root + "/board")).json();
      assert.equal(before.team.ticketPermissions.mode, from);
      await button(user, "自分の担当").click();
      await button(user, from === "direct" ? "＋ 新規起票" : "＋ 新規起票（承認が必要）").click();
      await dialog.locator("[name=title]").fill(title);
      const results = [];
      await user.route(ctx.root + "/tickets", async route => {
        results.push((await route.fetch()).status());
        await route.abort("failed");
      });
      await button(dialog, from === "direct" ? "起票" : "起票を申請する").click();
      await dialog.getByText(/結果が不明/).waitFor();
      await updateSettings(ctx, { creationMode: modes[to] });
      const latest = user.waitForResponse(r => r.url() === ctx.root + "/board");
      await user.evaluate(() => window.dispatchEvent(new Event("focus")));
      const data = await (await latest).json();
      assert.equal(data.team.viewerEmployeeId, employeeId);
      assert.equal(data.team.ticketPermissions.mode, to);
      const cards = data.columns.flatMap(c => c.tickets).filter(t => t.title === title);
      const apps = (await (await user.request.get(ctx.root + "/requests")).json()).requests.filter(t => t.title === title);
      assert.deepEqual([cards.length, apps.length], from === "direct" ? [1, 0] : [0, 1]);
      if (to !== "forbidden") {
        const read = user.waitForResponse(r => r.url() === ctx.root + "/board");
        await button(dialog, "キャンセル").click();
        assert.equal((await read).status(), 200);
      }
      await button(user, "すべて").waitFor();
      if (to === "forbidden") assert.equal(await user.getByRole("button", { name: /新規起票/ }).count(), 0);
      const notices = await user.getByRole("status").allInnerTexts();
      assert.ok(notices.some(t => t.includes(from === "direct" ? "起票結果が不明" : "申請結果が不明")));
      if (from === "direct") assert.equal(await button(user, "すべて").getAttribute("aria-pressed"), "true");
      assert.deepEqual(results, [201]);
    });
  }

  scenario("復帰確認・起票成功直後の連打と絞り込み", async ctx => {
    const { page, board, root, dialog } = ctx;
    await page.setViewportSize({ width: 390, height: 860 });
    for (let i = 0; i < 6; i++) await ctx.create("背面" + crypto.randomUUID());
    await page.goto(board);
    let writes = 0;
    page.on("request", r => { if (r.method() === "POST" && r.url() === root + "/tickets") writes++; });
    await page.evaluate(() => {
      window.hits = [];
      document.addEventListener("click", e => window.hits.push([e.detail, !!e.target.closest("[data-ticket-id]")]), true);
    });
    await button(page, "＋ 新規起票").click();
    const title = "新規" + crypto.randomUUID();
    await dialog.locator("[name=title]").fill(title);
    await button(dialog, "起票").dblclick({ delay: 145 });
    await page.locator("[data-ticket-id]").filter({ hasText: title }).waitFor({ state: "attached" });
    assert.deepEqual(await page.evaluate(() => window.hits.at(-1)), [2, true]);
    assert.equal(writes, 1);
    assert.equal(await dialog.count(), 0);
    await button(page, "未割当").click();
    assert.equal(await page.getByText(/起票しました/).count(), 0);
    await button(page, title).click();
    await button(dialog, "編集").waitFor();
  });

  scenario("復帰確認・起票後に担当が変わってから自分の担当に絞る", async ctx => {
    const { page, root, dialog, api, get } = ctx;
    const title = "追加確認" + crypto.randomUUID();
    await button(page, "＋ 新規起票").click();
    await dialog.locator("[name=title]").fill(title);
    await button(dialog, "起票").click();
    await button(page, title).waitFor();
    const board = await get("/board");
    const id = board.columns[0].tickets.find(t => t.title === title).id;
    const assigneeEmployeeId = board.team.viewerEmployeeId;
    const result = await api.patch(root + "/tickets/" + id + "/assignee", {
      data: { expectedAssigneeEmployeeId: null, assigneeEmployeeId },
    });
    assert.equal(result.status(), 200);
    const latest = page.waitForResponse(r => r.url() === root + "/board");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await (await latest).json()).columns[0].tickets.find(t => t.id === id).assigneeEmployeeId, assigneeEmployeeId);
    await button(page, "自分の担当").click();
    await button(page, title).waitFor();
    assert.equal(await page.getByText(/起票しました/).count(), 0);
  });

  scenario("復帰確認・編集保存の応答だけ失っても最新値と同じ入力を復元しない", async ctx => {
    const { page, dialog, api } = ctx;
    const row = await recoveryItem(ctx, "board");
    await row.card.click();
    await button(dialog, "編集").click();
    const input = "確定した説明" + crypto.randomUUID();
    await dialog.locator("[name=description]").fill(input);
    const captured = Promise.withResolvers(), release = Promise.withResolvers();
    let writes = 0;
    await page.route(row.detail, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      writes++;
      captured.resolve((await route.fetch()).status());
      await release.promise;
      await route.abort("failed");
    });
    try {
      await button(dialog, "保存する").click();
      assert.equal(await captured.promise, 200);
      const result = await api.patch(row.detail + "/archive", { data: { action: "archive", expectedArchivedAt: null } });
      assert.equal(result.status(), 200);
      const latest = (await refocusAndRead(page, row.detail)).ticket;
      assert.equal(latest.description, input);
      assert.ok(latest.archivedAt);
      await button(dialog, "アーカイブを解除する").waitFor();
    } finally { release.resolve(); }
    await dialog.getByText(/保存結果を確認できません/).waitFor();
    await button(dialog, "アーカイブを解除する").click();
    await button(dialog, "編集").waitFor();
    assert.equal(await dialog.getByText("保存されなかった入力内容").count(), 0);
    assert.equal(await dialog.getByText("入力を復元して編集").count(), 0);
    assert.equal((await ctx.detail(row.id)).description, input);
    assert.equal(writes, 1);
  });

  scenario("復帰確認・一覧から消えて詳細取得に失敗した後も解除案内を戻さない", async ctx => {
    const { page, dialog, api } = ctx;
    const row = await recoveryItem(ctx, "board");
    await row.card.click();
    await button(dialog, "アーカイブする").click();
    await button(dialog, "アーカイブを解除する").click();
    const status = dialog.getByRole("status").filter({ hasText: "アーカイブを解除しました" });
    await status.waitFor();
    await page.locator('[data-ticket-id="' + row.id + '"]').waitFor({ state: "attached" });
    const archive = await api.patch(row.detail + "/archive", { data: { action: "archive", expectedArchivedAt: null } });
    assert.equal(archive.status(), 200);
    const { archivedAt } = await ctx.detail(row.id);
    await page.route(row.detail, r => r.fulfill({ status: 503 }), { times: 1 });
    const list = page.waitForResponse(r => r.url() === row.list), detail = page.waitForResponse(r => r.url() === row.detail);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal((await (await list).json()).columns.some(c => c.tickets.some(t => t.id === row.id)), false);
    assert.equal((await detail).status(), 503);
    await button(page, "再試行").waitFor();
    const result = await api.patch(row.detail + "/archive", { data: { action: "restore", expectedArchivedAt: archivedAt } });
    assert.equal(result.status(), 200);
    await button(page, "再試行").click();
    await button(dialog, "アーカイブする").waitFor();
    assert.equal(await status.count(), 0);
  });

  scenario("復帰確認・別の変更を確認した後の遅延した成功案内", async ctx => {
    const { page, dialog, api } = ctx;
    const row = await recoveryItem(ctx, "board");
    await row.card.click();
    await button(dialog, "編集").waitFor();
    const status = async (expectedWorkStatus, workStatus) => {
      const result = await api.patch(row.detail + "/status", {
        data: { expectedWorkStatus, expectedAssigneeEmployeeId: null, workStatus },
      });
      assert.equal(result.status(), 200);
    };
    const hold = await holdResponse(page, row.detail + "/status", "PATCH");
    try {
      await button(dialog, "作業中").click();
      assert.equal(await hold.captured, 200);
      await status("in_progress", "done");
      assert.equal((await refocusAndRead(page, row.detail)).ticket.workStatus, "done");
      assert.equal(await button(dialog, "完了").getAttribute("aria-pressed"), "true");
      await status("done", "in_progress");
      const read = page.waitForResponse(r => r.url() === row.detail && r.request().method() === "GET");
      hold.release();
      assert.equal((await (await read).json()).ticket.workStatus, "in_progress");
      await button(dialog, "編集").waitFor();
      assert.equal(await dialog.getByText("ステータスを「作業中」に変更しました。").count(), 0);
    } finally { hold.release(); }
  });

  for (const kind of ["status", "attachment"]) for (const failDetail of [true, false]) {
    scenario("復帰確認・204後の取得 " + kind + (failDetail ? " 再試行" : " 成功"), async ctx => {
      const { page, dialog } = ctx;
      const row = await recoveryItem(ctx, "board");
      await row.card.click();
      await button(dialog, "編集").waitFor();
      const counts = { board: 0, detail: 0, writes: 0 };
      const path = row.detail + (kind === "status" ? "/status" : "/attachments");
      await page.route(path, async route => {
        assert.equal((await route.fetch()).status(), 200);
        counts.writes++;
        await route.fulfill({ status: 204 });
      });
      await page.route(row.detail, route => {
        counts.detail++;
        if (failDetail && counts.detail === 1) return route.fulfill({ status: 503 });
        return route.continue();
      });
      await page.route(row.list, route => {
        counts.board++;
        return counts.board > 1 ? route.fulfill({ status: 503 }) : route.continue();
      });
      const first = page.waitForResponse(r => r.url() === row.list);
      if (kind === "status") await button(dialog, "作業中").click();
      else {
        await dialog.locator("input[type=file]").setInputFiles(sample);
        await button(dialog, "追加する").click();
      }
      const card = (await (await first).json()).columns.flatMap(c => c.tickets).find(c => c.id === row.id);
      assert.equal(kind === "status" ? card.workStatus : card.hasAttachments, kind === "status" ? "in_progress" : true);
      if (failDetail) {
        await dialog.getByText("保存しました。", { exact: true }).waitFor();
        await button(dialog, "再試行").click();
      }
      const failed = page.getByRole("heading", { name: "情報を取得できませんでした" });
      await button(dialog, "編集").or(failed).first().waitFor();
      const ticket = await ctx.detail(row.id);
      assert.equal(ticket.workStatus, card.workStatus);
      assert.equal(ticket.attachments.length > 0, card.hasAttachments);
      assert.deepEqual(counts, { board: 1, detail: failDetail ? 2 : 1, writes: 1 });
      assert.equal(await failed.count(), 0);
    });
  }

  for (const kind of ["status", "assignee", "archive", "delete", "before"]) {
    scenario("復帰確認・詳細の応答喪失 " + kind, async ctx => {
      const { page, dialog, root } = ctx;
      const title = "詳細" + crypto.randomUUID();
      const id = await ctx.create(title, kind === "delete" ? { attachments: sample } : {});
      await ctx.open(title);
      const url = root + "/tickets/" + id;
      const path = kind === "delete" ? url + "/attachments/" + (await ctx.detail(id)).attachments[0].id
        : url + "/" + (kind === "before" ? "status" : kind);
      const label = { status: "作業中", before: "作業中", assignee: "自分が引き受ける", archive: "アーカイブする", delete: "削除する" }[kind];
      if (kind === "delete") await button(dialog, "old.txtを削除").click();
      let boardReads = 0, reads = 0, writes = 0;
      page.on("request", r => { if (r.url() === root + "/board") boardReads++; });
      await page.route(url, route => ++reads === 1 ? route.fulfill({ status: 503 }) : route.continue());
      await page.route(path, async route => {
        writes++;
        if (kind !== "before") assert.equal((await route.fetch()).status(), 200);
        await route.abort("failed");
      });
      await button(dialog, label).click();
      await dialog.getByText(/保存結果を確認できません/).waitFor();
      assert.equal(await button(dialog, label).count(), 0);
      assert.equal(await dialog.getByText("保存しました。", { exact: true }).count(), 0);
      await button(dialog, "再試行").click();
      await button(dialog, kind === "archive" ? "アーカイブを解除する" : "編集").waitFor();
      const latest = await ctx.detail(id);
      assert.deepEqual({ boardReads, reads, writes }, { boardReads: 1, reads: 2, writes: 1 });
      if (kind === "archive") assert.ok(latest.archivedAt);
      if (kind === "assignee") assert.equal(latest.assigneeEmployeeId, (await ctx.get("/board")).team.viewerEmployeeId);
      if (kind === "delete") assert.equal(latest.attachments.length, 0);
      if (kind === "status" || kind === "before") {
        assert.equal(latest.workStatus, kind === "before" ? "todo" : "in_progress");
        assert.equal(await button(dialog, "作業中").getAttribute("aria-pressed"), String(kind !== "before"));
      }
    });
  }

  for (const type of ["起票申請", "再提出", "添付追加", "差し戻し"]) {
    scenario("復帰確認・同じ社員の再ログイン後に拒否応答 " + type, async ctx => {
      const { root } = ctx;
      const member = type === "起票申請" || type === "再提出";
      const page = member ? (await applicant(ctx)).user : ctx.page;
      const dialog = panel(page);
      const title = "保存前の内容" + crypto.randomUUID();
      let path = root + "/tickets", submit, field, file;
      if (member) {
        if (type === "起票申請") {
          await page.goto(ctx.board);
          await button(page, "＋ 新規起票（承認が必要）").click();
          submit = "起票を申請する";
          field = dialog.locator("[name=title]");
        } else {
          const id = await submitRequest(ctx, page, title);
          await sendBack(ctx, "/requests/" + id);
          await openMine(ctx, page, title);
          path = root + "/requests/" + id + "/resubmit";
          submit = "再提出する";
          field = dialog.locator("[name=description]");
        }
        file = dialog.locator("[name=attachments]");
      } else {
        if (type === "差し戻し") await updateSettings(ctx, { creationMode: "approval_required" });
        const row = await recoveryItem(ctx, type === "差し戻し" ? "requests" : "board");
        await row.card.click();
        path = row.detail;
        if (type === "添付追加") {
          path += "/attachments";
          file = dialog.locator("input[type=file]");
          submit = "追加する";
        } else {
          await button(dialog, "差し戻す").click();
          field = dialog.locator("textarea[name=reason]");
          submit = "差し戻す";
        }
      }
      if (field) await field.fill(title);
      if (file) await file.setInputFiles(sample);
      const method = type === "差し戻し" ? "PATCH" : "POST";
      const held = await holdResponse(page, path, method);
      const list = root + (type === "再提出" || type === "差し戻し" ? "/requests" : "/board");
      const before = (await (await page.request.get(list)).json()).team.viewerEmployeeId;
      let writes = 0;
      page.on("request", r => { if (r.url() === path && r.method() === method) writes++; });
      try {
        await page.context().clearCookies();
        await button(dialog, submit).click();
        assert.equal(await held.captured, 401);
        const refresh = page.waitForResponse(r => r.url() === list && r.request().method() === "GET");
        await signIn(await page.context().newPage(), member ? "one" : "leader");
        assert.equal((await (await refresh).json()).team.viewerEmployeeId, before);
        await dialog.waitFor();
        held.release();
        await page.getByText(/ログイン状態の再確認に伴い/).waitFor();
        assert.equal(writes, 1);
        assert.equal(await dialog.count(), 1);
        if (field) {
          assert.equal(await field.count(), 1);
          assert.equal(await field.inputValue(), title);
        }
        if (member) assert.equal(await file.evaluate(input => input.files[0]?.text()), sample.buffer.toString());
        if (type === "添付追加") assert.equal(await button(dialog, "追加する").count(), 1);
      } finally { held.release(); }
    });
  }

  for (const action of ["作業中", "自分が引き受ける"]) {
    scenario("復帰確認・一覧反映前のドラッグ " + action, async ctx => {
      const { page, dialog } = ctx;
      const row = await recoveryItem(ctx, "board");
      await row.card.click();
      await button(dialog, action).waitFor();
      const hold = await holdResponse(page, row.list, "GET");
      try {
        await button(dialog, action).click();
        assert.equal(await hold.captured, 200);
        await button(dialog, "閉じる").click();
        assert.equal(await row.card.evaluate(el => el.closest("article").draggable), false);
      } finally { hold.release(); }
      const latest = await ctx.detail(row.id);
      await page.waitForFunction(id => document.querySelector('[data-ticket-id="' + id + '"]')?.closest("article")?.draggable, row.id);
      const next = page.waitForResponse(r => r.url() === row.detail + "/status");
      const dest = page.locator('section[aria-label="完了"]');
      await dragBoardCard(page, row.id, dest);
      const response = await next;
      assert.deepEqual(response.request().postDataJSON(), {
        expectedWorkStatus: latest.workStatus, expectedAssigneeEmployeeId: latest.assigneeEmployeeId, workStatus: "done",
      });
      assert.equal(response.status(), 200);
      await button(dest, row.title).waitFor();
    });
  }

  const operations = { board: "アーカイブする", completed: "作業中", archived: "アーカイブを解除する", requests: "承認する" };
  for (const [source, action] of Object.entries(operations)) {
    scenario("復帰確認・閉じた後に行が消える " + source, async ctx => {
      const { page, dialog } = ctx;
      if (source === "requests") await updateSettings(ctx, { creationMode: "approval_required" });
      const row = await recoveryItem(ctx, source);
      await row.card.click();
      await button(dialog, action).waitFor();
      const held = await holdResponse(page, row.list, "GET");
      try {
        await button(dialog, action).click();
        assert.equal(await held.captured, 200);
        await button(dialog, "閉じる").click();
      } finally { held.release(); }
      await row.card.waitFor({ state: "detached" });
      const expected = source === "board" ? button(page, "すべて") : page.locator("main:visible h1");
      assert.equal(await expected.evaluate(el => el === document.activeElement), true);
    });
  }

  registerNextActionTests({
    scenario, button, panel, sample, updateSettings, refocusAndRead, recoveryItem, holdResponse,
    applicant, submitRequest, sendBack, openMine,
  });
}
