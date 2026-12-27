import mongoose from "mongoose";
import { connectToDatabase, getInMemoryStore } from "./mongodb";
import { Mystery, Releases, releaseTime, validId, visible } from "./mystery";
import GameConfig from "@/models/GameConfig";

const CaseRecord = mongoose.models.MysteryCase || mongoose.model("MysteryCase",
  new mongoose.Schema({ _id: String, data: mongoose.Schema.Types.Mixed, createdAt: Date }));
const ImageRecord = mongoose.models.ClueImage || mongoose.model("ClueImage",
  new mongoose.Schema({
    _id: String,
    mime: { type: String, required: true },
    bytes: { type: Buffer, required: true },
    // Only uncommitted uploads have this field. MongoDB expires abandoned drafts.
    expiresAt: { type: Date, expires: 0 },
  }));

type ImageData = { mime: string; bytes: Buffer };
declare global {
  var demoCases: Map<string, Mystery> | undefined;
  var demoImages: Map<string, ImageData & { expiresAt?: Date }> | undefined;
}
const demoCases = global.demoCases ??= new Map();
const demoImages = global.demoImages ??= new Map<string, ImageData & { expiresAt?: Date }>();

function expireDrafts() {
  demoImages.forEach((image, id) => {
    if (image.expiresAt && image.expiresAt.getTime() <= Date.now()) demoImages.delete(id);
  });
}

export async function saveImage(id: string, data: ImageData) {
  const { isConnected } = await connectToDatabase();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (isConnected) await ImageRecord.create({ _id: id, ...data, expiresAt });
  else {
    expireDrafts();
    demoImages.set(id, { ...data, expiresAt });
  }
  return isConnected ? "MongoDB" : "Demo memory";
}

export async function discardDrafts(ids: string[]) {
  if ((await connectToDatabase()).isConnected) {
    await ImageRecord.deleteMany({ _id: { $in: ids }, expiresAt: { $exists: true } });
  } else {
    for (const id of ids) if (demoImages.get(id)?.expiresAt) demoImages.delete(id);
  }
}

export async function readImage(id: string): Promise<ImageData | undefined> {
  if (!(await connectToDatabase()).isConnected) {
    expireDrafts();
    return demoImages.get(id);
  }
  const record = await ImageRecord.findById(id).select("mime bytes");
  if (!record?.bytes?.length) return undefined;
  return { mime: record.mime, bytes: record.bytes };
}

function imageIds(story?: Mystery) {
  return new Set(story?.evidence.flatMap(e => e.imageId ? [e.imageId] : []) ?? []);
}

// updateLobby serializes case writes. Validate, attach and prune in the same
// transaction so a failed save cannot detach an image or leave a broken case.
export async function saveCase(data: Mystery, session?: mongoose.ClientSession) {
  const next = imageIds(data);
  const ids = Array.from(next);
  const { isConnected } = await connectToDatabase();
  if (!isConnected) {
    expireDrafts();
    if (ids.some(id => !demoImages.get(id)?.bytes?.length)) return false;
    const old = imageIds(demoCases.get(data.id));
    for (const id of ids) delete demoImages.get(id)!.expiresAt;
    demoCases.set(data.id, data);
    demoCases.forEach(story => imageIds(story).forEach(id => old.delete(id)));
    old.forEach(id => demoImages.delete(id));
    return true;
  }
  if (!session?.inTransaction()) throw new Error("Case updates require a transaction.");
  if (ids.length) {
    const images = { _id: { $in: ids }, bytes: { $type: "binData" } };
    if (await ImageRecord.countDocuments(images).session(session) !== ids.length) return false;
    await ImageRecord.updateMany({ ...images, expiresAt: { $exists: true } }, { $unset: { expiresAt: 1 } }, { session });
  }
  const previous = await CaseRecord.findOneAndUpdate(
    { _id: data.id }, { $set: { data }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true, new: false, session }
  );
  const removed = Array.from(imageIds(previous?.data)).filter(id => !next.has(id));
  if (removed.length) {
    const shared = await CaseRecord.distinct("data.evidence.imageId", {
      "data.evidence.imageId": { $in: removed },
    }).session(session);
    const unused = removed.filter(id => !shared.includes(id));
    if (unused.length) await ImageRecord.deleteMany({ _id: { $in: unused }, bytes: { $type: "binData" } }, { session });
  }
  return true;
}

export async function loadCase(id: string): Promise<Mystery> {
  if (!validId.test(id)) throw new Error("Invalid case ID");
  const saved = (await connectToDatabase()).isConnected
    ? (await CaseRecord.findById(id))?.data : demoCases.get(id);
  if (!saved) throw new Error("Case not available");
  return saved;
}

export async function caseIds(session?: mongoose.ClientSession): Promise<string[]> {
  if (!session) return Array.from(demoCases.keys());
  const rows = await CaseRecord.find({}, { _id: 1 }).sort({ createdAt: 1, _id: 1 }).session(session);
  return rows.map(row => String(row._id));
}

export async function caseList(): Promise<Mystery[]> {
  return (await connectToDatabase()).isConnected
    ? (await CaseRecord.find({}).sort({ createdAt: 1, _id: 1 })).map(r => r.data) : Array.from(demoCases.values());
}

export async function hasCases() {
  return (await connectToDatabase()).isConnected ? !!await CaseRecord.exists({}) : demoCases.size > 0;
}

export async function currentConfig() {
  if (!(await connectToDatabase()).isConnected) return getInMemoryStore().config;
  return await GameConfig.findOne({ configKey: "global" }) ?? GameConfig.findOneAndUpdate({ configKey: "global" }, { $setOnInsert: { configKey: "global" } },
    { upsert: true, new: true }).orFail();
}

export function publicCase(data: Mystery, releases?: Releases) {
  const { id, title, subtitle, summary, difficulty, victim } = data;
  return {
    id, title, subtitle, summary, difficulty,
    victim: { name: victim.name, role: victim.role, location: victim.location, timeOfDeath: victim.timeOfDeath },
    suspects: data.suspects.map(({ id, name, role, avatar, bio, alibi, motive }) =>
      ({ id, name, role, avatar, bio, alibi, motive })),
    questions: data.questions.map(({ id, label, question, options }) => ({ id, label, question, options })),
    evidence: data.evidence.filter(e => visible(data.id, e, releases)).map(e => {
      const imageUrl = e.imageId ? "/api/clue-images/" + e.imageId : undefined;
      if (e.imageOnly) {
        return {
          id: e.id, title: "", tag: "", timestamp: "", type: e.type || "IMAGE",
          content: "", alt: "", imageOnly: true, releasedAt: releaseTime(id, e, releases),
          imageUrl,
        };
      }
      return {
        id: e.id, title: e.title, tag: e.tag || "Clue", timestamp: e.timestamp, type: e.type,
        content: e.content, alt: e.alt, imageOnly: false, releasedAt: releaseTime(id, e, releases),
        imageUrl,
      };
    }),
  };
}
