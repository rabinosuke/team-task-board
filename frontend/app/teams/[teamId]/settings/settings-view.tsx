"use client";

import type { TeamSettings } from "@team-task-board/board-contracts/settings";
import TeamAdminView from "../team-admin-view";
import SettingsForm from "./settings-form";
import { requestSettings } from "./settings-api";

export default function SettingsView({ initial }: { initial: TeamSettings }) {
  return <TeamAdminView initial={initial} load={requestSettings} Content={SettingsForm} />;
}
