"use client";

import DirectoryPage from "./directory-page";
import { loadDirectory } from "./employees-api";
import EmployeeDirectory from "./employee-directory";

export default function EmployeesPage() {
  return <DirectoryPage title="社員管理" load={loadDirectory} content={EmployeeDirectory} />;
}
