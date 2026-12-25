import React, { useCallback, useEffect, useState } from "react";
import { FilmStrip, Play, CheckCircle } from "@phosphor-icons/react";
import { api, errMsg } from "@/lib/api";
import { toast } from "sonner";
import { VideoPlayerModal } from "@/components/DailyVideo";

/* Training Videos: every Video of the Day shown so far, newest first.
   Anyone can open any of them again, as many times as they like. */

const fmtDur = (s) => {
  const t = Math.round(s || 0);
  return t ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}` : "";
};
const fmtDate = (d) => {
  const [y, m, dd] = (d || "").split("-").map(Number);
  if (!y) return "";
  return new Date(y, m - 1, dd).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
};

export default function VideoLibrary() {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    api.get("/daily-video/library").then(({ data: d }) => setData(d))
      .catch((e) => { toast.error(errMsg(e, "Could not load the videos")); setData({ videos: [] }); });
  }, []);
  useEffect(() => { load(); }, [load]);

  const vids = data?.videos || [];
  return (
    <div className="p-4 md:p-8 space-y-5 max-w-4xl" data-testid="video-library-page">
      <div>
        <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold flex items-center gap-1">
          <FilmStrip size={12} weight="bold" /> Sales training
        </div>
        <h1 className="font-chivo font-black text-2xl md:text-4xl">Training Videos</h1>
        <p className="text-xs text-gray-500 mt-1">Aaj ka video aur saare purane videos. Koi bhi video kabhi bhi dobara dekh sakte hain.</p>
      </div>

      <div className="border border-gray-200 bg-white divide-y divide-gray-100" data-testid="video-library-list">
        {data === null ? (
          <div className="p-12 text-center text-xs uppercase tracking-widest text-gray-400 font-bold">Loading…</div>
        ) : vids.length === 0 ? (
          <div className="p-12 text-center text-xs uppercase tracking-widest text-gray-400 font-bold">No videos yet</div>
        ) : vids.map((v) => {
          const w = v.view || {};
          const isToday = v.date === data.today;
          return (
            <button key={v.id} type="button" onClick={() => setOpen({ ...v, my_choice: w.quiz_choice })}
              className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-gray-50" data-testid={`video-row-${v.id}`}>
              <span className={`shrink-0 w-10 h-10 flex items-center justify-center text-white ${isToday ? "bg-[#7C3AED]" : "bg-gray-800"}`}>
                <Play size={16} weight="fill" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-sm truncate">
                  {v.title}
                  {isToday && <span className="ml-2 text-[9px] uppercase tracking-widest font-bold text-white bg-[#7C3AED] px-1.5 py-0.5 align-middle">Aaj</span>}
                </span>
                <span className="block text-[11px] text-gray-500">
                  {fmtDate(v.date)} · {v.format_label}{v.duration ? ` · ${fmtDur(v.duration)}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-[11px] font-bold">
                {w.completed ? (
                  <span className="text-green-700 flex items-center gap-1"><CheckCircle size={14} weight="fill" /> Dekha</span>
                ) : w.max_pct ? (
                  <span className="text-[#E67E00]">{Math.round(w.max_pct)}% dekha</span>
                ) : (
                  <span className="text-gray-400">Not watched</span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {open && <VideoPlayerModal video={open} onClose={() => { setOpen(null); load(); }} onDone={load} />}
    </div>
  );
}
