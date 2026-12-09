import { and, desc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import { createRouter, authedQuery, adminQuery, staffAdminQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { attempts, dailyPlans, errorLogs, moodEntries, organizations, papers, previewSessions, studentProfile, studentTutor, users } from "@db/schema";
import { getStudentDetail, listStudents } from "./studentDetail";
import { isPlatformAdmin, listOrgStudentIds, maskPhone, orgScope, sameOrg } from "./tenant";

/** 普通管理员／教务的新增分配必须落在同一机构；平台超管可明确建立跨机构分配。 */
export async function assertAssignmentTenant(
  db: ReturnType<typeof getDb>,
  actor: Parameters<typeof isPlatformAdmin>[0],
  studentUserId: number,
  tutorUserId: number,
) {
  if (isPlatformAdmin(actor)) return;
  const pair = await db.select({ id: users.id, orgId: users.orgId }).from(users)
    .where(inArray(users.id, [studentUserId, tutorUserId]));
  const student = pair.find((user) => user.id === studentUserId);
  const tutor = pair.find((user) => user.id === tutorUserId);
  if (student?.orgId != null && tutor?.orgId != null && student.orgId !== tutor.orgId) {
    throw new Error("伴学师和学员必须属于同一机构，请切换到学员所在机构的身份再分配");
  }
}

export const adminRouter = createRouter({
  /**
   *  bootstrap：当系统还没有任何管理员时，当前登录用户可自任管理员。
   *  一旦已有管理员，此接口永远拒绝（后续管理员由现有管理员在后台设置）。
   */
  claimAdmin: authedQuery.mutation(async ({ ctx }) => {
    const db = getDb();
    const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin")).limit(1);
    if (admins.length > 0) throw new Error("已有管理员，请让管理员在后台为你开通");
    await db.update(users).set({ role: "admin" }).where(eq(users.id, ctx.user.id));
    return { ok: true };
  }),

  /**
   *  V59 平台超管自举：当不存在任何平台超管（orgId IS NULL 的 admin）时，
   *  当前机构管理员可把自己升级为平台超管（总系统），用于开通/管理机构。
   *  一旦已有平台超管，此接口永远拒绝。
   */
  claimPlatformAdmin: adminQuery.mutation(async ({ ctx }) => {
    const db = getDb();
    const platformAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), isNull(users.orgId)))
      .limit(1);
    if (platformAdmins.length > 0) throw new Error("已有平台超管");
    await db.update(users).set({ orgId: null }).where(eq(users.id, ctx.user.id));
    return { ok: true };
  }),

  /** 把某个用户设为/取消角色（仅管理员；机构内不能设置 admin——管理员由平台超管在机构管理中开通）。 */
  setRole: adminQuery
    .input((v: unknown) => v as { userId: number; role: "user" | "tutor" | "admin" | "jiaowu" })
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (input.role === "admin" && !isPlatformAdmin(ctx.user)) {
        throw new Error("仅平台超管可设置管理员");
      }
      /* v200：教务（jiaowu）只能由平台超管设置/取消——涉及跨账号权限，机构管理员暂不设此入口 */
      if (input.role === "jiaowu" && !isPlatformAdmin(ctx.user)) {
        throw new Error("仅平台超管可设置教务角色");
      }
      if (!(await sameOrg(db, ctx.user, input.userId))) throw new Error("该用户不在你的机构内");
      await db.update(users).set({ role: input.role }).where(eq(users.id, input.userId));
      return { ok: true };
    }),

  /** V88：管理员修改用户姓名——同步 users 与学员档案（注册时两端都写了「同学+尾号」占位名），只改一处另一端会显示不一致。 */
  setUserName: adminQuery
    .input((v: unknown) => v as { userId: number; name: string })
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.userId))) throw new Error("该用户不在你的机构内");
      const name = (input.name ?? "").trim();
      if (!name || name.length > 32) throw new Error("姓名需 1～32 个字符");
      await db.update(users).set({ name }).where(eq(users.id, input.userId));
      await db.update(studentProfile).set({ name }).where(eq(studentProfile.userId, input.userId));
      return { ok: true };
    }),

  /**
   * 学员列表：档案 + 测评标签 + 学习概览 + 已分配伴学师。
   * V59：限本机构；V60：超管可看全部；V61：超管可传 orgId 按系统（机构）查看。
   * v200：对教务（jiaowu）开放——只能搜学员（search 支持手机号，但返回号码脱敏）+看分配关系；
   * 其余管理接口对教务一律关闭（staffAdminQuery 白名单见下）。
   */
  students: staffAdminQuery
    .input((v: unknown) => ((v ?? {}) as { orgId?: number | null; search?: string }))
    .query(async ({ ctx, input }) => {
      /* 机构管理员强制本机构；平台超管：orgId 为数字=该系统，空=全部 */
      const scope = ctx.user.orgId ?? input.orgId ?? null;
      const items = await listStudents(getDb(), scope, input.search);
      /* v200：教务看不到完整手机号（搜索已在服务端用真实号码完成匹配） */
      if (ctx.user.role === "jiaowu") return items.map((s) => ({ ...s, phone: maskPhone(s.phone) }));
      return items;
    }),

  /** 学员详情：档案 + 学业目标 + 全部测评（含答题明细）+ 学习数据（V59：限本机构；V60 超管不校验）。 */
  studentDetail: adminQuery
    .input((v: unknown) => v as { userId: number })
    .query(async ({ ctx, input }) => {
      return getStudentDetail(getDb(), input.userId, ctx.user.orgId);
    }),

  /** 伴学师列表：每人名下学员数与学员活跃度（V56：含多对多分配，去重；V59：限本机构；V60 超管看全部；V61 超管可按系统查看）。v200：对教务开放（分配学员时选人用）。 */
  tutors: staffAdminQuery
    .input((v: unknown) => ((v ?? {}) as { orgId?: number | null }))
    .query(async ({ ctx, input }) => {
    const db = getDb();
    const orgId = ctx.user.orgId ?? input.orgId ?? null;
    const tutors =
      orgId == null
        ? await db.select().from(users).where(eq(users.role, "tutor")) // 平台超管：全部机构
        : await db.select().from(users).where(and(eq(users.role, "tutor"), orgScope(orgId)));
    const profiles = await db.select().from(studentProfile);
    const { listStudentTutorLinks } = await import("./tutorAccess");
    const links = await listStudentTutorLinks(db);
    /* v230：附带伴学师所属机构名——平台超管跨机构选人时可区分 */
    const orgRows = await db.select({ id: organizations.id, brandName: organizations.brandName, name: organizations.name }).from(organizations);
    const orgNameMap = new Map(orgRows.map((o) => [o.id, o.brandName || o.name]));
    const attRows = await db
      .select({ userId: attempts.userId, c: sql<number>`count(*)` })
      .from(attempts)
      .groupBy(attempts.userId);
    const attMap = new Map(attRows.map((r) => [r.userId, Number(r.c)]));
    const scopedStudentIds = await listOrgStudentIds(db, orgId);
    return tutors.map((t) => {
      const ids = new Set<number>();
      for (const p of profiles) if (p.tutorId === t.id && (!scopedStudentIds || scopedStudentIds.has(p.userId))) ids.add(p.userId);
      for (const l of links) if (l.tutorUserId === t.id && (!scopedStudentIds || scopedStudentIds.has(l.studentUserId))) ids.add(l.studentUserId);
      const mine = profiles.filter((p) => ids.has(p.userId));
      return {
        id: t.id,
        name: t.name ?? `伴学师${t.id}`,
        createdAt: t.createdAt,
        lastSignInAt: t.lastSignInAt,
        /* v170：其邀请二维码注册的新学员是否默认可看测评报告 */
        inviteReportDefault: t.inviteReportDefault,
        /* v230：所属机构名（平台超管跨机构分配选人用） */
        orgName: t.orgId != null ? (orgNameMap.get(t.orgId) ?? null) : null,
        studentCount: mine.length,
        students: mine.map((p) => ({ userId: p.userId, name: p.name, grade: p.grade })),
        totalAttempts: mine.reduce((s, p) => s + (attMap.get(p.userId) ?? 0), 0),
      };
    });
  }),

  /** v170：设置某伴学师的「邀请学员默认可看报告」——开启后，扫他二维码注册的新学员自动带报告权限。 */
  setTutorInviteReportDefault: adminQuery
    .input((v: unknown) => v as { tutorUserId: number; value: boolean })
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.tutorUserId))) throw new Error("该伴学师不在你的机构内");
      const t = await db.query.users.findFirst({ where: eq(users.id, input.tutorUserId) });
      if (!t || (t.role !== "tutor" && t.role !== "admin")) throw new Error("对方不是伴学师");
      await db.update(users).set({ inviteReportDefault: !!input.value }).where(eq(users.id, input.tutorUserId));
      return { ok: true as const, tutorUserId: input.tutorUserId, value: !!input.value };
    }),

  /** 给学员分配/更换/解除伴学师（tutorId=null 解除）。V56：同步写入多对多分配表。V59：双方须同机构。v200：对教务开放。 */
  assignTutor: staffAdminQuery
    .input((v: unknown) => v as { studentUserId: number; tutorId: number | null })
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.studentUserId))) throw new Error("该学员不在你的机构内");
      if (input.tutorId != null) {
        if (!(await sameOrg(db, ctx.user, input.tutorId))) throw new Error("该伴学师不在你的机构内");
        await assertAssignmentTenant(db, ctx.user, input.studentUserId, input.tutorId);
        const t = await db.query.users.findFirst({ where: eq(users.id, input.tutorId) });
        if (!t || (t.role !== "tutor" && t.role !== "admin")) throw new Error("对方不是伴学师");
      }
      await db
        .update(studentProfile)
        .set({ tutorId: input.tutorId })
        .where(eq(studentProfile.userId, input.studentUserId));
      // 多对多表同步：单选分配 = 全量替换为该伴学师一人（解除 = 清空）
      await db.delete(studentTutor).where(eq(studentTutor.studentUserId, input.studentUserId));
      if (input.tutorId != null) {
        await db.insert(studentTutor).values({ studentUserId: input.studentUserId, tutorUserId: input.tutorId, assignedBy: ctx.user.id });
      }
      return { ok: true };
    }),

  /** v217：批量分配伴学师——把选中的一批学员统一分配给指定伴学师（合并语义：
   *  只覆盖这些伴学师在该学员身上的旧记录，学员已有的其他伴学师不受影响；
   *  学员档案的「主管伴学师」(tutor_id) 仅在为空时补写为第一位。 */
  batchSetStudentTutors: staffAdminQuery
    .input(
      (v: unknown) =>
        v as {
          studentUserIds: number[];
          tutors: { tutorUserId: number; reportAccess?: boolean; expiresAt?: string | null }[];
        },
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const studentIds = [...new Set((input.studentUserIds ?? []).map(Number))].slice(0, 500);
      if (studentIds.length === 0) throw new Error("请先勾选学员");
      const items = (input.tutors ?? []).map((t) => ({
        tutorUserId: Number(t.tutorUserId),
        reportAccess: t.reportAccess !== false,
        expiresAt: typeof t.expiresAt === "string" && t.expiresAt ? new Date(t.expiresAt) : null,
      }));
      if (items.length === 0) throw new Error("请至少选择一位伴学师");
      /* 伴学师校验：角色必须是伴学师/管理员，且在当前操作人的机构范围内 */
      for (const it of items) {
        if (!(await sameOrg(db, ctx.user, it.tutorUserId))) throw new Error(`伴学师 ${it.tutorUserId} 不在你的机构内`);
        const t = await db.query.users.findFirst({ where: eq(users.id, it.tutorUserId) });
        if (!t) throw new Error(`伴学师 ${it.tutorUserId} 不存在`);
        if (t.role !== "tutor" && t.role !== "admin") throw new Error(`「${t.name ?? it.tutorUserId}」当前不是伴学师`);
      }
      const tutorIds = items.map((t) => t.tutorUserId);
      for (const sid of studentIds) {
        if (!(await sameOrg(db, ctx.user, sid))) throw new Error(`学员 ${sid} 不在你的机构内`);
        for (const tutorId of tutorIds) await assertAssignmentTenant(db, ctx.user, sid, tutorId);
        /* 合并：仅重写这些伴学师的记录，保留学员名下其他伴学师 */
        await db.delete(studentTutor).where(and(eq(studentTutor.studentUserId, sid), inArray(studentTutor.tutorUserId, tutorIds)));
        await db.insert(studentTutor).values(
          items.map((t) => ({
            studentUserId: sid,
            tutorUserId: t.tutorUserId,
            reportAccess: t.reportAccess,
            reportAccessExpiresAt: t.expiresAt,
            assignedBy: ctx.user.id,
          })),
        );
        const prof = await db.query.studentProfile.findFirst({ where: eq(studentProfile.userId, sid) });
        if (prof && prof.tutorId == null) {
          await db.update(studentProfile).set({ tutorId: tutorIds[0]! }).where(eq(studentProfile.id, prof.id));
        }
      }
      return { ok: true as const, count: studentIds.length };
    }),

  /** V56：给一个学员分配多位伴学师（全量替换）。第一位写入 tutor_id 作为主管（兼容旧逻辑）。V59：双方须同机构。
   *  v169：支持带报告权限分配——tutors 数组（每人 reportAccess + 有效期），旧版 tutorIds 仍兼容（全部默认无权限→实际按库默认 true）。v200：对教务开放。 */
  setStudentTutors: staffAdminQuery
    .input(
      (v: unknown) =>
        v as {
          studentUserId: number;
          tutorIds?: number[];
          tutors?: { tutorUserId: number; reportAccess?: boolean; expiresAt?: string | null }[];
        },
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.studentUserId))) throw new Error("该学员不在你的机构内");
      /* 新契约：tutors 数组（带权限）；旧契约：tutorIds（不含权限信息，由列默认值决定） */
      const withMeta = Array.isArray(input.tutors)
        ? input.tutors.map((t) => ({
            tutorUserId: Number(t.tutorUserId),
            reportAccess: t.reportAccess !== false,
            expiresAt: typeof t.expiresAt === "string" && t.expiresAt ? new Date(t.expiresAt) : null,
          }))
        : (input.tutorIds ?? []).map((tutorUserId) => ({ tutorUserId, reportAccess: true, expiresAt: null }));
      const seen = new Set<number>();
      const items = withMeta.filter((t) => {
        if (seen.has(t.tutorUserId)) return false;
        seen.add(t.tutorUserId);
        return true;
      });
      const ids = items.map((t) => t.tutorUserId);
      for (const id of ids) {
        if (!(await sameOrg(db, ctx.user, id))) throw new Error(`用户 ${id} 不在你的机构内`);
        await assertAssignmentTenant(db, ctx.user, input.studentUserId, id);
        const t = await db.query.users.findFirst({ where: eq(users.id, id) });
        if (!t) throw new Error(`用户 ${id} 不存在`);
        if (t.role !== "tutor" && t.role !== "admin") throw new Error(`「${t.name ?? id}」当前不是伴学师，请先在总览把该账号设为伴学师，或改选其他伴学师`);
      }
      await db.delete(studentTutor).where(eq(studentTutor.studentUserId, input.studentUserId));
      if (items.length > 0) {
        await db.insert(studentTutor).values(
          items.map((t) => ({
            studentUserId: input.studentUserId,
            tutorUserId: t.tutorUserId,
            reportAccess: t.reportAccess,
            reportAccessExpiresAt: t.expiresAt,
            assignedBy: ctx.user.id,
          })),
        );
      }
      await db
        .update(studentProfile)
        .set({ tutorId: ids[0] ?? null })
        .where(eq(studentProfile.userId, input.studentUserId));
      return { ok: true, tutorIds: ids };
    }),

  /** v169：「分配报告」——给某伴学师（可未分配，自动建立分配关系）开通某学员的报告查看权限，可设有效期。v200：对教务开放。 */
  grantReportAccess: staffAdminQuery
    .input(
      (v: unknown) =>
        v as { studentUserId: number; tutorUserId: number; reportAccess?: boolean; expiresAt?: string | null },
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.studentUserId))) throw new Error("该学员不在你的机构内");
      if (!(await sameOrg(db, ctx.user, input.tutorUserId))) throw new Error("该伴学师不在你的机构内");
      await assertAssignmentTenant(db, ctx.user, input.studentUserId, input.tutorUserId);
      const t = await db.query.users.findFirst({ where: eq(users.id, input.tutorUserId) });
      if (!t || (t.role !== "tutor" && t.role !== "admin")) throw new Error("对方不是伴学师");
      const expiresAt = typeof input.expiresAt === "string" && input.expiresAt ? new Date(input.expiresAt) : null;
      const existing = (
        await db
          .select({ id: studentTutor.id })
          .from(studentTutor)
          .where(and(eq(studentTutor.studentUserId, input.studentUserId), eq(studentTutor.tutorUserId, input.tutorUserId)))
          .limit(1)
      )[0];
      const grant = input.reportAccess !== false;
      if (!grant) {
        const { isInviteeOfTutor } = await import("./tutorAccess");
        if (await isInviteeOfTutor(db, input.tutorUserId, input.studentUserId)) {
          throw new Error("这位学员是扫该伴学师自己的码注册的，报告始终可看；如需限制，请先更换学员的注册渠道");
        }
      }
      if (existing) {
        await db
          .update(studentTutor)
          .set({ reportAccess: grant, reportAccessExpiresAt: expiresAt, assignedBy: ctx.user.id })
          .where(eq(studentTutor.id, existing.id));
      } else {
        await db.insert(studentTutor).values({
          studentUserId: input.studentUserId,
          tutorUserId: input.tutorUserId,
          reportAccess: grant,
          reportAccessExpiresAt: expiresAt,
          assignedBy: ctx.user.id,
        });
      }
      return { ok: true as const, granted: grant, expiresAt };
    }),

  /** 总览：用户数与关键业务量（V59：限本机构；V60：平台超管看全系统合计；V61：超管可传 orgId 按系统查看）。 */
  overview: adminQuery
    .input((v: unknown) => ((v ?? {}) as { orgId?: number | null }))
    .query(async ({ ctx, input }) => {
    const db = getDb();
    const orgId = ctx.user.orgId ?? input.orgId ?? null;
    if (orgId == null) {
      /* 平台超管：全系统总量（不过滤机构） */
      const count = async <T>(table: T): Promise<number> => {
        const rows = await db.select({ c: sql<number>`count(*)` }).from(table as never);
        return Number((rows[0] as { c: number }).c ?? 0);
      };
      const [userCount, attemptCount, errorCount, paperCount, moodCount, previewRows] = await Promise.all([
        count(users),
        count(attempts),
        count(errorLogs),
        count(papers),
        count(moodEntries),
        db
          .select({ c: sql<number>`count(*)` })
          .from(previewSessions)
          .where(eq(previewSessions.completed, true)),
      ]);
      return {
        userCount,
        attemptCount,
        errorCount,
        paperCount,
        moodCount,
        previewCount: Number((previewRows[0] as { c: number }).c ?? 0),
      };
    }
    /* 业务量按用户归属机构统计：业务表 inner join users 过滤 orgId（v190：含无机构用户） */
    const joinCount = async (table: never, col: never): Promise<number> => {
      const rows = await db
        .select({ c: sql<number>`count(*)` })
        .from(table as never)
        .innerJoin(users, eq(col as never, users.id))
        .where(orgScope(orgId));
      return Number((rows[0] as { c: number }).c ?? 0);
    };
    const [userRows, attemptCount, errorCount, paperCount, moodCount, previewRows] = await Promise.all([
      db.select({ c: sql<number>`count(*)` }).from(users).where(orgScope(orgId)),
      joinCount(attempts as never, attempts.userId as never),
      joinCount(errorLogs as never, errorLogs.userId as never),
      joinCount(papers as never, papers.userId as never),
      joinCount(moodEntries as never, moodEntries.userId as never),
      db
        .select({ c: sql<number>`count(*)` })
        .from(previewSessions)
        .innerJoin(users, eq(previewSessions.userId, users.id))
        .where(and(eq(previewSessions.completed, true), orgScope(orgId))),
    ]);
    return {
      userCount: Number((userRows[0] as { c: number }).c ?? 0),
      attemptCount,
      errorCount,
      paperCount,
      moodCount,
      previewCount: Number((previewRows[0] as { c: number }).c ?? 0),
    };
  }),

  /** 用户列表：每人一行的学习概览（V59：限本机构；V60 超管看全部并带机构名；V61 超管可按系统查看；V86：支持按姓名/手机号/邮箱模糊搜索）。 */
  users: adminQuery
    .input((v: unknown) => ((v ?? {}) as { orgId?: number | null; search?: string }))
    .query(async ({ ctx, input }) => {
    const db = getDb();
    const orgId = ctx.user.orgId ?? input.orgId ?? null;
    /* V86：模糊搜索——转义 LIKE 通配符后按姓名/手机号/邮箱匹配 */
    const kw = input.search?.trim();
    const likeKw = kw ? `%${kw.replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
    const searchCond = likeKw
      ? or(like(users.name, likeKw), like(users.phone, likeKw), like(users.email, likeKw))
      : undefined;
    /* v96：已软删的学员不进用户列表（在回收站里）；v190：机构管理员范围 = 本机构 + 无机构用户 */
    const notDeleted = isNull(users.deletedAt);
    const whereCond =
      orgId == null
        ? and(notDeleted, searchCond)
        : and(orgScope(orgId), notDeleted, searchCond);
    const allUsers =
      orgId == null
        ? await db.select().from(users).where(whereCond).orderBy(desc(users.createdAt)) // 平台超管：全部机构
        : await db.select().from(users).where(whereCond).orderBy(desc(users.createdAt));
    /* V60：机构名映射（超管看全量时分辨归属） */
    const orgRows = await db.select().from(organizations);
    const orgNameMap = new Map(orgRows.map((o) => [o.id, o.brandName]));
    const [errRows, attRows, planRows] = await Promise.all([
      db.select({ userId: errorLogs.userId, c: sql<number>`count(*)` }).from(errorLogs).groupBy(errorLogs.userId),
      db.select({ userId: attempts.userId, c: sql<number>`count(*)` }).from(attempts).groupBy(attempts.userId),
      db.select({ userId: dailyPlans.userId, c: sql<number>`count(*)` }).from(dailyPlans).groupBy(dailyPlans.userId),
    ]);
    const errMap = new Map(errRows.map((r) => [r.userId, Number(r.c)]));
    const attMap = new Map(attRows.map((r) => [r.userId, Number(r.c)]));
    const planMap = new Map(planRows.map((r) => [r.userId, Number(r.c)]));
    return allUsers.map((u) => ({
      id: u.id,
      name: u.name ?? "未命名",
      email: u.email,
      phone: u.phone,
      role: u.role,
      createdAt: u.createdAt,
      lastSignInAt: u.lastSignInAt,
      orgName: u.orgId != null ? (orgNameMap.get(u.orgId) ?? null) : null,
      errors: errMap.get(u.id) ?? 0,
      attempts: attMap.get(u.id) ?? 0,
      plans: planMap.get(u.id) ?? 0,
    }));
  }),

  /** 单个用户详情：基础信息 + 最近动态（仅聚合，不看树洞内容，保护隐私）。V59：限本机构。 */
  userDetail: adminQuery
    .input((v: unknown) => v as { userId: number })
    .query(async ({ ctx, input }) => {
      const db = getDb();
      if (!(await sameOrg(db, ctx.user, input.userId))) throw new Error("该用户不在你的机构内");
      const u = await db.query.users.findFirst({ where: eq(users.id, input.userId) });
      if (!u) throw new Error("用户不存在");
      const recentAttempts = await db
        .select({ createdAt: attempts.createdAt, correct: attempts.correct, stage: attempts.stage })
        .from(attempts)
        .where(eq(attempts.userId, input.userId))
        .orderBy(desc(attempts.createdAt))
        .limit(20);
      const moodRecent = await db
        .select({ mood: moodEntries.mood, createdAt: moodEntries.createdAt })
        .from(moodEntries)
        .where(eq(moodEntries.userId, input.userId))
        .orderBy(desc(moodEntries.createdAt))
        .limit(7);
      const previews = await db
        .select({ id: previewSessions.id })
        .from(previewSessions)
        .where(and(eq(previewSessions.userId, input.userId), eq(previewSessions.completed, true)));
      return {
        user: { id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt, lastSignInAt: u.lastSignInAt },
        recentAttempts,
        moodRecent,
        previewsDone: previews.length,
      };
    }),
});
