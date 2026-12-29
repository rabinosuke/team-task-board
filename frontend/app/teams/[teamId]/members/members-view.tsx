"use client";

import type { TeamMembers } from "@team-task-board/board-contracts/members";
import TeamAdminView from "../team-admin-view";
import MemberDirectory from "./member-directory";
import { requestMembers } from "./members-api";

export default function MembersView({ initial }: { initial: TeamMembers }) {
  return <TeamAdminView initial={initial} load={requestMembers} Content={MemberDirectory} />;
}
