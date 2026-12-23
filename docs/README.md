# AIMurdle host guide

The case library starts empty. Only authenticated hosts can manage mysteries. MongoDB stores the cases and their answer keys. There is no case directory to maintain.

## Prepare a game

1. Open `/admin` and sign in with the configured host key.
2. Choose **New case** or **Import JSON**. Import opens an editable copy with a new ID. Use [the JSON format](AGENTS.md#case-json) or export a previously saved case. Keep exports private because they include the answer key.
3. Enter a title, story and victim name. Add suspect profiles, clues and at least one multiple-choice question. Select the correct choice beside each question.
4. **Save case** adds a mystery to automatic rotation. Saving the first opens registration. With three cases, teams get A, B, C, A, B, C. Adding a case rebalances waiting squads. Changing a team's case in the roster swaps it with the other team in that group if needed. The server checks the rotation again when the round starts.
5. Teams register at `/`. Start the round when everyone is ready. Registration closes when play begins.
6. Select a case in the library and use **Release**, **Hide**, **Release all** or **Hide all**. The changes apply to all teams playing that case. Investigating teams receive a dismissible in-game alert on the next poll. **View clues** opens Evidence. Alerts are scoped to the team's mystery and are remembered for the current browser tab. Hiding a clue cannot undo what players have already seen or saved.
7. End the round to reveal answers. Export results before resetting the lobby. Reset clears squads, scores and live overrides, preserving cases and their starting visibility. Saving edits also restores that case's starting visibility.

Lobby updates use MongoDB transactions. Use Atlas or a replica set for persistent games. Hosts can change stories and answers while the lobby is waiting. During play, use the live clue controls. Each question has equal weight within 750 base points. The speed bonus adds up to 250 points.

## Image clues

Use the Clues tab to upload a PNG, JPEG or WebP up to 3 MB. Give it a title and optionally add a description or text clue. New clues and imports without a visibility setting start hidden. Uncheck the hold option to make a clue visible at the start.

The server stores image bytes in MongoDB. The isolated demo uses temporary memory. Only the host and teams with access to the released clue can fetch its image. Older records containing only an external link require re-uploading the original file in the Clues tab.

Run `node --experimental-strip-types --test tests/*.test.mjs` on Node 24 to verify image handling offline.

Save the case within 24 hours to keep a new upload. Cancelling or replacing an unsaved upload discards it. MongoDB's TTL index expires abandoned uploads. When you save a case, the server deletes removed or replaced images only after their last reference disappears from the case library. Cancelling an edit keeps previously saved images intact.

JSON exports contain image IDs only. Keep originals separately if you need to restore deleted images or move to another database. The JSON import limit is 1 MB.

## ⚙️ Environment Variables (`.env`)

```env
# Required MongoDB Atlas Connection String
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/aimurdle

# Required Admin Command Dashboard Access Key (use a long random secret)
ADMIN_PASSWORD=replace-with-a-long-random-secret
```

---

## 🚀 Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Start development server
npm run dev

# 3. Open in browser
# Team View: http://localhost:3000
# Admin Command View: http://localhost:3000/admin
```

---

## ☁️ Deployment on Vercel

1. Push code repository to GitHub.
2. Import project into Vercel.
3. Configure `MONGODB_URI` and `ADMIN_PASSWORD` in Vercel Environment Variables.
4. Deploy!
