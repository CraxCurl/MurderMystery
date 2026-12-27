"use client";

import { useEffect, useState } from "react";
import { Mystery, validateCase } from "@/lib/mystery";

const button = "px-3 py-2 font-bold border-2 border-black bg-white hover:bg-[#fff5e2] disabled:opacity-40";
const danger = "font-bold text-[#A30B37] underline";
const input = "w-full mt-1 p-2 bg-white border border-black font-normal text-sm focus:outline-[#A30B37]";
const card = "p-4 border-2 border-black bg-[#fbfbf9] space-y-3";
const grid = "grid gap-3 sm:grid-cols-2";

function Field({ label, value, change, rows }: { label: string; value: string; change: (v: string) => void; rows?: number }) {
  return <label className="block font-bold">{label}
    {rows ? <textarea className={input} rows={rows} value={value || ""} onChange={e => change(e.target.value)}/>
      : <input className={input} value={value || ""} onChange={e => change(e.target.value)}/>}
  </label>;
}

function Preview({ id, password }: { id: string; password: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    const controller = new AbortController();
    fetch("/api/clue-images/" + id, { headers: { "x-admin-password": password }, signal: controller.signal })
      .then(res => res.ok ? res.blob() : Promise.reject())
      .then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      }).catch(() => { if (!controller.signal.aborted) setSrc("error"); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [id, password]);
  return src === "error" ? <p>Image unavailable. Please upload it again.</p> :
    src ? <img src={src} alt="Clue preview" className="max-h-52 max-w-full border border-black"/> : <p>Loading preview…</p>;
}

type Props = {
  initial: Mystery; password: string; busy: boolean;
  onSave: (story: Mystery) => void; onClose: () => void;
};

