"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import useSWR from "swr";
import confetti from "canvas-confetti";
import {
  Clock,
  RefreshCw,
  CheckCircle2,
} from "lucide-react";
import SquadIconDisplay from "@/components/SquadIconDisplay";
import { clearLocalSquadSession } from "@/lib/client-session";

const fetcher = (url: string) => fetch(url).then((res) => res.json());

function SubmittedContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const teamNameFromQuery = searchParams.get("teamName") || "";
  const [teamToken, setTeamToken] = useState("");

  // Prevent Browser Back Button from leaving the submitted page
  useEffect(() => {
    window.history.pushState(null, "", window.location.href);
    const handlePopState = () => {
      window.history.pushState(null, "", window.location.href);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const name = teamNameFromQuery || localStorage.getItem("aimurdle_team_name") || "";
    const token = localStorage.getItem(`aimurdle_team_token_${name}`) || localStorage.getItem("aimurdle_current_token") || "";
    setTeamToken(token);
  }, [teamNameFromQuery]);

  const fetcherWithAuth = (url: string, token: string) =>
    fetch(url, {
      headers: { "x-team-token": token },
    }).then((res) => {
      if (res.status === 401) {
        throw new Error("UNAUTHORIZED_SQUAD_ACCESS");
      }
      return res.json();
    });

  const { data: subRes } = useSWR(
    teamToken ? ["/api/submissions", teamToken] : null,
    ([url, token]: [string, string]) => fetcherWithAuth(url, token),
    { refreshInterval: 2000 }
  );

  const { data: configRes } = useSWR("/api/config", fetcher, {
    refreshInterval: 2000,
  });

  const submission = subRes?.submission;
  const caseId = submission?.caseId || (typeof window !== "undefined" ? localStorage.getItem("aimurdle_case_id") : "") || "";
  const config = configRes?.config;
  const caseData = subRes?.caseData;

  const currentRound = Number(subRes?.currentRound || config?.currentRound || 1);
  const totalRounds = Number(subRes?.totalRounds || config?.totalRounds || 1);
  const roundStatus = subRes?.roundStatus || config?.roundStatus || "waiting";
  const isFinalRoundEnded = Boolean(
    subRes?.isFinalRoundEnded ?? (roundStatus === "ended" && currentRound >= totalRounds)
  );
  const isBetweenRounds = roundStatus === "ended" && currentRound < totalRounds;

  const [hasTriggeredConfetti, setHasTriggeredConfetti] = useState(false);

  // If the host resets the event and deletes this squad, return to lobby
  useEffect(() => {
    if (subRes?.isRemoved) {
      clearLocalSquadSession();
      router.replace("/");
    }
  }, [subRes?.isRemoved, router]);

  // Automatically enter the next round when the host starts it
  useEffect(() => {
    if (
      submission &&
      roundStatus === "active" &&
      submission.teamStatus === "active" &&
      !submission.isSubmitted
    ) {
      if (submission.caseId) {
        localStorage.setItem("aimurdle_case_id", submission.caseId);
      }
      router.replace("/game");
    }
  }, [submission, roundStatus, router]);

  // Trigger confetti ONLY when the final round ends and answers are revealed
  useEffect(() => {
    if (isFinalRoundEnded && config?.answerKeyRevealed && !hasTriggeredConfetti) {
      setHasTriggeredConfetti(true);
      confetti({
        particleCount: 120,
        spread: 80,
        origin: { y: 0.6 },
        colors: ["#A30B37", "#000000", "#f5c542", "#fff5e2"],
      });
    }
  }, [isFinalRoundEnded, config?.answerKeyRevealed, hasTriggeredConfetti]);

  const handleRegisterNewSquad = () => {
    clearLocalSquadSession();
    router.push("/");
  };

  const isRemovedOrMissing = !submission || subRes?.isRemoved;

  // ── ENDING / THANKS FOR PLAYING SCREEN (When squad is removed or lobby reset) ──
  if (isRemovedOrMissing) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-4 md:py-8 max-w-[680px] w-[94%] mx-auto font-mono text-black">
        <div className="w-full bg-white border-[3px] border-black p-5 md:p-8 shadow-[6px_6px_0px_#000000] text-center space-y-6">
          <div className="border-b-2 border-black pb-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#A30B37] block mb-1">
              [ CASE DOSSIER ARCHIVED // INVESTIGATION CONCLUDED ]
            </span>
            <h1 className="text-2xl md:text-3xl font-black uppercase text-black">
              THANKS FOR PLAYING AIMURDLE!
            </h1>
            <p className="text-xs text-[#6b7280] uppercase mt-1 leading-relaxed">
              The host has reset the lobby. Please register again when the next event is announced.
            </p>
          </div>

          <div className="pt-2">
            <button
              onClick={handleRegisterNewSquad}
              className="w-full py-3.5 bg-[#A30B37] hover:bg-[#85082c] text-white border-[3px] border-black text-xs md:text-sm font-black uppercase tracking-widest shadow-[4px_4px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] transition"
            >
              [ START NEW INVESTIGATION / LOBBY ]
            </button>
          </div>
        </div>
      </div>
    );
  }

  const roundReviews: any[] = subRes?.roundReviews || [];

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-4 md:py-8 max-w-[680px] w-[94%] mx-auto font-mono text-black">
      <div className="w-full bg-white border-[3px] border-black p-5 md:p-8 shadow-[6px_6px_0px_#000000] relative text-center">
        {/* STATE 1: BETWEEN ROUNDS */}
        {isBetweenRounds ? (
          <div className="space-y-5">
            <div className="border-b-2 border-black pb-3">
              <span className="inline-block px-3 py-0.5 mb-2 border-2 border-black bg-[#fff5e2] text-[10px] font-black uppercase tracking-widest">
                ROUND {currentRound} OF {totalRounds}
              </span>
              <h1 className="text-2xl md:text-3xl font-black uppercase text-black flex items-center justify-center gap-2">
                <CheckCircle2 className="w-6 h-6 text-[#A30B37]" />
                <span>ROUND {currentRound} COMPLETED</span>
              </h1>
            </div>

            <div className="p-4 border-2 border-black bg-[#fff5e2] shadow-[4px_4px_0px_#000000] flex items-center justify-center space-x-3">
              <div className="w-9 h-9 border-2 border-black bg-white flex items-center justify-center text-black">
                <SquadIconDisplay iconId={submission.squadBadge} className="w-4 h-4" />
              </div>
              <div className="text-left">
                <span className="text-[10px] font-bold text-[#6b7280] uppercase block">
                  INVESTIGATOR SQUAD:
                </span>
                <span className="text-sm md:text-base font-black uppercase text-black">
                  {submission.teamName}
                </span>
              </div>
            </div>

            <div className="p-4 border-2 border-black bg-[#fbfbf9] space-y-1">
              <div className="text-[11px] font-bold uppercase text-[#6b7280]">UPCOMING ROUND</div>
              <div className="text-xl font-black uppercase text-[#A30B37]">
                ROUND {currentRound + 1} OF {totalRounds}
              </div>
              <p className="text-xs text-black pt-1">
                Your squad stays registered. The next mystery will open automatically.
              </p>
            </div>

            <div className="p-4 border-2 border-black bg-[#f5f5f5] space-y-2">
              <div className="flex items-center justify-center space-x-2 text-xs font-bold text-black uppercase">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#A30B37]" />
                <span>WAITING FOR HOST TO START ROUND {currentRound + 1}...</span>
              </div>
              <p className="text-[11px] text-[#6b7280]">
                You will enter the next round automatically — no need to refresh or register again.
              </p>
            </div>
          </div>
        ) : !isFinalRoundEnded ? (
          /* STATE 2: LOCK SCREEN (Submitted during active round) */
          <div className="space-y-5">
            <div className="border-b-2 border-black pb-3">
              <span className="inline-block px-3 py-0.5 mb-2 border-2 border-black bg-[#fff5e2] text-[10px] font-black uppercase tracking-widest">
                ROUND {currentRound} OF {totalRounds}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#A30B37] block mb-1">
                [ CASE #{caseData?.title || caseId} // OFFICIAL ARCHIVE ]
              </span>
              <h1 className="text-xl md:text-2xl font-black uppercase text-black">
                ACCUSATION SEALED & FILED
              </h1>
            </div>

            <div className="p-4 border-2 border-black bg-[#fff5e2] shadow-[4px_4px_0px_#000000] flex flex-col items-center justify-center space-y-2">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 border-2 border-black bg-white flex items-center justify-center text-black">
                  <SquadIconDisplay iconId={submission.squadBadge} className="w-4 h-4" />
                </div>
                <div className="text-left">
                  <span className="text-[10px] font-bold text-[#6b7280] uppercase block">
                    INVESTIGATOR SQUAD:
                  </span>
                  <span className="text-sm md:text-base font-black uppercase text-black">
                    {submission.teamName}
                  </span>
                </div>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-black max-w-md mx-auto">
              Your sworn deductions for Round {currentRound} have been officially timestamped and locked in the crime docket.
              Official solutions will be available when the event ends.
            </p>

            <div className="p-4 border-2 border-black bg-[#f5f5f5] space-y-2">
              <div className="flex items-center justify-center space-x-2 text-xs font-bold text-black uppercase">
                <Clock className="w-3.5 h-3.5 animate-pulse text-[#A30B37]" />
                <span>
                  {totalRounds > 1 && currentRound < totalRounds
                    ? `WAITING FOR ROUND ${currentRound} TO END...`
                    : "AWAITING OFFICIAL VERDICT UNLOCK..."}
                </span>
              </div>
              <p className="text-[11px] text-[#6b7280]">
                {totalRounds > 1 && currentRound < totalRounds
                  ? "This screen will update automatically when the host ends the round."
                  : "The official solutions will appear here when the event ends."}
              </p>
            </div>
          </div>
        ) : (
          /* STATE 3: FINAL ROUND ENDED — REVEALED RESULTS */
          <div className="space-y-6 text-left">
            <div className="border-b-2 border-black pb-3 text-center">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#A30B37] block mb-1">
                {totalRounds > 1
                  ? `[ ALL ${totalRounds} ROUNDS COMPLETE // FINAL VERDICT ]`
                  : `[ CASE #{caseData?.title || caseId} // OFFICIAL VERDICT ]`}
              </span>
              <h1 className="text-xl md:text-2xl font-black uppercase text-black">
                OFFICIAL SOLUTION REVEALED
              </h1>
            </div>

            {/* Deduction Verification Logic Grid(s) */}
            <div className="space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-black">
                [ CASE SOLUTIONS ]
              </h3>

              {(roundReviews.length > 0
                ? roundReviews
                : [{
                    roundNumber: currentRound,
                    caseTitle: caseData?.title || caseId,
                    questions: caseData?.questions || [],
                    answerKey: subRes?.answerKey || {},
                  }]
              ).map((review: any) => (
                <div key={review.roundNumber} className="space-y-1.5">
                  {totalRounds > 1 && (
                    <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] font-black uppercase bg-[#f5f5f5] border-2 border-black px-3 py-1.5">
                      <span>ROUND {review.roundNumber}: {review.caseTitle}</span>
                    </div>
                  )}
                  <div className="border-2 border-black overflow-x-auto bg-white">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b-2 border-black bg-[#f5f5f5] text-black">
                          <th className="p-2.5 font-bold uppercase w-1/4">Question</th>
                          <th className="p-2.5 font-bold uppercase w-1/3">Official Solution</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black">
                        {(review.questions || []).map((q: any) => {
                          const masterAns = review.answerKey?.[q.id];
                          return (
                            <tr key={q.id} className="hover:bg-[#fff5e2]">
                              <td className="p-2.5 font-bold uppercase text-black">{q.question || q.label}</td>
                              <td className="p-2.5 text-[#6b7280]">{masterAns || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function SubmittedPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex items-center justify-center p-8 bg-[#fbfbf9] text-black font-mono">
          <div className="border-2 border-black p-4 bg-[#fff5e2] shadow-[4px_4px_0px_#000000]">
            <span className="text-xs font-bold uppercase tracking-widest text-[#6b7280]">
              LOADING DOCKET ARCHIVE...
            </span>
          </div>
        </div>
      }
    >
      <SubmittedContent />
    </Suspense>
  );
}
