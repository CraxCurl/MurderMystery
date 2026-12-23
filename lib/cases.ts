import mongoose from "mongoose";
import { connectToDatabase, getInMemoryStore } from "./mongodb";
import { Mystery, Releases, validId, visible } from "./mystery";
import GameConfig from "@/models/GameConfig";

const CaseRecord = mongoose.models.MysteryCase || mongoose.model("MysteryCase",
  new mongoose.Schema({ _id: String, data: mongoose.Schema.Types.Mixed }));
const ImageRecord = mongoose.models.ClueImage || mongoose.model("ClueImage",
  new mongoose.Schema({ _id: String, mime: String, bytes: Buffer, url: String }));

type ImageData = { mime: string; bytes?: Buffer; url?: string };
declare global {
  var demoCases: Map<string, Mystery> | undefined;
  var demoImages: Map<string, ImageData> | undefined;
}
const demoCases = global.demoCases ??= new Map();
const demoImages = global.demoImages ??= new Map();

export async function saveImage(id: string, data: ImageData) {
  if ((await connectToDatabase()).isConnected) await ImageRecord.create({ _id: id, ...data });
  else demoImages.set(id, data);
}
export async function readImage(id: string): Promise<ImageData | undefined> {
  if (!(await connectToDatabase()).isConnected) return demoImages.get(id);
  const record = await ImageRecord.findById(id);
  return record && { mime: record.mime, bytes: record.bytes, url: record.url };
}
export async function saveCase(data: Mystery) {
  if ((await connectToDatabase()).isConnected)
    await CaseRecord.updateOne({ _id: data.id }, { $set: { data } }, { upsert: true });
  else demoCases.set(data.id, data);
}

export async function loadCase(id: string): Promise<Mystery> {
  if (!validId.test(id)) throw new Error("Invalid case ID");
  const saved = (await connectToDatabase()).isConnected
    ? (await CaseRecord.findById(id))?.data : demoCases.get(id);
  if (!saved) throw new Error("Case not available");
  return saved;
}

export async function caseList(): Promise<Mystery[]> {
  return (await connectToDatabase()).isConnected
    ? (await CaseRecord.find({})).map(r => r.data) : Array.from(demoCases.values());
}

export async function hasCase(id: string) {
  if (!id) return false;
  return (await connectToDatabase()).isConnected ? !!await CaseRecord.exists({ _id: id }) : demoCases.has(id);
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
    evidence: data.evidence.filter(e => visible(data.id, e, releases)).map(e => ({
      id: e.id, title: e.title, tag: e.tag || "Clue", timestamp: e.timestamp, type: e.type,
      content: e.content, alt: e.alt,
      imageUrl: e.imageId ? "/api/clue-images/" + e.imageId : undefined,
    })),
  };
}
