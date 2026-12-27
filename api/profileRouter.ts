import { scryptSync, timingSafeEqual, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { createRouter, adminQuery, authedQuery, publicQuery, tutorQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { persistAssessmentResult } from "./assessmentPersistence";
import { academicRecords, assessmentResults, organizations, studentProfile, users, inviteChannels, inviteRegistrations, type StudentProfile } from "@db/schema";
import { hashPassword, setSessionCookie } from "./auth-router";
import { signSessionToken } from "./kimi/session";
import { getTutorReportAccess, isMyStudent } from "./tutorAccess";
import { canAccessUser, isPlatformAdmin } from "./tenant";
import { getCampusReportKinds } from "./campusReports";
import { campusResultAllowed } from "@contracts/campusReports";
import {
  MBTI_QUESTIONS,
  DISC_QUESTIONS,
  E3V37_QUESTIONS,
  E3V37_STAGE_LABEL,
  E3V37_MOTIVATION_OPTIONS,
  E3V37_SCAN_SUBJECTS,
  E3V37_LOSS_REASONS,
  E3V37_SCORE_TRENDS,
  E3V37_LIFE_EVENTS,
  E3V37_OPEN_QUESTIONS,
  E3V37_RATING_COUNT,
  E3V37_LIFE_EVENT_COUNT,
  E3V37P_FAMILY_QUESTIONS,
  E3V37P_COND_OBSERVE,
  E3V37P_MIRROR_QUESTIONS,
  scoreMbti,
  scoreDisc,
  scoreDiscV2,
  DISC_V2_GROUPS,
  DISC_PARENT_V2_GROUPS,
  DISC_V2_GROUP_COUNT,
  scoreE3V37,
  scoreE3V37Parent,
  e3StageOf,
  type MbtiResult,
  type DiscResult,
  type E3V27Result,
  type E3V37Result,
  type E3V37Stage,
  type E3V37Question,
  type E3V37LifeEvent,
  type E3V37ParentResult,
} from "@contracts/assessments";
import { stageOfGrade } from "@contracts/constants";
import { MULTI_RATINGS, scoreMulti, type MultiResult } from "@contracts/multi";
import {
  FAMILY_STUDENT_CONDITION_REFS,
  FAMILY_STUDENT_PACKS,
  buildFamilyStudentProfile,
  e3ScoresOf,
  itemsOf as familyStudentItems,
  type FamilyItem,
  type FamilyConditionRef,
  type FamilyStudentAnswers,
  type FamilyStudentProfile,
} from "@contracts/familyStudent";
import {
  FAMILY_PARENT_PACKS,
  FAMILY_PARENT_SCENE_OPTIONS,
  buildFamilyParentProfile,
  parentItemsOf,
  type FamilyParentAnswers,
  type FamilyParentItem,
  type FamilyParentProfile,
} from "@contracts/familyParent";
import { buildFamilyProfile, type FamilyProfile } from "@contracts/familyProfile";
import {
  familyChildAlias,
  latestPerRespondent,
  normalizeFamilyCode,
} from "@contracts/familyCode";
import { decodeFamilyCode, encodeFamilyCode } from "./familyCode";
import { decodePassCode, encodePassCode } from "./passCode";
import {
  PASS_SESSION_MINUTES,
  isParentPass,
  passDefOf,
  passExpiresAt,
  passPath,
} from "@contracts/passCode";
import { env } from "./lib/env";
import { completedRecordsForStudent } from "@contracts/reportCompletion";
import { MULTI5_BANK_VER, MULTI5_QUESTIONS, multi5QuestionsFor, multi5StageOfGrade, scoreMulti5For, toMulti5Public, type Multi5PublicQuestion, type Multi5Result } from "@contracts/multi5";
import { ANCHOR_RATINGS, scoreAnchor, type AnchorResult } from "@contracts/careerAnchor";
import { HOLLAND_RATINGS, scoreHolland, type HollandResult } from "@contracts/holland";
import {
  MENTAL_V2_SECTIONS,
  MENTAL_V2_OPTIONS,
  MENTAL_V2_INTRO,
  MENTAL_V2_QUESTION_COUNT,
  scoreMental,
  type MentalResult,
  type MentalV2Result,
  MENTAL_SDQ_QUESTIONS,
  MENTAL_SDQ_INTRO,
  MENTAL_SDQ_OPTIONS,
  MENTAL_SDQ_QUESTION_COUNT,
  scoreMentalSdq,
  type MentalSdqResult,
  MENTAL_PA_SECTIONS,
  MENTAL_PA_QUESTION_COUNT,
  scoreMentalPa,
  type MentalPaResult,
  SCL90_QUESTIONS,
  MENTAL_SCL90_INTRO,
  SCL90_OPTIONS,
  MENTAL_SCL90_QUESTION_COUNT,
  scoreScl90,
  type Scl90Result,
} from "@contracts/mentalHealth";
import { ACADEMIC_SUBJECTS, type AcademicsData } from "@contracts/academics";
import type { E3V27ParentResult } from "@contracts/e3v27Parent";
import {
  SUBJECT_BANK,
  SUBJECT_ITEM_COUNT,
  mergeSubjectAnswers,
  scoreSubjectAssessment,
  type SubjectAssessmentResult,
} from "@contracts/subjectAssessment";
import {
  SUBJECT4D_BANK,
  SUBJECT4D_DIM_LABEL,
  SUBJECT4D_DIMS,
  SUBJECT4D_OPTIONS,
  SUBJECT4D_SUBJECTS,
  scoreSubject4d,
  type Subject4dResult,
} from "@contracts/subject4d";

const kindSchema = z.enum(["mbti", "disc", "e3", "e3parent", "multi", "multi5", "anchor", "holland", "mental", "mentalsdq", "mentalpa", "scl90", "discparent", "subject", "subject4d", "familystudent", "familyparent"]);

/**
 * 判定这份家庭卷属于完整版还是速测版。
 *
 * 不直接信客户端声明的 pack：完整版里少答几题时，按声明算会把没答的级判成「未测」，
 * 按实际算能判成速测版，报告还能出。以「哪一版每一题都有作答」为准，声明只作优先参考。
 */
function familyPackOf(
  items: Record<string, number>,
  packs: Record<"standard" | "lite", string[]>,
  declared?: "standard" | "lite",
  // v236 修复：场景题（FS14/HP01）的答案走 scene 字段、不在 items 里，
  // 不豁免的话 standard/lite 永远凑不齐，每份提交都会被误判「还有题没答完」
  sceneIds: readonly string[] = [],
): "standard" | "lite" | null {
  const complete = (p: "standard" | "lite") => packs[p].every((id) => items[id] != null || sceneIds.includes(id));
  if (declared && complete(declared)) return declared;
  if (complete("standard")) return "standard";
  if (complete("lite")) return "lite";
  return null;
}

/** 取孩子最近一次 E3 V3.7 的 70 题原始作答（家庭包复用条件域的六个分值用）。 */
async function latestE3Ratings(
  db: ReturnType<typeof getDb>,
  userId: number,
): Promise<number[] | null> {
  const [row] = await db
    .select({ answers: assessmentResults.answers })
    .from(assessmentResults)
    .where(and(eq(assessmentResults.userId, userId), eq(assessmentResults.kind, "e3")))
    .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id))
    .limit(1);
  const a = row?.answers as { ratings?: number[] } | null;
  return a && Array.isArray(a.ratings) && a.ratings.length === E3V37_RATING_COUNT ? a.ratings : null;
}


/* ------------------------- v238 家庭码（父母扫同一个码） ------------------------- */

/**
 * 按码找到孩子。无效码、已停用码一律返回 null——调用方不该区分「不存在」和「已停用」，
 * 否则拿一张旧码去试探就能问出「这个孩子存在过」。
 */
async function resolveFamilyCode(db: ReturnType<typeof getDb>, rawCode: string) {
  const code = normalizeFamilyCode(rawCode);
  const hit = decodeFamilyCode(code, env.appSecret);
  if (!hit) return null;
  const [student] = await db
    .select({ name: studentProfile.name, grade: studentProfile.grade, ver: studentProfile.familyCodeVer })
    .from(studentProfile)
    .where(eq(studentProfile.userId, hit.userId))
    .limit(1);
  /* 版本对不上 = 这张码已经被「换码」作废，按无效码处理 */
  if (!student || student.ver !== hit.ver) return null;
  return {
    studentUserId: hit.userId,
    name: student.name,
    grade: student.grade,
    code,
  };
}

/**
 * 某学生名下已收到几份家长卷。同一位家长重填只算一份（取最新那条），
 * 否则妈妈改一遍答案就会变成「已填 2 位家长」——报告里的对照也会拿错人。
 */
async function familyParentRespondents(db: ReturnType<typeof getDb>, studentUserId: number) {
  const rows = await db
    .select({ answers: assessmentResults.answers, createdAt: assessmentResults.createdAt })
    .from(assessmentResults)
    .where(
      and(eq(assessmentResults.userId, studentUserId), eq(assessmentResults.kind, "familyparent")),
    )
    .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id));
  const flat = rows.map((r) => {
    const a = r.answers as { respondent?: string; label?: string } | null;
    return {
      respondent: (a?.respondent ?? "other") as "dad" | "mom" | "other",
      label: a?.label ?? "家长",
      createdAt: r.createdAt,
    };
  });
  return latestPerRespondent(flat);
}

/** questions 接口返回：V3.7 学生卷题包。 */type E3V37QuestionSet = {
  kind: "e3";
  stage: E3V37Stage;
  stageLabel: string;
  /** 70 道评分题（1-5 分）。 */
  ratings: E3V37Question[];
  motivationOptions: typeof E3V37_MOTIVATION_OPTIONS;
  /** 学科快扫科目（按学段）。 */
  scanSubjects: string[];
  lossReasons: typeof E3V37_LOSS_REASONS;
  scoreTrends: typeof E3V37_SCORE_TRENDS;
  /** 8 道生活事件（0-3 分，按学段）。 */
  lifeEvents: E3V37LifeEvent[];
  openQuestions: typeof E3V37_OPEN_QUESTIONS;
};

/** questions 接口返回：V3.7 家长卷。 */
type E3V37ParentQuestionSet = {
  kind: "e3parent";
  studentDone: boolean;
  familyQuestions: typeof E3V37P_FAMILY_QUESTIONS;
  condObserve: typeof E3V37P_COND_OBSERVE;
  mirrorQuestions: typeof E3V37P_MIRROR_QUESTIONS;
};

