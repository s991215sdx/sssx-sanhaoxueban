/** 测评报告日期：只取结果记录写入时间，绝不取查看／打印时的当前日期。 */
export type AssessmentDateInput = Date | string | number | null | undefined;
export type AssessmentDatedRecord = { kind: string; createdAt: AssessmentDateInput };

const SHANGHAI = "Asia/Shanghai";
const DATE_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: SHANGHAI,
  year: "numeric",
  month: "long",
  day: "numeric",
});
const PARTS_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: SHANGHAI,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function timestamp(value: AssessmentDateInput): number | null {
  if (value == null || value === "") return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** 按中国时区显示真实测评日期；无有效记录时返回 undefined，由页面显示“—”。 */
export function formatAssessmentDate(value: AssessmentDateInput): string | undefined {
  const ms = timestamp(value);
  return ms == null ? undefined : DATE_FORMAT.format(new Date(ms));
}

/** 综合报告使用其组成测评中最近一条的真实记录时间；kinds 可限定组成测评。 */
export function latestAssessmentDate(records: readonly AssessmentDatedRecord[], kinds?: readonly string[]): string | undefined {
  const allowed = kinds ? new Set(kinds) : null;
  let latestMs = Number.NEGATIVE_INFINITY;
  let latestValue: AssessmentDateInput;
  for (const record of records) {
    if (allowed && !allowed.has(record.kind)) continue;
    const ms = timestamp(record.createdAt);
    if (ms == null || ms <= latestMs) continue;
    latestMs = ms;
    latestValue = record.createdAt;
  }
  return latestMs === Number.NEGATIVE_INFINITY ? undefined : formatAssessmentDate(latestValue);
}

/** 报告编号使用的 YYYYMMDD，与封面日期保持同一记录、同一时区。 */
export function compactAssessmentDate(value: AssessmentDateInput): string | undefined {
  const ms = timestamp(value);
  if (ms == null) return undefined;
  const parts = Object.fromEntries(PARTS_FORMAT.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return parts.year && parts.month && parts.day ? `${parts.year}${parts.month}${parts.day}` : undefined;
}
