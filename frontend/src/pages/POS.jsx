import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, API, errMsg } from "@/lib/api";
import { toast } from "sonner";
import { CheckCircle, Copy, ArrowSquareOut, X, QrCode, CreditCard, ArrowClockwise } from "@phosphor-icons/react";

// Office counter (POS) for walk-in customers.
//  - "Cashfree" tab: customer pays by UPI / card / net banking; the screen turns green by itself when paid.
//    Cashfree's charges + GST (2.6% incl. a small buffer) are added on top, exactly like WhatsApp payment links.
//  - "Bank UPI QR" tab: our own UPI QR straight into the bank account, no fee, but nobody confirms it
//    automatically: check the bank SMS / statement before handing over goods.
const BACKEND = API.replace(/\/api$/, "");

function cashfreeCharge(amount) {
  const paise = Math.round(Number(amount) * 100);
  if (!Number.isFinite(paise) || paise <= 0) return 0;
  return Math.ceil((paise * 1000000) / (974000 * 100));
}

const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

const STATUS = {
  PAID: { label: "Paid", cls: "bg-green-100 text-green-800 border-green-300" },
  ACTIVE: { label: "Waiting", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  TERMINATED: { label: "Cancelled", cls: "bg-gray-100 text-gray-500 border-gray-300" },
  EXPIRED: { label: "Expired", cls: "bg-gray-100 text-gray-500 border-gray-300" },
};

function CashfreeCounter({ onChanged }) {
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState(null);
  const timer = useRef(null);

  const n = Number(amount);
  const valid = Number.isFinite(n) && n > 0;
  const charge = valid ? cashfreeCharge(n) : 0;

  const stopPoll = () => { if (timer.current) { clearInterval(timer.current); timer.current = null; } };
  useEffect(() => stopPoll, []);

  const poll = useCallback((orderId) => {
    stopPoll();
    timer.current = setInterval(async () => {
      try {
        const { data } = await api.get(`/pos/payments/${orderId}`);
        setPay(data);
        if (data.status !== "ACTIVE") {
          stopPoll();
          onChanged?.();
          if (data.status === "PAID") toast.success(`Payment received: ${inr(data.charge)}`);
        }
      } catch { /* keep trying */ }
    }, 4000);
  }, [onChanged]);

  const create = async () => {
    if (!valid) { toast.error("Enter the amount we should receive"); return; }
    setBusy(true);
    try {
      const { data } = await api.post("/pos/payments", {
        amount: n, purpose: purpose.trim() || undefined,
        customer_name: name.trim() || undefined, customer_phone: phone.trim() || undefined,
      });
      setPay(data);
      onChanged?.();
      poll(data.order_id);
    } catch (e) { toast.error(errMsg(e, "Could not create the payment")); }
    finally { setBusy(false); }
  };

  const reset = () => { stopPoll(); setPay(null); setAmount(""); setPurpose(""); setName(""); setPhone(""); };

  const cancel = async () => {
    if (!pay) return;
    try {
      await api.post(`/pos/payments/${pay.order_id}/cancel`);
      toast.success("Payment cancelled");
      onChanged?.();
      reset();
    } catch (e) { toast.error(errMsg(e, "Could not cancel")); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(pay.link_url); toast.success("Link copied"); }
    catch { toast.error("Could not copy"); }
  };

  if (pay) {
    const paid = pay.status === "PAID";
    const closed = pay.status === "TERMINATED" || pay.status === "EXPIRED";
    return (
      <div className="border border-gray-900 bg-white p-6 text-center" data-testid="pos-pay-screen">
        {paid ? (
          <div className="py-10" data-testid="pos-paid">
            <CheckCircle size={96} weight="fill" className="mx-auto text-green-600" />
            <div className="font-chivo font-black text-4xl mt-3">{inr(pay.charge)} received</div>
            <div className="text-gray-500 mt-1">{pay.customer_name || "Walk-in customer"} · {pay.purpose}</div>
            <button onClick={reset} className="mt-6 px-6 py-3 bg-gray-900 text-white font-bold" data-testid="pos-new">New payment</button>
          </div>
        ) : closed ? (
          <div className="py-10">
            <div className="font-chivo font-black text-2xl">This payment was {pay.status === "EXPIRED" ? "expired" : "cancelled"}</div>
            <button onClick={reset} className="mt-6 px-6 py-3 bg-gray-900 text-white font-bold">New payment</button>
          </div>
        ) : (
          <>
            <div className="text-xs uppercase tracking-widest text-gray-500 font-bold">Customer pays</div>
            <div className="font-chivo font-black text-5xl mt-1" data-testid="pos-charge">{inr(pay.charge)}</div>
            <div className="text-sm text-gray-500 mt-1">{pay.purpose}{pay.customer_name ? ` · ${pay.customer_name}` : ""}</div>
            <img src={`${BACKEND}${pay.qr_url}`} alt="Scan to pay" className="mx-auto mt-4 w-64 h-64 border border-gray-200" data-testid="pos-qr" />
            <div className="text-sm text-gray-700 mt-2">Customer scans this with the <b>phone camera</b> (or Google Lens), then pays by any UPI app, card or net banking.</div>
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              <a href={pay.hosted_link} target="_blank" rel="noreferrer" className="px-4 py-2 bg-[#15803D] text-white text-sm font-bold inline-flex items-center gap-1.5" data-testid="pos-open-checkout">
                <ArrowSquareOut size={16} /> Open payment page on this screen
              </a>
              <button onClick={copy} className="px-4 py-2 border border-gray-300 text-sm inline-flex items-center gap-1.5"><Copy size={16} /> Copy link</button>
              <button onClick={cancel} className="px-4 py-2 border border-red-300 text-red-700 text-sm inline-flex items-center gap-1.5" data-testid="pos-cancel"><X size={16} /> Cancel</button>
            </div>
            <div className="text-xs text-gray-500 mt-3">"Open payment page" shows Cashfree's own UPI QR (scan with GPay / PhonePe) and the card form, for customers paying right here at the desk.</div>
            <div className="mt-4 inline-flex items-center gap-2 text-amber-700 text-sm font-bold">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" /> Waiting for payment… this screen turns green by itself
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); create(); }} className="border border-gray-900 bg-white p-6 space-y-3 max-w-lg" data-testid="pos-form">
      <label className="block">
        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Amount we should receive (₹)</div>
        <input autoFocus type="number" min="1" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
          className="w-full border border-gray-300 px-3 py-3 text-2xl font-bold" placeholder="e.g. 2500" data-testid="pos-amount" />
      </label>
      <label className="block">
        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">For (optional)</div>
        <input type="text" maxLength={200} value={purpose} onChange={(e) => setPurpose(e.target.value)}
          className="w-full border border-gray-300 px-3 py-2 text-sm" placeholder="Payment at office" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Customer name (optional)</div>
          <input type="text" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-300 px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Mobile (optional)</div>
          <input type="tel" maxLength={15} value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full border border-gray-300 px-3 py-2 text-sm" />
        </label>
      </div>
      {valid && (
        <div className="border border-green-300 bg-green-50 px-3 py-2 text-sm">
          Customer pays <b>{inr(charge)}</b>
          <div className="text-xs text-gray-600 mt-0.5">Includes Cashfree's charges + GST (2.6%, rounded up), so the full {inr(n)} reaches us.</div>
        </div>
      )}
      <button type="submit" disabled={busy || !valid} className="w-full py-3 bg-[#15803D] text-white font-bold disabled:opacity-50" data-testid="pos-create">
        {busy ? "Creating…" : valid ? `Show QR for ${inr(charge)}` : "Show QR"}
      </button>
    </form>
  );
}

function BankQrCounter() {
  const [type, setType] = useState("gst");
  const [amount, setAmount] = useState("");
  const [accounts, setAccounts] = useState({ gst: [], no_gst: [] });
  const [accountId, setAccountId] = useState("");
  const [qr, setQr] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/settings/payment-qr").then(({ data }) => setAccounts(data || { gst: [], no_gst: [] }))
      .catch((e) => toast.error(errMsg(e, "Could not load bank accounts")));
  }, []);
  useEffect(() => { setAccountId((accounts[type] || [])[0]?.id || ""); setQr(null); }, [type, accounts]);

  const list = accounts[type] || [];
  const make = async () => {
    const n = parseInt(amount, 10);
    if (!Number.isFinite(n) || n <= 0) { toast.error("Enter a whole-rupee amount"); return; }
    if (!accountId) { toast.error("No bank account set up for this type"); return; }
    setBusy(true);
    try { const { data } = await api.post("/payment-qr/generate", { type, account_id: accountId, amount: n }); setQr(data); }
    catch (e) { toast.error(errMsg(e, "Could not make the QR")); }
    finally { setBusy(false); }
  };

  if (qr) {
    return (
      <div className="border border-gray-900 bg-white p-6 text-center" data-testid="pos-bank-qr">
        <div className="text-xs uppercase tracking-widest text-gray-500 font-bold">Customer pays</div>
        <div className="font-chivo font-black text-5xl mt-1">{inr(qr.amount)}</div>
        <div className="text-sm text-gray-500 mt-1">{qr.account?.name} · {qr.account?.bank} · {qr.account?.upi_id}</div>
        <img src={qr.media_url} alt="UPI QR" className="mx-auto mt-4 w-72 h-72 border border-gray-200" />
        <div className="text-sm text-gray-700 mt-2">Scan with GPay, PhonePe, Paytm or any UPI app.</div>
        <div className="mt-3 border border-amber-300 bg-amber-50 text-amber-900 text-sm px-3 py-2 inline-block">
          This one is <b>not confirmed automatically</b>. Check the bank SMS / statement before handing over the goods.
        </div>
        <div className="mt-4"><button onClick={() => { setQr(null); setAmount(""); }} className="px-6 py-3 bg-gray-900 text-white font-bold">New QR</button></div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); make(); }} className="border border-gray-900 bg-white p-6 space-y-3 max-w-lg">
      <div className="flex border border-gray-300">
        {[["gst", "GST bill"], ["no_gst", "Without GST"]].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setType(k)} className={`flex-1 py-2 text-sm font-bold ${type === k ? "bg-gray-900 text-white" : "bg-white text-gray-600"}`}>{l}</button>
        ))}
      </div>
      {list.length > 1 && (
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-full border border-gray-300 px-3 py-2 text-sm">
          {list.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.bank} · {a.upi_id}</option>)}
        </select>
      )}
      {list.length === 0 && <div className="text-sm text-red-600">No bank account set up for this type (Settings → Payment).</div>}
      <label className="block">
        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">Amount (₹, no fee added)</div>
        <input autoFocus type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full border border-gray-300 px-3 py-3 text-2xl font-bold" placeholder="e.g. 2500" />
      </label>
      <button type="submit" disabled={busy} className="w-full py-3 bg-[#002FA7] text-white font-bold disabled:opacity-50">{busy ? "Making…" : "Show bank UPI QR"}</button>
    </form>
  );
}

