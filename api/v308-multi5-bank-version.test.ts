/**
 * v308 多元智能题库版本化：
 * - v307 降难度卷为现行 V2（新用户新测用它）；v305/v306 旧卷归档为 V1，
 *   仅用于还原该期间作答的历史记录，杜绝新旧卷混显（陈欣蕾场景回归）；
 * - 新作答存档带 bankVer，报告答题明细按 multi5QuestionsForVersion 还原；
 * - 历史「通用」卷与 v176 学段旧卷不受影响；
 * - profileRouter 下发/计分/存档同口径。
 */
import { describe, it } from "vitest";
import { readFileSync } from "fs";
import {
  MULTI5_BANK_V1,
  MULTI5_BANK_V2,
  MULTI5_DIM_ORDER,
  MULTI5_DONT_KNOW,
  multi5QuestionsFor,
  multi5QuestionsForVersion,
  multi5StageOfGrade,
  scoreMulti5For,
  toMulti5Public,
  MULTI5_COMMON_STAGE,
  MULTI5_STAGE_G7,
  MULTI5_STAGE_G10,
} from "@contracts/multi5";

const DIMS = MULTI5_DIM_ORDER;

function bankCheck(stage: string) {
  const qs = multi5QuestionsFor(stage);
  if (qs.length !== 40) throw new Error(`${stage}版题数 ${qs.length} ≠ 40`);
  const seen = new Set<string>();
  for (const dim of DIMS) {
    const items = qs.filter((q) => q.dim === dim);
    if (items.length !== 8) throw new Error(`${stage}版 ${dim} 应为 8 题，实际 ${items.length}`);
  }
  for (const q of qs) {
    if (seen.has(q.text)) throw new Error(`${stage}版题干重复：${q.text}`);
    seen.add(q.text);
    if (q.options.length !== 4) throw new Error(`${stage}版「${q.text}」选项数 ≠ 4`);
    if (new Set(q.options).size !== 4) throw new Error(`${stage}版「${q.text}」存在重复选项`);
    if (q.answer < 0 || q.answer > 3) throw new Error(`${stage}版「${q.text}」答案下标越界`);
  }
  return qs;
}

describe("v308 初一/高一现行题库结构（纯认知·降难度）", () => {
  it("初一版 40 题、每维 8 题、选项互不重复、答案下标合法", () => {
    bankCheck(MULTI5_STAGE_G7);
  });
  it("高一版 40 题、每维 8 题、选项互不重复、答案下标合法", () => {
    bankCheck(MULTI5_STAGE_G10);
  });
  it("公开题干剔除答案并附「这题我不会」（5 选项）", () => {
    for (const stage of [MULTI5_STAGE_G7, MULTI5_STAGE_G10]) {
      for (const q of multi5QuestionsFor(stage).map(toMulti5Public)) {
        if ("answer" in q) throw new Error(`${stage}版公开题干泄露答案`);
        if (q.options.length !== 5) throw new Error(`${stage}版公开题干选项数 ≠ 5`);
        if (q.options[4] !== MULTI5_DONT_KNOW) throw new Error(`${stage}版第 5 选项不是「这题我不会」`);
      }
    }
  });
  it("两套新卷与通用卷不混题", () => {
    const common = new Set(multi5QuestionsFor(MULTI5_COMMON_STAGE).map((q) => q.text));
    for (const stage of [MULTI5_STAGE_G7, MULTI5_STAGE_G10]) {
      for (const q of multi5QuestionsFor(stage)) {
        if (common.has(q.text)) throw new Error(`${stage}版与通用卷重复题干：${q.text}`);
      }
    }
  });
  it("难度校准（v307 纯认知·降难度）：初一卷 1 步推理/生活用词/单次旋转，高一卷否定改写/4 位排序索引/可抵消旋转，且两卷零学科知识", () => {
    const g7 = multi5QuestionsFor(MULTI5_STAGE_G7).map((q) => q.text).join("\n");
    for (const kw of ["逆时针旋转 90°", "对折", "镜子里看钟面"]) {
      if (!g7.includes(kw)) throw new Error(`初一版缺认知复杂度标志：${kw}`);
    }
    const g10 = multi5QuestionsFor(MULTI5_STAGE_G10).map((q) => q.text).join("\n");
    for (const kw of ["并非所有", "从小到大排列", "对折三次"]) {
      if (!g10.includes(kw)) throw new Error(`高一版缺认知复杂度标志：${kw}`);
    }
    // 学科知识红线：两卷题干不得出现课本专属考点词（v233 定下的纯认知原则）
    const BANNED = ["方程", "集合", "向量", "对顶角", "同位角", "象限", "倾斜角", "sin", "lg", "导数", "主谓", "宾语"];
    for (const [stage, text] of [[MULTI5_STAGE_G7, g7], [MULTI5_STAGE_G10, g10]] as const) {
      for (const kw of BANNED) {
        if (text.includes(kw)) throw new Error(`${stage}版题干出现学科知识词：${kw}`);
      }
    }
    if (!g10.includes("真话") && !g10.includes("并非")) throw new Error("高一版缺逻辑改写类标志");
  });
  it("报告答题明细展示所选选项内容及正确选项内容（v307/v308）", () => {
    const src = readFileSync("src/components/reports/answerBlocks.ts", "utf8");
    if (!src.includes("（正确：${letters[q.answer]} · ${opt(q.answer)}）"))
      throw new Error("multi5 答题明细未展示所选/正确选项内容");
    if (src.includes("ans: v != null ? `${letters[v]}${ok")) throw new Error("multi5 答题明细仍只显示字母");
  });
});

