import { sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";

type PermissionCode = "create_direct" | "approve" | "assign" | "edit" | "reassign" | "unassign" | "change_status" | "delete_attachment" | "archive";

// 呼び出し側で本人の現役所属を確認する。個別権限の検索はカードごとに変わらない。
export function hasMemberGrant(employee: EmployeeIdentity, teamId: string, code: PermissionCode) {
  return sql<boolean>`exists (
    select 1 from team_member_permissions p
    where p.team_id = ${teamId}
      and p.employee_id = ${employee.employeeId}
      and p.permission_code = ${code}
  )`;
}
