import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolveBackTarget } from "../src/lib/backNavigation";

const source = readFileSync("src/components/BackBar.tsx", "utf8");

describe("v303 移动端返回首页", () => {
  it("移动端即使有浏览器历史也回登录后的首页", () => {
    expect(resolveBackTarget(true, true)).toBe("/");
    expect(resolveBackTarget(true, false)).toBe("/");
  });

  it("桌面端保留返回上一页，无历史时回首页", () => {
    expect(resolveBackTarget(false, true)).toBe(-1);
    expect(resolveBackTarget(false, false)).toBe("/");
  });

  it("返回逻辑不调用退出登录，移动端使用 replace 避免重复后退", () => {
    expect(source).not.toContain("logout");
    expect(source).toContain('aria-label={isMobile ? "返回首页" : "返回上一步"}');
    expect(source).toContain('navigate("/", { replace: isMobile })');
  });

  it("版本号递增到 v303", () => {
    expect(readFileSync("api/router.ts", "utf8")).toContain('const BUILD_TAG = "v305-2026-12-11"');
  });
});
