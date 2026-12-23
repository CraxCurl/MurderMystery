"use client";

import { useState } from "react";
import { mutate } from "swr";
import { FolderOpen, Plus, Upload } from "lucide-react";
import { Mystery, Releases, validateCase, visible } from "@/lib/mystery";
import CaseEditor from "./CaseEditor";

type Library = { cases: Mystery[]; activeCaseId: string; releases: Releases; storage: string };
type Props = { data?: Library; password: string; waiting: boolean };
const button = "border-2 border-black bg-white px-3 py-2 font-bold hover:bg-[#fff5e2] disabled:opacity-40";
const primary = "border-2 border-black bg-[#A30B37] text-white px-3 py-2 font-bold hover:bg-black disabled:opacity-40";

function emptyCase(): Mystery {
  return {
    id: crypto.randomUUID(), title: "", subtitle: "", summary: "", difficulty: "Intermediate",
    victim: { name: "", role: "", timeOfDeath: "", location: "" },
    evidence: [], suspects: [], questions: [], answerKey: {},
  };
}

export default function CaseLibrary({ data, password, waiting }: Props) {
  const [selected, select] = useState("");
  const [draft, edit] = useState<Mystery | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cases = data?.cases || [];
  const active = cases.find(c => c.id === data?.activeCaseId);
  const story = cases.find(c => c.id === selected) || active || cases[0];
  const released = story?.evidence.filter(e => visible(story.id, e, data?.releases)).length || 0;

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/cases", {
        method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: JSON.stringify({ caseId: story?.id, ...body }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.caseId) select(result.caseId);
      edit(null);
      await Promise.all([mutate(["/api/admin/cases", password]), mutate(["/api/admin/submissions", password]), mutate("/api/config")]);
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

  return <section className="border-[3px] border-black bg-white shadow-[4px_4px_0px_#000] text-xs">
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-black bg-[#fff5e2]">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-black uppercase"><FolderOpen size={18}/> Case library</h2>
        <p className="mt-1">{active ? "Selected for new teams — " + active.title : "No case selected. Registration is on hold."}</p>
      </div>
      {waiting && !draft && <div className="flex flex-wrap gap-2">
        <label className={button + " flex items-center gap-2 cursor-pointer focus-within:ring-2"}>
          <Upload size={14}/> Import JSON
          <input type="file" className="sr-only" accept=".json,application/json" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) importCase(file);
          }}/>
        </label>
        <button className={primary + " flex items-center gap-2"} onClick={() => { setError(""); edit(emptyCase()); }}><Plus size={15}/> New case</button>
      </div>}
    </div>
    {draft ? <CaseEditor initial={draft} password={password} storage={data?.storage} busy={busy || !waiting}
      onClose={() => { edit(null); setError(""); }}
      onSave={(caseJson, activate) => send({ action: "save", caseJson, setActiveImmediately: activate })}/>
    : !data ? <p className="p-4">Loading case library…</p>
    : !story ? <p className="p-5">Create a mystery or import a case file. Choose <strong>Save & assign to all</strong> to open registration.</p>
    : <fieldset disabled={busy} className="p-4 space-y-4 min-w-0">
      <div className="flex flex-wrap gap-2 items-center">
        <select aria-label="Choose case" className="min-w-0 flex-1 max-w-full font-bold p-2 border-2 border-black" value={story.id}
          onChange={e => { select(e.target.value); setError(""); }}>
          {cases.map(c => <option key={c.id} value={c.id}>{c.title}{c.id === active?.id ? " • Selected" : ""}</option>)}
        </select>
        {waiting && <button className={button} onClick={() => { setError(""); edit(story); }}>Edit case</button>}
        <button className={button} onClick={() => exportCase(story)}>Export JSON</button>
        {waiting && <button className={primary} onClick={() => send({ action: "set_active" })}>Assign to all teams</button>}
      </div>
      <p>{story.suspects.length} suspects · {story.questions.length} questions · {data.storage} images
        {!waiting && " · Reset the lobby to edit cases."}</p>
      <div className="flex items-center justify-between gap-2 flex-wrap pt-3 border-t-2 border-black">
        <h3 className="font-black uppercase">Clue release · {released}/{story.evidence.length} visible</h3>
        {!!story.evidence.length && <div className="flex gap-2">
          <button className={button} onClick={() => send({ action: "release", release: false })}>Hide all</button>
          <button className={primary} onClick={() => send({ action: "release", release: true })}>Release all</button>
        </div>}
      </div>
      <p>Changes reach every team playing this case. Resetting the lobby restores the saved starting visibility.</p>
      <div className="divide-y divide-black">
        {story.evidence.map((clue, i) => {
          const live = visible(story.id, clue, data.releases);
          return <div key={clue.id} className="flex items-center gap-3 py-2">
            <span className="font-bold text-gray-500">{i + 1}</span>
            <div className="flex-1 break-words min-w-0"><strong>{clue.title}</strong>
              <p className={live ? "text-green-800" : "text-gray-600"}>{live ? "Visible" : "Hidden"}{clue.imageId && " · Image"}</p>
            </div>
            <button className={live ? button : primary} onClick={() => send({ action: "release", release: !live, clueId: clue.id })}>
              {live ? "Hide" : "Release"}
            </button>
          </div>;
        })}
      </div>
    </fieldset>}
    {error && <p role="alert" className="p-3 font-bold text-[#A30B37]">{error}</p>}
  </section>;
}
