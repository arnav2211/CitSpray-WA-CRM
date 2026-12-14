import { api } from "@/lib/api";

// Open (or download) a library document. Files are private: ask the server for a
// short-lived signed link first. Uses a short-lived signed link (not a blob) so it also works inside the
// LeadOrbit phone app's WebView, which can't open blob: URLs.
// `month` ('YYYY-MM', optional): a COA dated to that month (e.g. for a customer's old order).
export async function openDoc(id, { download = false, month = "" } = {}) {
  const w = window.open("", "_blank");   // open now, inside the click, so popup blockers allow it
  try {
    const { data } = await api.post(`/docs/documents/${id}/link`, null, { params: { download, ...(month ? { month } : {}) } });
    const url = `${window.location.origin}${data.url}`;
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) {
    if (w) w.close();
    throw e;
  }
}

export function openBlob(blob, downloadName) {
  const url = URL.createObjectURL(blob);
  if (downloadName) {
    const a = document.createElement("a");
    a.href = url; a.download = downloadName;
    document.body.appendChild(a); a.click(); a.remove();
  } else {
    window.open(url, "_blank", "noopener");
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// This month as 'YYYY-MM' (upper limit for the COA month picker).
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
export const monthLabel = (m) => { if (!m) return ""; const [y, mo] = m.split("-").map(Number); return new Date(y, mo - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" }); };

export const KIND_ORDER = ["coa", "gcms", "tds", "msds", "ifra", "spec", "other"];
export const KIND_COLORS = {
  coa: "bg-[#002FA7] text-white", gcms: "bg-[#7C3AED] text-white", tds: "bg-[#0F766E] text-white",
  msds: "bg-[#B45309] text-white", ifra: "bg-[#BE185D] text-white", spec: "bg-gray-700 text-white", other: "bg-gray-200 text-gray-800",
};