/** questions 接口返回：DISC V2 强迫选择题包（24 组四词）。 */
type DiscParentQuestionSet = { kind: "discparent"; groups: typeof DISC_PARENT_V2_GROUPS };

/** DISC V2 作答：most/least 各 24 个词下标（0-3），且同组最像≠最不像。 */
const discV2AnswersSchema = z
  .object({
    most: z.array(z.number().int().min(0).max(3)).length(DISC_V2_GROUP_COUNT),
    least: z.array(z.number().int().min(0).max(3)).length(DISC_V2_GROUP_COUNT),
  })
  .refine((a) => a.most.every((m, i) => m !== a.least[i]), { message: "同一组里最像与最不像不能是同一个词" });

/** questions 接口返回：心理健康 V2（PHQ-9 + GAD-7，两段结构 + 引导语 + 四级选项）。 */
type MentalQuestionSet = {
  kind: "mental";
  intro: string;
  options: typeof MENTAL_V2_OPTIONS;
  sections: typeof MENTAL_V2_SECTIONS;
};

/** questions 接口返回：学生版 B（PHQ-A + GAD-7 学生化，结构同 V2）。 */
type MentalPaQuestionSet = {
  kind: "mentalpa";
  intro: string;
  options: typeof MENTAL_V2_OPTIONS;
  sections: typeof MENTAL_PA_SECTIONS;
};

/** questions 接口返回：学生版 A（SDQ 学生自评，25+1 题平铺 + 三级选项）。 */
type MentalSdqQuestionSet = {
  kind: "mentalsdq";
  intro: string;
  options: typeof MENTAL_SDQ_OPTIONS;
  questions: typeof MENTAL_SDQ_QUESTIONS;
};

/** questions 接口返回：深度评估 SCL-90（90 题平铺 + 五级选项）。 */
type Scl90QuestionSet = {
  kind: "scl90";
  intro: string;
  options: typeof SCL90_OPTIONS;
  questions: typeof SCL90_QUESTIONS;
};

type AssessmentQuestions =
  | { kind: "mbti"; questions: typeof MBTI_QUESTIONS }
  | { kind: "disc"; groups: typeof DISC_V2_GROUPS }
  | E3V37QuestionSet
  | E3V37ParentQuestionSet
  | DiscParentQuestionSet
  | { kind: "multi"; ratings: typeof MULTI_RATINGS }
  | { kind: "multi5"; stage?: string; stageLabel?: string; questions: Multi5PublicQuestion[] }
  | { kind: "anchor"; ratings: typeof ANCHOR_RATINGS }
  | { kind: "holland"; ratings: typeof HOLLAND_RATINGS }
  | { kind: "subject"; bank: typeof SUBJECT_BANK }
  | { kind: "subject4d"; subjects: typeof SUBJECT4D_SUBJECTS; dims: typeof SUBJECT4D_DIMS; dimLabel: typeof SUBJECT4D_DIM_LABEL; options: typeof SUBJECT4D_OPTIONS; bank: typeof SUBJECT4D_BANK }
  | MentalQuestionSet
  | MentalPaQuestionSet
  | MentalSdqQuestionSet
  | Scl90QuestionSet
  | { kind: "familystudent"; pack: "standard" | "lite"; items: FamilyItem[]; conditionRefs: FamilyConditionRef[] }
  | { kind: "familyparent"; pack: "standard" | "lite"; items: FamilyParentItem[]; sceneOptions: typeof FAMILY_PARENT_SCENE_OPTIONS };

/** submit 接口返回。 */
type AssessmentSubmitOutcome =
  | { kind: "mbti"; result: MbtiResult }
  | { kind: "disc"; result: DiscResult }
  | { kind: "e3"; result: E3V37Result }
  | { kind: "e3parent"; result: E3V37ParentResult }
  | { kind: "discparent"; result: DiscResult }
  | { kind: "multi"; result: MultiResult }
  | { kind: "multi5"; result: Multi5Result }
  | { kind: "anchor"; result: AnchorResult }
  | { kind: "holland"; result: HollandResult }
  | { kind: "subject"; result: SubjectAssessmentResult }
  | { kind: "subject4d"; result: Subject4dResult }
  | { kind: "mental"; result: MentalV2Result }
  | { kind: "mentalsdq"; result: MentalSdqResult }
  | { kind: "mentalpa"; result: MentalPaResult }
  | { kind: "scl90"; result: Scl90Result }
  | { kind: "familystudent"; result: FamilyStudentProfile }
  | { kind: "familyparent"; result: FamilyParentProfile };

/** 当前用户的档案；没有则返回 null（前端跳 /welcome）。 */
async function getProfile(userId: number): Promise<StudentProfile | null> {
  const db = getDb();
  const rows = await db.select().from(studentProfile).where(eq(studentProfile.userId, userId)).limit(1);
  return rows[0] ?? null;
}

export const profileRouter = createRouter({
  /** 学生档案（当前用户；无则 null）。 */
  get: authedQuery.query(async ({ ctx }) => {
    return getProfile(ctx.user.id);
  }),

  /** 创建或更新档案基本信息。 */
  setup: authedQuery
    .input(
      z.object({
        name: z.string().min(1).max(64),
        grade: z.string().min(1).max(32),
        school: z.string().max(128).optional(),
        targetSchool: z.string().max(128).optional(),
        dailyMinutes: z.number().int().min(10).max(240),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.user.id;
      const db = getDb();
      const existing = await getProfile(userId);
      const values = {
        name: input.name,
        grade: input.grade,
        school: input.school ?? null,
        targetSchool: input.targetSchool ?? null,
        dailyMinutes: input.dailyMinutes,
      };
      if (existing) {
        await db.update(studentProfile).set(values).where(eq(studentProfile.id, existing.id));
      } else {
        await db.insert(studentProfile).values({ userId, ...values });
      }
      // v271：档案姓名与账号姓名同源。不同步时，头像、伴学名单、测评活动里的学员快照
      // 会一直停留在注册占位名（如「同学0123」），伴学师端看到的也是占位名。
      if (ctx.user.name !== input.name) {
        await db.update(users).set({ name: input.name }).where(eq(users.id, userId));
      }
      return { ok: true as const };
    }),

  /** V53：本人修改登录密码（需验证原密码；重置后的默认密码 123456 登录后应先改掉）。 */
  changePassword: authedQuery
    .input(z.object({ oldPassword: z.string().min(1).max(64), newPassword: z.string().min(6).max(64) }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const me = (await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1))[0];
      if (!me?.passwordHash) throw new Error("当前账号不支持密码登录");
      const [v, salt, hash] = me.passwordHash.split("$");
      const calc = scryptSync(input.oldPassword, salt ?? "", 32);
      const expect = Buffer.from(hash ?? "", "hex");
      const ok = v === "s1" && salt && hash && calc.length === expect.length && timingSafeEqual(calc, expect);
      if (!ok) throw new Error("原密码不对，再想想或联系伴学师重置");
      await db.update(users).set({ passwordHash: hashPassword(input.newPassword) }).where(eq(users.id, ctx.user.id));
      return { ok: true as const };
    }),

  /** V55：家长/学员一键「请伴学师推送报告」——记录请求时间，伴学师在学员卡上看到提醒。 */
  requestReportPush: authedQuery.mutation(async ({ ctx }) => {
    const db = getDb();
    const userId = ctx.user.id;
    const existing = await getProfile(userId);
    const now = new Date();
    if (existing) {
      await db.update(studentProfile).set({ reportPushRequestedAt: now }).where(eq(studentProfile.id, existing.id));
    } else {
      await db.insert(studentProfile).values({ userId, reportPushRequestedAt: now });
    }
    return { ok: true as const };
  }),

  /** 只更新每日可用学习时长。 */
  updateMinutes: authedQuery
    .input(z.object({ dailyMinutes: z.number().int().min(10).max(240) }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.user.id;
      const db = getDb();
      const existing = await getProfile(userId);
      if (existing) {
        await db
          .update(studentProfile)
          .set({ dailyMinutes: input.dailyMinutes })
          .where(eq(studentProfile.id, existing.id));
      } else {
        await db.insert(studentProfile).values({ userId, dailyMinutes: input.dailyMinutes });
      }
      return { ok: true as const };
    }),

  /** 保存学科自评与中考目标（各科现状 + 最近大考分 + 目标分）。 */
  saveAcademics: authedQuery
    .input(
      z.object({
        examName: z.string().max(64).default(""),
        subjects: z
          .array(
            z.object({
              name: z.enum(ACADEMIC_SUBJECTS),
              selfLevel: z.number().int().min(1).max(5).nullable(),
              fullScore: z.number().min(1).max(1500).nullable(),
              lastScore: z.number().min(0).max(1500).nullable(),
              targetScore: z.number().min(0).max(1500).nullable(),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.user.id;
      const db = getDb();
      const data: AcademicsData = { ...input, updatedAt: Date.now() };
      const existing = await getProfile(userId);
      const value = data as unknown as Record<string, unknown>;
      if (existing) {
        await db.update(studentProfile).set({ academics: value }).where(eq(studentProfile.id, existing.id));
      } else {
        await db.insert(studentProfile).values({ userId, academics: value });
      }
      /* V72：成绩多次记录——只要这次保存里有任何一科填了「最近分」，就追加一条历史（曲线图数据源）。
         只改目标分/自评、没填分数的不产生记录，避免把编辑误当一次新考试。 */
      const hasAnyScore = input.subjects.some((s) => s.lastScore != null);
      if (hasAnyScore) {
        await db.insert(academicRecords).values({
          userId,
          examName: input.examName ?? "",
          subjects: input.subjects as unknown as Record<string, unknown>[],
        });
      }
      return { ok: true as const };
    }),

  /** V72：成绩历史（新→旧），成绩变化曲线数据源。 */
  academicRecords: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const rows = await db
      .select()
      .from(academicRecords)
      .where(eq(academicRecords.userId, ctx.user.id))
      .orderBy(desc(academicRecords.id))
      .limit(50);
    return rows.map((r) => ({
      id: r.id,
      examName: r.examName,
      subjects: (r.subjects ?? []) as {
        name: string;
        selfLevel: number | null;
        fullScore: number | null;
        lastScore: number | null;
        targetScore: number | null;
      }[],
      createdAt: r.createdAt,
    }));
  }),
});

/**
 * 题库装配。学生端 questions 与扫码页 passPaper 共用这一套——
 * 两处各写一份的话，扫码来的孩子和登录进来的孩子在同一个「家庭卷」上会看到不同题目，
 * 而这种错在测试里看不出来，只会被现场的那位家长撞见。
 */
async function paperFor(
  userId: number,
  kind: (typeof kindSchema)["_output"],
  pack?: "standard" | "lite",
): Promise<AssessmentQuestions> {
  switch (kind) {
    case "mbti":
      return { kind: "mbti", questions: MBTI_QUESTIONS };
    case "disc":
      // V2 强迫选择：24 组四词（最像/最不像）
      return { kind: "disc", groups: DISC_V2_GROUPS };
    case "discparent":
      // 家长版 V2：家庭/亲子场景词组（维度映射与学生版逐组一致，计分复用 scoreDiscV2）
      return { kind: "discparent", groups: DISC_PARENT_V2_GROUPS };
    case "familystudent": {
      // v235：学生侧家庭补充包（独立于 e3，14 道新题 + 6 条条件引用）
      // v236：支持 pack=standard|lite（速测版 9 题），默认完整版
      const chosen = pack ?? "standard";
      return {
        kind: "familystudent",
        pack: chosen,
        items: familyStudentItems(chosen),
        conditionRefs: FAMILY_STUDENT_CONDITION_REFS,
      };
    }
    case "familyparent": {
      // v235：家长侧家庭卷（29 题：台阶/管教/情感对照/投入/自身/场景）
      const chosen = pack ?? "standard";
      return {
        kind: "familyparent",
        pack: chosen,
        items: parentItemsOf(chosen),
        sceneOptions: FAMILY_PARENT_SCENE_OPTIONS,
      };
    }
    case "e3": {
      // V3.7：按学生学段下发对应版本（小学/初中/高中），默认初中版
      const profile = await getProfile(userId);
      const stage: E3V37Stage = e3StageOf(stageOfGrade(profile?.grade ?? ""));
      return {
        kind: "e3",
        stage,
        stageLabel: E3V37_STAGE_LABEL[stage],
        ratings: E3V37_QUESTIONS[stage],
        motivationOptions: E3V37_MOTIVATION_OPTIONS,
        scanSubjects: E3V37_SCAN_SUBJECTS[stage],
        lossReasons: E3V37_LOSS_REASONS,
        scoreTrends: E3V37_SCORE_TRENDS,
        lifeEvents: E3V37_LIFE_EVENTS[stage],
        openQuestions: E3V37_OPEN_QUESTIONS,
      };
    }
    case "multi":
      return { kind: "multi", ratings: MULTI_RATINGS };
    case "multi5": {
      // v233：客观题剔除答案并附加「这题我不会」选项；v305：按学生档案年级分流——
      // 初中→初一版、高中→高一版（学科化命题、匹配认知水平），小学/未知年级继续通用卷。
      const profile = await getProfile(userId);
      const stage = multi5StageOfGrade(profile?.grade);
      return {
        kind: "multi5",
        stage,
        stageLabel: `${stage}版`,
        questions: multi5QuestionsFor(stage).map(toMulti5Public),
      };
    }
    case "anchor":
      return { kind: "anchor", ratings: ANCHOR_RATINGS };
    case "holland":
      return { kind: "holland", ratings: HOLLAND_RATINGS };
    case "subject":
      // 学科能力测评：9 科自评题库（学生端自选科目作答）
      return { kind: "subject", bank: SUBJECT_BANK };
    case "subject4d":
      // V175 学科四维测评：9 科 × 4 维 × 3 题李克特量表（智慧生涯报告数据源）
      return {
        kind: "subject4d",
        subjects: SUBJECT4D_SUBJECTS,
        dims: SUBJECT4D_DIMS,
        dimLabel: SUBJECT4D_DIM_LABEL,
        options: SUBJECT4D_OPTIONS,
        bank: SUBJECT4D_BANK,
      };
    case "mental":
      // 通用版：PHQ-9 + GAD-7 两段式量表（国际通用筛查工具）
      return { kind: "mental", intro: MENTAL_V2_INTRO, options: MENTAL_V2_OPTIONS, sections: MENTAL_V2_SECTIONS };
    case "mentalpa":
      // 学生版 B：PHQ-A + GAD-7 学生化措辞（结构同通用版）
      return { kind: "mentalpa", intro: MENTAL_V2_INTRO, options: MENTAL_V2_OPTIONS, sections: MENTAL_PA_SECTIONS };
    case "mentalsdq":
      // 学生版 A：SDQ 学生自评（25 题 + 1 条安全预警题，平铺）
      return { kind: "mentalsdq", intro: MENTAL_SDQ_INTRO, options: MENTAL_SDQ_OPTIONS, questions: MENTAL_SDQ_QUESTIONS };
    case "scl90":
      // 深度评估：SCL-90 症状自评（90 题，5 级评分）
      return { kind: "scl90", intro: MENTAL_SCL90_INTRO, options: SCL90_OPTIONS, questions: SCL90_QUESTIONS };
    case "e3parent": {
      // V3.7 家长卷：三版一致；studentDone 标记孩子是否已完成 e3 诊断（决定能否生成认知对照）
      const db = getDb();
      const e3row = await db
        .select({ answers: assessmentResults.answers })
        .from(assessmentResults)
        .where(eq(assessmentResults.userId, userId))
        .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id));
      const studentDone = e3row.some((r) => {
        const a = r.answers as { stage?: string } | null;
        return !!a && typeof a === "object" && typeof a.stage === "string";
      });
      return {
        kind: "e3parent",
        studentDone,
        familyQuestions: E3V37P_FAMILY_QUESTIONS,
        condObserve: E3V37P_COND_OBSERVE,
        mirrorQuestions: E3V37P_MIRROR_QUESTIONS,
      };
    }
  }
}

