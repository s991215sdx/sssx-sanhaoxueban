import { and, eq, inArray, isNull } from "drizzle-orm";
import { inviteChannels, inviteRegistrations, studentProfile, studentTutor, users, type User } from "@db/schema";

type Db = ReturnType<typeof import("./queries/connection").getDb>;

/**
 * 读取全部学员-伴学师分配记录。
 * 容错：迁移 0020 是后台非阻塞执行的，若 student_tutor 尚未建好（或任何原因查询失败），
 * 退化为空数组——学员列表只按主管伴学师展示，保证页面可用；保存分配时仍会明确报错。
 */
export async function listStudentTutorLinks(db: Db): Promise<{ studentUserId: number; tutorUserId: number }[]> {
  try {
    const rows = await db
      .select({ studentUserId: studentTutor.studentUserId, tutorUserId: studentTutor.tutorUserId })
      .from(studentTutor);
    return rows;
  } catch {
    return [];
  }
}

/** v169：分配记录 + 报告权限（容错：迁移未跑完时退化为「有记录但无权限信息」= 默认放行，兼容存量）。 */
export type TutorLink = {
  studentUserId: number;
  tutorUserId: number;
  reportAccess: boolean | null;
  reportAccessExpiresAt: Date | null;
};

export async function listTutorLinksWithAccess(db: Db): Promise<TutorLink[]> {
  try {
    return await db
      .select({
        studentUserId: studentTutor.studentUserId,
        tutorUserId: studentTutor.tutorUserId,
        reportAccess: studentTutor.reportAccess,
        reportAccessExpiresAt: studentTutor.reportAccessExpiresAt,
      })
      .from(studentTutor);
  } catch {
    const links = await listStudentTutorLinks(db);
    return links.map((l) => ({ ...l, reportAccess: null, reportAccessExpiresAt: null }));
  }
}

/** v297：学员是否经该伴学师自己的邀请码注册。 */
export async function isInviteeOfTutor(db: Db, tutorUserId: number, studentUserId: number): Promise<boolean> {
  try {
    const row = await db
      .select({ id: inviteRegistrations.id })
      .from(inviteRegistrations)
      .innerJoin(inviteChannels, eq(inviteChannels.id, inviteRegistrations.channelId))
      .where(and(eq(inviteRegistrations.userId, studentUserId), eq(inviteChannels.tutorId, tutorUserId)))
      .limit(1);
    return row.length > 0;
  } catch {
    return false;
  }
}

/**
 * v169：某伴学师对某学员的测评报告查看权限。
 * report_access=true 且（未设有效期或尚未到期）→ allowed。
 * v170 修正：查不到分配记录 → 放行（存量主管/渠道关系早于 v169，无显式记录不收紧）。
 * v297：经伴学师自己的码注册的学员，该伴学师始终可看完整报告，不受分配记录开关限制。
 */
export async function getTutorReportAccess(
  db: Db,
  tutorUserId: number,
  studentUserId: number,
): Promise<{ allowed: boolean; expiresAt: Date | null; via: "invite" | "legacy" | "grant" }> {
  if (await isInviteeOfTutor(db, tutorUserId, studentUserId)) {
    return { allowed: true, expiresAt: null, via: "invite" };
  }
  try {
    const row = (
      await db
        .select({
          reportAccess: studentTutor.reportAccess,
          reportAccessExpiresAt: studentTutor.reportAccessExpiresAt,
        })
        .from(studentTutor)
        .where(and(eq(studentTutor.studentUserId, studentUserId), eq(studentTutor.tutorUserId, tutorUserId)))
        .limit(1)
    )[0];
    if (!row) return { allowed: true, expiresAt: null, via: "legacy" }; // 存量关系：无显式记录不收紧
    if (!row.reportAccess) return { allowed: false, expiresAt: row.reportAccessExpiresAt ?? null, via: "grant" };
    const exp = row.reportAccessExpiresAt;
    if (exp && exp.getTime() <= Date.now()) return { allowed: false, expiresAt: exp, via: "grant" };
    return { allowed: true, expiresAt: exp ?? null, via: "grant" };
  } catch {
    /* 迁移未就绪：放行（兼容存量），迁好后自动收紧 */
    return { allowed: true, expiresAt: null, via: "legacy" };
  }
}

/**
 * v99：扫某伴学师自己的注册二维码注册的学员 userId 集合
 * （invite_channels.tutor_id = 该伴学师 → 经此渠道注册的 invite_registrations.user_id）。
 */
export async function listInviteeStudentIds(db: Db, tutorUserId: number): Promise<Set<number>> {
  try {
    const chans = await db
      .select({ id: inviteChannels.id })
      .from(inviteChannels)
      .where(eq(inviteChannels.tutorId, tutorUserId));
    const ids = chans.map((c) => c.id);
    if (ids.length === 0) return new Set();
    const regs = await db
      .select({ userId: inviteRegistrations.userId })
      .from(inviteRegistrations)
      .where(inArray(inviteRegistrations.channelId, ids));
    return new Set(regs.map((r) => r.userId));
  } catch {
    return new Set();
  }
}

/**
 * v300：平台超管明确授权的跨机构学员 ID。
 * assigned_by 必须仍对应 org_id IS NULL 的管理员；历史无授权人的关系不放大权限。
 */
export async function listPlatformGrantedStudentIds(db: Db, tutorUserId: number): Promise<Set<number>> {
  const rows = await db
    .select({ studentUserId: studentTutor.studentUserId })
    .from(studentTutor)
    .innerJoin(users, eq(studentTutor.assignedBy, users.id))
    .where(and(
      eq(studentTutor.tutorUserId, tutorUserId),
      eq(users.role, "admin"),
      isNull(users.orgId),
    ));
  return new Set(rows.map((row) => row.studentUserId));
}

/**
 * 判定某学员是否属于当前伴学师身份的名下。
 * 同机构沿用主管／分配／本身份邀请关系；跨机构只认平台超管明确授权的分配记录。
 * 无机构旧学员只对实际关联的当前身份可见，不会因关系查询而公开给其他机构。
 */
export async function isMyStudent(
  db: Db,
  tutor: Pick<User, "id" | "orgId">,
  studentUserId: number,
): Promise<boolean> {
  const student = (await db.select({ orgId: users.orgId }).from(users).where(eq(users.id, studentUserId)).limit(1))[0];
  if (!student) return false;
  const tutorUserId = tutor.id;
  if (tutor.orgId != null && student.orgId != null && student.orgId !== tutor.orgId) {
    const granted = await db
      .select({ id: studentTutor.id })
      .from(studentTutor)
      .innerJoin(users, eq(studentTutor.assignedBy, users.id))
      .where(and(
        eq(studentTutor.studentUserId, studentUserId),
        eq(studentTutor.tutorUserId, tutorUserId),
        eq(users.role, "admin"),
        isNull(users.orgId),
      ))
      .limit(1);
    return granted.length > 0;
  }
  const p = (
    await db
      .select({ tutorId: studentProfile.tutorId })
      .from(studentProfile)
      .where(eq(studentProfile.userId, studentUserId))
      .limit(1)
  )[0];
  if (p?.tutorId === tutorUserId) return true;
  const link = await db
    .select({ id: studentTutor.id })
    .from(studentTutor)
    .where(and(eq(studentTutor.studentUserId, studentUserId), eq(studentTutor.tutorUserId, tutorUserId)))
    .limit(1);
  if (link.length > 0) return true;
  return (await listInviteeStudentIds(db, tutorUserId)).has(studentUserId);
}
