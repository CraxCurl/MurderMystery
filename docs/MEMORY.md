# 🧠 MEMORY.md - Project Context & Technical Decision Record

This file records historical decisions, system context, scoring mechanics, and architectural rationale for **AIMurdle**.

---

## 📌 Project Overview & Origin

- **Project Name**: AIMurdle
- **Concept**: Team-based AI Murder Mystery web game inspired by *Murdle.com*.
- **Tech Stack**: Next.js 14 App Router, TypeScript, Tailwind CSS, Lucide Icons, Mongoose (MongoDB Atlas), SWR, Canvas-Confetti.
- The admin-managed MongoDB case library starts empty.

---

## 🔑 Key Technical Decisions & Rationale

### 1. Required Persistent Database (`lib/mongodb.ts`)
- **Decision**: The game requires MongoDB in every environment. If `MONGODB_URI` is missing or unreachable, APIs fail safely instead of creating temporary in-memory rounds or squads.

### 2. Next.js App Router Suspense Boundaries (`app/game/page.tsx`, `app/submitted/page.tsx`)
- **Gotcha**: Using `useSearchParams()` directly in Client Components during static site compilation causes `missing-suspense-with-csr-bailout` build errors.
- **Fix**: Factored the inner logic into `GameContent()` and `SubmittedContent()`, exporting outer components wrapped in `<Suspense fallback={...}>`.

### 3. Case delivery

The admin API owns mystery content. Players receive their assignment through the authenticated submissions endpoint. Only released clues are serialized and the answer key is withheld until reveal. Live visibility overrides belong to the round configuration.

### 4. Scoring

The server rounds 750 times the fraction of correct answers and adds up to 250 time bonus points. The maximum is 1,000.