export default function CaseEditor({ initial, password, busy, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(initial);
  const [tab, setTab] = useState("Story");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const counts = { Story: "", Suspects: draft.suspects.length, Clues: draft.evidence.length, Questions: draft.questions.length };

  function discard(ids: string[]) {
    if (!ids.length) return;
    // The server also expires draft uploads if this request cannot complete.
    void fetch("/api/admin/images", {
      method: "DELETE", headers: { "Content-Type": "application/json", "x-admin-password": password },
      body: JSON.stringify(ids), keepalive: true,
    }).catch(() => {});
    setReceipts(prev => {
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return next;
    });
  }

  function update(change: (next: Mystery) => void) {
    const next = structuredClone(draft);
    change(next);
    const retained = new Set(next.evidence.map(e => e.imageId));
    discard(Object.keys(receipts).filter(id => !retained.has(id)));
    setDraft(next);
    setError("");
  }

  function save() {
    const problem = validateCase(draft);
    if (problem) return setError(problem);
    onSave(draft);
  }

  async function upload(file: File, i: number) {
    setError("");
    if (file.size > 3 * 1024 * 1024) return setError("Images must be 3 MB or smaller.");
    setUploading(true);
    try {
      const res = await fetch("/api/admin/images", {
        method: "POST", headers: { "x-admin-password": password }, body: file,
      });
      const result = await res.json();
      if (!res.ok || !result.imageId) return setError(result.error || "Upload failed.");
      setReceipts(prev => ({ ...prev, [result.imageId]: result.storage }));
      update(d => { d.evidence[i].imageId = result.imageId; });
    } catch {
      setError("Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  return <fieldset disabled={busy || uploading} className="min-w-0 space-y-4 p-4">
    <div className="flex gap-2 flex-wrap">
      {Object.entries(counts).map(([name, count]) => <button key={name} aria-pressed={tab === name}
        className={tab === name ? "px-3 py-2 font-bold bg-black text-white" : button}
        onClick={() => setTab(name)}>{name} {count}</button>)}
    </div>
    {tab === "Story" && <>
      <div className={grid}>
        <Field label="Case title *" value={draft.title} change={v => update(d => d.title = v)}/>
        <Field label="Subtitle" value={draft.subtitle} change={v => update(d => d.subtitle = v)}/>
      </div>
      <Field label="Difficulty" value={draft.difficulty} change={v => update(d => d.difficulty = v)}/>
      <Field label="Story *" rows={6} value={draft.summary} change={v => update(d => d.summary = v)}/>
      <div className={grid}>
        <Field label="Victim name *" value={draft.victim.name} change={v => update(d => d.victim.name = v)}/>
        <Field label="Victim role" value={draft.victim.role} change={v => update(d => d.victim.role = v)}/>
        <Field label="Time of death" value={draft.victim.timeOfDeath} change={v => update(d => d.victim.timeOfDeath = v)}/>
        <Field label="Location" value={draft.victim.location} change={v => update(d => d.victim.location = v)}/>
      </div>
    </>}
    {tab === "Suspects" && <>
      {draft.suspects.map((s, i) => <div key={s.id} className={card}>
        <div className="flex justify-between"><strong>Suspect {i+1}</strong>
          <button className={danger} onClick={() => update(d => d.suspects.splice(i, 1))}>Remove suspect</button></div>
        <div className={grid}>
          {(["name","role","avatar","bio","alibi","motive"] as const).map(key =>
            <Field key={key} label={key === "avatar" ? "Avatar (emoji)" : key[0].toUpperCase() + key.slice(1)}
              value={s[key]} rows={["bio","alibi","motive"].includes(key) ? 3 : undefined}
              change={v => update(d => d.suspects[i][key] = v)}/>)}
        </div>
      </div>)}
      <button className={button} onClick={() => update(d => d.suspects.push({
        id: crypto.randomUUID(), name: "", role: "", avatar: "👤", bio: "", alibi: "", motive: "",
      }))}>+ Add suspect</button>
    </>}
    {tab === "Clues" && <>
      <p>Attach a PNG, JPEG or WebP up to 3 MB. Save the case within 24 hours to keep new uploads.
        Removing a saved image takes effect when you save the case. Enable <strong>Image Only</strong> to upload a clue without any title, category, timestamp, or text.</p>
      {draft.evidence.map((e, i) => <div key={e.id} className={card}>
        <div className="flex flex-wrap justify-between items-center gap-2">
          <strong>Clue {i+1}{e.imageOnly ? " (Image Only)" : ""}</strong>
          <button className={danger} onClick={() => update(d => d.evidence.splice(i, 1))}>Remove clue</button>
        </div>
        <label className="flex items-center gap-2 font-bold border border-black bg-[#fff5e2] px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(e.imageOnly)}
            onChange={event => update(d => {
              d.evidence[i].imageOnly = event.target.checked;
              if (event.target.checked) {
                d.evidence[i].type = "IMAGE";
              }
            })}
          />
          Image Only (upload image only — no title, description, category, or timestamp)
        </label>
        {!e.imageOnly && <>
          <Field label="Clue title *" value={e.title} change={v => update(d => d.evidence[i].title = v)}/>
          <div className={grid}>
            <Field label="Category" value={e.tag} change={v => update(d => d.evidence[i].tag = v)}/>
            <Field label="Timestamp" value={e.timestamp} change={v => update(d => d.evidence[i].timestamp = v)}/>
          </div>
          <Field label="Clue text" rows={4} value={e.content} change={v => update(d => d.evidence[i].content = v)}/>
        </>}
        <label className="block font-bold">{e.imageOnly ? "Clue image *" : "Clue image"}
          <input className="block mt-2 w-full" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) upload(file, i);
          }}/>
        </label>
        {e.imageId && <>
          {receipts[e.imageId] && <p role="status" className="border border-black bg-[#fff5e2] p-2">
            <strong>Uploaded to {receipts[e.imageId]}.</strong> Save the case to keep this image.
          </p>}
          <Preview key={e.imageId} id={e.imageId} password={password}/>
          <button className={danger} onClick={() => update(d => { delete d.evidence[i].imageId; delete d.evidence[i].alt; })}>Remove image</button>
          {!e.imageOnly && <Field label="Image description" value={e.alt || ""} change={v => update(d => d.evidence[i].alt = v)}/>}
        </>}
        <label className="flex items-center gap-2 font-bold">
          <input type="checkbox" checked={e.hidden !== false} onChange={event => update(d => d.evidence[i].hidden = event.target.checked)}/>
          Keep hidden until the host releases this clue
        </label>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={() => update(d => d.evidence.push({
          id: crypto.randomUUID(), title: "", tag: "Clue", type: "CLUE", timestamp: "", content: "", hidden: true, imageOnly: false,
        }))}>+ Add clue</button>
        <button className={button} onClick={() => update(d => d.evidence.push({
          id: crypto.randomUUID(), title: "", tag: "", type: "IMAGE", timestamp: "", content: "", hidden: true, imageOnly: true,
        }))}>+ Add image-only clue</button>
      </div>
    </>}
    {tab === "Questions" && <>
      <p>Add at least one question. Mark the right choice using the circle beside it. Questions share 750 points equally, with up to 250 bonus points for speed.</p>
      {draft.questions.map((q, i) => <div key={q.id} className={card}>
        <div className="flex justify-between"><strong>Question {i+1}</strong>
          <button className={danger} onClick={() => update(d => { d.questions.splice(i, 1); delete d.answerKey[q.id]; })}>Remove question</button></div>
        <Field label="Label" value={q.label} change={v => update(d => d.questions[i].label = v)}/>
        <Field label="Question *" value={q.question} change={v => update(d => d.questions[i].question = v)}/>
        {q.options.map((opt, j) => <div key={j} className="flex items-center gap-3">
          <input type="radio" name={q.id} aria-label={"Correct choice " + (j+1)} disabled={!opt.trim()}
            checked={!!opt && draft.answerKey[q.id] === opt} onChange={() => update(d => d.answerKey[q.id] = opt)}/>
          <input className={input} aria-label={"Choice " + (j+1)} value={opt} placeholder={"Choice " + (j+1)}
            onChange={event => update(d => {
              const value = event.target.value;
              if (opt && d.answerKey[q.id] === opt) d.answerKey[q.id] = value;
              d.questions[i].options[j] = value;
            })}/>
          {q.options.length > 2 && <button className={danger} onClick={() => update(d => {
            if (d.answerKey[q.id] === opt) delete d.answerKey[q.id];
            d.questions[i].options.splice(j, 1);
          })}>Remove</button>}
        </div>)}
        <button className={button} onClick={() => update(d => d.questions[i].options.push(""))}>+ Add choice</button>
      </div>)}
      <button className={button} onClick={() => update(d => d.questions.push({
        id: crypto.randomUUID(), label: "Question " + (d.questions.length+1), question: "", options: ["",""],
      }))}>+ Add question</button>
    </>}
    {error && <p role="alert" className="font-bold text-[#A30B37]">{error}</p>}
    {uploading && <p role="status">Uploading image…</p>}
    <div className="flex flex-wrap items-center gap-2 pt-3 border-t-2 border-black">
      <button className={danger + " mr-auto"} onClick={() => { discard(Object.keys(receipts)); onClose(); }}>Cancel</button>
      <button className="px-3 py-2 border-2 border-black bg-[#A30B37] text-white font-bold" onClick={save}>Save case</button>
    </div>
  </fieldset>;
}