/**
 * 计分 → 写 assessmentResults → 同步档案；三项都齐则 onboarded。
 *
 * 学生端 submit 与扫码页 submitByPass 共用这一份：扫码交上来的答卷和登录交上来的
 * 必须在库里长得一模一样，否则「扫码那份」会在报告里缺字段，而报告往往是最后才被打开的东西，
 * 到那时已经没人记得它是扫码来的。
 */
async function applySubmission(
  userId: number,
  input: AssessmentSubmitInput,
  opts?: { via?: "pass" },
): Promise<AssessmentSubmitOutcome> {
  const db = getDb();

  /* 同一个提交键的重试必须直接返回原结果：不得再次计分、覆盖档案或触发学年频次拦截。 */
  if (input.submissionKey) {
    const [previous] = await db.select().from(assessmentResults).where(eq(assessmentResults.submissionKey, input.submissionKey)).limit(1);
    if (previous) {
      if (previous.userId !== userId || previous.kind !== input.kind) {
        throw new TRPCError({ code: "CONFLICT", message: "提交标识与答卷不一致，请刷新后重试" });
      }
      return { kind: previous.kind, result: previous.result } as AssessmentSubmitOutcome;
    }
  }

  /* v220 学校版心理测评合规：校园生每学年（9月1日起算）每套心理量表仅测一次，
   * 防止重复筛查刷数据；复测需求由老师线下评估后处理。 */
  if (input.kind === "mental" || input.kind === "mentalsdq" || input.kind === "mentalpa" || input.kind === "scl90") {
    const [reg] = await db
      .select({ channelId: inviteRegistrations.channelId })
      .from(inviteRegistrations)
      .where(eq(inviteRegistrations.userId, userId))
      .orderBy(desc(inviteRegistrations.id))
      .limit(1);
    if (reg) {
      const [ch] = await db
        .select({ campus: inviteChannels.campus })
        .from(inviteChannels)
        .where(eq(inviteChannels.id, reg.channelId))
        .limit(1);
      if (ch?.campus) {
        const now = new Date();
        const y = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        const yearStart = new Date(y, 8, 1); // 本学年 9月1日
        const prev = await db
          .select({ id: assessmentResults.id })
          .from(assessmentResults)
          .where(
            and(
              eq(assessmentResults.userId, userId),
              eq(assessmentResults.kind, input.kind),
              gte(assessmentResults.createdAt, yearStart),
            ),
          )
          .limit(1);
        if (prev.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "本学年已完成该心理筛查（每学年一次）。如确需复测，请联系老师评估后处理。",
          });
        }
      }
    }
  }

  let outcome: AssessmentSubmitOutcome;
  let mergedSubjectAnswers: Record<string, number[]> | undefined; /* v81 学科累计作答（存库用） */
  if (input.kind === "e3parent") {
    // 取孩子最近一次 e3 原始作答，计算家长认知对照；仅 V3.7（70 题）作答参与对照，否则传 null
    const [e3row] = await db
      .select({ answers: assessmentResults.answers })
      .from(assessmentResults)
      .where(and(eq(assessmentResults.userId, userId), eq(assessmentResults.kind, "e3")))
      .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id))
      .limit(1);
    const ea = e3row?.answers as { stage?: E3V37Stage; ratings?: number[] } | null;
    const ratings = ea && Array.isArray(ea.ratings) && ea.ratings.length === E3V37_RATING_COUNT ? ea.ratings : null;
    const stage = ratings && ea && typeof ea === "object" && (ea.stage === "primary" || ea.stage === "junior" || ea.stage === "senior") ? ea.stage : null;
    const result: E3V37ParentResult = scoreE3V37Parent(input.answers, stage, ratings);
    outcome = { kind: "e3parent", result };
  } else if (input.kind === "discparent") {
    // 家长版 DISC：V2 用词组维度映射计分；旧版数组作答兼容；存整条 {label, answers}，不同步 profile.disc
    const a = input.answers.answers;
    const result: DiscResult = Array.isArray(a) ? scoreDisc(a) : scoreDiscV2(a, DISC_PARENT_V2_GROUPS);
    outcome = { kind: "discparent", result };
  } else if (input.kind === "mbti") {
    const result: MbtiResult = scoreMbti(input.answers);
    outcome = { kind: "mbti", result };
  } else if (input.kind === "disc") {
    const result: DiscResult = Array.isArray(input.answers) ? scoreDisc(input.answers) : scoreDiscV2(input.answers);
    outcome = { kind: "disc", result };
  } else if (input.kind === "multi") {
    const result: MultiResult = scoreMulti(input.answers);
    outcome = { kind: "multi", result };
  } else if (input.kind === "multi5") {
    // v233/v305：按学生档案年级分流取卷（初中→初一版、高中→高一版、其余通用版），
    // 同一映射在 questions 下发与 submit 计分两处保持一致，保证题与评分同源；
    // 原始作答包一层版本存储（e3 的 { stage, ratings } 同款做法），供答题明细/打印还原对应题库
    // v234：逐题作答秒数一并存入并参与计分（答对题按时间系数加权，无计时按系数 1）
    // v308：存档加 bankVer 版本号，报告按版本还原题面（历史未带版本的「初一/高一」按 V1 旧卷还原）
    const [multi5Profile] = await db.select({ grade: studentProfile.grade }).from(studentProfile).where(eq(studentProfile.userId, userId)).limit(1);
    const stage = multi5StageOfGrade(multi5Profile?.grade);
    const result: Multi5Result = scoreMulti5For(stage, input.answers, input.times);
    outcome = { kind: "multi5", result };
    input = { ...input, answers: { stage, bankVer: MULTI5_BANK_VER, picks: input.answers, times: input.times } as unknown as number[] };
  } else if (input.kind === "anchor") {
    const result: AnchorResult = scoreAnchor(input.answers);
    outcome = { kind: "anchor", result };
  } else if (input.kind === "holland") {
    const result: HollandResult = scoreHolland(input.answers);
    outcome = { kind: "holland", result };
  } else if (input.kind === "mental") {
    // 通用版：PHQ-9 + GAD-7 计分（0-3 × 16 题）
    const result: MentalV2Result = scoreMental(input.answers);
    outcome = { kind: "mental", result };
  } else if (input.kind === "mentalpa") {
    // 学生版 B：PHQ-A + GAD-7 学生化（算法同通用版）
    const result: MentalPaResult = scoreMentalPa(input.answers);
    outcome = { kind: "mentalpa", result };
  } else if (input.kind === "mentalsdq") {
    // 学生版 A：SDQ 学生自评（0-2 × 26 题，末题为安全预警不计分）
    const result: MentalSdqResult = scoreMentalSdq(input.answers);
    outcome = { kind: "mentalsdq", result };
  } else if (input.kind === "scl90") {
    // 深度评估 SCL-90：90 题 1-5 级评分，10 因子 + 中国常模筛选口径
    const result: Scl90Result = scoreScl90(input.answers);
    outcome = { kind: "scl90", result };
  } else if (input.kind === "subject") {
    // 学科能力测评：9 科听懂/记住/运用(+特定)环节自评
    // v81 累计口径：与上一次学科作答合并（新测的同科目覆盖、未测的保留），
    // 避免「再测一科就把之前测过的覆盖没了」——支持分次测完 9 科
    const [prevRow] = await db
      .select({ answers: assessmentResults.answers })
      .from(assessmentResults)
      .where(and(eq(assessmentResults.userId, userId), eq(assessmentResults.kind, "subject")))
      .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id))
      .limit(1);
    const prev = (prevRow?.answers ?? null) as Record<string, number[]> | null;
    const merged = mergeSubjectAnswers(prev, input.answers);
    mergedSubjectAnswers = merged;
    const result: SubjectAssessmentResult = scoreSubjectAssessment(merged);
    outcome = { kind: "subject", result };
  } else if (input.kind === "subject4d") {
    // V175 学科四维测评：四维计分 + 学科潜力指数
    const result: Subject4dResult = scoreSubject4d(input.answers);
    outcome = { kind: "subject4d", result };
  } else if (input.kind === "familystudent") {
    // v236：学生侧家庭补充包计分
    // 条件域优先复用孩子最近一次 E3 的 6 个分值——做过诊断的孩子不重答这 6 题
    const a = input.answers;
    const pack = familyPackOf(a.items, FAMILY_STUDENT_PACKS, a.pack, ["FS14"]);
    if (!pack) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "还有题没答完，翻回去补齐再提交。" });
    }
    const ratings = await latestE3Ratings(db, userId);
    const e3Scores = e3ScoresOf(ratings);
    const payload: FamilyStudentAnswers = {
      items: a.items,
      scene: (a.scene ?? null) as FamilyStudentAnswers["scene"],
      condition: a.condition,
      e3Scores: Object.keys(e3Scores).length ? e3Scores : undefined,
    };
    const result = buildFamilyStudentProfile(payload);
    outcome = { kind: "familystudent", result };
    // 存库：pack 与原始分一并留下，答题明细/复算都要用
    input = { ...input, answers: { ...a, pack } as unknown as typeof input.answers };
  } else if (input.kind === "familyparent") {
    // v236：家长侧家庭卷计分（同 discparent，多位家长各存一条）
    const a = input.answers;
    const pack = familyPackOf(a.items, FAMILY_PARENT_PACKS, a.pack, ["HP01"]);
    if (!pack) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "还有题没答完，翻回去补齐再提交。" });
    }
    const payload: FamilyParentAnswers = {
      items: a.items,
      scene: a.scene ?? null,
      respondent: a.respondent,
    };
    const result = buildFamilyParentProfile(payload);
    outcome = { kind: "familyparent", result };
    input = { ...input, answers: { ...a, pack } as unknown as typeof input.answers };
  } else {
    const result: E3V37Result = scoreE3V37(input.answers);
    outcome = { kind: "e3", result };
  }

  // 存结果 + 原始作答（伴学师可查看答题明细）；学科测评存累计合并后的作答
  const rawAnswers = (outcome.kind === "subject" ? mergedSubjectAnswers : input.answers) as unknown;
  const saved = await persistAssessmentResult(db, {
    userId,
    outcome: { kind: outcome.kind, result: outcome.result as unknown as Record<string, unknown> },
    /* via=pass：扫码交来的答卷要能一眼认出来——计算机构建报告时不必区分，
       但排查「这份是谁填的」时，唯一能问的就是这一笔标记 */
    answers: opts?.via ? { ...(rawAnswers as object), via: opts.via } : rawAnswers,
    actorUserId: userId,
    submissionKey: input.submissionKey,
    assignmentId: input.assignmentId,
  });
  if (saved.assignmentId != null) {
    /* 同一次提交的后续档案同步失败时，重试仍返回原结果，不重复扣积分。 */
    outcome = { kind: saved.kind, result: saved.result } as AssessmentSubmitOutcome;
  }

  // 同步到档案对应字段；没有档案则先建一条默认档案
  let profile = await getProfile(userId);
  if (!profile) {
    const [{ id }] = await db.insert(studentProfile).values({ userId }).$returningId();
    profile = (await db.query.studentProfile.findFirst({ where: eq(studentProfile.id, id) })) ?? null;
  }
  if (profile) {
    if (outcome.kind === "mbti") {
      await db.update(studentProfile).set({ mbti: outcome.result.type }).where(eq(studentProfile.id, profile.id));
    } else if (outcome.kind === "disc") {
      await db.update(studentProfile).set({ disc: outcome.result.primary }).where(eq(studentProfile.id, profile.id));
    } else if (
      outcome.kind === "multi" ||
      outcome.kind === "multi5" ||
      outcome.kind === "anchor" ||
      outcome.kind === "holland" ||
      outcome.kind === "mental" ||
      outcome.kind === "mentalsdq" ||
      outcome.kind === "mentalpa" ||
      outcome.kind === "scl90" ||
      outcome.kind === "discparent" ||
      outcome.kind === "subject" ||
      outcome.kind === "subject4d" ||
      outcome.kind === "familystudent" ||
      outcome.kind === "familyparent"
    ) {
      // 多元智能（自评版 / 五项客观题）与职业锚、霍兰德、心理健康（四套）、家长版 DISC、
      // 家庭关系测评（学生卷 / 家长卷）均为选做，不同步档案字段、不影响 onboarding
    } else {
      await db
        .update(studentProfile)
        .set({ diagnosis: outcome.result as unknown as Record<string, unknown> })
        .where(eq(studentProfile.id, profile.id));
    }
    // 三项测评都有记录 → 完成 onboarding
    const done = await db
      .select({ kind: assessmentResults.kind })
      .from(assessmentResults)
      .where(eq(assessmentResults.userId, userId));
    const kinds = new Set(done.map((r) => r.kind));
    if (kinds.has("mbti") && kinds.has("disc") && kinds.has("e3")) {
      await db.update(studentProfile).set({ onboarded: true }).where(eq(studentProfile.id, profile.id));
    }
  }
  return outcome;
  return outcome;
}

