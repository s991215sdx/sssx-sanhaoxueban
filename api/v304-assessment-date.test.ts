import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const combined = read("src/components/reports/CombinedV39.tsx");
const zhihui = read("src/pages/ZhihuiReport.tsx");
const oliveBigs = read("src/components/reports/olive/OliveBigs.tsx");
const oliveSingles = read("src/components/reports/olive/OliveSingles.tsx");
const reportView = read("src/components/reports/ReportView.tsx");

describe("v304 测评报告真实日期接线", () => {
  it("综合学习力和选科升学封面不再读取查看当天", () => {
    expect(combined).not.toContain('new Date().toLocaleDateString("zh-CN"');
    expect(combined).toContain('{date ?? "—"}');
    expect(zhihui).not.toContain('new Date().toLocaleDateString("zh-CN"');
    expect(zhihui).toContain("formatAssessmentDate(measuredAt)");
    expect(zhihui).toContain("compactAssessmentDate(measuredAt)");
    expect(zhihui).toContain("{reportDate}");
  });

  it("Olive 大报告和单项报告没有查看当天回退", () => {
    for (const source of [oliveBigs, oliveSingles]) {
      expect(source).not.toContain("TODAY");
      expect(source).not.toContain('new Date().toLocaleDateString("zh-CN"');
      expect(source).toContain('date ?? "—"');
    }
    expect(oliveBigs).toContain("date?: string");
  });

  it("综合、升学指导和家长报告均传入原始记录日期", () => {
    const guidance = reportView.slice(reportView.indexOf("<OliveGuidance"), reportView.indexOf("<GuidanceTab", reportView.indexOf("<OliveGuidance")));
    const parent = reportView.slice(reportView.indexOf("<OliveParent"), reportView.indexOf("<ParentReportTab", reportView.indexOf("<OliveParent")));
    const v39 = reportView.slice(reportView.indexOf("<CombinedV39Report"), reportView.indexOf("renderCombinedSections(true)", reportView.indexOf("<CombinedV39Report")));
    expect(guidance).toContain('date={latestAssessmentDate(data?.raw ?? [], ["e3", "mbti", "disc", "multi5", "anchor", "holland", "subject", "subject4d"])}');
    expect(parent).toContain('date={latestAssessmentDate(data?.raw ?? [], ["disc", "discparent", "e3parent"])}');
    expect(v39).toContain('date={oliveDate("e3")}');
    expect(reportView).toContain('const oliveDate = (kind: string) => latestAssessmentDate(data?.raw ?? [], [kind]);');
  });

  it("发布版本号为 v304", () => {
    expect(read("api/router.ts")).toContain('const BUILD_TAG = "v305-2026-12-11"');
  });
});
