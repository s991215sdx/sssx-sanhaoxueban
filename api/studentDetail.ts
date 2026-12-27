/**
 * 学员数据聚合：管理员后台与伴学师工作台共用。
 * 隐私边界：树洞只返回心情分，不返回文字内容。
 */
import { and, desc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import {
  assessmentResults,
  attempts,
  dailyPlans,
  errorLogs,
  inviteChannels,
  inviteRegistrations,
  moodEntries,
  organizations,
  previewSessions,
  studentProfile,
  users,
} from "@db/schema";
import type { MbtiResult, DiscResult, E3V27Result, E3V37Result } from "@contracts/assessments";
import type { MultiResult } from "@contracts/multi";
import type { AcademicsData } from "@contracts/academics";
import { listUnboundOrgStudentIds, sameOrg } from "./tenant";
import { getCampusReportKinds } from "./campusReports";
import { completedRecordsForStudent, type ReportCompletionRecord } from "@contracts/reportCompletion";

type Db = ReturnType<typeof import("./queries/connection").getDb>;

export type StudentListItem = {
  userId: number;
  name: string;
  phone: string | null;
  grade: string | null;
  school: string | null;
  /** v220.4：班级（校园版学生档案），学员管理按班级筛选/归类用 */
  className: string | null;
  mbti: string | null;
  disc: string | null;
  onboarded: boolean;
  /** 主管伴学师（student_profile.tutor_id，兼容旧逻辑；= tutors[0]） */
  tutorId: number | null;
  tutorName: string | null;
  /** V56：名下全部伴学师（多对多，含主管）；v169：附带报告权限与有效期（无权限信息=存量默认放行） */
  tutors: { id: number; name: string; reportAccess: boolean; reportAccessExpiresAt: Date | null }[];
  tutorIds: number[];
  /** v297：当前伴学师是否通过自己的邀请码邀请到该学员（管理员全量列表不标记）。 */
  invitedByMe?: boolean;
  /** 学员端功能开关（null=全功能） */
  enabledModules: string[] | null;
  /** V54：报告是否已推送给家长（false=伴学师把关中） */
  reportReleased: boolean;
  /** V55：家长请求推送报告的时间（null=未请求） */
  reportPushRequestedAt: Date | null;
  /** v82：伴学师额外推送开放的测评种类（扫码注册且渠道绑定测评套餐时，用于解锁隐藏测评） */
  releasedAssessments: string[];
  /** v82：学员注册渠道绑定的测评套餐种类（"all"=全部；空数组=渠道未绑定套餐或非扫码注册） */
  assessBoundKinds: string[];
  /** v309：最近一次扫码注册来源；渠道改名后仍保留原注册记录中的码值。 */
  sourceChannel: { name: string; code: string; registeredAt: Date } | null;
  hasMulti: boolean;
  hasAcademics: boolean;
  /** V60：所属机构品牌名（平台超管看全量时可分辨归属） */
  orgName: string | null;
  errors: number;
  attempts: number;
  plans: number;
  previewsDone: number;
  lastSignInAt: Date;
  createdAt: Date;
};

/** 学员列表（有档案的用户视为学员），含测评标签与学习概览。
 *  V59：orgId 限定机构范围；V60：传 null/undefined（平台超管）返回全量——总系统可查所有机构。
 *  v179：机构范围严格限定本机构——历史「平台直客」（org_id IS NULL）不再对所有机构放行；
 *  v190：无机构学员改对本机构管理员可见（orgScope：本机构 + org_id IS NULL），
 *  避免公开邀请码注册的学员做完测评却从机构列表消失；其他机构仍严格隔离。
 *  v200：支持服务端模糊搜索（search 按姓名/手机号 LIKE）——教务角色按手机号搜索时，
 *  返回的号码是脱敏的，搜索必须在服务端用真实号码匹配。 */
export async function listStudents(
  db: Db,
  orgId?: number | null,
  search?: string,
  options?: { additionalUserIds?: Set<number> },
): Promise<StudentListItem[]> {
  const profiles = await db.select().from(studentProfile);
  /* 机构身份严格限本机构；无机构旧学员需有本机构邀请／分配关系。
     additionalUserIds 只由后端传入已核验的平台超管跨机构授权，不接受客户端参数。 */
  const legacyIds = orgId == null ? null : await listUnboundOrgStudentIds(db, orgId);
  const additionalIds = options?.additionalUserIds;
  const scope = orgId == null
    ? undefined
    : or(
        eq(users.orgId, orgId),
        legacyIds?.size
          ? and(isNull(users.orgId), inArray(users.id, [...legacyIds]))
          : undefined,
        additionalIds?.size ? inArray(users.id, [...additionalIds]) : undefined,
      );
  const kw = search?.trim();
  const likeKw = kw ? `%${kw.replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
  const searchCond = likeKw ? or(like(users.name, likeKw), like(users.phone, likeKw)) : undefined;
  const allUsers = await db.select().from(users).where(and(scope, searchCond));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  /* V60：附带机构品牌名，超管看全量列表时可分辨学员归属 */
  const orgRows = await db.select().from(organizations);
  const orgNameMap = new Map(orgRows.map((o) => [o.id, o.brandName]));
  const tutorNameMap = new Map(
    allUsers.filter((u) => u.role === "tutor" || u.role === "admin").map((u) => [u.id, u.name ?? `用户${u.id}`]),
  );

  const countBy = async (table: never, col: never) => {
    const rows = await db
      .select({ userId: col, c: sql<number>`count(*)` })
      .from(table as never)
      .groupBy(col as never);
    return new Map((rows as { userId: number; c: number }[]).map((r) => [r.userId, Number(r.c)]));
  };
  const [errMap, attMap, planMap, prevRows, multiRows] = await Promise.all([
    countBy(errorLogs as never, errorLogs.userId as never),
    countBy(attempts as never, attempts.userId as never),
    countBy(dailyPlans as never, dailyPlans.userId as never),
    db
      .select({ userId: previewSessions.userId, c: sql<number>`count(*)` })
      .from(previewSessions)
      .where(eq(previewSessions.completed, true))
      .groupBy(previewSessions.userId),
    db.select({ userId: assessmentResults.userId }).from(assessmentResults).where(eq(assessmentResults.kind, "multi")),
  ]);
  const prevMap = new Map(prevRows.map((r) => [r.userId, Number(r.c)]));
  const multiSet = new Set(multiRows.map((r) => r.userId));
  // v82：每个学员的注册渠道绑定测评套餐 + 伴学师已推送的额外测评
  const [regRows, chanRows] = await Promise.all([
    db.select().from(inviteRegistrations).orderBy(desc(inviteRegistrations.id)),
    db.select().from(inviteChannels),
  ]);
  const chanMap = new Map(chanRows.map((c) => [c.id, c]));
  const channelKindsOf = (userId: number): string[] => {
    const reg = regRows.find((r) => r.userId === userId);
    if (!reg) return [];
    const ch = chanMap.get(reg.channelId);
    if (!ch || !ch.assessmentAccess) return [];
    const raw = ch.assessmentKinds;
    return Array.isArray(raw) ? raw : [];
  };
  const sourceChannelOf = (userId: number): StudentListItem["sourceChannel"] => {
    const reg = regRows.find((r) => r.userId === userId);
    if (!reg) return null;
    const ch = chanMap.get(reg.channelId);
    return { name: ch?.name ?? reg.channelCode, code: reg.channelCode, registeredAt: reg.createdAt };
  };
  // V56：学员-伴学师多对多分配（容错：表未就绪时退化为空）
  const { listTutorLinksWithAccess } = await import("./tutorAccess");
  const links = await listTutorLinksWithAccess(db);
  // v297：注册渠道归属关系独立保留；发码伴学师对自己邀请的学员始终有报告权限。
  const inviteTutorOf = new Map<number, number>();
  for (const r of regRows) {
    const ch = chanMap.get(r.channelId);
    if (ch?.tutorId != null && r.userId > 0 && !inviteTutorOf.has(r.userId)) {
      inviteTutorOf.set(r.userId, ch.tutorId);
    }
  }
  const accessOf = (studentUserId: number, tutorId: number) => {
    if (inviteTutorOf.get(studentUserId) === tutorId) {
      return { reportAccess: true, reportAccessExpiresAt: null };
    }
    const l = links.find((x) => x.studentUserId === studentUserId && x.tutorUserId === tutorId);
    /* 无权限信息（迁移前存量/容错）→ 默认放行，兼容历史行为 */
    return { reportAccess: l?.reportAccess ?? true, reportAccessExpiresAt: l?.reportAccessExpiresAt ?? null };
  };
  const tutorsOf = (studentUserId: number, primaryTutorId: number | null) => {
    const ids: number[] = [];
    if (primaryTutorId != null && (orgId == null || tutorNameMap.has(primaryTutorId))) ids.push(primaryTutorId);
    for (const l of links) {
      if (l.studentUserId === studentUserId && (orgId == null || tutorNameMap.has(l.tutorUserId)) && !ids.includes(l.tutorUserId)) {
        ids.push(l.tutorUserId);
      }
    }
    const invitedBy = inviteTutorOf.get(studentUserId);
    if (invitedBy != null && !ids.includes(invitedBy) && (orgId == null || tutorNameMap.has(invitedBy))) ids.push(invitedBy);
    return ids;
  };

  return profiles
    /* v96：已软删的学员（users.deleted_at 非空）不出现在任何列表 */
    .filter((p) => userMap.has(p.userId) && userMap.get(p.userId)!.deletedAt == null)
    .map((p) => {
      const u = userMap.get(p.userId)!;
      const tutorIds = tutorsOf(p.userId, p.tutorId ?? null);
      return {
        userId: p.userId,
        name: p.name || u.name || "未命名",
        phone: u.phone ?? null,
        grade: p.grade,
        school: p.school,
        className: p.className ?? null,
        mbti: p.mbti,
        disc: p.disc,
        onboarded: p.onboarded,
        tutorId: tutorIds[0] ?? null,
        tutorName: tutorIds[0] != null ? (tutorNameMap.get(tutorIds[0]) ?? null) : null,
        tutors: tutorIds.map((id) => ({ id, name: tutorNameMap.get(id) ?? `伴学师${id}`, ...accessOf(p.userId, id) })),
        tutorIds,
        enabledModules: p.enabledModules ?? null,
        reportReleased: p.reportReleased,
        reportPushRequestedAt: p.reportPushRequestedAt ?? null,
        releasedAssessments: Array.isArray(p.releasedAssessments) ? (p.releasedAssessments as string[]) : [],
        assessBoundKinds: channelKindsOf(p.userId),
        sourceChannel: sourceChannelOf(p.userId),
        hasMulti: multiSet.has(p.userId),
        hasAcademics: p.academics != null,
        orgName: u.orgId != null ? (orgNameMap.get(u.orgId) ?? null) : null,
        errors: errMap.get(p.userId) ?? 0,
        attempts: attMap.get(p.userId) ?? 0,
        plans: planMap.get(p.userId) ?? 0,
        previewsDone: prevMap.get(p.userId) ?? 0,
        lastSignInAt: u.lastSignInAt,
        createdAt: u.createdAt,
      };
    })
    .sort((a, b) => b.lastSignInAt.getTime() - a.lastSignInAt.getTime());
}

export type StudentDetail = {
  user: { id: number; name: string | null; phone: string | null; role: string; createdAt: Date; lastSignInAt: Date };
  profile: {
    name: string;
    grade: string;
    school: string | null;
    targetSchool: string | null;
    dailyMinutes: number;
    mbti: string | null;
    disc: string | null;
    onboarded: boolean;
    tutorId: number | null;
  } | null;
  academics: AcademicsData | null;
  assessments: {
    mbti?: MbtiResult;
    disc?: DiscResult;
    /** 最新一条 e3 诊断：V3.7（version "3.7"）或 V2.7 legacy（version "v27"），原样透传，前端按 version 区分。 */
    e3?: E3V27Result | E3V37Result;
    /** 最新一条 e3parent 家长卷结果（V3.7 或 V2.7 legacy），原样透传。 */
    e3parent?: unknown;
    /** 全部家长版 DISC 结果（可多人/多次填写），按时间倒序。 */
    discParents: { label: string; result: unknown; createdAt: Date }[];
    multi?: MultiResult;
    /** 选做测评（multi5/职业锚/霍兰德/心理健康），结构各异，前端按 kind 解析。 */
    optional?: Record<string, unknown>;
    raw: { kind: string; answers: unknown; createdAt: Date }[];
  };
  learning: {
    recentAttempts: { createdAt: Date; correct: boolean; stage: string }[];
    moodRecent: { mood: number; createdAt: Date }[];
    previewsDone: number;
    errorCount: number;
    attemptCount: number;
    planCount: number;
  };
  /** v169：报告查看权限（null=管理员/学生本人/未启用视角，不限制）；
   *  allowed=false 时 assessments 只含测评清单（名称+时间），报告内容不下发。 */
  reportAccess: { allowed: boolean; expiresAt: Date | null } | null;
  /** null = 非校园；数组 = 校园已授权报告。completedRecords 只提供测评名称与时间，不含结果。 */
  campusReportKinds: string[] | null;
  completedKinds: string[];
  completedRecords: ReportCompletionRecord[];
};

/** 单个学员详情：档案 + 学业目标 + 全部测评（含原始作答）+ 学习数据。
 *  V59：传 orgId（number）时校验目标学员属于该机构（跨机构访问直接抛错）；
 *  V60：传 null/undefined 不校验（平台超管可查任意学员）。
 *  v179：严格本机构校验——目标学员 org_id 为 NULL（平台直客）也不再放行；
 *  v190：无机构学员对本机构管理员放行（target.orgId === orgId || target.orgId == null），
 *  与列表口径一致；其他机构的学员仍严格隔离。
 *  v169：viewer 为伴学师（role=tutor）时校验其报告权限——无权限则 assessments 只下发测评清单（名称+时间）。 */
export async function getStudentDetail(
  db: Db,
  userId: number,
  orgId?: number | null,
  viewer?: { userId: number; role: string },
): Promise<StudentDetail> {
  if (orgId != null && !(await sameOrg(db, { orgId }, userId))) {
    throw new Error("无权查看该学员");
  }
  const u = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!u) throw new Error("用户不存在");
  /* v96：已软删的学员不可再查看详情（回收站恢复后自动恢复访问） */
  if (u.deletedAt) throw new Error("该学员已被删除，如需查看请先在回收站恢复");
  const profile = (await db.select().from(studentProfile).where(eq(studentProfile.userId, userId)).limit(1))[0] ?? null;

  /* v169：伴学师视角的报告权限（管理员/学生本人/SSO 短会话不限制） */
  let reportAccess: StudentDetail["reportAccess"] = null;
  if (viewer?.role === "tutor") {
    const { getTutorReportAccess } = await import("./tutorAccess");
    const access = await getTutorReportAccess(db, viewer.userId, userId);
    reportAccess = access;
  }

  // 测评：每种取最新一条（含原始作答）
  const [rows, campusReportKinds] = await Promise.all([
    db.select().from(assessmentResults).where(eq(assessmentResults.userId, userId)).orderBy(desc(assessmentResults.createdAt), desc(assessmentResults.id)),
    getCampusReportKinds(db, userId),
  ]);
  const completedRecords = completedRecordsForStudent(rows, userId);
  const completedKinds = [...new Set(completedRecords.map((r) => r.kind))];
  const assessments: StudentDetail["assessments"] = { raw: [], discParents: [] };
  if (reportAccess && !reportAccess.allowed) {
    /* 无报告权限：只下发「做了哪些测评」清单（名称+时间），结果/作答一律不带 */
    assessments.raw = rows.map((r) => ({ kind: r.kind, answers: null, createdAt: r.createdAt }));
  } else {
  // B 端有权限时返回全部已测报告；campusReportKinds 只约束学生／家长前台，不过滤老师和管理员后台。
  const OPTIONAL_KINDS = ["multi5", "anchor", "holland", "mental", "mentalsdq", "mentalpa", "scl90", "subject", "subject4d"] as const;
  for (const row of rows) {
    const kind = row.kind;
    if (kind === "discparent") {
      // 家长版 DISC 可多次/多人填写，全部收集（answers.label 作为家长标签）
      const a = row.answers as { label?: string } | null;
      assessments.discParents.push({
        label: a && typeof a.label === "string" && a.label ? a.label : "家长",
        result: row.result,
        createdAt: row.createdAt,
      });
      assessments.raw.push({ kind, answers: row.answers ?? null, createdAt: row.createdAt });
      continue;
    }
    if (kind === "e3parent") {
      // 家长版 e3 只取最新一条，原样透传
      if (assessments.e3parent) continue;
      assessments.e3parent = row.result;
      assessments.raw.push({ kind, answers: row.answers ?? null, createdAt: row.createdAt });
      continue;
    }
    if (kind === "mbti" || kind === "disc" || kind === "e3" || kind === "multi") {
      if (assessments[kind]) continue;
      if (kind === "mbti") assessments.mbti = row.result as unknown as MbtiResult;
      else if (kind === "disc") assessments.disc = row.result as unknown as DiscResult;
      else if (kind === "e3") assessments.e3 = row.result as unknown as E3V27Result | E3V37Result;
      else assessments.multi = row.result as unknown as MultiResult;
    } else if ((OPTIONAL_KINDS as readonly string[]).includes(kind)) {
      assessments.optional ??= {};
      if (kind in assessments.optional) continue;
      assessments.optional[kind] = row.result;
    } else {
      continue;
    }
    assessments.raw.push({ kind, answers: row.answers ?? null, createdAt: row.createdAt });
  }
  }

  const [recentAttempts, moodRecent, previews, errC, attC, planC] = await Promise.all([
    db
      .select({ createdAt: attempts.createdAt, correct: attempts.correct, stage: attempts.stage })
      .from(attempts)
      .where(eq(attempts.userId, userId))
      .orderBy(desc(attempts.createdAt))
      .limit(20),
    db
      .select({ mood: moodEntries.mood, createdAt: moodEntries.createdAt })
      .from(moodEntries)
      .where(eq(moodEntries.userId, userId))
      .orderBy(desc(moodEntries.createdAt))
      .limit(7),
    db
      .select({ id: previewSessions.id })
      .from(previewSessions)
      .where(and(eq(previewSessions.userId, userId), eq(previewSessions.completed, true))),
    db.select({ c: sql<number>`count(*)` }).from(errorLogs).where(eq(errorLogs.userId, userId)),
    db.select({ c: sql<number>`count(*)` }).from(attempts).where(eq(attempts.userId, userId)),
    db.select({ c: sql<number>`count(*)` }).from(dailyPlans).where(eq(dailyPlans.userId, userId)),
  ]);

  return {
    user: { id: u.id, name: u.name, phone: u.phone ?? null, role: u.role, createdAt: u.createdAt, lastSignInAt: u.lastSignInAt },
    profile: profile
      ? {
          name: profile.name,
          grade: profile.grade,
          school: profile.school,
          targetSchool: profile.targetSchool,
          dailyMinutes: profile.dailyMinutes,
          mbti: profile.mbti,
          disc: profile.disc,
          onboarded: profile.onboarded,
          tutorId: profile.tutorId ?? null,
        }
      : null,
    academics: (profile?.academics as AcademicsData | null) ?? null,
    assessments,
    learning: {
      recentAttempts,
      moodRecent,
      previewsDone: previews.length,
      errorCount: Number((errC[0] as { c: number })?.c ?? 0),
      attemptCount: Number((attC[0] as { c: number })?.c ?? 0),
      planCount: Number((planC[0] as { c: number })?.c ?? 0),
    },
    reportAccess,
    campusReportKinds,
    completedKinds,
    completedRecords,
  };
}