const submitInputSchema = z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("mbti"),
          answers: z.array(z.union([z.literal(0), z.literal(1)])).length(MBTI_QUESTIONS.length),
        }),
        z.object({
          kind: z.literal("disc"),
          // V2 强迫选择作答；兼容旧版二选一（升级期间在途会话）
          answers: z.union([z.array(z.union([z.literal(0), z.literal(1)])).length(DISC_QUESTIONS.length), discV2AnswersSchema]),
        }),
        z.object({
          kind: z.literal("e3"),
          answers: z.object({
            stage: z.enum(["primary", "junior", "senior"]),
            ratings: z.array(z.number().int().min(1).max(5)).length(E3V37_RATING_COUNT),
            motivation: z.enum(["A", "B", "C", "D", "E"]),
            subjects: z.array(z.object({
              name: z.string().max(32),
              liking: z.number().int().min(0).max(5),
              mastery: z.number().int().min(0).max(5),
              exam: z.number().int().min(0).max(5),
              lastScore: z.number().min(0).max(750).nullable().optional(),
              fullScore: z.number().min(1).max(750).nullable().optional(),
              rank: z.string().max(40).optional(),
              weakest: z.string().max(200),
            })).max(10),
            lossReasons: z.array(z.string().max(32)).max(8),
            scoreTrend: z.enum(["持续上升", "基本稳定", "波动较大", "持续下滑", ""]),
            lifeEvents: z.array(z.number().int().min(0).max(3)).length(E3V37_LIFE_EVENT_COUNT),
            openAnswers: z.array(z.string().max(2000)).length(E3V37_OPEN_QUESTIONS.length),
          }),
        }),
        z.object({
          kind: z.literal("e3parent"),
          answers: z.object({
            family: z.record(z.string(), z.number().int().min(0).max(8)),
            distractions: z.array(z.number().int().min(0).max(8)).max(8),
            familyChangeNote: z.string().max(200),
            wish: z.string().max(1000),
            condObserve: z.record(z.string(), z.number().int().min(0).max(3)),
            mirror: z.array(z.number().int().min(0).max(5)).length(E3V37P_MIRROR_QUESTIONS.length),
          }),
        }),
        z.object({
          kind: z.literal("discparent"),
          answers: z.object({
            /** 填写人与孩子的关系标签（如「父亲」「母亲」）。 */
            label: z.string().min(1).max(12),
            answers: z.union([z.array(z.union([z.literal(0), z.literal(1)])).length(DISC_QUESTIONS.length), discV2AnswersSchema]),
          }),
        }),
        z.object({
          kind: z.literal("multi"),
          answers: z.array(z.number().int().min(1).max(5)).length(MULTI_RATINGS.length),
        }),
        z.object({
          kind: z.literal("multi5"),
          // v233：第 5 个选项「这题我不会」= 下标 4
          answers: z.array(z.number().int().min(0).max(4)).length(MULTI5_QUESTIONS.length),
          // v234：逐题作答用时（秒），用于时间系数加权；旧客户端不传则不扣时间分
          times: z.array(z.number().min(0).max(3600)).length(MULTI5_QUESTIONS.length).optional(),
        }),
        z.object({
          kind: z.literal("anchor"),
          answers: z.array(z.number().int().min(1).max(5)).length(ANCHOR_RATINGS.length),
        }),
        z.object({
          kind: z.literal("holland"),
          answers: z.array(z.number().int().min(1).max(5)).length(HOLLAND_RATINGS.length),
        }),
        z.object({
          kind: z.literal("mental"),
          // 通用版：16 题（PHQ-9 九题 + GAD-7 七题），每题 0-3 整数
          answers: z.array(z.number().int().min(0).max(3)).length(MENTAL_V2_QUESTION_COUNT),
        }),
        z.object({
          kind: z.literal("mentalpa"),
          // 学生版 B：16 题（PHQ-A 九题 + GAD-7 学生化七题），每题 0-3 整数
          answers: z.array(z.number().int().min(0).max(3)).length(MENTAL_PA_QUESTION_COUNT),
        }),
        z.object({
          kind: z.literal("mentalsdq"),
          // 学生版 A：SDQ 25 题 + 1 条安全预警题，每题 0-2 整数
          answers: z.array(z.number().int().min(0).max(2)).length(MENTAL_SDQ_QUESTION_COUNT),
        }),
        z.object({
          kind: z.literal("scl90"),
          // 深度评估 SCL-90：90 题，每题 1-5 整数（1 没有 … 5 严重）
          answers: z.array(z.number().int().min(1).max(5)).length(MENTAL_SCL90_QUESTION_COUNT),
        }),
        z.object({
          kind: z.literal("subject"),
          // 学科能力测评：key=科目名，value=该科每题 1-5 分（长度须与题库一致，至少 1 科）
          answers: z
            .record(z.string(), z.array(z.number().int().min(1).max(5)))
            .refine((r) => Object.keys(r).length >= 1, { message: "至少完成 1 个学科" })
            .refine((r) => Object.entries(r).every(([name, vals]) => {
              const n = (SUBJECT_ITEM_COUNT as Record<string, number>)[name];
              return n != null && vals.length === n;
            }), { message: "学科或答案数量与题库不符" }),
        }),
        z.object({
          kind: z.literal("subject4d"),
          // V175 学科四维测评：key=科目名，value=12 个选项索引（0-4，与题库顺序一致），须 9 科全答
          answers: z
            .record(z.string(), z.array(z.number().int().min(0).max(4)))
            .refine((r) => Object.keys(r).length === 9, { message: "需完成全部 9 个学科" })
            .refine((r) => Object.entries(r).every(([name, vals]) => {
              const n = (SUBJECT4D_BANK as Record<string, unknown[]>)[name];
              return n != null && vals.length === n.length;
            }), { message: "学科或答案数量与题库不符" }),
        }),
        z.object({
          kind: z.literal("familystudent"),
          // v235 学生侧家庭补充包：items 为 FS01—FS14 的作答（五点 1—5；FS09 为 0—10 打分）
          // condition 是包内自带的六道条件题（答过 E3 的孩子不答这六题，改由后端按 srcNo 复用）
          answers: z.object({
            pack: z.enum(["standard", "lite"]).optional(),
            items: z.record(z.string(), z.number().int().min(0).max(10)),
            scene: z.string().max(16).nullable().optional(),
            condition: z.record(z.string(), z.number().int().min(1).max(5)).optional(),
          }),
        }),
        z.object({
          kind: z.literal("familyparent"),
          // v235 家长侧家庭卷：家长家庭卷多人可填，每次都存一条（同 discparent 的做法）
          answers: z.object({
            pack: z.enum(["standard", "lite"]).optional(),
            respondent: z.enum(["dad", "mom", "other"]),
            label: z.string().max(12).optional(),
            items: z.record(z.string(), z.number().int().min(0).max(5)),
            scene: z.string().max(16).nullable().optional(),
            /** 开放题（P08 家庭变化、P09 最想先解决的一件事）的一句话补充：不参与计分，随答卷留存 */
            notes: z.record(z.string(), z.string().max(300)).optional(),
          }),
        }),
      ]).and(z.object({
        /** 同一答卷重试复用；由统一请求层生成，服务端数据库唯一键兜底。 */
        submissionKey: z.string().min(12).max(64).optional(),
        assignmentId: z.number().int().positive().optional(),
      }));
