import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const source = readFileSync("src/components/TutorAssignButton.tsx", "utf8");

describe("v302 伴学师双列选择框", () => {
  it("伴学师卡片一行两个，窄屏不超出视口", () => {
    expect(source).toContain("grid-cols-2");
    expect(source).toContain("w-[600px] max-w-[calc(100vw-16px)]");
    expect(source).toContain("Math.min(600, window.innerWidth - 16)");
  });

  it("选择列表限制高度并支持纵向滚动", () => {
    expect(source).toContain('data-testid="tutor-picker-list"');
    expect(source).toContain("max-h-[55vh]");
    expect(source).toContain("overflow-y-auto");
  });

  it("保存和取消位于滚动列表之外的固定底部区域", () => {
    expect(source).toContain('data-testid="tutor-picker-footer"');
    expect(source).toContain("shrink-0 flex-wrap");
    expect(source.indexOf('data-testid="tutor-picker-list"')).toBeLessThan(source.indexOf('data-testid="tutor-picker-footer"'));
  });

  it("面板内部滚动不关闭面板，外部滚动仍关闭并正确移除监听", () => {
    expect(source).toContain("const onScroll = (e: Event) =>");
    expect(source).toContain("if (panelRef.current?.contains(e.target as Node)) return;");
    expect(source).toContain('window.addEventListener("scroll", onScroll, { capture: true })');
    expect(source).toContain('window.removeEventListener("scroll", onScroll, { capture: true })');
    expect(source).not.toContain('window.addEventListener("scroll", () => setOpen(false)');
  });

  it("版本号递增到 v302", () => {
    expect(readFileSync("api/router.ts", "utf8")).toContain('const BUILD_TAG = "v303-2026-12-09"');
  });
});
