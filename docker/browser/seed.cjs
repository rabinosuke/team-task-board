// docker/compose.browser.yaml の platform-api で標準入力から実行する。
const { Client } = require("pg");
const { randomUUID } = require("node:crypto");
const argon2 = require("argon2");

// 完了後・差し戻し後に所属を外れたメンバー。テスト用の会社に限って作成する。
async function seedFormerMember(db, company, team, leader, hash) {
  const former = randomUUID(), done = randomUUID(), returned = randomUUID();
  await db.query(`INSERT INTO employees (id,company_id,employee_code,full_name,email,password_hash,activated_at)
    VALUES ($1,$2,'past','元担当者',$3,$4,now()-interval '30 days')`, [former, company, former + "@example.test", hash]);
  await db.query(`INSERT INTO team_memberships (team_id,company_id,employee_id,role,joined_at,left_at)
    VALUES ($1,$2,$3,'member',now()-interval '25 days',now()-interval '1 day')`, [team, company, former]);
  await db.query(`INSERT INTO tickets (id,team_id,ticket_no,created_by_employee_id,assignee_employee_id,title,
      approval_status,work_status,completed_at,created_at,updated_at)
    VALUES ($1,$2,1,$3,$4,'完了後の脱退','not_required','done',now()-interval '15 days',
      now()-interval '20 days',now()-interval '15 days'),
    ($5,$2,2,$4,NULL,'差し戻し後の脱退','returned',NULL,NULL,now()-interval '3 days',now()-interval '2 days')`,
    [done, team, leader, former, returned]);
  await db.query(`INSERT INTO ticket_events (ticket_id,actor_employee_id,event_type,occurred_at,before_values,after_values,reason)
    VALUES ($1,$2,'created',now()-interval '20 days',NULL,NULL,NULL),
    ($1,$2,'status_changed',now()-interval '15 days',$3,$4,NULL),
    ($5,$6,'requested',now()-interval '3 days',NULL,NULL,NULL),
    ($5,$2,'returned',now()-interval '2 days',NULL,NULL,'要修正')`,
    [done, leader, { workStatus: "todo" }, { workStatus: "done" }, returned, former]);
}

async function seed() {
  const { PGHOST, PGDATABASE, BROWSER_TEST_CODE, BROWSER_TEST_PASSWORD } = process.env;
  if (PGHOST !== "test-db" || PGDATABASE !== "task_board_test" ||
      !BROWSER_TEST_CODE?.startsWith("test-") || !BROWSER_TEST_PASSWORD) {
    throw new Error("ブラウザ検証専用の設定を確認してください。");
  }
  const db = new Client({ user: "test_setup", password: "test_setup_password" });
  await db.connect();
  try {
    const hash = await argon2.hash(BROWSER_TEST_PASSWORD);
    const operator = randomUUID(), company = randomUUID(), team = randomUUID();
    await db.query("BEGIN");
    await db.query("INSERT INTO operators (id,email,password_hash) VALUES ($1,$2,'unused')",
      [operator, operator + "@example.test"]);
    await db.query("INSERT INTO companies (id,company_code,name,created_by_operator_id) VALUES ($1,$2,'検証用',$3)",
      [company, BROWSER_TEST_CODE, operator]);
    await db.query("INSERT INTO teams (id,company_id,name,creation_mode,last_ticket_no) VALUES ($1,$2,'画面回帰テスト','approval_required',4)",
      [team, company]);
    const leader = randomUUID();
    for (const code of ["leader", "second", "one", "two"]) {
      const id = code === "leader" ? leader : randomUUID();
      await db.query(`INSERT INTO employees (id,company_id,employee_code,full_name,email,password_hash,activated_at,is_company_admin)
        VALUES ($1,$2,$3,$4,$5,$6,now(),$7)`, [id, company, code, code === "leader" ? "責任者" : code === "second" ? "副責任者" : "同じ名前", id + "@example.test", hash, code === "leader"]);
      await db.query("INSERT INTO team_memberships (team_id,company_id,employee_id,role) VALUES ($1,$2,$3,$4)",
        [team, company, id, code === "leader" || code === "second" ? "leader" : "member"]);
    }
    // 各ケースが担当や所属を独立して用意できるように、未所属の社員を分ける。
    for (const [code, name] of [["new", "追加確認"], ["leaver", "脱退確認"], ["handoff", "除外競合確認"]]) {
      await db.query(`INSERT INTO employees (company_id,employee_code,full_name,email,password_hash,activated_at)
        VALUES ($1,$2,$3,$4,$5,now())`, [company, code, name, randomUUID() + "@example.test", hash]);
    }
    // 既存の未開始社員を期限切れの招待にする。再発行後も本人の初回設定までは未開始。
    const waiting = randomUUID();
    await db.query(`INSERT INTO employees (id,company_id,employee_code,full_name,email,invited_at)
      VALUES ($1,$2,'waiting','利用開始待ちの社員',$3,now()-interval '2 days')`, [waiting, company, waiting + "@example.test"]);
    await db.query(`INSERT INTO employee_auth_tokens (employee_id,purpose,token_hash,created_at,expires_at)
      VALUES ($1,'invite',$2,now()-interval '2 days',now()-interval '1 day')`, [waiting, randomUUID()]);
    await seedFormerMember(db, company, team, leader, hash);
    // 単一行の検査を導入する前のタイトル。通常のボードには出ない完了済みのデータで確認する。
    const legacy = randomUUID();
    await db.query(`INSERT INTO tickets (id,team_id,ticket_no,created_by_employee_id,title,approval_status,work_status,completed_at,created_at)
      VALUES ($1,$2,3,$3,$4,'not_required','done',now()-interval '15 days',now()-interval '16 days')`,
      [legacy, team, leader, "既存\nタイトル"]);
    await db.query(`INSERT INTO ticket_events (ticket_id,actor_employee_id,event_type,occurred_at,before_values,after_values)
      VALUES ($1,$2,'created',now()-interval '16 days',NULL,NULL),
      ($1,$2,'status_changed',now()-interval '15 days',$3,$4)`,
      [legacy, leader, { workStatus: "todo" }, { workStatus: "done" }]);
    // 旧形式の差し戻し申請。最新版のタイトルが1行でも、本人の下書きは2行のまま復元する。
    const application = randomUUID();
    const author = (await db.query("SELECT id FROM employees WHERE company_id=$1 AND employee_code='one'", [company])).rows[0].id;
    await db.query('INSERT INTO tickets (id,team_id,ticket_no,created_by_employee_id,title,approval_status,work_status,created_at,updated_at) ' +
      "VALUES ($1,$2,4,$3,$4,'returned',NULL,now()-interval '3 days',now()-interval '2 days')",
      [application, team, author, "旧行A\n旧行B"]);
    await db.query('INSERT INTO ticket_events(ticket_id,actor_employee_id,event_type,occurred_at,reason) ' +
      "VALUES ($1,$2,'requested',now()-interval '3 days',NULL), ($1,$3,'returned',now()-interval '2 days','再確認')",
      [application, author, leader]);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}
seed().catch(error => { console.error(error.message); process.exitCode = 1; });