type AssessmentSubmitInput = z.infer<typeof submitInputSchema>;


/* ---------------------- v239 测评码：伴学师出码，孩子 / 家长扫码当场作答 ---------------------- */

/** 出码 / 扫码都要先确认「这个孩子还在、还是学员」——码里只有编号，人不在了码就没意义。 */
async function loadPassStudent(
  db: ReturnType<typeof getDb>,
  userId: number,
): Promise<{ name: string; grade: string } | null> {
  const [row] = await db
    .select({
      name: users.name,
      role: users.role,
      deletedAt: users.deletedAt,
      grade: studentProfile.grade,
    })
    .from(users)
    .leftJoin(studentProfile, eq(studentProfile.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  if (!row || row.deletedAt || row.role !== "user") return null;
  return { name: row.name ?? "", grade: row.grade ?? "" };
}

/**
 * 这张码上已经收到几份。家长卷允许爸爸、妈妈各交一份，所以数的是「人」不是「条」——
 * 同一个人重填只算一位，否则妈妈改一遍答案，码上就变成「已收到 2 位」。
 */
async function passReceivedCount(
  db: ReturnType<typeof getDb>,
  userId: number,
  kind: string,
): Promise<number> {
  if (kind === "familyparent") return (await familyParentRespondents(db, userId)).length;
  const rows = await db
    .select({ answers: assessmentResults.answers })
    .from(assessmentResults)
    .where(and(eq(assessmentResults.userId, userId), eq(assessmentResults.kind, kind as "e3parent")));
  if (kind === "discparent") {
    return new Set(rows.map((r) => (r.answers as { label?: string } | null)?.label || "家长")).size;
  }
  return rows.length;
}

/**
 * 扫码换会话的限流。这张码能换到孩子的登录态，得有底线：
 * 同一个 IP 十分钟最多换 20 次，正常现场一个人扫一次，撞不到这个数。
 */
const redeemHits = new Map<string, { count: number; resetAt: number }>();
function guardRedeem(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const rec = redeemHits.get(ip);
  if (rec && now < rec.resetAt) {
    if (rec.count >= 20) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "扫码太频繁了，过十分钟再试" });
    }
    rec.count++;
    return;
  }
  redeemHits.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
}

