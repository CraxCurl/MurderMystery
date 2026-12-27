"use client";

import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";

type Evidence = { id: string; title: string; releasedAt?: number };

export default function ClueAlert({ evidence, caseId, joinedAt, onOpen }: {
  evidence: Evidence[]; caseId: string; joinedAt: string; onOpen: (id: string) => void;
}) {
  const storageKey = "aimurdle_seen_clues_" + caseId + "_" + joinedAt;
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    try { setSeen(JSON.parse(sessionStorage.getItem(storageKey) || "{}") || {}); }
    catch { setSeen({}); }
  }, [storageKey]);

  const unread = evidence.filter(e => seen && e.releasedAt && seen[e.id] !== e.releasedAt);
  function dismiss() {
    const next = { ...seen };
    for (const clue of unread) next[clue.id] = clue.releasedAt!;
    setSeen(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* memory only */ }
  }

  return <aside aria-live="polite" aria-atomic="true">
    {unread.length > 0 && (
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[80] w-[94%] max-w-lg border-[3px] border-black shadow-[4px_4px_0px_#000] bg-[#fff5e2] px-4 py-3 flex gap-3 items-center">
        <BellRing className="text-[#A30B37] shrink-0" size={22}/>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-[#A30B37] font-black uppercase tracking-wider">
            {unread.length === 1 ? "New clue released" : unread.length + " new clues released"}
          </p>
          <p className="truncate font-bold text-sm">{unread.map(e => e.title?.trim() || "Image clue").join(" · ")}</p>
        </div>
        <button className="bg-black text-white font-bold text-xs p-2" onClick={() => {
          dismiss();
          onOpen(unread[0].id);
        }}>View clues</button>
        <button onClick={dismiss} aria-label="Dismiss clue notification" className="p-1"><X size={18}/></button>
      </div>
    )}
  </aside>;
}
