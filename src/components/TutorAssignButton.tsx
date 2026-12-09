import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UserPlus, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import ReportExpirySelect from "./ReportExpirySelect";

/**
 * V56：学员-伴学师多对多分配（仅管理员）。
 * v167：面板改 portal 固定定位——原先 absolute 定位在表格行内，会被表格容器 overflow 裁剪盖住。
 * v169：每位伴学师增加「报告权限」开关与有效期（B 端付费控制）——
 *   是 = 可看本学员的测评报告/解析；否 = 只能看到做了哪些测评。默认有效期永久。
 */
export default function TutorAssignButton({
  studentUserId,
  tutors,
  assigned,
  tutorLabel = "伴学师",
}: {
  studentUserId: number;
  /** 全部伴学师选项（orgName：平台超管跨机构选人时标注所属机构） */
  tutors: { id: number; name: string; orgName?: string | null }[];
  /** 当前已分配的伴学师（含报告权限与有效期） */
  assigned: { id: number; name: string; reportAccess?: boolean; reportAccessExpiresAt?: Date | string | null }[];
  /** v220.2：角色称谓（学校版传「指导老师」，机构版默认「伴学师」） */
  tutorLabel?: string;
}) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  /* v169：报告权限设置 tutorId → { report, expiresAt } */
  const [access, setAccess] = useState<Record<number, { report: boolean; expiresAt: string | null }>>({});
  const anchorRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const save = trpc.admin.setStudentTutors.useMutation({
    onSuccess: () => {
      utils.admin.students.invalidate();
      utils.admin.tutors.invalidate();
      setOpen(false);
    },
  });

  // 打开时按当前分配初始化勾选与权限（避免渲染期 effect 反复重置用户选择）
  // v215：只保留当前仍是伴学师的勾选——已换角色/被合并的失效分配不再隐形带入保存请求
  const toggleOpen = () => {
    if (!open) {
      setSelected(assigned.map((t) => t.id).filter((id) => tutors.some((t) => t.id === id)));
      const init: Record<number, { report: boolean; expiresAt: string | null }> = {};
      for (const t of assigned) {
        init[t.id] = {
          report: t.reportAccess !== false,
          expiresAt: t.reportAccessExpiresAt ? new Date(t.reportAccessExpiresAt as string | Date).toISOString() : null,
        };
      }
      setAccess(init);
    }
    setOpen((v) => !v);
  };

  /* 面板打开后：按按钮位置定坐标，下方放不下（或被视口底边裁）就向上翻 */
  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const panelH = panelRef.current?.offsetHeight ?? 300;
    const panelW = Math.min(600, window.innerWidth - 16);
    const gap = 6;
    let top = rect.bottom + gap;
    if (top + panelH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - panelH - gap);
    }
    const left = Math.min(Math.max(8, rect.right - panelW), window.innerWidth - panelW - 8);
    setPos({ top, left });
  }, [open, tutors.length]);

  /* 点面板外 / Esc / 页面滚动 → 关闭；面板内部滚动必须保留，否则会无法看完伴学师 */
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      if (anchorRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onScroll = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { capture: true });
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [open]);

  const accessOf = (id: number) => access[id] ?? { report: true, expiresAt: null };

  return (
    <span ref={anchorRef} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        title={`分配${tutorLabel}（可多选，可设置报告权限）`}
        onClick={toggleOpen}
        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
          assigned.length > 0
            ? "border-transparent bg-brand font-semibold text-white shadow-sm"
            : "border-border bg-cream text-olive-soft hover:border-lime"
        }`}
      >
        <UserPlus size={13} />
        {assigned.length > 0 ? `${tutorLabel} ${assigned.length}` : `分配${tutorLabel}`}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden" }}
            className="fixed z-[90] flex max-h-[calc(100vh-16px)] w-[600px] max-w-[calc(100vw-16px)] flex-col rounded-xl border border-border bg-cream-card p-3 shadow-lg"
          >
            <span className="flex shrink-0 items-center justify-between">
              <span className="text-[12px] font-bold text-olive">分配给哪些{tutorLabel}？</span>
              <button onClick={() => setOpen(false)} className="rounded p-0.5 text-olive-mute hover:text-olive">
                <X size={14} />
              </button>
            </span>
            <span
              data-testid="tutor-picker-list"
              className="mt-2 grid max-h-[55vh] min-h-0 grid-cols-2 content-start items-start gap-1.5 overflow-y-auto pr-1"
            >
              {tutors.length === 0 && (
                <span className="col-span-2 text-[12px] text-olive-mute">还没有{tutorLabel}，请先在「总览」里设置。</span>
              )}
              {tutors.map((t) => {
                const on = selected.includes(t.id);
                const acc = accessOf(t.id);
                return (
                  <span
                    key={t.id}
                    className={`min-w-0 rounded-lg border px-2.5 py-1.5 ${
                      on ? "border-transparent bg-brand/10" : "border-border bg-cream"
                    }`}
                  >
                    <label className="flex cursor-pointer flex-wrap items-center gap-2 text-[12.5px]">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          setSelected((s) => (on ? s.filter((id) => id !== t.id) : [...s, t.id]));
                          if (!on && !access[t.id]) setAccess((a) => ({ ...a, [t.id]: { report: true, expiresAt: null } }));
                        }}
                        className="shrink-0 accent-[#52A965]"
                      />
                      <span className={`min-w-0 ${on ? "font-semibold text-olive" : "text-olive-soft"}`}>{t.name}</span>
                      {t.orgName && (
                        <span className="max-w-full rounded-full bg-lime-pale px-1.5 py-px text-[10.5px] text-olive-mute">{t.orgName}</span>
                      )}
                    </label>
                    {on && (
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                        <span className="text-[11px] text-olive-mute">报告：</span>
                        <button
                          type="button"
                          onClick={() => setAccess((a) => ({ ...a, [t.id]: { ...acc, report: !acc.report } }))}
                          className={`rounded-full px-2 py-px text-[11px] font-semibold ${
                            acc.report ? "bg-brand text-white" : "bg-cream-card text-olive-mute ring-1 ring-border"
                          }`}
                        >
                          {acc.report ? "可看报告" : "不可看"}
                        </button>
                        {acc.report && (
                          <ReportExpirySelect
                            compact
                            value={acc.expiresAt}
                            onChange={(iso) => setAccess((a) => ({ ...a, [t.id]: { ...acc, expiresAt: iso } }))}
                          />
                        )}
                      </span>
                    )}
                  </span>
                );
              })}
            </span>
            <span data-testid="tutor-picker-footer" className="mt-2.5 flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-cream-card pt-2.5">
              <button
                onClick={() =>
                  save.mutate({
                    studentUserId,
                    tutors: selected.map((id) => ({
                      tutorUserId: id,
                      reportAccess: accessOf(id).report,
                      expiresAt: accessOf(id).expiresAt,
                    })),
                  })
                }
                disabled={save.isPending}
                className="rounded-lg bg-brand px-3 py-1.5 text-[12px] font-semibold text-cream hover:bg-lime disabled:opacity-40"
              >
                {save.isPending ? "保存中…" : "保存"}
              </button>
              <button onClick={() => setOpen(false)} className="text-[12px] text-olive-mute hover:text-olive">
                取消
              </button>
              {save.error && <span className="text-[11px] text-terra">{save.error.message}</span>}
            </span>
          </div>,
          document.body,
        )}
    </span>
  );
}