export const assessmentRouter = createRouter({
  /** 题库（来自 contracts/assessments.ts，前端可预览）。E3 学生卷/家长卷为 V3.7。 */
  questions: authedQuery
    .input(z.object({ kind: kindSchema, pack: z.enum(["standard", "lite"]).optional() }))
    .query(({ input, ctx }) => paperFor(ctx.user.id, input.kind, input.pack)),

  /** 提交测评：计分 → 写 assessmentResults → 同步 studentProfile；三项都完成则 onboarded=true。 */
  submit: authedQuery
    .input(submitInputSchema)
    .mutation(({ input, ctx }) => applySubmission(ctx.user.id, input)),

  /* ---------------------- v239 测评码（扫码作答） ---------------------- */

  /**
   * 伴学师端：给某个学员出这张码。
   *
   * 只校验「这个学员归我」，不校验测评套餐——套餐管的是孩子自己登进来能看到什么；
   * 这张码是伴学师当面递出去的，孩子本来就该能答，否则现场还得回去改套餐。
   */
  passCode: tutorQuery
    .input(z.object({ userId: z.number().int().positive(), kind: z.string().max(24) }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const def = passDefOf(input.kind);
      if (!def) throw new TRPCError({ code: "BAD_REQUEST", message: "这项测评没有二维码" });
      if (!(await canAccessUser(db, ctx.user, input.userId))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "这不是你当前机构名下的学员" });
      }
      const stu = await loadPassStudent(db, input.userId);
      if (!stu) throw new TRPCError({ code: "NOT_FOUND", message: "这个学员不在了，码出不了" });
      const made = encodePassCode(input.userId, def.kind, env.appSecret);
      if (!made) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "出码失败，再点一次" });
      return {
        code: made.code,
        path: passPath(made.code),
        /** 过期时刻：页面据此写「今天 18:00 前有效」，伴学师心里有数 */
        expiresAt: new Date(made.expiresAt).toISOString(),
        childAlias: familyChildAlias(stu.name),
        grade: stu.grade,
        def,
        received: await passReceivedCount(db, input.userId, def.kind),
      };
    }),

  /**
   * 扫码页（公开）：这张码是哪个孩子、哪份测评、已经收到几份。
   * 与家庭码同一口径：只回「X同学 + 年级」，不回全名、不回任何测评结果。
   */
  passInfo: publicQuery.input(z.object({ code: z.string().max(48) })).query(async ({ input }) => {
    const db = getDb();
    const hit = decodePassCode(input.code, env.appSecret);
    if (!hit) return { ok: false as const };
    const stu = await loadPassStudent(db, hit.userId);
    if (!stu) return { ok: false as const };
    const def = passDefOf(hit.kind);
    if (!def) return { ok: false as const };
    return {
      ok: true as const,
      kind: def.kind,
      def,
      childAlias: familyChildAlias(stu.name),
      grade: stu.grade,
      received: await passReceivedCount(db, hit.userId, def.kind),
      expiresAt: new Date(passExpiresAt(hit.slot)).toISOString(),
    };
  }),

  /** 扫码页（公开）：家长卷题目。与登录态 questions 同一套装配，免得两边题目对不上。 */
  passPaper: publicQuery.input(z.object({ code: z.string().max(48) })).query(async ({ input }) => {
    const hit = decodePassCode(input.code, env.appSecret);
    if (!hit) throw new TRPCError({ code: "BAD_REQUEST", message: "这张码不能用了，让伴学师重新出一张" });
    return paperFor(hit.userId, hit.kind, "standard");
  }),

  /**
   * 扫码页（公开）：家长提交。
   *
   * 只放三种家长卷进来。孩子本人那几份（学习力、心理筛查…）不接受匿名提交——
   * 一张被转发出去的码不该能改写孩子的诊断结论；孩子那份走 redeemPass 换自己的会话。
   */
  submitByPass: publicQuery
    .input(z.object({ code: z.string().max(48), input: submitInputSchema }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const hit = decodePassCode(input.code, env.appSecret);
      if (!hit) throw new TRPCError({ code: "BAD_REQUEST", message: "这张码不能用了，让伴学师重新出一张" });
      if (!isParentPass(hit.kind)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "这份测评要以孩子本人的身份作答" });
      }
      if (input.input.kind !== hit.kind) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "这张码对应的是另一份问卷" });
      }
      const stu = await loadPassStudent(db, hit.userId);
      if (!stu) throw new TRPCError({ code: "BAD_REQUEST", message: "这张码不能用了" });
      const out = await applySubmission(hit.userId, input.input, { via: "pass" });
      /* 回传 result 与登录提交同形：家长当场就该看到自己那份的结论，不用等报告 */
      return {
        ok: true as const,
        kind: out.kind,
        result: out.result as unknown,
        received: await passReceivedCount(db, hit.userId, hit.kind),
      };
    }),

  /**
   * 扫码页（公开）：孩子本人扫码 → 换成 2 小时短会话，之后走完整的学生端。
   *
   * 为什么给会话而不是就地答题：孩子那份卷要读写档案、要出现在报告与练习里，
   * 就地匿名答题等于把同一套流程写两遍，第二遍一定会走样。
   * 会话只有 2 小时、只由一张当面递出的码换来，且不支持给家长用。
   */
  redeemPass: publicQuery.input(z.object({ code: z.string().max(48) })).mutation(async ({ input, ctx }) => {
    guardRedeem(ctx.req);
    const db = getDb();
    const hit = decodePassCode(input.code, env.appSecret);
    if (!hit) throw new TRPCError({ code: "BAD_REQUEST", message: "这张码不能用了，让伴学师重新出一张" });
    if (isParentPass(hit.kind)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "这是给家长填的，页面上直接就能答" });
    }
    const stu = await loadPassStudent(db, hit.userId);
    if (!stu) throw new TRPCError({ code: "BAD_REQUEST", message: "这张码不能用了" });
    const [u] = await db
      .select({ unionId: users.unionId })
      .from(users)
      .where(eq(users.id, hit.userId))
      .limit(1);
    if (!u?.unionId) throw new TRPCError({ code: "BAD_REQUEST", message: "这个账号还不能扫码登录" });
    const token = await signSessionToken({ unionId: u.unionId, clientId: env.appId });
    setSessionCookie(ctx, token, PASS_SESSION_MINUTES * 60 * 1000);
    await db.update(users).set({ lastSignInAt: new Date() }).where(eq(users.id, hit.userId));
    return { ok: true as const, start: hit.kind };
  }),

  /** 各测评最新一条结果（含原始作答 raw，供答题明细展示）。 */
  latest: authedQuery.query(async ({ ctx }) => {
    const userId = ctx.user.id;
    const db = getDb();
    const [rows, campusReportKinds] = await Promise.all([
      db.select().from(assessmentResults).where(eq(assessmentResults.userId, userId)).orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id)),
      getCampusReportKinds(db, userId),
    ]);
    const completedRecords = completedRecordsForStudent(rows, userId);
    const completedKinds = [...new Set(completedRecords.map((r) => r.kind))];
    const latest: {
      mbti?: MbtiResult;
      disc?: DiscResult;
      /** 最新一条 e3 结果：V3.7 或 V2.7 legacy（按 result.version 区分："3.7" / "v27"）。 */
      e3?: E3V37Result | E3V27Result;
      /** 最新一条 e3parent 结果：V3.7 或 V2.7 legacy。 */
      e3parent?: E3V37ParentResult | E3V27ParentResult;
      /** 全部家长版 DISC 结果（可多人填写），按时间倒序。 */
      discParents: { label: string; result: DiscResult; createdAt: Date }[];
      /** 最新一条学生侧家庭补充包结果（v236）。 */
      familyStudent?: FamilyStudentProfile;
      /** 全部家长侧家庭卷结果（爸爸/妈妈/其他可各填一份），按时间倒序。 */
      familyParents: { label: string; respondent: string; result: FamilyParentProfile; createdAt: Date }[];
      multi?: MultiResult;
      multi5?: Multi5Result;
      anchor?: AnchorResult;
      holland?: HollandResult;
      /** 最新一条 mental 结果：V2 通用版（PHQ-9+GAD-7）或 V1 legacy（按 result.version==="v2" 区分）。 */
      mental?: MentalV2Result | MentalResult;
      /** 最新一条 mentalsdq 结果：学生版 A（SDQ 学生自评）。 */
      mentalSdq?: MentalSdqResult;
      /** 最新一条 mentalpa 结果：学生版 B（PHQ-A + GAD-7 标准版）。 */
      mentalPa?: MentalPaResult;
      /** 最新一条 scl90 结果：深度评估（SCL-90 症状自评，10 因子）。 */
      mentalScl90?: Scl90Result;
      /** 最新一条学科能力测评结果（9 科听懂/记住/运用自评）。 */
      subject?: SubjectAssessmentResult;
      /** 最新一条学科四维测评结果（V175 智慧生涯数据源）。 */
      subject4d?: Subject4dResult;
      raw: { kind: string; answers: unknown; createdAt: Date }[];
    } = { raw: [], discParents: [], familyParents: [] };
    for (const row of rows) {
      if (!campusResultAllowed(row.kind, campusReportKinds)) continue;
      if (row.kind === "discparent") {
        // 家长版 DISC 可多次/多人填写，全部收集
        const a = row.answers as { label?: string } | null;
        latest.discParents.push({
          label: a && typeof a.label === "string" && a.label ? a.label : "家长",
          result: row.result as unknown as DiscResult,
          createdAt: row.createdAt,
        });
        latest.raw.push({ kind: row.kind, answers: row.answers ?? null, createdAt: row.createdAt });
        continue;
      }
      if (row.kind === "familyparent") {
        // 家长侧家庭卷与 discparent 同理：可多人各填一份，全部收集
        const a = row.answers as { label?: string; respondent?: string } | null;
        latest.familyParents.push({
          label: a && typeof a.label === "string" && a.label ? a.label : "家长",
          respondent: a?.respondent ?? "other",
          result: row.result as unknown as FamilyParentProfile,
          createdAt: row.createdAt,
        });
        latest.raw.push({ kind: row.kind, answers: row.answers ?? null, createdAt: row.createdAt });
        continue;
      }
      if (row.kind === "familystudent") {
        // 学生侧只留最新一份（rows 已按时间倒序）
        if (!latest.familyStudent) latest.familyStudent = row.result as unknown as FamilyStudentProfile;
        latest.raw.push({ kind: row.kind, answers: row.answers ?? null, createdAt: row.createdAt });
        continue;
      }
      const key = row.kind as "mbti" | "disc" | "e3" | "e3parent" | "multi" | "multi5" | "anchor" | "holland" | "mental" | "mentalsdq" | "mentalpa" | "scl90" | "subject" | "subject4d";
      if (key === "mentalsdq" ? latest.mentalSdq : key === "mentalpa" ? latest.mentalPa : key === "scl90" ? latest.mentalScl90 : key === "subject" ? latest.subject : key === "subject4d" ? latest.subject4d : latest[key]) continue;
      if (key === "e3parent") latest.e3parent = row.result as unknown as E3V37ParentResult | E3V27ParentResult;
      else if (key === "mbti") latest.mbti = row.result as unknown as MbtiResult;
      else if (key === "disc") latest.disc = row.result as unknown as DiscResult;
      else if (key === "e3") latest.e3 = row.result as unknown as E3V37Result | E3V27Result;
      else if (key === "multi5") latest.multi5 = row.result as unknown as Multi5Result;
      else if (key === "anchor") latest.anchor = row.result as unknown as AnchorResult;
      else if (key === "holland") latest.holland = row.result as unknown as HollandResult;
      else if (key === "mental") latest.mental = row.result as unknown as MentalV2Result | MentalResult;
      else if (key === "mentalsdq") latest.mentalSdq = row.result as unknown as MentalSdqResult;
      else if (key === "mentalpa") latest.mentalPa = row.result as unknown as MentalPaResult;
      else if (key === "scl90") latest.mentalScl90 = row.result as unknown as Scl90Result;
      else if (key === "subject") latest.subject = row.result as unknown as SubjectAssessmentResult;
      else if (key === "subject4d") latest.subject4d = row.result as unknown as Subject4dResult;
      else latest.multi = row.result as unknown as MultiResult;
      latest.raw.push({ kind: row.kind, answers: row.answers ?? null, createdAt: row.createdAt });
      if (latest.mbti && latest.disc && latest.e3 && latest.multi && latest.multi5 && latest.anchor && latest.holland && latest.mental) break;
    }
    return { ...latest, campusReportKinds, completedKinds, completedRecords };
  }),

  /**
   * v236 家庭教育测评聚合取数：台阶合并（取低）／盲区六对配对／加固-修复分支／场景比对。
   *
   * 报告层只认这一个接口：两边都没测就返回全空，测了一边就出单方判断（标 singleSide），
   * 不在这里补任何默认值——报告宁可少一页，也不能拿默认数糊一页。
   */
  family: authedQuery
    .input(z.object({ userId: z.number().int().positive().optional() }).optional())
    .query(async ({ ctx, input }) => {
    const db = getDb();
    /* 学生看自己；伴学师/管理员看学员时传 userId，要有该学员的报告查看权限 */
    const userId = input?.userId ?? ctx.user.id;
    if (userId !== ctx.user.id) {
      const allowed =
        (await canAccessUser(db, ctx.user, userId)) &&
        (ctx.user.role === "admin" || (await getTutorReportAccess(db, ctx.user.id, userId)).allowed);
      if (!allowed) {
        throw new TRPCError({ code: "FORBIDDEN", message: "没有查看该学员报告的权限" });
      }
    }
    if ((await getCampusReportKinds(db, userId)) !== null) {
      throw new TRPCError({ code: "FORBIDDEN", message: "校园版未开放家庭教育报告" });
    }
    const rows = await db
      .select({
        kind: assessmentResults.kind,
        result: assessmentResults.result,
        answers: assessmentResults.answers,
        createdAt: assessmentResults.createdAt,
      })
      .from(assessmentResults)
      .where(
        and(
          eq(assessmentResults.userId, userId),
          inArray(assessmentResults.kind, ["familystudent", "familyparent"]),
        ),
      )
      .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id));

    const sRow = rows.find((r) => r.kind === "familystudent") ?? null;
    const sAnswers = sRow?.answers as { items?: Record<string, number>; pack?: string } | null;
    const student = (sRow?.result ?? null) as FamilyStudentProfile | null;
    const studentItems = sAnswers?.items ?? {};

    /* 同一位家长重填只留最新一份：rows 已按时间倒序，按 respondent 去重即可。
       不去重的话，妈妈改一遍答案就会变成「两位家长」，报告的对照也会拿错人。 */
    const parents = latestPerRespondent(
      rows
        .filter((r) => r.kind === "familyparent")
        .map((r) => {
          const a = r.answers as { label?: string; respondent?: string; pack?: string } | null;
          return {
            label: a?.label ?? "家长",
            respondent: (a?.respondent ?? "other") as "dad" | "mom" | "other",
            pack: a?.pack === "lite" ? ("lite" as const) : ("standard" as const),
            profile: r.result as unknown as FamilyParentProfile,
            createdAt: r.createdAt,
          };
        }),
    );

    const me = await getProfile(userId);
    /* 寄宿家庭每周可相处时间本就少，台阶阈值整体放宽 0.4（见 contracts/familyProfile.ts） */
    const boarding = me?.boarding === "board";
    const parent = parents[0]?.profile ?? null;
    const merged: FamilyProfile | null =
      student && parent ? buildFamilyProfile({ student, parent, studentItems, boarding }) : null;

    return {
      student,
      parent,
      parents,
      merged,
      boarding,
      studentPack: sAnswers?.pack === "lite" ? ("lite" as const) : ("standard" as const),
      /** 报告缺哪一块：前端据此撤页或灰显，不拿默认值凑。 */
      has: {
        student: !!student,
        parent: !!parent,
        /** 两侧都答到才谈得上「对照」，单方只出自己那一侧。 */
        pair: !!student && !!parent,
      },
    };
    }),

  /* ---------------------- v238 家庭码：父母扫同一个码 ---------------------- */

  /**
   * 学生端：我的家庭码（没有就现建一张）。
   *
   * 一张码对应一个孩子，爸爸、妈妈各扫一次，答案都落到这里。家长不需要注册账号——
   * 家长卷的结果本来就是孩子档案的一部分，多一个账号只是多一道门槛。
   * 同时回传已经收到的家长卷（按填卷人去重），学生一眼能看到「妈妈还没填」。
   */
  familyCode: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const userId = ctx.user.id;
    const me = await getProfile(userId);
    const ver = me?.familyCodeVer ?? 0;
    const parents = await familyParentRespondents(db, userId);
    return {
      code: encodeFamilyCode(userId, ver, env.appSecret),
      parents,
      /** 家长端路径：前端据此拼二维码（/f/<code>） */
      fullName: ctx.user.name ?? "",
    };
  }),

  /** 学生端：换一张码（码被转发到群里时用；旧码立即失效，已收到的答卷不受影响）。 */
  rotateFamilyCode: authedQuery.mutation(async ({ ctx }) => {
    const db = getDb();
    const userId = ctx.user.id;
    await db
      .update(studentProfile)
      .set({ familyCodeVer: sql`${studentProfile.familyCodeVer} + 1` })
      .where(eq(studentProfile.userId, userId));
    return { ok: true as const };
  }),

  /**
   * 家长端（公开）：这张码是哪个孩子的。
   *
   * 只回「X同学 + 年级 + 已填几位家长」，不回全名、不回任何测评结果——
   * 码可能被转发，能确认「是不是自家孩子」就够了。
   */
  familyCodeInfo: publicQuery
    .input(z.object({ code: z.string().max(32) }))
    .query(async ({ input }) => {
      const db = getDb();
      const target = await resolveFamilyCode(db, input.code);
      if (!target) return { ok: false as const };
      const parents = await familyParentRespondents(db, target.studentUserId);
      return {
        ok: true as const,
        childAlias: familyChildAlias(target.name),
        grade: target.grade,
        filled: parents.map((p) => ({ respondent: p.respondent, label: p.label })),
      };
    }),

  /** 家长端（公开）：家长卷题包。家长没有账号，走不了登录态的 questions 接口。 */
  familyParentPaper: publicQuery.query(() => {
    const pack = "standard" as const;
    return {
      kind: "familyparent" as const,
      pack,
      items: parentItemsOf(pack),
      sceneOptions: FAMILY_PARENT_SCENE_OPTIONS,
    };
  }),

  /**
   * 家长端（公开）：按码提交家长卷。
   *
   * 三个约束：
   *  1. 码必须有效——家长卷要落到孩子名下，落错人比不落更糟；
   *  2. 同一位家长重填以最新一份为准（报告只取最新），历史答卷保留；
   *  3. 不碰学生档案字段，也不改 onboarding——家长卷是选做的补充信息。
   */
  submitFamilyParent: publicQuery
    .input(
      z.object({
        code: z.string().max(32),
        submissionKey: z.string().min(12).max(64).optional(),
        answers: z.object({
          pack: z.enum(["standard", "lite"]).optional(),
          respondent: z.enum(["dad", "mom", "other"]),
          label: z.string().max(12).optional(),
          items: z.record(z.string(), z.number().int().min(0).max(5)),
          scene: z.string().max(16).nullable().optional(),
          /** 开放题的一句话补充（可空）：存进 answers 供伴学师查看，不参与计分 */
          notes: z.record(z.string(), z.string().max(300)).optional(),
        }),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const target = await resolveFamilyCode(db, input.code);
      if (!target) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "这张码已失效，请让家人重新生成一张" });
      }
      const a = input.answers;
      const pack = familyPackOf(a.items, FAMILY_PARENT_PACKS, a.pack, ["HP01"]);
      if (!pack) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "还有题没答完，翻回去补齐再提交。" });
      }
      const result = buildFamilyParentProfile({
        items: a.items,
        scene: a.scene ?? null,
        respondent: a.respondent,
      });
      const saved = await persistAssessmentResult(db, {
        userId: target.studentUserId,
        outcome: { kind: "familyparent", result: result as unknown as Record<string, unknown> },
        /* via=code：区分「家长在孩子的账号里填」与「扫码填」，排查数据来源时用得上 */
        answers: { ...a, pack, via: "code" },
        submissionKey: input.submissionKey,
        actorUserId: null,
      });
      return { kind: saved.kind, result: saved.result };
    }),

  /**
   * v283 家长 DISC 扫码直测（公开、无码、无账号）：
   * 家长扫码进入 /pd，选身份、留手机号（可选）、答 V2 题包，结果先挂在 userId=0 的公共池里，
   * 等孩子建档后由伴学师/管理员通过 bindStandaloneDisc 融合到孩子名下（家长报告自动出现）。
   */
  standaloneDiscPaper: publicQuery.query(() => {
    return { kind: "discparent" as const, groups: DISC_PARENT_V2_GROUPS };
  }),

  /** 家长端（公开）：提交扫码直测的家长 DISC。同一家长重填以最新一份为准（报告只取最新）。 */
  submitStandaloneDisc: publicQuery
    .input(
      z.object({
        submissionKey: z.string().min(12).max(64).optional(),
        respondent: z.enum(["dad", "mom", "other"]),
        label: z.string().max(12).optional(),
        /** 手机号（可选）：家庭融合时的匹配线索，机构老师可见，不对其他家长展示 */
        phone: z
          .string()
          .regex(/^1\d{10}$/, "手机号格式不正确")
          .optional()
          .or(z.literal("")),
        /** v285：二维码里带的机构——机构自己印的码扫进来，记录直接归该机构；不传则进公共池 */
        orgId: z.number().int().positive().optional(),
        answers: discV2AnswersSchema,
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const scored: DiscResult = scoreDiscV2(input.answers, DISC_PARENT_V2_GROUPS);
      /* v285：扫码直测是家长评「自己」，结论主语从「孩子是…」改成「你是…」；
         孩子账号里家长填的那种（家长评孩子）仍保留原文案，两种语义不能混。 */
      const result: DiscResult = { ...scored, summary: scored.summary.replace(/^孩子是/, "你是") };
      /* 查看钥匙：家长测完凭它在自己手机上随时回看报告（无需登录）。
         随机 12 位十六进制，只存在答卷 JSON 里，服务端比对，不遍历不可猜。 */
      const viewKey = randomBytes(6).toString("hex");
      const saved = await persistAssessmentResult(db, {
        userId: 0,
        outcome: { kind: "discparent", result: result as unknown as Record<string, unknown> },
        /* via=qr：一眼认出这是扫码直测池里的答卷，区别于码流程（via=code/pas）与孩子账号里填的 */
        answers: {
          ...input.answers,
          respondent: input.respondent,
          label: input.label ?? "",
          phone: input.phone || "",
          via: "qr",
          viewKey,
          /* v285：机构码扫进来时在这里落归属，后台按机构分权 */
          ...(input.orgId ? { orgId: input.orgId } : {}),
        },
        submissionKey: input.submissionKey,
        actorUserId: null,
      });
      return { kind: saved.kind, result: saved.result, id: saved.resultId, viewKey };
    }),

  /**
   * 家长端（公开）：凭查看钥匙回看自己的 DISC 报告。
   * 融合到孩子名下后依然有效（报告本来就是同一份数据），家长随时能翻出来给伴侣看。
   */
  standaloneDiscReport: publicQuery
    .input(z.object({ id: z.number().int().positive(), viewKey: z.string().min(8).max(32) }))
    .query(async ({ input }) => {
      const db = getDb();
      const [row] = await db
        .select({
          id: assessmentResults.id,
          kind: assessmentResults.kind,
          answers: assessmentResults.answers,
          result: assessmentResults.result,
          createdAt: assessmentResults.createdAt,
          /* v286：同上，取库里本地时间文本——打印页与回看页都要显示「测于几点」 */
          createdAtText: sql<string>`date_format(${assessmentResults.createdAt}, '%Y-%m-%d %H:%i')`,
        })
        .from(assessmentResults)
        .where(eq(assessmentResults.id, input.id))
        .limit(1);
      if (!row || row.kind !== "discparent") return null;
      const a = row.answers as { viewKey?: string; label?: string; respondent?: string } | null;
      if (!a || a.viewKey !== input.viewKey) return null;
      return {
        id: row.id,
        label: a.label || "家长",
        respondent: a.respondent ?? "other",
        result: row.result as unknown as DiscResult,
        createdAt: row.createdAt,
        createdAtText: row.createdAtText,
      };
    }),

  /**
   * 待融合池列表（伴学师/管理员）：userId=0 的扫码直测家长 DISC，新→旧。
   *
   * v285：分权与归属
   * - 平台超管（admin 且无机构）：看全部，并带上归属机构名，用来跨机构巡检；
   * - 机构账号：本机构已认领 + 未归属公共池（扫码链接本身不带机构时先进公共池，谁先认领归谁）；
   *   别家机构已认领的记录一律不可见，避免家长手机号串机构。
   * - 家长留的手机号能对上本机构学员/家长时，标 mine=true，机构账号优先处理这些人。
   */
  standaloneDiscs: tutorQuery.query(async ({ ctx }) => {
    const db = getDb();
    const rows = await db
      .select({
        id: assessmentResults.id,
        answers: assessmentResults.answers,
        result: assessmentResults.result,
        createdAt: assessmentResults.createdAt,
        /* 直接取库里的本地时间文本：前端按浏览器时区渲染 Date 会整体偏 8 小时（全站既有口径） */
        createdAtText: sql<string>`date_format(${assessmentResults.createdAt}, '%Y-%m-%d %H:%i')`,
      })
      .from(assessmentResults)
      .where(and(eq(assessmentResults.userId, 0), eq(assessmentResults.kind, "discparent")))
      .orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id))
      .limit(200);

    const platform = isPlatformAdmin(ctx.user);
    const myOrgId = ctx.user.orgId ?? null;
    const orgNameOf = new Map<number, string>();
    const myPhones = new Set<string>();
    if (platform) {
      const orgs = await db
        .select({ id: organizations.id, name: organizations.name, brandName: organizations.brandName })
        .from(organizations);
      /* 优先用对外品牌名：机构表里的 name 常是「默认机构」这类系统名，后台列表显示品牌更好认 */
      for (const o of orgs) orgNameOf.set(Number(o.id), o.brandName || o.name);
    } else if (myOrgId != null) {
      const ps = await db.select({ phone: users.phone }).from(users).where(eq(users.orgId, myOrgId));
      for (const p of ps) if (p.phone) myPhones.add(p.phone);
    }

    return rows
      .map((r) => {
        const a = r.answers as { label?: string; respondent?: string; phone?: string; orgId?: unknown } | null;
        const result = r.result as { primary?: string };
        const raw = Number(a?.orgId);
        const orgId = Number.isFinite(raw) && raw > 0 ? raw : null;
        const phone = a?.phone || "";
        return {
          id: r.id,
          label: a?.label || "家长",
          respondent: a?.respondent ?? "other",
          phone,
          primary: result?.primary ?? "-",
          createdAt: r.createdAt,
          createdAtText: r.createdAtText,
          orgId,
          orgName: orgId != null ? orgNameOf.get(orgId) ?? `机构 ${orgId}` : "",
          /** 手机号能对上本机构学员/家长 —— 机构账号看到它时优先绑定 */
          mine: !!phone && myPhones.has(phone),
        };
      })
      .filter((r) => platform || r.orgId == null || r.orgId === myOrgId);
  }),

  /**
   * 认领（管理员）：把公共池里的扫码记录归到本机构。
   * 认领后本机构账号长期可见，其他机构账号不再看到；平台超管始终看全部。
   * 已归属别家的记录不允许抢，避免机构之间来回改数据。
   */
  claimStandaloneDiscs: tutorQuery
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(50) }))
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "只有管理员可以把家长记录归到机构" });
      }
      const orgId = ctx.user.orgId ?? null;
      if (orgId == null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "平台超管不挂在具体机构下，看到的本来就是全部记录" });
      }
      const db = getDb();
      const rows = await db
        .select({ id: assessmentResults.id, answers: assessmentResults.answers })
        .from(assessmentResults)
        .where(and(eq(assessmentResults.kind, "discparent"), inArray(assessmentResults.id, input.ids)));
      const free = rows.filter((r) => {
        const raw = Number((r.answers as { orgId?: unknown } | null)?.orgId);
        return !Number.isFinite(raw) || raw <= 0;
      });
      if (!free.length) throw new TRPCError({ code: "BAD_REQUEST", message: "这些记录已经被认领了" });
      await db
        .update(assessmentResults)
        .set({ answers: sql`json_set(${assessmentResults.answers}, '$.orgId', ${orgId})` })
        .where(inArray(assessmentResults.id, free.map((r) => r.id)));
      return { ok: true as const, count: free.length };
    }),

  /**
   * 平台超管：把扫码记录改归到指定机构（跨机构转移）。
   * 场景：家长在 A 机构的活动码上测的，事后要并到 B 机构名下；
   * 机构管理员只能认领「未归属」，跨机构调整只留给平台超管，避免互相抢数据。
   */
  transferStandaloneDiscs: adminQuery
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(50), orgId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      if (!isPlatformAdmin(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "只有平台超管可以跨机构调整归属" });
      }
      const db = getDb();
      const [org] = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.id, input.orgId))
        .limit(1);
      if (!org) throw new TRPCError({ code: "BAD_REQUEST", message: "目标机构不存在" });
      await db
        .update(assessmentResults)
        .set({ answers: sql`json_set(${assessmentResults.answers}, '$.orgId', ${input.orgId})` })
        .where(and(eq(assessmentResults.kind, "discparent"), inArray(assessmentResults.id, input.ids)));
      return { ok: true as const, count: input.ids.length };
    }),

  /**
   * 单条家长 DISC 报告（后台查看）：列表只给摘要，点开再取完整结果。
   * 权限同列表——平台超管任意看，机构账号只能开本机构或公共池里的那条。
   */
  standaloneDiscDetail: tutorQuery
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const [row] = await db
        .select({
          id: assessmentResults.id,
          kind: assessmentResults.kind,
          userId: assessmentResults.userId,
          answers: assessmentResults.answers,
          result: assessmentResults.result,
          createdAt: assessmentResults.createdAt,
          createdAtText: sql<string>`date_format(${assessmentResults.createdAt}, '%Y-%m-%d %H:%i')`,
        })
        .from(assessmentResults)
        .where(eq(assessmentResults.id, input.id))
        .limit(1);
      if (!row || row.kind !== "discparent") throw new TRPCError({ code: "NOT_FOUND", message: "这条测评不存在" });
      const a = row.answers as { label?: string; respondent?: string; phone?: string; orgId?: unknown } | null;
      const raw = Number(a?.orgId);
      const orgId = Number.isFinite(raw) && raw > 0 ? raw : null;
      if (!isPlatformAdmin(ctx.user) && orgId != null && orgId !== (ctx.user.orgId ?? null)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "这条记录属于其他机构" });
      }
      return {
        id: row.id,
        label: a?.label || "家长",
        respondent: a?.respondent ?? "other",
        phone: a?.phone || "",
        orgId,
        /** 已绑到学员名下时带上学员，后台标一句「已并入」 */
        studentUserId: Number(row.userId) || 0,
        result: row.result as unknown as DiscResult,
        createdAt: row.createdAt,
        createdAtText: row.createdAtText,
      };
    }),

  /**
   * v289 双人对照读本：爸爸 × 妈妈。
   * 两条记录都过一遍与 standaloneDiscDetail 相同的可见范围校验——任一条不属于本机构就整体拒绝，
   * 免得拿「对照」当跳板看别人家的报告。两条都必须是扫码直测的家长 DISC。
   */
  standaloneDiscPair: tutorQuery
    .input(z.object({ a: z.number().int().positive(), b: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      if (input.a === input.b) throw new TRPCError({ code: "BAD_REQUEST", message: "需要对两条不同的记录" });
      const db = getDb();
      const rows = await db
        .select({
          id: assessmentResults.id,
          kind: assessmentResults.kind,
          answers: assessmentResults.answers,
          result: assessmentResults.result,
          createdAtText: sql<string>`date_format(${assessmentResults.createdAt}, '%Y-%m-%d %H:%i')`,
        })
        .from(assessmentResults)
        .where(inArray(assessmentResults.id, [input.a, input.b]));

      const pick = (id: number) => {
        const row = rows.find((r) => Number(r.id) === id);
        if (!row || row.kind !== "discparent") {
          throw new TRPCError({ code: "NOT_FOUND", message: "其中一条测评不存在或不是家长 DISC" });
        }
        const a = row.answers as { label?: string; orgId?: unknown } | null;
        const raw = Number(a?.orgId);
        const orgId = Number.isFinite(raw) && raw > 0 ? raw : null;
        if (!isPlatformAdmin(ctx.user) && orgId != null && orgId !== (ctx.user.orgId ?? null)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "其中一条记录属于其他机构" });
        }
        return {
          id: row.id,
          label: a?.label || "家长",
          orgId,
          result: row.result as unknown as DiscResult,
          createdAtText: row.createdAtText,
        };
      };

      return { a: pick(input.a), b: pick(input.b) };
    }),

  /**
   * 家庭融合（伴学师/管理员）：把扫码直测池里的一条家长 DISC 绑到孩子名下。
   * 绑定后该记录与孩子账号里直接填的家长 DISC 完全同权——家长报告、亲子对照自动出现。
   * 伴学师只能绑自己名下学员；管理员限本机构学员。重复绑定幂等（已在池里才允许绑）。
   */
  bindStandaloneDisc: tutorQuery
    .input(z.object({ resultId: z.number().int().positive(), studentUserId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const [row] = await db
        .select({ id: assessmentResults.id, userId: assessmentResults.userId, kind: assessmentResults.kind })
        .from(assessmentResults)
        .where(eq(assessmentResults.id, input.resultId))
        .limit(1);
      if (!row || row.kind !== "discparent" || row.userId !== 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "这条测评不在待融合池里（可能已绑定或已删除）" });
      }
      if (ctx.user.role !== "admin") {
        if (!(await isMyStudent(db, ctx.user, input.studentUserId))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "这位同学不在你的伴学名单里" });
        }
      } else if (!(await canAccessUser(db, ctx.user, input.studentUserId))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "这位同学不在你的机构内" });
      }
      await db.update(assessmentResults).set({ userId: input.studentUserId }).where(eq(assessmentResults.id, input.resultId));
      return { ok: true as const };
    }),
});
