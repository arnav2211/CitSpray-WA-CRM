import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useCompany } from "@/context/CompanyContext";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Target, Phone, WhatsappLogo, MapPin, Globe, CaretDown, CaretUp, MagnifyingGlass, Warning, Sparkle, ArrowsClockwise } from "@phosphor-icons/react";

/* Special calling (Fragvansh): hand-picked call lists. The status is worked out by the CRM:
   from the phone's call log (called / connected) and from the AI reading the call recordings
   (interested, quote sent, lost, and WHY there is no order yet). The executive only writes
   her remark; the AI's view sits next to it so the two can be compared. */

const STAGE = {
  new: { label: "Not called", cls: "bg-gray-100 text-gray-700 border-gray-300" },
  no_answer: { label: "No answer", cls: "bg-gray-200 text-gray-800 border-gray-400" },
  call_later: { label: "Call later", cls: "bg-[#F0F4FF] text-[#002FA7] border-[#002FA7]/40" },
  talked: { label: "Talked", cls: "bg-sky-100 text-sky-800 border-sky-300" },
  interested: { label: "Interested", cls: "bg-amber-100 text-amber-800 border-amber-300" },
  sample_sent: { label: "Sample sent", cls: "bg-orange-100 text-orange-800 border-orange-300" },
  quote_sent: { label: "Quote sent", cls: "bg-purple-100 text-purple-800 border-purple-300" },
  negotiation: { label: "Negotiation", cls: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300" },
  won: { label: "Order won", cls: "bg-[#0A7A35] text-white border-[#0A7A35]" },
  lost: { label: "Lost", cls: "bg-[#FDECEC] text-[#B00000] border-[#B00000]/40" },
};
const STUCK = {
  price_high: "Price too high", has_supplier: "Already has a supplier", no_requirement: "No requirement now",
  small_qty: "Quantity too small", wants_sample: "Waiting for sample", wants_credit: "Wants credit",
  owner_not_available: "Owner / buyer not available", quality_doubt: "Doubt about quality",
  transport: "Transport / delivery issue", not_reachable: "Not reachable", wrong_number: "Wrong number", other: "Other",
};
// How good a prospect is, once we have spoken to them.
const GRADE = {
  A: { label: "Interested now", cls: "bg-[#0A7A35] text-white border-[#0A7A35]" },
  B: { label: "Interested later", cls: "bg-amber-100 text-amber-900 border-amber-400" },
  C: { label: "Uses it, not buying from us", cls: "bg-sky-100 text-sky-900 border-sky-400" },
  D: { label: "No requirement", cls: "bg-gray-200 text-gray-700 border-gray-400" },
};
const OPEN = ["no_answer", "call_later", "talked", "interested", "sample_sent", "quote_sent", "negotiation"];
const fmtDay = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
const fmtAt = (s) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const mins = (s) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s || 0}s`);
const inr = (n) => "₹" + Math.round(n || 0).toLocaleString("en-IN");
const dayPlus = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

const SRC = { manual: "set by hand", ai: "by AI from the call", calls: "from call log" };

const VIEWS = [
  ["todo", "To do now"], ["new", "Not called"], ["open", "In progress"], ["hot", "Interested → Negotiation"],
  ["differs", "AI and remark differ"], ["won", "Won"], ["lost", "Lost"], ["all", "All"], ["report", "Calling report"],
];
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;

export default function SpecialCalling() {
  const { user } = useAuth();
  const { company } = useCompany();
  const isAdmin = user?.role === "admin";
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [listId, setListId] = useState("");
  const [view, setView] = useState("todo");
  const [stuckF, setStuckF] = useState("");
  const [gradeF, setGradeF] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [showReport, setShowReport] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/special-calling", { params: listId ? { list_id: listId } : {} });
      setData(data);
    } catch (e) { toast.error(errMsg(e)); setData({ lists: [], rows: [] }); }
  }, [listId]);
  useEffect(() => { if (company === "fragvansh") load(); }, [load, company]);

  const today = data?.report?.today || dayPlus(0);
  const rows = useMemo(() => {
    let r = data?.rows || [];
    const s = q.trim().toLowerCase();
    if (s) r = r.filter((x) => [x.name, x.area, x.contact, x.segment, ...(x.phones || [])].join(" ").toLowerCase().includes(s));
    if (stuckF) r = r.filter((x) => x.stuck_reason === stuckF);
    if (gradeF) r = r.filter((x) => (gradeF === "none" ? x.calls_connected > 0 && !x.grade : x.grade === gradeF));
    if (view === "report") {
      const g = (x) => (x.grade ? "ABCD".indexOf(x.grade) : x.calls_connected ? 4 : 5);
      return r.filter((x) => x.calls > 0).sort((a, b) => g(a) - g(b) || (b.last_call_at || "").localeCompare(a.last_call_at || ""));
    }
    if (view === "todo") r = r.filter((x) => x.stage === "new" || (OPEN.includes(x.stage) && (!x.next_at || x.next_at <= today)));
    else if (view === "new") r = r.filter((x) => x.stage === "new");
    else if (view === "open") r = r.filter((x) => OPEN.includes(x.stage));
    else if (view === "hot") r = r.filter((x) => ["interested", "sample_sent", "quote_sent", "negotiation"].includes(x.stage));
    else if (view === "won" || view === "lost") r = r.filter((x) => x.stage === view);
    else if (view === "differs") r = r.filter((x) => x.ai?.remark_matches === false);
    if (view === "todo") {
      const rank = (x) => (x.stage !== "new" && x.next_at && x.next_at <= today ? 0 : x.stage !== "new" ? 1 : 2);
      r = [...r].sort((a, b) => rank(a) - rank(b) || (a.next_at || "9").localeCompare(b.next_at || "9") || a.sr - b.sr);
    }
    return r;
  }, [data, q, view, stuckF, gradeF, today]);

  const lastRemark = (x) => { const m = (x.remarks || [])[(x.remarks || []).length - 1]; return m ? m.text : ""; };
  const downloadReport = () => {
    const head = ["Grade", "Company", "Segment", "Area", "Phones", "Calls", "Connected", "Talk (s)", "Last call", "Status", "Stuck on", "AI: why no order", "AI: customer wants", "AI: do next", "Her remark", "Next call"];
    const lines = rows.map((x) => [x.grade ? `${x.grade} - ${GRADE[x.grade].label}` : (x.calls_connected ? "Not graded" : "Not reached"), x.name, x.segment, x.area, (x.phones || []).join(" / "), x.calls, x.calls_connected, x.talk_seconds, fmtAt(x.last_call_at), STAGE[x.stage]?.label, STUCK[x.stuck_reason] || "", x.ai?.why, x.ai?.wants, x.ai?.next_action, lastRemark(x), x.next_at].map(csvCell).join(","));
    const blob = new Blob(["\ufeff" + [head.map(csvCell).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `special-calling-report-${today}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const setGrade = async (r, g) => {
    setBusy(true);
    try { await api.post(`/special-calling/${r.id}/update`, { grade: g }); toast.success(g ? `Marked ${g}` : "Grade is automatic again"); load(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  const openRow = (r) => {
    if (open === r.id) { setOpen(null); return; }
    setOpen(r.id);
    setDraft({ fix: false, stage: r.stage || "new", stuck_reason: r.stuck_source === "ai" ? "" : (r.stuck_reason || ""), next_at: r.next_source === "auto" ? "" : (r.next_at || ""), remark: "", order_value: r.order_value || "", add_phone: "" });
  };
  const analyse = async (r) => {
    setBusy(true);
    try { await api.post(`/special-calling/${r.id}/analyse`); toast.success("AI read the calls again"); load(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };
  const backToAuto = async (r) => {
    setBusy(true);
    try { await api.post(`/special-calling/${r.id}/update`, { auto: true }); toast.success("Status is automatic again"); setOpen(null); load(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };
  const save = async (r) => {
    const body = {};
    if (draft.remark.trim()) body.remark = draft.remark;
    if (draft.add_phone.trim()) body.add_phone = draft.add_phone.trim();
    if (draft.next_at && draft.next_at !== r.next_at) body.next_at = draft.next_at;
    if (draft.fix) {
      if (draft.stage === "lost" && !draft.stuck_reason) { toast.error("Choose why it was lost"); return; }
      body.stage = draft.stage;
      body.stuck_reason = draft.stuck_reason;
      if (draft.stage === "won" && draft.order_value !== "") body.order_value = Number(draft.order_value) || 0;
    }
    if (Object.keys(body).length === 0) { toast.error("Write a remark first"); return; }
    setBusy(true);
    try {
      await api.post(`/special-calling/${r.id}/update`, body);
      toast.success(body.remark ? "Saved. The AI will compare it with the call." : "Saved");
      setOpen(null);
      load();
      if (body.remark) setTimeout(load, 20000);
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  if (company !== "fragvansh") {
    return <div className="p-8 text-sm text-gray-600" data-testid="special-calling-page">Special calling is only in Fragvansh. Switch the company to Fragvansh to open it.</div>;
  }
  if (!data) return <div className="p-8 text-sm text-gray-500">Loading...</div>;
  const rep = data.report;

  return (
    <div className="p-4 md:p-8 space-y-4" data-testid="special-calling-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold flex items-center gap-1.5"><Target size={12} weight="bold" /> Fragvansh</div>
          <h1 className="font-chivo font-black text-2xl md:text-4xl">Special calling</h1>
          <p className="text-xs text-gray-600 mt-1 max-w-3xl">
            Hand-picked companies to call. Just call and write your remark. The status fills in by itself: from the phone's call log,
            and from the AI listening to the recorded call, which also says why there is no order yet.
          </p>
        </div>
        {data.lists.length > 0 && (
          <select value={data.list_id || ""} onChange={(e) => { setListId(e.target.value); setOpen(null); }}
            className="border border-gray-300 px-2 py-2 text-sm bg-white max-w-full" data-testid="special-list-select">
            {data.lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}
          </select>
        )}
      </div>

      {data.lists.length === 0 && (
        <div className="border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500">No call list has been loaded yet.</div>
      )}

      {rep && (
        <div className="border border-gray-200 bg-white" data-testid="special-report">
          <button type="button" onClick={() => setShowReport((v) => !v)} className="w-full px-4 py-2.5 flex items-center justify-between border-b border-gray-200">
            <span className="text-[10px] uppercase tracking-widest text-gray-500 font-bold">Report: where the orders are stuck</span>
            {showReport ? <CaretUp size={14} /> : <CaretDown size={14} />}
          </button>
          {showReport && (
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
                {[
                  ["Companies", rep.total], ["Called", `${rep.called} / ${rep.total}`], ["Spoke to", rep.connected],
                  ["Talk time", mins(rep.talk_seconds)], ["Not called yet", rep.not_called],
                  ["Due today", rep.due_today], ["Overdue", rep.overdue, rep.overdue > 0], ["Orders won", `${rep.funnel.won}${rep.won_value ? ` · ${inr(rep.won_value)}` : ""}`],
                ].map(([k, v, bad]) => (
                  <div key={k} className={`border p-2.5 ${bad ? "border-[#B00000]/40 bg-[#FDECEC]" : "border-gray-200"}`}>
                    <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold">{k}</div>
                    <div className={`font-chivo font-black text-xl ${bad ? "text-[#B00000]" : ""}`}>{v}</div>
                  </div>
                ))}
              </div>

              {rep.grades && (
                <div data-testid="special-grades">
                  <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1.5">Companies she spoke to, by grade{rep.called_today ? ` · today: ${rep.called_today} called, ${rep.connected_today} spoke` : ""}</div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    {[...Object.keys(GRADE), "none"].map((g) => (
                      <button type="button" key={g} onClick={() => { setGradeF(gradeF === g ? "" : g); setView("report"); setStuckF(""); }} data-testid={`special-grade-${g}`}
                        className={`border p-2.5 text-left ${gradeF === g ? "ring-2 ring-gray-900" : ""} ${g === "none" ? "border-gray-200 bg-white" : GRADE[g].cls}`}>
                        <div className="font-chivo font-black text-xl">{g === "none" ? "" : `${g} · `}{rep.grades[g] || 0}</div>
                        <div className="text-[11px] font-bold">{g === "none" ? "Spoke, not clear yet" : GRADE[g].label}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1.5">Pipeline</div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.keys(STAGE).map((s) => (
                    <div key={s} className={`border px-2.5 py-1.5 text-xs ${STAGE[s].cls}`}>
                      <span className="font-bold">{rep.funnel[s] || 0}</span> {STAGE[s].label}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1.5">Why they are not ordering</div>
                  {Object.keys(rep.stuck).length === 0 && <div className="text-xs text-gray-500">Nothing marked yet. It fills in as reasons are chosen on each company.</div>}
                  <div className="space-y-1">
                    {Object.entries(rep.stuck).sort((a, b) => b[1] - a[1]).map(([k, n]) => {
                      const max = Math.max(...Object.values(rep.stuck));
                      return (
                        <button type="button" key={k} onClick={() => { setStuckF(stuckF === k ? "" : k); setView("all"); }}
                          className={`w-full flex items-center gap-2 text-xs text-left ${stuckF === k ? "font-bold" : ""}`}>
                          <span className="w-44 shrink-0 truncate">{STUCK[k] || k}</span>
                          <span className="flex-1 bg-gray-100 h-4"><span className="block h-4 bg-[#7C3AED]" style={{ width: `${(n / max) * 100}%` }} /></span>
                          <span className="w-6 text-right font-mono">{n}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1.5">Stuck 3 days or more in the same step</div>
                  {rep.aging.length === 0 && <div className="text-xs text-gray-500">Nothing is stuck.</div>}
                  <div className="space-y-1 max-h-44 overflow-y-auto">
                    {rep.aging.map((a) => (
                      <button type="button" key={a.id} onClick={() => { setView("all"); setQ(a.name); }} className="w-full flex items-center gap-2 text-xs text-left hover:bg-gray-50">
                        <span className="flex-1 truncate font-semibold">{a.name}</span>
                        <span className={`border px-1.5 py-0.5 ${STAGE[a.stage].cls}`}>{STAGE[a.stage].label}</span>
                        <span className="text-[#B00000] font-mono w-14 text-right">{a.days} days</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {(rep.no_remark > 0 || rep.remark_differs > 0 || rep.no_recording > 0) && (
                <div className="text-xs text-[#B00000] flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Warning size={14} weight="bold" />
                  {rep.no_remark > 0 && <span>{rep.no_remark} spoken to but no remark written.</span>}
                  {rep.remark_differs > 0 && <button type="button" className="underline" onClick={() => setView("differs")}>{rep.remark_differs} where the AI heard something different from her remark.</button>}
                  {rep.no_recording > 0 && <span>{rep.no_recording} spoken to but the call has no recording, so the AI could not check it.</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {data.lists.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {VIEWS.map(([k, label]) => (
              <button key={k} type="button" onClick={() => { setView(k); setStuckF(""); setGradeF(""); }} data-testid={`special-view-${k}`}
                className={`border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider ${view === k ? "bg-gray-900 text-white border-gray-900" : "border-gray-300 text-gray-600 bg-white"}`}>
                {label}
              </button>
            ))}
            <div className="relative ml-auto">
              <MagnifyingGlass size={14} className="absolute left-2 top-2.5 text-gray-400" />
              <input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find company, area or phone"
                className="border border-gray-300 pl-7 pr-2 py-1.5 text-sm w-60 max-w-full bg-white" data-testid="special-search" />
            </div>
          </div>
          {stuckF && <div className="text-xs">Showing: <b>{STUCK[stuckF]}</b> <button type="button" className="underline ml-1" onClick={() => setStuckF("")}>clear</button></div>}
          {gradeF && <div className="text-xs">Showing grade: <b>{gradeF === "none" ? "Spoke, not clear yet" : `${gradeF} · ${GRADE[gradeF].label}`}</b> <button type="button" className="underline ml-1" onClick={() => setGradeF("")}>clear</button></div>}
          <div className="text-xs text-gray-500 flex items-center gap-3">
            <span>{rows.length} compan{rows.length === 1 ? "y" : "ies"}{view === "report" ? " called" : ""}</span>
            {view === "report" && rows.length > 0 && <button type="button" onClick={downloadReport} className="border border-gray-900 px-2.5 py-1 font-bold text-gray-900 bg-white" data-testid="special-download">Download Excel (CSV)</button>}
          </div>

          {view === "report" && rows.length > 0 && (
            <div className="border border-gray-200 bg-white overflow-x-auto" data-testid="special-report-table">
              <table className="w-full text-xs">
                <thead className="bg-gray-900 text-white text-left">
                  <tr>{["Grade", "Company", "Calls", "Last call", "Status", "What the AI heard", "Her remark", "Next"].map((h) => <th key={h} className="px-2 py-2 font-bold uppercase tracking-wider text-[10px] whitespace-nowrap">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id} className="border-t border-gray-200 align-top hover:bg-gray-50 cursor-pointer" onClick={() => { setView("all"); setGradeF(""); setQ(x.name); setOpen(null); }}>
                      <td className="px-2 py-2 whitespace-nowrap">{x.grade ? <span className={`border px-1.5 py-0.5 font-bold ${GRADE[x.grade].cls}`} title={GRADE[x.grade].label}>{x.grade}</span> : <span className="text-gray-400">{x.calls_connected ? "?" : "-"}</span>}</td>
                      <td className="px-2 py-2 min-w-[180px]"><div className="font-bold">{x.name}</div><div className="text-gray-500">{[x.area, (x.phones || [])[0]].filter(Boolean).join(" · ")}</div></td>
                      <td className="px-2 py-2 whitespace-nowrap font-mono">{x.calls} · {x.calls_connected ? mins(x.talk_seconds) : "no pickup"}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{fmtAt(x.last_call_at)}</td>
                      <td className="px-2 py-2"><span className={`border px-1.5 py-0.5 whitespace-nowrap ${(STAGE[x.stage] || STAGE.new).cls}`}>{(STAGE[x.stage] || STAGE.new).label}</span>{x.stuck_reason && <div className="text-gray-600 mt-1">{STUCK[x.stuck_reason]}</div>}</td>
                      <td className="px-2 py-2 min-w-[260px] text-[#5B21B6]">{x.ai?.why || ""}{x.ai?.next_action && <div className="text-gray-700 mt-0.5"><b>Do next:</b> {x.ai.next_action}</div>}</td>
                      <td className="px-2 py-2 min-w-[160px]">{lastRemark(x)}{x.ai?.remark_matches === false && <div className="text-[#B00000] font-bold">differs from the call</div>}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{OPEN.includes(x.stage) && x.next_at ? fmtDay(x.next_at) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className={`space-y-2 ${view === "report" ? "hidden" : ""}`}>
            {rows.map((r) => {
              const st = STAGE[r.stage] || STAGE.new;
              const overdue = OPEN.includes(r.stage) && r.next_at && r.next_at < today;
              const last = (r.remarks || [])[r.remarks.length - 1];
              const isOpen = open === r.id;
              return (
                <div key={r.id} className={`border bg-white ${isOpen ? "border-gray-900" : "border-gray-200"}`} data-testid={`special-row-${r.id}`}>
                  <button type="button" onClick={() => openRow(r)} className="w-full text-left p-3 flex flex-wrap items-start gap-x-3 gap-y-1">
                    <span className="text-xs font-mono text-gray-400 w-7 shrink-0 pt-0.5">{r.sr}</span>
                    <span className="flex-1 min-w-[200px]">
                      <span className="font-chivo font-bold">{r.name}</span>
                      {r.priority && <span className="ml-2 text-[10px] uppercase tracking-wider font-bold text-[#7C3AED]">{r.priority.split(" ")[0]}</span>}
                      <span className="block text-xs text-gray-500 truncate">{[r.segment, r.area, r.contact].filter(Boolean).join(" · ")}</span>
                      {last && <span className="block text-xs text-gray-700 mt-0.5 truncate">“{last.text}” <span className="text-gray-400">- {last.by_name}, {fmtAt(last.at)}</span></span>}
                      {r.ai?.why && <span className="block text-xs text-[#7C3AED] mt-0.5 truncate"><Sparkle size={11} weight="fill" className="inline mr-1" />{r.ai.why}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {r.calls > 0 && <span className="text-gray-600 font-mono">{r.calls} call{r.calls === 1 ? "" : "s"}{r.calls_connected ? ` · ${mins(r.talk_seconds)}` : " · no pickup"}</span>}
                      {r.ai?.remark_matches === false && <span className="border border-[#B00000] text-[#B00000] px-1.5 py-0.5 font-bold">Remark differs</span>}
                      {r.stuck_reason && <span className="border border-gray-300 px-1.5 py-0.5 text-gray-700">{STUCK[r.stuck_reason]}</span>}
                      {OPEN.includes(r.stage) && r.next_at && <span className={`px-1.5 py-0.5 border ${overdue ? "border-[#B00000] text-[#B00000] font-bold" : "border-gray-300 text-gray-700"}`}>{overdue ? "Overdue " : "Next "}{fmtDay(r.next_at)}</span>}
                      <span className={`border px-2 py-0.5 font-bold uppercase tracking-wider ${st.cls}`}>{st.label}</span>
                      {r.grade && <span className={`border px-2 py-0.5 font-black ${GRADE[r.grade].cls}`} title={GRADE[r.grade].label}>{r.grade}</span>}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-gray-200 p-3 space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {(r.phones || []).map((p) => (
                          <a key={p} href={`tel:${p}`} className="flex items-center gap-1 bg-gray-900 text-white px-3 py-1.5 text-xs font-bold"><Phone size={14} /> {p}</a>
                        ))}
                        {(r.phones || []).length === 0 && <span className="text-xs text-[#B00000]">No phone number. Find it and add it below.</span>}
                        {r.lead_id && <button type="button" onClick={() => nav(`/chat?lead=${r.lead_id}`)} className="flex items-center gap-1 border border-[#25D366] text-[#128C4B] px-3 py-1.5 text-xs font-bold"><WhatsappLogo size={14} /> WhatsApp</button>}
                        {r.maps && /^https?:/.test(r.maps) && <a href={r.maps} target="_blank" rel="noreferrer" className="flex items-center gap-1 border border-gray-300 px-3 py-1.5 text-xs"><MapPin size={14} /> Map</a>}
                        {r.website && /^https?:/.test(r.website) && <a href={r.website} target="_blank" rel="noreferrer" className="flex items-center gap-1 border border-gray-300 px-3 py-1.5 text-xs"><Globe size={14} /> Website</a>}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                        {r.pitch && <div className="border-l-4 border-[#002FA7] bg-[#F0F4FF] p-2"><div className="text-[10px] uppercase tracking-widest text-[#002FA7] font-bold mb-0.5">Why they need it</div>{r.pitch}</div>}
                        <div className="bg-gray-50 border border-gray-100 p-2 space-y-0.5">
                          {r.evidence && <div><b>What they make:</b> {r.evidence}</div>}
                          {r.address && <div><b>Address:</b> {r.address}</div>}
                          {r.email && <div><b>Email:</b> {r.email}</div>}
                          {r.sample_sent && <div><b>Sample sent earlier:</b> {r.sample_sent}</div>}
                          {r.crm_note && <div><b>Old CRM note:</b> {r.crm_note}</div>}
                        </div>
                      </div>

                      <div className="text-xs text-gray-600">
                        Status: <b>{st.label}</b> <span className="text-gray-400">({SRC[r.stage_source] || "automatic"})</span>
                        {r.calls > 0 ? <> · {r.calls} call{r.calls === 1 ? "" : "s"}, {r.calls_connected} connected, {mins(r.talk_seconds)} talk · last {fmtAt(r.last_call_at)}</> : " · not called yet"}
                        {r.next_at && OPEN.includes(r.stage) ? <> · next call {fmtDay(r.next_at)}{r.next_source === "auto" ? " (set automatically)" : ""}</> : null}
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                        <div className="text-xs border-l-4 border-[#7C3AED] bg-[#F5F3FF] p-2 space-y-1" data-testid="special-ai">
                          <div className="flex items-center justify-between">
                            <div className="text-[10px] uppercase tracking-widest text-[#7C3AED] font-bold flex items-center gap-1"><Sparkle size={11} weight="fill" /> What the AI heard{r.ai ? (r.ai.calls ? ` (${r.ai.calls} recorded call${r.ai.calls === 1 ? "" : "s"})` : " (from her remark only, no recording)") : ""}</div>
                            {(r.ai || r.last_ai) && <button type="button" disabled={busy} onClick={() => analyse(r)} title="Read the calls again" className="text-[#7C3AED] disabled:opacity-40"><ArrowsClockwise size={13} /></button>}
                          </div>
                          {r.ai ? (
                            <>
                              <div><b>Why no order yet:</b> {r.ai.why || "-"}</div>
                              {r.ai.wants && <div><b>Customer wants:</b> {r.ai.wants}</div>}
                              {r.ai.blocker && <div><b>Stuck on:</b> {STUCK[r.ai.blocker]}</div>}
                              {r.ai.mistake && <div><b>What we missed on the call:</b> {r.ai.mistake}</div>}
                              {r.ai.next_action && <div><b>Do next:</b> {r.ai.next_action}</div>}
                              <div className="text-[10px] text-gray-500">AI status: {STAGE[r.ai.stage]?.label} · read {fmtAt(r.ai.at)}</div>
                            </>
                          ) : r.last_ai?.summary ? (
                            <div>{r.last_ai.summary}</div>
                          ) : (
                            <div className="text-gray-500">{r.calls_connected ? "The call has no recording yet, so there is nothing for the AI to read." : "Nothing yet. It fills in after the first recorded call."}</div>
                          )}
                        </div>
                        <div className="text-xs border-l-4 border-gray-400 bg-gray-50 p-2 space-y-1">
                          <div className="text-[10px] uppercase tracking-widest text-gray-600 font-bold">Her remark</div>
                          {last ? <><div className="whitespace-pre-wrap">{last.text}</div><div className="text-[10px] text-gray-500">{last.by_name} · {fmtAt(last.at)}</div></> : <div className="text-gray-500">No remark written yet.</div>}
                          {r.ai?.remark_matches === false && <div className="text-[#B00000]"><b>Differs from the call:</b> {r.ai.remark_gap}</div>}
                          {r.ai?.remark_matches === true && <div className="text-[#0A7A35]">Matches what was said on the call.</div>}
                        </div>
                      </div>

                      {(r.calls_connected > 0 || r.grade) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="special-grade-pick">
                          <span className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mr-1">Grade</span>
                          {Object.keys(GRADE).map((g) => (
                            <button key={g} type="button" disabled={busy} onClick={() => setGrade(r, g)}
                              className={`border px-2 py-1 font-bold ${r.grade === g ? GRADE[g].cls + " ring-2 ring-gray-900" : "border-gray-300 text-gray-600 bg-white"}`}>{g} · {GRADE[g].label}</button>
                          ))}
                          <span className="text-gray-400">{r.grade ? (r.grade_source === "manual" ? "set by hand" : r.grade_source === "ai" ? "by AI" : "from the status") : "not graded yet"}</span>
                          {r.grade_source === "manual" && <button type="button" disabled={busy} onClick={() => setGrade(r, "")} className="underline text-[#7C3AED]">Back to automatic</button>}
                        </div>
                      )}

                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Remark</div>
                        <textarea rows={2} value={draft.remark} onChange={(e) => setDraft((d) => ({ ...d, remark: e.target.value }))}
                          placeholder="What did the customer say? Who did you speak to, quantity, current supplier and rate, what they asked for."
                          className="w-full border border-gray-300 px-2 py-1.5 text-sm" data-testid="special-remark" />
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!draft.fix} onChange={(e) => setDraft((d) => ({ ...d, fix: e.target.checked }))} data-testid="special-fix" /> The status is wrong, I want to set it myself</label>
                          {r.stage_source === "manual" && <button type="button" disabled={busy} onClick={() => backToAuto(r)} className="underline text-[#7C3AED]">Back to automatic</button>}
                        </div>
                      </div>
                      {draft.fix && (
                      <div>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.keys(STAGE).filter((s) => s !== "new").map((s) => (
                            <button key={s} type="button" onClick={() => setDraft((d) => ({ ...d, stage: s }))}
                              className={`border px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider ${draft.stage === s ? STAGE[s].cls + " ring-2 ring-gray-900" : "border-gray-300 text-gray-600 bg-white"}`} data-testid={`special-stage-${s}`}>
                              {STAGE[s].label}
                            </button>
                          ))}
                        </div>
                      </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {draft.fix && ["talked", "interested", "sample_sent", "quote_sent", "negotiation", "lost"].includes(draft.stage) && (
                          <label className="text-xs">
                            <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">{draft.stage === "lost" ? "Why lost" : "What is stopping the order"}</span>
                            <select value={draft.stuck_reason} onChange={(e) => setDraft((d) => ({ ...d, stuck_reason: e.target.value }))} className="w-full border border-gray-300 px-2 py-1.5 bg-white" data-testid="special-stuck">
                              <option value="">{draft.stage === "lost" ? "Choose..." : "Nothing / not known yet"}</option>
                              {Object.entries(STUCK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </label>
                        )}
                        {(
                          <label className="text-xs">
                            <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Next call date (optional)</span>
                            <input type="date" min={today} value={draft.next_at} onChange={(e) => setDraft((d) => ({ ...d, next_at: e.target.value }))} className="w-full border border-gray-300 px-2 py-1.5 bg-white" data-testid="special-next" />
                          </label>
                        )}
                        {draft.fix && draft.stage === "won" && (
                          <label className="text-xs">
                            <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Order value (₹)</span>
                            <input type="number" min="0" value={draft.order_value} onChange={(e) => setDraft((d) => ({ ...d, order_value: e.target.value }))} className="w-full border border-gray-300 px-2 py-1.5 bg-white" />
                          </label>
                        )}
                        <label className="text-xs">
                          <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Add another phone number</span>
                          <input type="tel" autoComplete="off" value={draft.add_phone} onChange={(e) => setDraft((d) => ({ ...d, add_phone: e.target.value }))} placeholder="Optional" className="w-full border border-gray-300 px-2 py-1.5 bg-white" />
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <button type="button" disabled={busy} onClick={() => save(r)} className="bg-[#7C3AED] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider disabled:opacity-50" data-testid="special-save">Save</button>
                        <button type="button" onClick={() => setOpen(null)} className="text-xs underline text-gray-500">Close</button>
                      </div>

                      {(r.remarks || []).length > 0 && (
                        <div>
                          <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">History</div>
                          <div className="space-y-1">
                            {[...r.remarks].reverse().map((m) => (
                              <div key={m.id} className="text-xs border-l-2 border-gray-300 pl-2">
                                <span className="text-gray-500">{fmtAt(m.at)} · {m.by_name}{m.stage && STAGE[m.stage] ? ` · ${STAGE[m.stage].label}` : ""}</span>
                                <div className="text-gray-800 whitespace-pre-wrap">{m.text}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {rows.length === 0 && <div className="border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500">Nothing here. {view === "todo" ? "All caught up for today." : ""}</div>}
          </div>
        </>
      )}
      {isAdmin && data.lists.length > 0 && <div className="text-[11px] text-gray-400">New lists are loaded by Claude; ask in chat with the Excel file.</div>}
    </div>
  );
}
