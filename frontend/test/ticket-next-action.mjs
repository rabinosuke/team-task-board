import assert from "node:assert/strict";

// 実際の更新が終わってから応答だけを止め、次の操作後のデータも検査する。
export function registerNextActionTests({
  scenario, button, panel, sample, updateSettings, refocusAndRead, recoveryItem, holdResponse,
  applicant, submitRequest, sendBack, openMine,
}) {
  // API側で200を確認してから、ブラウザに届く応答と再取得の順だけを変える。
  const deliveries = [
    { name: "正常受信", reply: 200 },
    { name: "再取得が先", reply: "abort", readFirst: true },
    { name: "応答喪失が先", reply: "abort" },
    ...[502, 504].flatMap(status => [true, false].map(readFirst => ({
      name: status + (readFirst ? " 再取得が先" : " エラーが先"), readFirst,
      reply: { status, contentType: "text/html", body: "<h1>Gateway error</h1>" },
    }))),
    { name: "500 JSON", reply: { status: 500, json: { message: "一時的なエラー" } } },
    { name: "503 本文なしと再試行", reply: { status: 503, body: "" }, retry: true },
  ];
  for (const { name, reply, readFirst, retry } of deliveries) {
    scenario("再操作・再提出の保存後に再差し戻し " + name, async ctx => {
      const { user } = await applicant(ctx);
      const title = "再提出後の確認" + crypto.randomUUID();
      const path = "/requests/" + await submitRequest(ctx, user, title, null);
      const current = async () => (await ctx.get(path)).request;
      await sendBack(ctx, path);
      await openMine(ctx, user, title);
      const dialog = panel(user);
      const files = dialog.locator("[name=attachments]");
      const text = dialog.locator("[name=description]");
      const submit = button(dialog, "再提出する");
      await text.fill("最初の説明");
      await files.setInputFiles(sample);
      const url = ctx.root + path + "/resubmit";
      const writes = [];
      user.on("request", r => { if (r.url() === url) writes.push(r.method()); });
      const held = await holdResponse(user, url, "POST");
      const refresh = async () => {
        await sendBack(ctx, path);
        const latest = await refocusAndRead(user, ctx.root + path);
        assert.equal(latest.request.status, "returned");
      };
      const received = user.waitForEvent(reply === "abort" ? "requestfailed" : "response",
        event => event.url() === url);
      let confirmed;
      try {
        await submit.click();
        assert.equal(await held.captured, 200);
        confirmed = await current();
        assert.equal(confirmed.status, "pending");
        assert.equal(confirmed.attachments.length, 1);
        if (readFirst) await refresh();
      } finally { held.release(reply); }
      const delivered = await received;
      if (reply !== "abort") assert.equal(delivered.status(), reply === 200 ? 200 : reply.status);
      const result = reply === 200 ? dialog.getByText(/再提出しました。承認待ち/) : dialog.getByRole("alert");
      await result.waitFor();
      const message = await result.innerText();
      assert.deepEqual(writes, ["POST"]);
      if (retry) {
        const conflict = user.waitForResponse(r => r.url() === url);
        await submit.click();
        assert.equal((await conflict).status(), 409);
        await dialog.getByText(/申請が更新されています/).waitFor();
        assert.equal((await current()).version, confirmed.version);
      }
      if (!readFirst) await refresh();
      await submit.waitFor();
      const restore = dialog.getByRole("button", { name: /^入力.*復元/ });
      const restoreLabels = await restore.allInnerTexts();
      const summary = await dialog.locator("summary").allInnerTexts();
      if (reply === 200) assert.equal(await restore.count(), 0);
      else await restore.click();
      const selected = await files.evaluate(input => input.files.length);
      assert.equal(await text.inputValue(), "最初の説明");
      assert.deepEqual(writes, retry ? ["POST", "POST"] : ["POST"]);
      await text.fill("説明だけを変更");
      const saved = user.waitForResponse(r => r.url() === url);
      await submit.click();
      assert.equal((await saved).status(), 200);
      const latest = await current();
      assert.deepEqual(latest.attachments.map(f => f.id), confirmed.attachments.map(f => f.id));
      assert.equal(selected, 0);
      assert.equal(latest.description, "説明だけを変更");
      assert.deepEqual(writes, retry ? ["POST", "POST", "POST"] : ["POST", "POST"]);
      assert.equal(latest.events.filter(e => e.eventType === "resubmitted").length, 2);
      if (reply !== 200) {
        assert.match(message, /保存結果を確認できません/);
        assert.ok(summary.includes("再提出時の入力内容"));
        assert.deepEqual(restoreLabels, ["入力だけを復元"]);
      }
    });
  }

  for (const status of [413, 503]) {
    scenario("再操作・再提出の保存前に中継サーバーで停止 " + status, async ctx => {
      const { user } = await applicant(ctx);
      const title = "再提出前の確認" + crypto.randomUUID();
      const path = "/requests/" + await submitRequest(ctx, user, title, null);
      await sendBack(ctx, path);
      const before = (await ctx.get(path)).request;
      await openMine(ctx, user, title);
      const dialog = panel(user);
      const files = dialog.locator("[name=attachments]");
      await files.setInputFiles(sample);
      const url = ctx.root + path + "/resubmit";
      let attempts = 0;
      await user.route(url, route => {
        attempts++;
        return route.fulfill({ status, contentType: "text/html", body: "<h1>Proxy</h1>" });
      });
      const response = user.waitForResponse(r => r.url() === url);
      await button(dialog, "再提出する").click();
      assert.equal((await response).status(), status);
      const alert = dialog.getByRole("alert");
      await alert.waitFor();
      assert.equal(attempts, 1);
      const after = (await ctx.get(path)).request;
      assert.equal(after.version, before.version);
      assert.deepEqual(after.events, before.events);
      assert.deepEqual(after.attachments, before.attachments);
      assert.equal(await files.evaluate(el => el.files[0].text()), sample.buffer.toString());
      assert.match(await alert.innerText(), status === 413 ? /送信サイズの上限/ : /保存結果を確認できません/);
      assert.equal(await dialog.getByText("再提出時の入力内容", { exact: true }).count(), Number(status === 503));
    });
  }

  for (const sent of [false, true]) for (const response of ["200", "204", "応答喪失", "再試行"]) {
    scenario("再操作・添付" + (sent ? "の応答喪失" : "の選択") + "後に状態変更 " + response, async ctx => {
      const { page, dialog } = ctx;
      const row = await recoveryItem(ctx, "board");
      await row.card.click();
      await button(dialog, "編集").waitFor();
      const keys = [];
      await page.route(row.detail + "/attachments", async route => {
        keys.push(route.request().headers()["idempotency-key"]);
        const result = await route.fetch();
        assert.equal(result.status(), 200);
        if (sent && keys.length === 1) return route.abort("failed");
        await route.fulfill({ response: result });
      });
      await dialog.locator("input[type=file]").setInputFiles(sample);
      const add = button(dialog, "追加する");
      const unknown = dialog.getByText(/追加結果が不明/);
      if (sent) {
        await add.click();
        await unknown.waitFor();
      }
      let reads = 0;
      await page.route(row.detail, route => {
        reads++;
        if (response === "再試行" && reads === 1) return route.fulfill({ status: 503 });
        return route.continue();
      });
      let changes = 0;
      await page.route(row.detail + "/status", async route => {
        changes++;
        const result = await route.fetch();
        assert.equal(result.status(), 200);
        if (response === "200") return route.fulfill({ response: result });
        if (response === "204") return route.fulfill({ status: 204 });
        return route.abort("failed");
      });
      const list = page.waitForResponse(r => r.url() === row.list);
      await button(dialog, "作業中").click();
      await (await list).finished();
      if (response === "再試行") {
        await button(dialog, "再試行").waitFor();
        assert.equal(await add.count(), 0);
        await button(dialog, "再試行").click();
      }
      await dialog.getByRole("button", { name: "作業中", pressed: true }).waitFor();
      assert.equal(changes, 1);
      assert.equal(reads, response === "200" ? 0 : response === "再試行" ? 2 : 1);
      assert.equal(keys.length, Number(sent));
      assert.equal(await add.count(), 1);
      assert.equal(await unknown.count(), Number(sent));
      await add.click();
      await dialog.getByRole("status").filter({ hasText: sent ? /受付済みの操作/ : /添付資料を追加しました/ }).waitFor();
      const latest = await ctx.detail(row.id);
      assert.equal(latest.attachments.length, 1);
      assert.equal(latest.events.filter(e => e.eventType === "attachment_added").length, 1);
      assert.equal(keys.length, sent ? 2 : 1);
      assert.ok(keys[0]);
      assert.equal(keys[0], keys.at(-1));
    });
  }

  const modes = { direct: "all_direct", request: "approval_required", forbidden: "selected_direct" };
  for (const [from, to, manual] of [
    ["direct", "direct"], ["direct", "request"], ["request", "direct"], ["request", "request"],
    ["direct", "direct", true],
  ]) {
    scenario("再操作・起票権限の再付与 " + from + " → " + to + (manual ? " 途中で絞り込み" : ""), async ctx => {
      const { user, employeeId } = await applicant(ctx);
      await updateSettings(ctx, { creationMode: modes[from] });
      await user.goto(ctx.board);
      const read = async mode => {
        await updateSettings(ctx, { creationMode: modes[mode] });
        const loaded = user.waitForResponse(r => r.url() === ctx.root + "/board");
        await user.evaluate(() => window.dispatchEvent(new Event("focus")));
        const data = await (await loaded).json();
        assert.equal(data.team.viewerEmployeeId, employeeId);
        assert.equal(data.team.ticketPermissions.mode, mode);
        await button(user, "すべて").waitFor();
        return data;
      };
      const initial = (await (await user.request.get(ctx.root + "/board")).json()).team;
      assert.equal(initial.viewerEmployeeId, employeeId);
      assert.equal(initial.ticketPermissions.mode, from);
      const trigger = user.getByRole("button", { name: /新規起票/ });
      const title = "再許可" + crypto.randomUUID();
      const dialog = panel(user);
      await button(user, "自分の担当").click();
      await trigger.click();
      await dialog.locator("[name=title]").fill(title);
      const url = ctx.root + "/tickets";
      const writes = [];
      user.on("request", r => { if (r.url() === url) writes.push(r.method()); });
      const held = await holdResponse(user, url, "POST");
      const failed = user.waitForEvent("requestfailed", r => r.url() === url);
      try {
        await button(dialog, from === "direct" ? "起票" : "起票を申請する").click();
        assert.equal(await held.captured, 201);
        await read("forbidden");
        assert.equal(await dialog.count() + await trigger.count(), 0);
        if (manual) await button(user, "未割当").click();
        const data = await read(to);
        await trigger.waitFor();
        assert.ok(await trigger.isDisabled());
        const cards = data.columns.flatMap(c => c.tickets).filter(t => t.title === title);
        const requests = (await (await user.request.get(ctx.root + "/requests")).json()).requests;
        assert.deepEqual([cards.length, requests.filter(t => t.title === title).length], from === "direct" ? [1, 0] : [0, 1]);
      } finally { held.release("abort"); }
      await failed;
      await user.getByRole("button", { name: /新規起票/, disabled: false }).waitFor();
      const notice = user.getByRole("status").filter({ hasText: from === "direct" ? /起票結果が不明/ : /申請結果が不明.*自分の申請/ });
      assert.equal(await notice.count(), 1);
      if (from === "direct") {
        assert.equal(await button(user, "すべて").getAttribute("aria-pressed"), "true");
        assert.equal(await button(user, title).count(), 1);
      }
      await trigger.click();
      assert.equal(await dialog.locator("[name=title]").inputValue(), "");
      await button(dialog, "キャンセル").click();
      assert.equal(await notice.count(), 0);
      assert.deepEqual(writes, ["POST"]);
    });
  }

  for (const kind of ["改行", "単一行", "同値競合", "異値競合", "送信前"]) {
    scenario("再操作・期限の保存 " + kind, async ctx => {
      const { page, dialog, api, root } = ctx;
      const title = "編集比較" + crypto.randomUUID();
      const description = kind === "改行" ? "行A\r\n行B" : "行A";
      const id = await ctx.create(title, { description });
      const url = root + "/tickets/" + id;
      await ctx.open(title);
      await button(dialog, "編集").click();
      const dueDate = "2028-03-12";
      await dialog.locator("[name=dueDate]").fill(dueDate);
      const conflict = kind.endsWith("競合");
      const savedDate = kind === "異値競合" ? "2029-04-13" : kind === "送信前" ? null : dueDate;
      if (conflict) {
        const expected = { title, description, dueDate: null };
        const result = await api.patch(url, { data: { expected, changes: { ...expected, dueDate: savedDate } } });
        assert.equal(result.status(), 200);
      }
      const writes = [];
      await page.route(url, async route => {
        if (route.request().method() !== "PATCH") return route.continue();
        if (kind === "送信前") return route.abort("failed");
        const result = await route.fetch();
        writes.push(result.status());
        if (conflict) return route.fulfill({ response: result });
        return route.abort("failed");
      });
      const finish = page.waitForResponse(r => r.url() === root + "/board");
      await button(dialog, "保存する").click();
      await (await finish).finished();
      await button(dialog, "編集").waitFor();
      const latest = await ctx.detail(id);
      assert.deepEqual(writes, kind === "送信前" ? [] : [conflict ? 409 : 200]);
      assert.equal(latest.description, description);
      assert.equal(latest.dueDate, savedDate);
      assert.deepEqual(latest.events.filter(e => e.eventType === "edited").map(e => e.fields), savedDate ? [["dueDate"]] : []);
      const draft = dialog.locator("details").filter({ hasText: /入力内容/ });
      assert.equal(await draft.count(), Number(savedDate !== dueDate));
      if (savedDate !== dueDate) {
        await draft.locator("summary").click();
        await button(dialog, "入力を復元して編集").click();
        assert.equal(await dialog.locator("[name=dueDate]").inputValue(), dueDate);
        await button(dialog, "キャンセル").click();
      }
      await refocusAndRead(page, url);
      assert.equal(await draft.count(), Number(savedDate !== dueDate));
    });
  }

  for (const first of ["失効が先", "応答喪失が先"]) {
    scenario("再操作・添付追加中の権限解除と再付与 " + first, async ctx => {
      const user = await ctx.member();
      const employeeId = (await (await user.request.get(ctx.root + "/board")).json()).team.viewerEmployeeId;
      const grant = granted => updateSettings(ctx, { editScope: "selected_members" }, [{ employeeId, code: "edit", granted }]);
      await grant(true);
      const row = await recoveryItem(ctx, "board", user);
      await row.card.click();
      const dialog = panel(user);
      await dialog.locator("input[type=file]").setInputFiles(sample);
      const path = row.detail + "/attachments";
      const held = await holdResponse(user, path, "POST");
      const failed = user.waitForEvent("requestfailed", r => r.url() === path);
      const refresh = async granted => {
        await grant(granted);
        const data = await refocusAndRead(user, row.detail);
        assert.equal(data.ticket.canEdit, granted);
      };
      let posts = 0;
      user.on("request", r => { if (r.url() === path && r.method() === "POST") posts++; });
      try {
        await button(dialog, "追加する").click();
        assert.equal(await held.captured, 200);
        if (first === "失効が先") await refresh(false);
      } finally { held.release("abort"); }
      await failed;
      if (first === "応答喪失が先") {
        await dialog.getByText(/追加結果が不明/).waitFor();
        await refresh(false);
      }
      await refresh(true);
      await button(dialog, "編集").waitFor();
      assert.equal(await button(dialog, "追加する").count(), 0);
      assert.equal(await dialog.getByText(/このまま「追加する」で再送/).count(), 0);
      assert.equal(posts, 1);
      assert.equal((await ctx.detail(row.id)).attachments.length, 1);
    });
  }

  scenario("再操作・追加結果が不明なままアーカイブして解除しても以前の選択を戻さない", async ctx => {
    const { page, dialog } = ctx;
    const row = await recoveryItem(ctx, "board");
    await row.card.click();
    await dialog.locator("input[type=file]").setInputFiles(sample);
    const held = await holdResponse(page, row.detail + "/attachments", "POST");
    try {
      await button(dialog, "追加する").click();
      assert.equal(await held.captured, 200);
    } finally { held.release("abort"); }
    await dialog.getByText(/追加結果が不明/).waitFor();
    await button(dialog, "アーカイブする").click();
    await button(dialog, "アーカイブを解除する").click();
    await button(dialog, "編集").waitFor();
    assert.equal(await button(dialog, "追加する").count(), 0);
    assert.equal(await dialog.getByText(/このまま「追加する」で再送/).count(), 0);
    const latest = await ctx.detail(row.id);
    assert.equal(latest.archivedAt, null);
    assert.equal(latest.attachments.length, 1);
    assert.equal(latest.events.filter(e => e.eventType === "attachment_added").length, 1);
  });

  scenario("再操作・同名の別ファイルが追加されたら本文と添付を分けて戻す", async ctx => {
    const { user } = await applicant(ctx);
    const title = "別資料" + crypto.randomUUID();
    const path = "/requests/" + await submitRequest(ctx, user, title, null);
    const url = ctx.root + path;
    const current = async () => (await ctx.get(path)).request;
    await sendBack(ctx, path);
    await openMine(ctx, user, title);
    const dialog = panel(user);
    const files = dialog.locator("[name=attachments]");
    const text = dialog.locator("[name=description]");
    await text.fill("未保存");
    await files.setInputFiles(sample);
    const other = await user.request.post(url + "/resubmit", { multipart: {
      title, version: (await current()).version, description: "別画面", dueDate: "", attachments: { ...sample, buffer: Buffer.from("next") },
    } });
    assert.equal(other.status(), 200);
    const existing = (await current()).attachments[0];
    await sendBack(ctx, path);
    const held = await holdResponse(user, url + "/resubmit", "POST");
    try {
      await button(dialog, "再提出する").click();
      assert.equal(await held.captured, 409);
    } finally { held.release("abort"); }
    await dialog.getByText(/保存結果を確認できません/).waitFor();
    await refocusAndRead(user, url);
    await button(dialog, "入力だけを復元").click();
    assert.equal(await text.inputValue(), "未保存");
    assert.equal(await files.evaluate(el => el.files.length), 0);
    await button(dialog, "送信時のファイルを追加欄に戻す").click();
    assert.equal(await files.evaluate(el => el.files[0].text()), sample.buffer.toString());
    const saved = user.waitForResponse(r => r.url() === url + "/resubmit");
    await button(dialog, "再提出する").click();
    assert.equal((await saved).status(), 200);
    const { attachments } = await current();
    assert.equal(attachments.length, 2);
    assert.ok(attachments.some(file => file.id === existing.id));
    assert.ok(attachments.some(file => file.id !== existing.id && file.fileName === existing.fileName));
  });
}
