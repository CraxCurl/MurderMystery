import mongoose, { Schema, Document, Model } from "mongoose";

export interface IRoundHistoryEntry {
  roundNumber: number;
  caseId: string;
  answers: Record<string, string>;
  score: number;
  breakdown: {
    correctCount: number;
    totalQuestions: number;
    basePoints: number;
    timeBonus: number;
  };
  timeTakenSeconds: number;
  isSubmitted: boolean;
  submittedAt?: string;
}

export interface ISubmission extends Document {
  teamName: string;
  caseId: string;
  squadBadge?: string;
  teamToken: string;
  assignedQuestionIndex: number;
  teamStatus: "waiting" | "active" | "ended" | "submitted";
  answers?: Record<string, string>;
  score?: number;
  breakdown?: {
    correctCount: number;
    totalQuestions: number;
    basePoints: number;
    timeBonus: number;
  };
  timeTakenSeconds?: number;
  isSubmitted: boolean;
  joinedAt: Date;
  startTime?: Date;
  submittedAt?: Date;
  playedCaseIds?: string[];
  roundHistory?: IRoundHistoryEntry[];
  cumulativeScore?: number;
  totalCorrectCount?: number;
  totalQuestionsCount?: number;
  totalTimeTakenSeconds?: number;
}

const RoundHistoryEntrySchema = new Schema(
  {
    roundNumber: { type: Number, required: true },
    caseId: { type: String, required: true },
    answers: { type: Map, of: String, default: {} },
    score: { type: Number, default: 0 },
    breakdown: {
      correctCount: { type: Number, default: 0 },
      totalQuestions: { type: Number, default: 0 },
      basePoints: { type: Number, default: 0 },
      timeBonus: { type: Number, default: 0 },
    },
    timeTakenSeconds: { type: Number, default: 0 },
    isSubmitted: { type: Boolean, default: false },
    submittedAt: { type: String },
  },
  { _id: false }
);

const SubmissionSchema: Schema<ISubmission> = new Schema(
  {
    teamName: { type: String, required: true, trim: true, unique: true },
    caseId: { type: String, required: true },
    squadBadge: { type: String, default: "search" },
    teamToken: { type: String, required: true },
    assignedQuestionIndex: { type: Number, default: 0 },
    teamStatus: {
      type: String,
      enum: ["waiting", "active", "ended", "submitted"],
      default: "waiting",
    },
    answers: { type: Map, of: String, default: {} },
    score: { type: Number, default: 0 },
    breakdown: {
      correctCount: { type: Number, default: 0 },
      totalQuestions: { type: Number, default: 1 },
      basePoints: { type: Number, default: 0 },
      timeBonus: { type: Number, default: 0 },
    },
    timeTakenSeconds: { type: Number, default: 0 },
    isSubmitted: { type: Boolean, default: false },
    joinedAt: { type: Date, default: Date.now },
    startTime: { type: Date, default: Date.now },
    submittedAt: { type: Date },
    playedCaseIds: { type: [String], default: [] },
    roundHistory: { type: [RoundHistoryEntrySchema], default: [] },
    cumulativeScore: { type: Number, default: 0 },
    totalCorrectCount: { type: Number, default: 0 },
    totalQuestionsCount: { type: Number, default: 0 },
    totalTimeTakenSeconds: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const Submission: Model<ISubmission> =
  mongoose.models.Submission || mongoose.model<ISubmission>("Submission", SubmissionSchema);

export default Submission;