export default function POS() {
  const [tab, setTab] = useState("cashfree");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get("/pos/payments", { params: { days: 7 } }); setItems(data.items || []); }
    catch (e) { toast.error(errMsg(e, "Could not load payments")); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const paidToday = items.filter((p) => p.status === "PAID" && (p.paid_at || "").slice(0, 10) === new Date().toISOString().slice(0, 10));

  return (
    <div className="p-4 md:p-6 space-y-5" data-testid="pos-page">
      <div>
        <h1 className="font-chivo font-black text-2xl">Office payments (POS)</h1>
        <div className="text-sm text-gray-500">For customers at the office: show a QR on screen and take the payment.</div>
      </div>
      <div className="flex gap-2">
        <button onClick={() => setTab("cashfree")} className={`px-4 py-2 text-sm font-bold border inline-flex items-center gap-1.5 ${tab === "cashfree" ? "bg-[#15803D] text-white border-[#15803D]" : "bg-white border-gray-300"}`} data-testid="pos-tab-cashfree">
          <CreditCard size={16} /> UPI / Card (auto-confirm, fee added)
        </button>
        <button onClick={() => setTab("bank")} className={`px-4 py-2 text-sm font-bold border inline-flex items-center gap-1.5 ${tab === "bank" ? "bg-[#002FA7] text-white border-[#002FA7]" : "bg-white border-gray-300"}`} data-testid="pos-tab-bank">
          <QrCode size={16} /> Bank UPI QR (no fee, check manually)
        </button>
      </div>
      {tab === "cashfree" ? <CashfreeCounter onChanged={load} /> : <BankQrCounter />}

      <div className="border border-gray-200 bg-white">
        <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200">
          <div className="font-bold text-sm">Last 7 days — Cashfree payments (office + WhatsApp links)
            {paidToday.length > 0 && <span className="ml-2 text-green-700">· Today paid: {inr(paidToday.reduce((s, p) => s + Number(p.charge || 0), 0))}</span>}
          </div>
          <button onClick={load} className="text-gray-500 hover:text-gray-900 inline-flex items-center gap-1 text-xs"><ArrowClockwise size={14} className={loading ? "animate-spin" : ""} /> Refresh</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[10px] uppercase tracking-widest text-gray-500">
              <th className="px-4 py-2">When</th><th className="px-4 py-2">Where</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">For</th>
              <th className="px-4 py-2 text-right">Customer pays</th><th className="px-4 py-2 text-right">We get</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">By</th>
            </tr></thead>
            <tbody>
              {items.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-gray-400">No payments yet</td></tr>}
              {items.map((p) => {
                const st = STATUS[p.status] || { label: p.status, cls: "bg-gray-100 text-gray-600 border-gray-300" };
                return (
                  <tr key={p.order_id} className="border-t border-gray-100">
                    <td className="px-4 py-2 whitespace-nowrap">{new Date(p.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="px-4 py-2">{p.source === "pos" ? "Office" : "WhatsApp"}</td>
                    <td className="px-4 py-2">{p.customer_name || "—"}{p.customer_phone ? <span className="text-gray-400"> · {p.customer_phone}</span> : null}</td>
                    <td className="px-4 py-2">{p.purpose}</td>
                    <td className="px-4 py-2 text-right font-bold">{inr(p.charge)}</td>
                    <td className="px-4 py-2 text-right">{inr(p.net_amount)}</td>
                    <td className="px-4 py-2"><span className={`px-2 py-0.5 border text-xs font-bold ${st.cls}`}>{st.label}</span></td>
                    <td className="px-4 py-2 text-gray-500">{p.created_by_name || ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