describe("v308 题库版本化（历史记录按其作答版本还原，新旧不混显）", () => {
  it("V1 归档卷可用且与现行 V2 题面不同（初一）", () => {
    const v1 = multi5QuestionsForVersion(MULTI5_STAGE_G7, MULTI5_BANK_V1).map((q) => q.text).join("\n");
    for (const kw of ["找规律填数：3，7，15，31", "一个说真话", "旋转 180°"]) {
      if (!v1.includes(kw)) throw new Error(`V1 初一卷缺旧题标志：${kw}`);
    }
    const v2 = multi5QuestionsForVersion(MULTI5_STAGE_G7, MULTI5_BANK_V2).map((q) => q.text).join("\n");
    if (v2.includes("找规律填数：3，7，15，31")) throw new Error("现行 V2 初一卷混入 V1 旧题");
    if (v1 === v2) throw new Error("V1/V2 初一卷题面相同，版本化失效");
  });
  it("V1 归档卷可用且与现行 V2 题面不同（高一）", () => {
    const v1 = multi5QuestionsForVersion(MULTI5_STAGE_G10, MULTI5_BANK_V1).map((q) => q.text).join("\n");
    if (!v1.includes("找规律填数：2，3，7，16，32，57")) throw new Error("V1 高一卷缺旧题标志");
    const v2 = multi5QuestionsForVersion(MULTI5_STAGE_G10, MULTI5_BANK_V2).map((q) => q.text).join("\n");
    if (v2.includes("找规律填数：2，3，7，16，32，57")) throw new Error("现行 V2 高一卷混入 V1 旧题");
  });
  it("未带 bankVer 的历史「初一/高一」记录按 V1 旧卷还原（陈欣蕾回归）", () => {
    // answerBlocks 现状：raw.bankVer 为 undefined 时调 multi5QuestionsForVersion(stage, undefined) → 初一/高一落到 V1
    const g7 = multi5QuestionsForVersion(MULTI5_STAGE_G7, undefined).map((q) => q.text).join("\n");
    if (!g7.includes("找规律填数：3，7，15，31")) throw new Error("历史初一记录未按 V1 还原");
    const g10 = multi5QuestionsForVersion(MULTI5_STAGE_G10, null).map((q) => q.text).join("\n");
    if (!g10.includes("找规律填数：2，3，7，16，32，57")) throw new Error("历史高一记录未按 V1 还原");
    // 通用卷不受版本化影响
    const common = multi5QuestionsForVersion(MULTI5_COMMON_STAGE, MULTI5_BANK_V1).map((q) => q.text).join("\n");
    const commonNow = multi5QuestionsFor(MULTI5_COMMON_STAGE).map((q) => q.text).join("\n");
    if (common !== commonNow) throw new Error("通用卷不应受 bankVer 影响");
  });
  it("V1/V2 计分口径一致（满分 100、perDim 8 题）", () => {
    for (const stage of [MULTI5_STAGE_G7, MULTI5_STAGE_G10]) {
      for (const ver of [MULTI5_BANK_V1, MULTI5_BANK_V2]) {
        const qs = multi5QuestionsForVersion(stage, ver);
        const r = scoreMulti5For(stage, qs.map((q) => q.answer), undefined, ver);
        if (r.overall !== 100) throw new Error(`${stage} V${ver} 全对未满分`);
      }
    }
  });
  it("profileRouter 存档带 bankVer、answerBlocks 按版本取题", () => {
    const src = readFileSync("api/profileRouter.ts", "utf8");
    if (!/answers: \{ stage, bankVer: MULTI5_BANK_VER, picks: input\.answers, times: input\.times \}/.test(src))
      throw new Error("multi5 存档未写入 bankVer");
    const blk = readFileSync("src/components/reports/answerBlocks.ts", "utf8");
    if (!blk.includes("multi5QuestionsForVersion(stage ?? null, bankVer)")) throw new Error("答题明细未按存档版本取题");
    if (!/bankVer\?: number/.test(blk)) throw new Error("answerBlocks 未读取存档 bankVer");
  });
});

