/**
 * v96：学员删除 / 回收站。
 * 软删 = users.deleted_at 打时间戳：学员从所有列表消失、无法登录（middleware 拦截），
 * 数据保留 1 个月（RETENTION_MS）——期间可在回收站一键恢复；
 * 到期未恢复则由 purgeExpiredStudents 物理清除该学员的全部数据（惰性触发：
 * 服务启动时 + 每次打开回收站时各扫一遍）。
 */
import { eq, isNotNull } from "drizzle-orm";
import {
  academicRecords,
  assessmentResults,
  attempts,
  dailyPlans,
  errorLogs,
  guideSessions,
  mastery,
  moodEntries,
  papers,
  previewSessions,
  recordings,
  studentPrescriptions,
  studentProfile,
  studentTutor,
  tutorSessions,
  users,
} from "@db/schema";

type Db = ReturnType<typeof import("./queries/connection").getDb>;

/** v301：删除后保留 1 个月（按 30 天计），到期物理清除。 */
export const RETENTION_DAYS = 30;
export const RETENTION_MS = RETENTION_DAYS * 24 * 3600 * 1000;

/** 独立成纯函数，确保到期边界有回归测试；等于 30 天整也立即清理。 */
export function isRetentionExpired(deletedAt: Date, now = Date.now()): boolean {
  return now - deletedAt.getTime() >= RETENTION_MS;
}

/** 该学员数据所在的全部业务表（student_tutor/student_prescriptions 走 studentUserId 单独删，users 本体最后删）。 */
const USER_DATA_TABLES = [
  studentProfile,
  assessmentResults,
  academicRecords,
  attempts,
  dailyPlans,
  errorLogs,
  guideSessions,
  mastery,
  moodEntries,
  papers,
  previewSessions,
  recordings,
  tutorSessions,
] as const;

/** 物理清除单个学员的全部数据（不可恢复）。 */
export async function purgeStudent(db: Db, userId: number): Promise<void> {
  for (const t of USER_DATA_TABLES) {
    await db.delete(t).where(eq((t as { userId?: unknown }).userId as never, userId) as never);
  }
  await db.delete(studentTutor).where(eq(studentTutor.studentUserId, userId));
  await db.delete(studentPrescriptions).where(eq(studentPrescriptions.studentUserId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

/** 惰性清理：把保留期超期仍未恢复的已删学员物理清除，返回清除人数。 */
export async function purgeExpiredStudents(db: Db): Promise<number> {
  const rows = await db
    .select({ id: users.id, deletedAt: users.deletedAt })
    .from(users)
    .where(isNotNull(users.deletedAt));
  const now = Date.now();
  let purged = 0;
  for (const r of rows) {
    if (r.deletedAt && isRetentionExpired(r.deletedAt, now)) {
      await purgeStudent(db, r.id);
      purged++;
    }
  }
  return purged;
}

export type DeletedStudentItem = {
  userId: number;
  name: string;
  phone: string | null;
  grade: string | null;
  deletedAt: Date;
  /** 距物理清除还剩的完整天数（0 = 今天内随时可能被清） */
  remainingDays: number;
  /** 执行删除的操作者（v99；null=未知/旧数据） */
  deletedBy: number | null;
  deletedByName: string | null;
};

/**
 * 回收站列表：已软删、仍有学员档案的用户（只列学员，不列伴学师/管理员）。
 * v99：附带删除人，供「谁删的」可见性与页面展示。
 */
export async function listDeletedStudents(db: Db, orgId?: number | null): Promise<DeletedStudentItem[]> {
  const deletedUsers = await db
    .select()
    .from(users)
    .where(isNotNull(users.deletedAt));
  const profiles = await db.select().from(studentProfile);
  const { listUnboundOrgStudentIds } = await import("./tenant");
  const legacyIds = orgId == null ? null : await listUnboundOrgStudentIds(db, orgId);
  const profileByUser = new Map(profiles.map((p) => [p.userId, p]));
  const nameMap = new Map(deletedUsers.map((u) => [u.id, u.name ?? `用户${u.id}`]));
  const now = Date.now();
  return deletedUsers
    .filter((u) => u.deletedAt != null)
    .filter((u) => profileByUser.has(u.id))
    .filter((u) => orgId == null || u.orgId === orgId || (u.orgId == null && legacyIds?.has(u.id)))
    .map((u) => {
      const p = profileByUser.get(u.id)!;
      const deletedAt = u.deletedAt!;
      const remainingMs = deletedAt.getTime() + RETENTION_MS - now;
      return {
        userId: u.id,
        name: p.name || u.name || "未命名",
        phone: u.phone ?? null,
        grade: p.grade,
        deletedAt,
        remainingDays: Math.max(0, Math.ceil(remainingMs / (24 * 3600 * 1000))),
        deletedBy: u.deletedBy ?? null,
        deletedByName: u.deletedBy != null ? (nameMap.get(u.deletedBy) ?? `用户${u.deletedBy}`) : null,
      };
    })
    .sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

/**
 * v99：伴学师在回收站可见的学员范围——命中任一即可：
 * ① 自己执行的删除（users.deleted_by = 我）；
 * ② 名下学员（主管伴学师 或 student_tutor 分配）；
 * ③ 扫我自己的注册二维码注册的学员。
 */
export async function visibleDeletedStudentIds(
  db: Db,
  tutor: { id: number; orgId: number | null },
): Promise<Set<number>> {
  const { listStudentTutorLinks, listInviteeStudentIds } = await import("./tutorAccess");
  const tutorUserId = tutor.id;
  const visible = new Set<number>();
  const [links, invitees, deletedRows, profiles] = await Promise.all([
    listStudentTutorLinks(db),
    listInviteeStudentIds(db, tutorUserId),
    db.select({ id: users.id, orgId: users.orgId, deletedBy: users.deletedBy }).from(users).where(isNotNull(users.deletedAt)),
    db.select({ userId: studentProfile.userId, tutorId: studentProfile.tutorId }).from(studentProfile),
  ]);
  const inCurrentOrg = (userId: number) => {
    const student = deletedRows.find((row) => row.id === userId);
    return !!student && (tutor.orgId == null || student.orgId == null || student.orgId === tutor.orgId);
  };
  const primaryOf = new Map(profiles.filter((p) => p.tutorId != null).map((p) => [p.userId, p.tutorId!]));
  for (const l of links) if (l.tutorUserId === tutorUserId) visible.add(l.studentUserId);
  for (const id of invitees) visible.add(id);
  for (const r of deletedRows) {
    if (r.deletedBy === tutorUserId) visible.add(r.id);
    if (primaryOf.get(r.id) === tutorUserId) visible.add(r.id);
  }
  return new Set([...visible].filter(inCurrentOrg));
}
