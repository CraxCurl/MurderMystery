# 🤖 AGENTS.md - Developer & AI Agent Architecture Guide

This document outlines the architectural patterns, conventions, and security guidelines for AI coding assistants and developers working on **AIMurdle**.

---

## 🏛️ Code Architecture & Standards

### 1. Framework & App Router Conventions
- **Next.js 14 (App Router)**: All pages and API routes reside in `app/`.
- **Client Components (`"use client"`)**: Pages using interactive hooks (`useState`, `useEffect`, `useSearchParams`, `useSWR`) must include `"use client"` at the top.
- **Suspense Boundary Requirement**: Any client page consuming `useSearchParams()` (such as `app/game/page.tsx` and `app/submitted/page.tsx`) **MUST** be wrapped in a `<Suspense>` boundary to prevent static pre-rendering build failures (`missing-suspense-with-csr-bailout`).

### 2. Required Database Configuration (`lib/mongodb.ts`)
- A live **MongoDB Atlas** database is required in every environment.
- `MONGODB_URI` must be configured; missing or unreachable database connections fail safely and never fall back to in-memory data.
- **Rule**: Do not add database fallbacks that allow deployed squads, rounds, or scores to run without MongoDB.

### 3. API Security & Cheating Prevention
- **Answer Key Protection** Keep case records admin-only. Filter player responses through `publicCase` in `lib/cases.ts`.
- Public endpoints must strip `answerKey` before returning case dossier payloads to prevent users from inspecting HTTP responses in Chrome DevTools to cheat.
- Server-side scoring in `/api/submissions/route.ts` reads the assigned database record directly to compute points.

### 4. Admin Authentication
- Admin API endpoints (`/api/admin/config`, `/api/admin/submissions`) require authentication verified via `lib/admin-auth.ts`.
- `ADMIN_PASSWORD` is mandatory. There is no default admin password.
- The client sends the password via `x-admin-password` header or `Authorization: Bearer <password>`.

---

## Case JSON

Use Import JSON in the admin case library. The editor creates a fresh ID for each import. Each question needs a unique ID, distinct options and an exact matching entry in the answer key. Use an empty array for optional suspects or clues. New clues default to hidden. The round timer is set in the host controls.

```json
{
  "id": "case-id-slug",
  "title": "Case Title",
  "subtitle": "Subtitle Description",
  "difficulty": "BEGINNER | INTERMEDIATE | HARD",
  "victim": {
    "name": "Victim Name",
    "role": "Role / Occupation",
    "timeOfDeath": "Timestamp",
    "location": "Location Name"
  },
  "summary": "Detailed narrative story summary...",
  "suspects": [
    {
      "id": "suspect_1",
      "name": "Suspect Name",
      "role": "Suspect Role",
      "avatar": "Emoji Avatar",
      "bio": "Background bio",
      "alibi": "Claimed alibi",
      "motive": "Potential motive"
    }
  ],
  "evidence": [
    {
      "id": "evd_1",
      "title": "Evidence Title",
      "type": "CLUE",
      "hidden": true,
      "tag": "Category Tag",
      "timestamp": "Timestamp",
      "content": "Raw log or transcript content..."
    }
  ],
  "questions": [
    {
      "id": "q1",
      "label": "Question 1",
      "question": "Question text...",
      "options": ["Option A", "Option B", "Option C", "Option D"]
    }
  ],
  "answerKey": {
    "q1": "Option A"
  }
}
```

---

## 🛠️ Verification Checklist for Code Changes

Before committing changes or creating PRs, execute:
1. `npx tsc --noEmit` (Ensure 0 TypeScript errors)
2. `npm run build` (Ensure clean static generation & build success)
3. Test squad join flow (`/`) -> investigation (`/game`) -> submission (`/submitted`) -> admin dashboard (`/admin`).
