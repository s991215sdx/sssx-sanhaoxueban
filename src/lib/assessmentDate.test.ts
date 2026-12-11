import { describe, expect, it } from "vitest";
import { compactAssessmentDate, formatAssessmentDate, latestAssessmentDate } from "./assessmentDate";

describe("v304 测评报告真实日期", () => {
  it("历史结果按提交记录日期显示，不随查看日期变化", () => {
    const completedAt = "2026-10-03T08:25:00.000Z";
    expect(formatAssessmentDate(completedAt)).toBe("2026年10月3日");
    expect(formatAssessmentDate(completedAt)).toBe(formatAssessmentDate(completedAt));
  });

  it("按 Asia/Shanghai 显示，凌晨完成不会被服务器时区划到前一天", () => {
    const completedAt = "2026-01-01T16:30:00.000Z"; // 北京时间 2026-01-02 00:30
    expect(formatAssessmentDate(completedAt)).toBe("2026年1月2日");
    expect(compactAssessmentDate(completedAt)).toBe("20260102");
  });

  it("综合报告只从指定组成测评中选最近一条，且不依赖接口数组顺序", () => {
    const rows = [
      { kind: "disc", createdAt: "2026-09-01T00:00:00.000Z" },
      { kind: "e3parent", createdAt: "2026-08-01T00:00:00.000Z" },
      { kind: "discparent", createdAt: "2026-10-02T00:00:00.000Z" },
      { kind: "e3", createdAt: "2026-11-05T00:00:00.000Z" },
    ];
    expect(latestAssessmentDate(rows, ["disc", "discparent", "e3parent"])).toBe("2026年10月2日");
    expect(latestAssessmentDate(rows, ["e3"])).toBe("2026年11月5日");
  });

  it("没有有效历史时间时留空，绝不回退成查看当天", () => {
    expect(formatAssessmentDate(undefined)).toBeUndefined();
    expect(formatAssessmentDate("not-a-date")).toBeUndefined();
    expect(compactAssessmentDate(null)).toBeUndefined();
    expect(latestAssessmentDate([{ kind: "e3", createdAt: "bad" }])).toBeUndefined();
  });
});
