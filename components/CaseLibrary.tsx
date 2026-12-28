"use client";

import { useState } from "react";
import { mutate } from "swr";
import { FolderOpen, Plus, Upload, Eye, CheckCircle2 } from "lucide-react";
import { Mystery, Releases, validateCase, visible } from "@/lib/mystery";
import CaseEditor from "./CaseEditor";

type Library = { cases: Mystery[]; activeCaseId?: string; releases: Releases; storage: string };
type Props = {
  data?: Library;
  password: string;
  waiting: boolean;
  canSelectCase: boolean;
  targetRound: number;
  totalRounds: number;
  roundStatus: "waiting" | "active" | "ended";
};
const button = "border-2 border-black bg-white px-3 py-2 font-bold hover:bg-[#fff5e2] disabled:opacity-40";
const primary = "border-2 border-black bg-[#A30B37] text-white px-3 py-2 font-bold hover:bg-black disabled:opacity-40";

function emptyCase(): Mystery {
  return {
    id: crypto.randomUUID(), title: "", subtitle: "", summary: "", difficulty: "Intermediate",
    victim: { name: "", role: "", timeOfDeath: "", location: "" },
    evidence: [], suspects: [], questions: [], answerKey: {},
  };
}

export default function CaseLibrary({
  data,
  password,
  waiting,
  canSelectCase,
  targetRound,
  totalRounds,
  roundStatus,
}: Props) {
  const [selected, select] = useState("");
  const [draft, edit] = useState<Mystery | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const cases = data?.cases || [];
  const activeCase = cases.find(c => c.id === data?.activeCaseId) || cases[0];
  const inspectedCase = cases.find(c => c.id === selected) || activeCase;
  const isInspectedActive = Boolean(inspectedCase && activeCase && inspectedCase.id === activeCase.id);
  const releasedCount = activeCase?.evidence.filter(e => visible(activeCase.id, e, data?.releases)).length || 0;

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.caseId) select(result.caseId);
      edit(null);
      await Promise.all([
        mutate(["/api/admin/cases", password]),
        mutate(["/api/admin/submissions", password]),
        mutate("/api/config"),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update the case.");
    } finally {
      setBusy(false);
    }
  }

  async function importCase(file: File) {
    setError("");
    try {
      if (file.size > 1024 * 1024) throw new Error();
      const parsed = JSON.parse(await file.text());
      const copy = { ...parsed, id: crypto.randomUUID() };
      const problem = validateCase(copy);
      if (problem) return setError(problem);
      edit(copy);
    } catch {
      setError("Choose a valid mystery JSON file up to 1 MB.");
    }
  }

  function exportCase(c: Mystery) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(c, null, 2)], { type: "application/json" }));
    a.download = c.id + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-5 text-xs">
      {/* SECTION 1: CASE LIBRARY & COMMON CASE SELECTION */}
      <section className="border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-black bg-[#fff5e2]">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-black uppercase">
              <FolderOpen size={18} /> Case Library & Common Case
            </h2>
            <p className="mt-1">
              {cases.length
                ? `${cases.length} saved · All teams receive the same selected mystery simultaneously each round.`
                : "No cases yet. Registration is on hold."}
            </p>
          </div>
          {waiting && !draft && (
            <div className="flex flex-wrap gap-2">
              <label className={button + " flex items-center gap-2 cursor-pointer focus-within:ring-2"}>
                <Upload size={14} /> Import JSON
                <input
                  type="file"
                  className="sr-only"
                  accept=".json,application/json"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) importCase(file);
                  }}
                />
              </label>
              <button
                className={primary + " flex items-center gap-2"}
                onClick={() => {
                  setError("");
                  edit(emptyCase());
                }}
              >
                <Plus size={15} /> New case
              </button>
            </div>
          )}
        </div>

        {draft ? (
          <CaseEditor
            initial={draft}
            password={password}
            busy={busy || !waiting}
            onClose={() => {
              edit(null);
              setError("");
            }}
            onSave={caseJson => send({ action: "save", caseJson })}
          />
        ) : !data ? (
          <p className="p-4">Loading case library…</p>
        ) : !inspectedCase ? (
          <p className="p-5">
            Create a mystery or import a case file. Saving the first case opens registration.
          </p>
        ) : (
          <fieldset disabled={busy} className="p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap gap-2 items-center">
              <select
                aria-label="Choose case"
                className="min-w-0 flex-1 max-w-full font-bold p-2 border-2 border-black bg-white"
                value={inspectedCase.id}
                onChange={e => {
                  select(e.target.value);
                  setError("");
                }}
              >
                {cases.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                    {activeCase?.id === c.id ? " (Active)" : ""}
                  </option>
                ))}
              </select>

              {canSelectCase && !isInspectedActive && (
                <button
                  className={primary}
                  onClick={() => send({ action: "select_case", caseId: inspectedCase.id })}
                >
                  Select for Round {targetRound}
                </button>
              )}

              {isInspectedActive && (
                <span className="inline-flex items-center gap-1.5 border-2 border-black bg-[#fff5e2] px-3 py-2 font-black uppercase text-[#A30B37]">
                  <CheckCircle2 size={14} />
                  {roundStatus === "active"
                    ? `Active · Round ${targetRound} of ${totalRounds}`
                    : `Selected · Round ${targetRound} of ${totalRounds}`}
                </span>
              )}

              {waiting && (
                <button
                  className={button}
                  onClick={() => {
                    setError("");
                    edit(inspectedCase);
                  }}
                >
                  Edit case
                </button>
              )}
              <button className={button} onClick={() => exportCase(inspectedCase)}>
                Export JSON
              </button>
            </div>

            <p className="text-[#6b7280]">
              {inspectedCase.suspects.length} suspects · {inspectedCase.evidence.length} clues ·{" "}
              {inspectedCase.questions.length} questions · Image storage: {data.storage}
              {!waiting && " · Reset the event to edit cases."}
            </p>
          </fieldset>
        )}
      </section>

      {/* SECTION 2: ADMIN CLUE REVEAL — ACTIVE CASE ONLY */}
      {activeCase && !draft && (
        <section className="border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-black bg-[#fff5e2]">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-black uppercase">
                <Eye size={18} className="text-[#A30B37]" /> Admin Reveal · Active Case Only
              </h2>
              <p className="mt-1 font-bold uppercase text-[#A30B37]">
                {activeCase.title}
                <span className="text-black font-normal normal-case ml-2">
                  ({releasedCount}/{activeCase.evidence.length} clues revealed)
                </span>
              </p>
            </div>

            {!!activeCase.evidence.length && (
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  className={button}
                  onClick={() => send({ action: "release", caseId: activeCase.id, release: false })}
                >
                  Hide all
                </button>
                <button
                  disabled={busy}
                  className={primary}
                  onClick={() => send({ action: "release", caseId: activeCase.id, release: true })}
                >
                  Release all
                </button>
              </div>
            )}
          </div>

          <fieldset disabled={busy} className="p-4 space-y-3 min-w-0">
            <p>
              Releasing a clue reveals it simultaneously to every team and the projector. Only the currently active case is shown here.
            </p>

            {activeCase.evidence.length === 0 ? (
              <p className="p-4 border-2 border-black bg-[#fbfbf9] text-[#6b7280] font-bold uppercase">
                No clues configured for this case.
              </p>
            ) : (
              <div className="divide-y divide-black border-2 border-black bg-white">
                {activeCase.evidence.map((clue, i) => {
                  const live = visible(activeCase.id, clue, data?.releases);
                  const displayTitle =
                    clue.title?.trim() || (clue.imageOnly ? `Image clue #${i + 1}` : `Clue #${i + 1}`);
                  return (
                    <div key={clue.id} className="flex items-center gap-3 p-3">
                      <span className="font-bold text-gray-500 w-5">{i + 1}</span>
                      <div className="flex-1 break-words min-w-0">
                        <strong>{displayTitle}</strong>
                        <p className={live ? "text-green-800 font-bold" : "text-gray-600"}>
                          {live ? "Visible to all teams & projector" : "Hidden"}
                          {clue.imageOnly ? " · Image only" : clue.imageId ? " · Image" : ""}
                        </p>
                      </div>
                      <button
                        className={live ? button : primary}
                        onClick={() =>
                          send({ action: "release", caseId: activeCase.id, release: !live, clueId: clue.id })
                        }
                      >
                        {live ? "Hide" : "Release"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </fieldset>
        </section>
      )}

      {error && (
        <p role="alert" className="p-3 border-2 border-black bg-[#fff5e2] font-bold text-[#A30B37]">
          {error}
        </p>
      )}
    </div>
  );
}
