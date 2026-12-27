import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import Submission from "@/models/Submission";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { updateLobby } from "@/lib/lobby";
import { currentConfig, loadCase } from "@/lib/cases";
import { computeCumulativeTotals, normalizeAnswer, RoundRecord, toPlainAnswers } from "@/lib/mystery";

export const dynamic = "force-dynamic";

function sortSubmissions<T extends any>(rows: T[]): T[] {
  return [...rows].sort((a: any, b: any) => {
    const scoreA = typeof a.cumulativeScore === "number" ? a.cumulativeScore : (a.score || 0);
    const scoreB = typeof b.cumulativeScore === "number" ? b.cumulativeScore : (b.score || 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    const timeA = typeof a.totalTimeTakenSeconds === "number" ? a.totalTimeTakenSeconds : (a.timeTakenSeconds || 0);
    const timeB = typeof b.totalTimeTakenSeconds === "number" ? b.totalTimeTakenSeconds : (b.timeTakenSeconds || 0);
    if (timeA !== timeB) return timeA - timeB;
    return new Date(a.joinedAt || 0).getTime() - new Date(b.joinedAt || 0).getTime();
  });
}

export async function GET(request: NextRequest) {
  try {
    if (!process.env.ADMIN_PASSWORD?.trim()) {
      return NextResponse.json({ success: false, error: "Host key is not configured." }, { status: 503 });
    }
    if (!verifyAdminAuth(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized. Invalid Admin Access Key." }, { status: 401 });
    }

    const { isConnected } = await connectToDatabase();

    if (isConnected) {
      const submissions = await Submission.find({}).lean();
      return NextResponse.json({ success: true, submissions: sortSubmissions(submissions) });
    }

    // Fallback in-memory
    const memory = getInMemoryStore();
    return NextResponse.json({ success: true, submissions: sortSubmissions(Array.from(memory.submissions.values())) });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: "Unable to load the roster." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!verifyAdminAuth(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized. Invalid Admin Access Key." }, { status: 401 });
    }

    const body = await request.json();
    const { action, teamName } = body;

    const { isConnected } = await connectToDatabase();

    if (action === "delete_team") {
      if (!teamName) {
        return NextResponse.json({ success: false, error: "Missing teamName." }, { status: 400 });
      }
      if (isConnected) {
        await Submission.deleteOne({ teamName: teamName.trim() });
      } else {
        const memory = getInMemoryStore();
        memory.submissions.delete(teamName.trim().toLowerCase());
      }
      return NextResponse.json({ success: true, message: `Team '${teamName}' deleted successfully.` });
    }

    if (action === "force_submit") {
      if (!teamName) {
        return NextResponse.json({ success: false, error: "Missing teamName." }, { status: 400 });
      }
      const conflict = () => NextResponse.json({ success: false, error: "Only an active, unsubmitted team can be closed." }, { status: 409 });
      const config = await currentConfig();
      const roundDuration = Math.max(0, (config.timerDurationMinutes || 15) * 60);
      const elapsed = config.roundStartedAt
        ? Math.min(roundDuration, Math.max(0, Math.floor((Date.now() - new Date(config.roundStartedAt).getTime()) / 1000)))
        : roundDuration;

      if (isConnected) {
        const sub: any = await Submission.findOne({ teamName: teamName.trim(), teamStatus: "active", isSubmitted: false });
        if (!sub) return conflict();
        const totals = computeCumulativeTotals(sub.roundHistory || [], {
          score: 0,
          breakdown: { correctCount: 0, totalQuestions: sub.breakdown?.totalQuestions || 0, basePoints: 0, timeBonus: 0 },
          timeTakenSeconds: elapsed,
        });
        const update = {
          isSubmitted: true,
          teamStatus: "submitted",
          submittedAt: new Date(),
          score: 0,
          timeTakenSeconds: elapsed,
          ...totals,
        };
        const result = await Submission.updateOne({ _id: sub._id, teamStatus: "active", isSubmitted: false }, { $set: update });
        if (!result.matchedCount) return conflict();
      } else {
        const sub = getInMemoryStore().submissions.get(teamName.trim().toLowerCase());
        if (!sub || sub.teamStatus !== "active" || sub.isSubmitted) return conflict();
        const totals = computeCumulativeTotals(sub.roundHistory || [], {
          score: 0,
          breakdown: { correctCount: 0, totalQuestions: sub.breakdown?.totalQuestions || 0, basePoints: 0, timeBonus: 0 },
          timeTakenSeconds: elapsed,
        });
        Object.assign(sub, {
          isSubmitted: true,
          teamStatus: "submitted",
          submittedAt: new Date().toISOString(),
          score: 0,
          timeTakenSeconds: elapsed,
          ...totals,
        });
      }
      return NextResponse.json({ success: true, message: `Team '${teamName}' round ended by host.` });
    }

    return NextResponse.json({ success: false, error: "Invalid delete action." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: "Failed to modify submissions." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!verifyAdminAuth(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized. Invalid Admin Access Key." }, { status: 401 });
    }

    const { action, teamName, caseId } = await request.json();
    if (!teamName) {
      return NextResponse.json({ success: false, error: "teamName is required." }, { status: 400 });
    }

    const { isConnected } = await connectToDatabase();
    const key = teamName.trim().toLowerCase();
    const submission: any = isConnected
      ? await Submission.findOne({ teamName: teamName.trim() }).collation({ locale: "en", strength: 2 })
      : getInMemoryStore().submissions.get(key);

    if (!submission) {
      return NextResponse.json({ success: false, error: "Squad not found." }, { status: 404 });
    }

    if (action === "assign_case") {
      const result = await updateLobby({ action: "swap", teamName: submission.teamName, caseId });
      if ("error" in result) return NextResponse.json({ success: false, error: result.error }, { status: 409 });
      return NextResponse.json(result);
    }

    if (action === "answer_review") {
      const buildReview = async (targetCaseId: string, rawAnswers: unknown, isSubmitted: boolean, roundNumber?: number) => {
        const caseData = await loadCase(targetCaseId);
        const answers = toPlainAnswers(rawAnswers);
        const questions = (caseData.questions || []).map((question: any) => {
          const submittedAnswer = answers[question.id] || "—";
          const correctAnswer = caseData.answerKey?.[question.id] || "—";
          return {
            id: question.id,
            label: question.label,
            question: question.question,
            submittedAnswer,
            correctAnswer,
            isCorrect: submittedAnswer !== "—" && normalizeAnswer(submittedAnswer) === normalizeAnswer(correctAnswer),
          };
        });
        return {
          roundNumber,
          caseTitle: caseData.title || targetCaseId,
          isSubmitted,
          questions,
        };
      };

      const config = await currentConfig();
      const currentRound = Math.max(1, config.currentRound || 1);
      const currentReview = await buildReview(submission.caseId, submission.answers, submission.isSubmitted, currentRound);
      const history: RoundRecord[] = submission.roundHistory || [];
      const historyReviews = await Promise.all(
        history.map(h => buildReview(h.caseId, h.answers, h.isSubmitted, h.roundNumber).catch(() => null))
      );

      return NextResponse.json({
        success: true,
        review: {
          teamName: submission.teamName,
          caseTitle: currentReview.caseTitle,
          isSubmitted: submission.isSubmitted,
          questions: currentReview.questions,
          roundNumber: currentRound,
          previousRounds: historyReviews.filter(Boolean),
        },
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || "Failed to update squad." }, { status: 500 });
  }
}
