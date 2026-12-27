import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

describe("v309 扫码人员明细与学员扫码来源", () => {
  it("渠道人员接口复用现有渠道权限校验", () => {
    const src = read("api/inviteRouter.ts");
    expect(src).toContain("channelRegistrations: tutorQuery");
    expect(src).toContain("await assertChannelEditable(db, ctx, input.channelId)");
    expect(src).toContain(".where(eq(inviteRegistrations.channelId, input.channelId))");
  });

  it("人员明细关联当前账号档案并统计测评项数", () => {
    const src = read("api/inviteRouter.ts");
    expect(src).toContain(".leftJoin(users, eq(users.id, inviteRegistrations.userId))");
    expect(src).toContain(".leftJoin(studentProfile, eq(studentProfile.userId, inviteRegistrations.userId))");
    expect(src).toContain(".from(assessmentResults).where(inArray(assessmentResults.userId, userIds)).groupBy(assessmentResults.userId)");
    expect(src).toContain("r.currentName || r.accountName || r.registeredName");
    expect(src).toContain("assessments: assessmentMap.get(r.userId) ?? 0");
  });

  it("二维码可以展开人员，展示联系方式、年级、时间和测评情况", () => {
    const src = read("src/components/admin/InviteChannelsTab.tsx");
    expect(src).toContain("function ChannelRegistrations");
    expect(src).toContain("trpc.invite.channelRegistrations.useQuery({ channelId })");
    expect(src).toContain("{peopleFor === c.id && <ChannelRegistrations channelId={c.id} />}");
    expect(src).toContain('peopleFor === c.id ? "收起人员" : "扫码人员"');
    expect(src).toContain("已测评 ${r.assessments} 项");
    expect(src).toContain("尚未测评");
  });

  it("学员列表返回并显示具体渠道名与码值", () => {
    const api = read("api/studentDetail.ts");
    const ui = read("src/components/admin/StudentsTab.tsx");
    expect(api).toContain("sourceChannel: { name: string; code: string; registeredAt: Date } | null");
    expect(api).toContain("sourceChannel: sourceChannelOf(p.userId)");
    expect(api).toContain("name: ch?.name ?? reg.channelCode, code: reg.channelCode");
    expect(ui).toContain("扫码来源：");
    expect(ui).toContain("${s.sourceChannel.name}（${s.sourceChannel.code}）");
    expect(ui).toContain('"未记录"');
  });

  it("版本号递增到 v309", () => {
    expect(read("api/router.ts")).toContain('const BUILD_TAG = "v309-2026-12-27"');
  });
});
