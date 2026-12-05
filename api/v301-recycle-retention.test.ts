import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RETENTION_DAYS, RETENTION_MS, isRetentionExpired } from "./recycle";

const read = (path: string) => readFileSync(path, "utf8");

describe("v301 总览删除与回收站一个月保留", () => {
  it("保留期统一为 30 天，到期整点即物理清理", () => {
    const now = Date.UTC(2026, 11, 5, 10, 0, 0);
    expect(RETENTION_DAYS).toBe(30);
    expect(RETENTION_MS).toBe(30 * 24 * 3600 * 1000);
    expect(isRetentionExpired(new Date(now - RETENTION_MS + 1), now)).toBe(false);
    expect(isRetentionExpired(new Date(now - RETENTION_MS), now)).toBe(true);
    expect(isRetentionExpired(new Date(now - RETENTION_MS - 1), now)).toBe(true);
  });

  it("总览给普通学员和职员显示删除按钮，但管理员不显示", () => {
    const admin = read("src/pages/Admin.tsx");
    expect(admin).toContain('{u.role !== "admin" && <DeleteStudentButton userId={u.id} name={u.name} />}');
  });

  it("删除按钮明确提示二次确认、回收站与一个月保留期", () => {
    const button = read("src/components/DeleteStudentButton.tsx");
    expect(button).toContain("coach.deleteStudent");
    expect(button).toContain("确认删除");
    expect(button).toContain("已删除（移入回收站，1 个月内可恢复）");
    expect(button).toContain('title="删除（移入回收站，1 个月内可恢复；多机构账号只删除本机构身份）"');
    expect(button).toContain("utils.coach.recycleBin.invalidate()");
  });

  it("回收站展示一个月口径，恢复后刷新总览用户列表", () => {
    const page = read("src/pages/RecycleBin.tsx");
    expect(page).toContain("1 个月");
    expect(page).not.toContain("2 个月");
    expect(page).toContain("utils.admin.users.invalidate()");
  });

  it("版本号递增到 v301", () => {
    expect(read("api/router.ts")).toContain('const BUILD_TAG = "v301-2026-12-05"');
  });
});
