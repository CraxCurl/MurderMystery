import mongoose, { Schema, Document, Model } from "mongoose";

export interface IGameConfig extends Document {
  configKey: string;
  lobbyRevision: number;
  caseId: string;
  releases?: import("@/lib/mystery").Releases;
  timerDurationMinutes: number;
  roundStatus: "waiting" | "active" | "ended";
  roundStartedAt: Date | null;
  answerKeyRevealed: boolean;
  roundName: string;
  eventName: string;
  totalRounds: number;
  currentRound: number;
}

const GameConfigSchema: Schema<IGameConfig> = new Schema(
  {
    lobbyRevision: { type: Number, default: 0 },
    configKey: { type: String, required: true, unique: true, default: "global" },
    releases: { type: Schema.Types.Mixed, default: {} },
    caseId: { type: String, default: "" },
    timerDurationMinutes: { type: Number, default: 15 },
    roundStatus: {
      type: String,
      enum: ["waiting", "active", "ended"],
      default: "waiting",
    },
    roundStartedAt: { type: Date, default: null },
    answerKeyRevealed: { type: Boolean, default: false },
    roundName: { type: String, default: "Round 1" },
    eventName: { type: String, default: "" },
    totalRounds: { type: Number, default: 1 },
    currentRound: { type: Number, default: 1 },
  },
  { timestamps: true }
);

const GameConfig: Model<IGameConfig> =
  mongoose.models.GameConfig || mongoose.model<IGameConfig>("GameConfig", GameConfigSchema);

export default GameConfig;
