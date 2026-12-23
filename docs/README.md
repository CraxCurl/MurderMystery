# AIMurdle host guide

The case library starts empty. Only authenticated hosts can manage mysteries. MongoDB stores the cases and their answer keys. There is no case directory to maintain.

## Prepare a game

1. Open `/admin` and sign in with the configured host key.
2. Choose **New case** or **Import JSON**. Import opens an editable copy with a new ID. Use [the JSON format](AGENTS.md#case-json) or export a previously saved case. Keep exports private because they include the answer key.
3. Enter a title, story and victim name. Add suspect profiles, clues and at least one multiple-choice question. Select the correct choice beside each question.
4. Use **Save case** for the library or **Save & assign to all** to select the case for waiting and future teams. The roster allows exceptions for individual waiting teams.
5. Teams register at `/`. Start the round when everyone is ready. Registration closes when play begins.
6. Select a case in the library and use **Release**, **Hide**, **Release all** or **Hide all**. The changes apply to all teams playing that case. Players see updates in Evidence on the next poll. Hiding a clue cannot undo what players have already seen or saved.
7. End the round to reveal answers. Export results before resetting the lobby. Reset clears squads, scores and live overrides, preserving cases and their starting visibility. Saving edits also restores that case's starting visibility.

Hosts can change stories and answers while the lobby is waiting. During play, use the live clue controls. Each question has equal weight within 750 base points. The speed bonus adds up to 250 points.

## Image clues

Use the Clues tab to upload a PNG, JPEG or WebP up to 3 MB. Give it a title and optionally add a description or text clue. New clues and imports without a visibility setting start hidden. Uncheck the hold option to make a clue visible at the start.

Images go to MongoDB by default. To use [signed Cloudinary uploads](https://cloudinary.com/documentation/authentication_signatures), configure all three server-only environment variables and restart the server.

- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`

New Cloudinary clue uploads use the top-level `aimurdle` folder in the configured environment. The server signs and sends `asset_folder=aimurdle` for Dynamic folders. Folder membership is independent of the delivery URL. Existing assets and stored references are unchanged.

Run `node --experimental-strip-types --test tests/cloudinary-upload.test.mjs` on Node 24 to verify the upload form and signature offline. The tests use synthetic inputs and require no environment settings.

Never put these in client code or use a NEXT_PUBLIC prefix. Partial configuration blocks uploads. Cloudinary stores standard image assets and the app proxies delivery after checking the team and release state. Anyone with the provider's direct asset URL can access that asset. Use MongoDB for clues requiring access checks on every request.

Uploads are stored immediately. Removing a reference or cancelling an edit leaves the uploaded asset in storage. JSON exports contain image IDs, so moving to another database requires reattaching the images. The JSON import limit is 1 MB.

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
