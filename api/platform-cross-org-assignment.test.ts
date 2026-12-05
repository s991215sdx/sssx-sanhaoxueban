import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { assertAssignmentTenant } from "./adminRouter";
import { isMyStudent, listPlatformGrantedStudentIds } from "./tutorAccess";

/** 顺序返回数据库结果的轻量桩；不冒充真实数据库集成测试。 */
function dbWithReads(reads: unknown[][]) {
  const pending = [...reads];
  const select = vi.fn(() => {
    const builder = {
      from: () => builder,
      innerJoin: () => builder,
      where: () => builder,
      limit: async () => pending.shift() ?? [],
      then: (resolve: (value: unknown[]) => unknown) => resolve(pending.shift() ?? []),
    };
    return builder;
  });
  return { db: { select } as never, select };
}

describe("v300 平台超管跨机构分配", () => {
  it("只有平台超管可跳过同机构分配限制", async () => {
    const platform = dbWithReads([]);
    await expect(assertAssignmentTenant(platform.db, { role: "admin", orgId: null }, 1001, 101)).resolves.toBeUndefined();
    expect(platform.select).not.toHaveBeenCalled();

    for (const actor of [{ role: "admin", orgId: 10 }, { role: "jiaowu", orgId: 10 }] as const) {
      const cross = dbWithReads([[{ id: 1001, orgId: 20 }, { id: 101, orgId: 10 }]]);
      await expect(assertAssignmentTenant(cross.db, actor, 1001, 101)).rejects.toThrow("必须属于同一机构");
    }

    const same = dbWithReads([[{ id: 1001, orgId: 10 }, { id: 101, orgId: 10 }]]);
    await expect(assertAssignmentTenant(same.db, { role: "admin", orgId: 10 }, 1001, 101)).resolves.toBeUndefined();
  });

  it("跨机构读取只认平台超管明确授权的分配，旧关系仍拒绝", async () => {
    const granted = dbWithReads([[{ orgId: 20 }], [{ id: 55 }]]);
    await expect(isMyStudent(granted.db, { id: 101, orgId: 10 }, 1001)).resolves.toBe(true);

    const legacy = dbWithReads([[{ orgId: 20 }], []]);
    await expect(isMyStudent(legacy.db, { id: 101, orgId: 10 }, 1001)).resolves.toBe(false);
    expect(legacy.select).toHaveBeenCalledTimes(2);
  });

  it("伴学师列表只额外并入已授权的跨机构学员", async () => {
    const granted = dbWithReads([[{ studentUserId: 1001 }, { studentUserId: 1002 }]]);
    await expect(listPlatformGrantedStudentIds(granted.db, 101)).resolves.toEqual(new Set([1001, 1002]));
  });

  it("四个分配入口都传操作人并记录授权人", () => {
    const source = readFileSync("api/adminRouter.ts", "utf8");
    expect(source.match(/assertAssignmentTenant\(db, ctx\.user,/g)).toHaveLength(4);
    expect(source.match(/assignedBy: ctx\.user\.id/g)).toHaveLength(5);
    const coach = readFileSync("api/coachRouter.ts", "utf8");
    expect(coach).toContain("listPlatformGrantedStudentIds(db, ctx.user.id)");
    expect(coach).toContain("same ? ctx.user.orgId : null");
  });
});
