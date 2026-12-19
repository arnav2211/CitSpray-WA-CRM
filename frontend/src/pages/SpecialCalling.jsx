import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useCompany } from "@/context/CompanyContext";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Target, Phone, WhatsappLogo, MapPin, Globe, CaretDown, CaretUp, MagnifyingGlass, Warning } from "@phosphor-icons/react";

/* Special calling (Fragvansh): hand-picked call lists. Each company moves along a small
   pipeline, every call gets a remark and a next date, and the report on top shows where
   the orders are getting stuck. Calls made from the phone are counted by themselves. */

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
const OPEN = ["no_answer", "call_later", "talked", "interested", "sample_sent", "quote_sent", "negotiation"];
const fmtDay = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
const fmtAt = (s) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const mins = (s) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s || 0}s`);
const inr = (n) => "₹" + Math.round(n || 0).toLocaleString("en-IN");
const dayPlus = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

const VIEWS = [
  ["todo", "To do now"], ["new", "Not called"], ["open", "In progress"], ["hot", "Interested → Negotiation"],
  ["won", "Won"], ["lost", "Lost"], ["all", "All"],
];

export default function SpecialCalling() {
  const { user } = useAuth();
  const { company } = useCompany();
  const isAdmin = user?.role === "admin";
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [listId, setListId] = useState("");
  const [view, setView] = useState("todo");
  const [stuckF, setStuckF] = useState("");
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
    if (view === "todo") r = r.filter((x) => x.stage === "new" || (OPEN.includes(x.stage) && (!x.next_at || x.next_at <= today)));
    else if (view === "new") r = r.filter((x) => x.stage === "new");
    else if (view === "open") r = r.filter((x) => OPEN.includes(x.stage));
    else if (view === "hot") r = r.filter((x) => ["interested", "sample_sent", "quote_sent", "negotiation"].includes(x.stage));
    else if (view === "won" || view === "lost") r = r.filter((x) => x.stage === view);
    if (view === "todo") {
      const rank = (x) => (x.stage !== "new" && x.next_at && x.next_at <= today ? 0 : x.stage !== "new" ? 1 : 2);
      r = [...r].sort((a, b) => rank(a) - rank(b) || (a.next_at || "9").localeCompare(b.next_at || "9") || a.sr - b.sr);
    }
    return r;
  }, [data, q, view, stuckF, today]);

  const openRow = (r) => {
    if (open === r.id) { setOpen(null); return; }
    setOpen(r.id);
    setDraft({ stage: r.stage || "new", stuck_reason: r.stuck_reason || "", next_at: r.next_at || "", remark: "", order_value: r.order_value || "", add_phone: "" });
  };
  const save = async (r) => {
    const needsReason = ["lost", "negotiation", "quote_sent", "sample_sent", "interested", "talked"].includes(draft.stage);
    if (draft.stage !== r.stage && !draft.remark.trim()) { toast.error("Write a remark: what did the customer say?"); return; }
    if (draft.stage === "lost" && !draft.stuck_reason) { toast.error("Choose why it was lost"); return; }
    if (OPEN.includes(draft.stage) && !draft.next_at) { toast.error("Choose the next call date"); return; }
    setBusy(true);
    try {
      const body = { stage: draft.stage, stuck_reason: needsReason ? draft.stuck_reason : "", next_at: draft.next_at, remark: draft.remark };
      if (draft.stage === "won" && draft.order_value !== "") body.order_value = Number(draft.order_value) || 0;
      if (draft.add_phone.trim()) body.add_phone = draft.add_phone.trim();
      await api.post(`/special-calling/${r.id}/update`, body);
      toast.success("Saved");
      setOpen(null);
      load();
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
            Hand-picked companies to call. After every call, set what happened, write a remark and choose the next call date.
            Calls made from the phone are counted automatically.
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
              {(rep.no_remark > 0 || rep.no_next_date > 0) && (
                <div className="text-xs text-[#B00000] flex items-center gap-1.5">
                  <Warning size={14} weight="bold" />
                  {rep.no_remark > 0 && <span>{rep.no_remark} called but no remark written.</span>}
                  {rep.no_next_date > 0 && <span>{rep.no_next_date} in progress without a next call date.</span>}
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
              <button key={k} type="button" onClick={() => { setView(k); setStuckF(""); }} data-testid={`special-view-${k}`}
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
          <div className="text-xs text-gray-500">{rows.length} compan{rows.length === 1 ? "y" : "ies"}</div>

          <div className="space-y-2">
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
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {r.calls > 0 && <span className="text-gray-600 font-mono">{r.calls} call{r.calls === 1 ? "" : "s"}{r.calls_connected ? ` · ${mins(r.talk_seconds)}` : " · no pickup"}</span>}
                      {r.stuck_reason && <span className="border border-gray-300 px-1.5 py-0.5 text-gray-700">{STUCK[r.stuck_reason]}</span>}
                      {OPEN.includes(r.stage) && r.next_at && <span className={`px-1.5 py-0.5 border ${overdue ? "border-[#B00000] text-[#B00000] font-bold" : "border-gray-300 text-gray-700"}`}>{overdue ? "Overdue " : "Next "}{fmtDay(r.next_at)}</span>}
                      <span className={`border px-2 py-0.5 font-bold uppercase tracking-wider ${st.cls}`}>{st.label}</span>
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

                      {r.last_ai?.summary && (
                        <div className="text-xs border-l-4 border-[#7C3AED] bg-[#F5F3FF] p-2">
                          <div className="text-[10px] uppercase tracking-widest text-[#7C3AED] font-bold mb-0.5">AI notes from the last recorded call</div>
                          {r.last_ai.summary}{r.last_ai.next_step ? <div className="mt-1"><b>Next:</b> {r.last_ai.next_step}</div> : null}
                        </div>
                      )}

                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">What happened</div>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.keys(STAGE).filter((s) => s !== "new").map((s) => (
                            <button key={s} type="button" onClick={() => setDraft((d) => ({ ...d, stage: s, next_at: OPEN.includes(s) ? (d.next_at || dayPlus(s === "no_answer" ? 1 : 2)) : "" }))}
                              className={`border px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider ${draft.stage === s ? STAGE[s].cls + " ring-2 ring-gray-900" : "border-gray-300 text-gray-600 bg-white"}`} data-testid={`special-stage-${s}`}>
                              {STAGE[s].label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {["talked", "interested", "sample_sent", "quote_sent", "negotiation", "lost"].includes(draft.stage) && (
                          <label className="text-xs">
                            <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">{draft.stage === "lost" ? "Why lost" : "What is stopping the order"}</span>
                            <select value={draft.stuck_reason} onChange={(e) => setDraft((d) => ({ ...d, stuck_reason: e.target.value }))} className="w-full border border-gray-300 px-2 py-1.5 bg-white" data-testid="special-stuck">
                              <option value="">{draft.stage === "lost" ? "Choose..." : "Nothing / not known yet"}</option>
                              {Object.entries(STUCK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </label>
                        )}
                        {OPEN.includes(draft.stage) && (
                          <label className="text-xs">
                            <span className="block text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Next call date</span>
                            <input type="date" min={today} value={draft.next_at} onChange={(e) => setDraft((d) => ({ ...d, next_at: e.target.value }))} className="w-full border border-gray-300 px-2 py-1.5 bg-white" data-testid="special-next" />
                          </label>
                        )}
                        {draft.stage === "won" && (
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

                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Remark</div>
                        <textarea rows={2} value={draft.remark} onChange={(e) => setDraft((d) => ({ ...d, remark: e.target.value }))}
                          placeholder="What did the customer say? Who did you speak to, quantity, current supplier and rate, what they asked for."
                          className="w-full border border-gray-300 px-2 py-1.5 text-sm" data-testid="special-remark" />
                        <div className="mt-2 flex items-center gap-2">
                          <button type="button" disabled={busy} onClick={() => save(r)} className="bg-[#7C3AED] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider disabled:opacity-50" data-testid="special-save">Save</button>
                          <button type="button" onClick={() => setOpen(null)} className="text-xs underline text-gray-500">Close</button>
                        </div>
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
