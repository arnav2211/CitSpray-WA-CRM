import React, { useEffect, useState } from "react";
import axios from "axios";

/* Blocks the CRM inside an OLD LeadOrbit app until the phone installs the newest version.
   Old apps' own update dialog has a "Later" button that can't be changed remotely, so the
   page itself refuses to work: a full-screen popup that cannot be closed.

   Which version is this app?
   - 2.2.9+ tells us: LeadOrbitNative.appVersionCode()
   - 2.2.8 (code 15) is the first with LeadOrbitNative.hasCall()
   - anything else inside the Android app's WebView ("; wv)" in the user agent) is older.
   Normal browsers (PC, phone Chrome) are never blocked. */

const API = (process.env.REACT_APP_BACKEND_URL || "") + "/api";

function installedCode() {
  const nat = typeof window !== "undefined" ? window.LeadOrbitNative : null;
  try { if (nat && typeof nat.appVersionCode === "function") return Number(nat.appVersionCode()) || 0; } catch { /* old bridge */ }
  if (nat && typeof nat.hasCall === "function") return 15;
  if (/; wv\)/.test(navigator.userAgent || "") && /Android/.test(navigator.userAgent || "")) return 1;
  return null; // not the app
}

export default function ForceAppUpdate() {
  const [latest, setLatest] = useState(null);
  const mine = installedCode();

  useEffect(() => {
    if (mine === null) return undefined;
    let stop = false;
    const check = () => axios.get(`${API}/app/version`).then(({ data }) => { if (!stop) setLatest(data); }).catch(() => {});
    check();
    const t = setInterval(check, 30 * 60 * 1000);
    return () => { stop = true; clearInterval(t); };
  }, [mine]);

  const nat = typeof window !== "undefined" ? window.LeadOrbitNative : null;
  let inCallWindow = false;
  try { inCallWindow = !!(nat && typeof nat.isCallWindow === "function" && nat.isCallWindow()); } catch { /* ignore */ }

  if (mine === null || !latest || !(Number(latest.version_code) > mine) || inCallWindow) return null;
  const apk = latest.apk_url || "/api/uploads/app/leadorbit-latest.apk";
  const update = () => {
    try { if (nat && typeof nat.installUpdate === "function") { nat.installUpdate(); return; } } catch { /* old bridge */ }
    window.location.href = apk + (apk.includes("?") ? "&" : "?") + "download=1";
  };
  return (
    <div className="fixed inset-0 z-[2147483647] bg-[#0B0F17]/95 flex items-center justify-center p-5" data-testid="force-app-update">
      <div className="bg-white text-gray-900 w-full max-w-sm border-2 border-gray-900 p-5 text-center">
        <div className="text-[11px] uppercase tracking-widest font-black text-[#E60000]">Update required</div>
        <div className="text-xl font-black mt-1">Install LeadOrbit {latest.version_name}</div>
        <p className="text-sm mt-3 text-gray-700">
          This version of the app is old and can no longer be used. Install the new version to continue.
        </p>
        <ol className="text-left text-sm mt-4 space-y-1.5 list-decimal pl-5 text-gray-800">
          <li><b>Close LeadOrbit fully</b> (swipe it away from recent apps) and open it again.</li>
          <li>When "App update available" appears, tap <b>Install now</b>, then <b>Install</b>.</li>
        </ol>
        <button onClick={update}
          className="mt-5 w-full bg-[#002FA7] text-white font-bold py-3 uppercase tracking-wider text-sm">
          Download update
        </button>
        <div className="text-[11px] text-gray-500 mt-2">If the button does nothing, use steps 1–2 above.</div>
      </div>
    </div>
  );
}