describe("v308 年级分流", () => {
  it("初中各年级→初一版，高中各年级→高一版，小学/未知→通用版", () => {
    const cases: [string | null | undefined, string][] = [
      ["初一", MULTI5_STAGE_G7],
      ["初二", MULTI5_STAGE_G7],
      ["初三", MULTI5_STAGE_G7],
      ["高一", MULTI5_STAGE_G10],
      ["高二", MULTI5_STAGE_G10],
      ["高三", MULTI5_STAGE_G10],
      ["五年级", MULTI5_COMMON_STAGE],
      ["六年级", MULTI5_COMMON_STAGE],
      ["", MULTI5_COMMON_STAGE],
      [null, MULTI5_COMMON_STAGE],
      [undefined, MULTI5_COMMON_STAGE],
    ];
    for (const [grade, want] of cases) {
      const got = multi5StageOfGrade(grade);
      if (got !== want) throw new Error(`multi5StageOfGrade(${JSON.stringify(grade)}) = ${got}，期望 ${want}`);
    }
  });
  it("新卷计分满分且带版本标记", () => {
    for (const stage of [MULTI5_STAGE_G7, MULTI5_STAGE_G10]) {
      const all = multi5QuestionsFor(stage).map((q) => q.answer);
      const r = scoreMulti5For(stage, all);
      if (r.overall !== 100 || r.carefulIndex !== 100) throw new Error(`${stage}版全对未满分`);
      if (r.stage !== stage) throw new Error(`${stage}版结果缺版本标记：${r.stage}`);
      if (r.perDim.some((d) => d.total !== 8 || d.correct !== 8)) throw new Error(`${stage}版 perDim 明细不对`);
    }
  });
  it("「这题我不会」计分口径不变（不计对不计错，该题剔除分母）", () => {
    const qs = multi5QuestionsFor(MULTI5_STAGE_G7);
    const answers = qs.map((q, i) => (i < 8 ? 4 : q.answer)); // 第一维全部「不会」
    const r = scoreMulti5For(MULTI5_STAGE_G7, answers);
    if (r.perDim[0].total !== 0 || r.perDim[0].dontKnow !== 8) throw new Error("初一版「不会」口径异常");
    if (r.overall !== 80) throw new Error(`其余四维全对应得 80，实际 ${r.overall}`);
  });
  it("历史通用卷计分不受新卷影响", () => {
    const all = multi5QuestionsFor(MULTI5_COMMON_STAGE).map((q) => q.answer);
    const r = scoreMulti5For(MULTI5_COMMON_STAGE, all);
    if (r.overall !== 100 || r.stage !== MULTI5_COMMON_STAGE) throw new Error("通用卷计分口径被新卷破坏");
  });
  it("profileRouter 下发与计分同口径", () => {
    const src = readFileSync("api/profileRouter.ts", "utf8");
    if (!/case "multi5": \{[\s\S]{0,300}stageLabel: `\$\{stage\}版`/.test(src))
      throw new Error("questions 未按分流 stage 标注版本");
    if (!/multi5StageOfGrade\(profile\?\.grade\)[\s\S]{0,200}multi5QuestionsFor\(stage\)/.test(src))
      throw new Error("questions 未用分流 stage 取题");
  });
  it("BUILD_TAG 为 v309-2026-12-27", () => {
    const src = readFileSync("api/router.ts", "utf8");
    if (!src.includes('const BUILD_TAG = "v309-2026-12-27"')) throw new Error("BUILD_TAG 未升到 v305");
  });
});

describe("v305 升学指导旧版头部真实测评日期", () => {
  it("GuidanceTab 头部不再使用查看日期，改用最近真实测评时间", () => {
    const src = readFileSync("src/components/reports/GuidanceTab.tsx", "utf8");
    if (/生成日期：\{todayStr\}/.test(src)) throw new Error("GuidanceTab 仍显示查看日期");
    if (!/测评日期：\{assessedDate/.test(src)) throw new Error("GuidanceTab 未改显真实测评日期");
    if (!/latestAssessmentDate\(data\?\.raw/.test(src)) throw new Error("GuidanceTab 未接入 latestAssessmentDate");
  });
});
