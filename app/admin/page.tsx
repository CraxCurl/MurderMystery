"use client";

import { useState, useEffect } from "react";
import useSWR, { mutate } from "swr";
import {
  Clock,
  Play,
  Square,
  RotateCcw,
  Plus,
  Minus,
  Trash2,
  Download,
  Tv,
  AlertTriangle,
  Users,
  ArrowRight,
  ExternalLink,
} from "lucide-react";
import CaseLibrary from "@/components/CaseLibrary";
import SquadIconDisplay from "@/components/SquadIconDisplay";

const fetcher = (url: string, password?: string) =>
  fetch(url, {
    headers: password ? { "x-admin-password": password } : {},
  }).then((res) => {
    if (res.status === 401) throw new Error("Unauthorized");
    return res.json();
  });

export default function AdminPage() {
  const [adminPassword, setAdminPassword] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState("");
  const [isWipeModalOpen, setIsWipeModalOpen] = useState(false);
  const [isEndAllModalOpen, setIsEndAllModalOpen] = useState(false);
  const [customDuration, setCustomDuration] = useState("15");
  const [roundName, setRoundName] = useState("");
  const [eventName, setEventName] = useState("");
  const [totalRoundsInput, setTotalRoundsInput] = useState("1");
  const [answerReview, setAnswerReview] = useState<any>(null);
  const [reviewError, setReviewError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    // Admin access is deliberately not persisted between visits.
    localStorage.removeItem("aimurdle_admin_pass");
  }, []);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    const key = adminPassword.trim();
    fetch("/api/admin/submissions", {
      headers: { "x-admin-password": key },
    })
      .then((res) => {
        if (res.ok) {
          setAdminPassword(key);
          setIsAuthenticated(true);
        } else if (res.status === 401) {
          setAuthError("Invalid Chief Inspector Access Key.");
        } else if (res.status === 503) {
          setAuthError("Host login unavailable. Check ADMIN_PASSWORD in the deployed environment.");
        } else {
          setAuthError(`Could not load the roster (HTTP ${res.status}). Check the server and database connection.`);
        }
      })
      .catch(() => setAuthError("Network error authenticating."));
  };

  const { data: subData } = useSWR(
    isAuthenticated ? ["/api/admin/submissions", adminPassword] : null,
    ([url, pass]: [string, string]) => fetcher(url, pass),
    { refreshInterval: 2000 }
  );

  const { data: configData } = useSWR(
    "/api/config",
    (url: string) => fetcher(url),
    { refreshInterval: 2000 }
  );

  const { data: casesData, error: casesError } = useSWR(
    isAuthenticated ? ["/api/admin/cases", adminPassword] : null,
    ([url, pass]: [string, string]) => fetcher(url, pass)
  );

  const submissions = subData?.submissions || [];
  const config = configData?.config;
  const availableCases: Array<{ id: string; title: string }> = casesData?.cases || [];

  const ready = availableCases.length > 0;
  const currentRound = Math.max(1, Number(config?.currentRound || 1));
  const totalRounds = Math.max(1, Number(config?.totalRounds || 1));
  const roundStatus = config?.roundStatus || "waiting";
  const isFinalRound = currentRound >= totalRounds;
  const isBetweenRounds = roundStatus === "ended" && !isFinalRound;
  const isEventCompleted = roundStatus === "ended" && isFinalRound;

  const questionCount = (s: any) => s.breakdown?.totalQuestions && s.isSubmitted
    ? s.breakdown.totalQuestions : casesData?.cases?.find((c: any) => c.id === s.caseId)?.questions.length ?? 0;
  const caseName = (id: string) => availableCases.find(c => c.id === id)?.title || "Unassigned";

  // Sync labels from config
  useEffect(() => {
    if (config?.roundName && !roundName) setRoundName(config.roundName);
  }, [config?.roundName]);

  useEffect(() => {
    if (typeof config?.eventName === "string" && !eventName && config.eventName) {
      setEventName(config.eventName);
    }
  }, [config?.eventName]);

  useEffect(() => {
    if (typeof config?.totalRounds === "number" && roundStatus !== "waiting") {
      setTotalRoundsInput(String(config.totalRounds));
    } else if (typeof config?.totalRounds === "number" && totalRoundsInput === "1" && config.totalRounds !== 1) {
      setTotalRoundsInput(String(config.totalRounds));
    }
  }, [config?.totalRounds, roundStatus]);

  useEffect(() => {
    if (!statusMessage) return;
    const t = setTimeout(() => setStatusMessage(""), 3000);
    return () => clearTimeout(t);
  }, [statusMessage]);

  const sendConfigAction = async (payload: any, okMsg?: string) => {
    try {
      setReviewError("");
      const response = await fetch("/api/admin/config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-password": adminPassword,
        },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        setReviewError(result.error || "Could not update event settings.");
      } else if (okMsg) {
        setStatusMessage(okMsg);
      }
      mutate(["/api/admin/cases", adminPassword]);
      mutate("/api/config");
      mutate(["/api/admin/submissions", adminPassword]);
    } catch {
      setReviewError("Could not confirm the change. Check your connection and refresh.");
    }
  };

  const sendSubAction = async (payload: any) => {
    const warning = payload.action === "delete_team" ? "Permanently remove this team and its score" : "Close this team's submission without collecting unsent answers";
    if (!window.confirm(warning + " — " + payload.teamName + "?")) return;
    try {
      setReviewError("");
      const response = await fetch("/api/admin/submissions", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          "x-admin-password": adminPassword,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) setReviewError((await response.json()).error);
      mutate(["/api/admin/submissions", adminPassword]);
      mutate("/api/config");
    } catch {
      setReviewError("Could not confirm the roster change. Refresh to verify.");
    }
  };

  const sendSubUpdate = async (payload: any) => {
    const response = await fetch("/api/admin/submissions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-password": adminPassword,
      },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (data.success) {
      mutate(["/api/admin/submissions", adminPassword]);
    }
    return data;
  };

  const openAnswerReview = async (teamName: string) => {
    setReviewError("");
    setAnswerReview({ teamName, loading: true });
    try {
      const data = await sendSubUpdate({ action: "answer_review", teamName });
      if (data.success) setAnswerReview(data.review);
      else {
        setAnswerReview(null);
        setReviewError(data.error || "Unable to load this squad's answers.");
      }
    } catch {
      setAnswerReview(null);
      setReviewError("Unable to load this squad's answers.");
    }
  };

  // Live Timer
  const [timeLeftSeconds, setTimeLeftSeconds] = useState<number>(900);
  useEffect(() => {
    if (!config) return;
    if (config.roundStatus !== "active" || !config.roundStartedAt) {
      setTimeLeftSeconds((config?.timerDurationMinutes || 15) * 60);
      return;
    }
    const startMs = new Date(config.roundStartedAt).getTime();
    const nowMs = config.serverTime ? Date.parse(config.serverTime) : Date.now();
    const elapsedSeconds = Math.floor((nowMs - startMs) / 1000);
    const totalSeconds = (config.timerDurationMinutes || 15) * 60;
    setTimeLeftSeconds(Math.max(0, totalSeconds - elapsedSeconds));
  }, [config]);

  useEffect(() => {
    if (config?.roundStatus !== "active") return;
    const interval = setInterval(() => {
      setTimeLeftSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [config?.roundStatus]);

  const formatTime = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const handleExportCSV = () => {
    if (!submissions.length) return;
    const csvText = (text: string) => (/^\s*[=+@-]/.test(text) ? "'" : "") + text.replace(/"/g, '""');
    // UTF-8 BOM for proper Excel formatting
    let content = "\uFEFF";
    if (totalRounds > 1) {
      const roundHeaders = Array.from({ length: currentRound }, (_, idx) => {
        const r = idx + 1;
        return `R${r} Score,R${r} Correct,R${r} Time (s),R${r} Case`;
      }).join(",");
      content += `Rank,Team Name,Cumulative Score,Total Correct,Total Time (s),Status,${roundHeaders}\n`;
      submissions.forEach((s: any, idx: number) => {
        const team = csvText(s.teamName || "");
        const cumScore = typeof s.cumulativeScore === "number" ? s.cumulativeScore : (s.score || 0);
        const totCorrect = typeof s.totalCorrectCount === "number" ? s.totalCorrectCount : (s.breakdown?.correctCount || 0);
        const totTime = typeof s.totalTimeTakenSeconds === "number" ? s.totalTimeTakenSeconds : (s.timeTakenSeconds || 0);
        const status = s.isSubmitted ? "Sealed" : (s.teamStatus || "Active");
        const history: any[] = s.roundHistory || [];
        const roundCols = Array.from({ length: currentRound }, (_, rIdx) => {
          const rNum = rIdx + 1;
          const entry = rNum < currentRound ? history.find(h => h.roundNumber === rNum) : s;
          if (!entry) return `0,"0/0",0,""`;
          const eQ = entry.breakdown?.totalQuestions || (rNum === currentRound ? questionCount(s) : 0);
          return `${entry.score || 0},"${entry.breakdown?.correctCount || 0}/${eQ}",${entry.timeTakenSeconds || 0},"${csvText(caseName(entry.caseId))}"`;
        }).join(",");
        content += `${idx + 1},"${team}",${cumScore},${totCorrect},${totTime},"${status}",${roundCols}\n`;
      });
    } else {
      content += "Rank,Team Name,Points Earned,Correct Answers,Time Taken (s),Assigned Case,Status\n";
      submissions.forEach((s: any, idx: number) => {
        const team = csvText(s.teamName || "");
        const caseTitle = csvText(caseName(s.caseId));
        const status = s.isSubmitted ? "Sealed" : (s.teamStatus || "Active");
        content += `${idx + 1},"${team}",${s.score || 0},"${s.breakdown?.correctCount || 0}/${questionCount(s)}",${s.timeTakenSeconds || 0},"${caseTitle}","${status}"\n`;
      });
    }
    const blob = new Blob([content], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `AIMurdle_Leaderboard_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const submittedCount = submissions.filter((s: any) => s.isSubmitted || s.teamStatus === "submitted" || s.teamStatus === "ended").length;
  const activeCount = submissions.filter((s: any) => s.teamStatus === "active" && !s.isSubmitted).length;

  // ── LOGIN SCREEN ─────────────────────────────────────────────────────────
  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-4 bg-[#fbfbf9] text-black font-mono">
        <div className="w-full max-w-md bg-[#fff5e2] border-[3px] border-black p-6 md:p-8 shadow-[6px_6px_0px_#000] text-center">
          <div className="border-b-2 border-black pb-3 mb-5">
            <span className="text-[10px] font-bold text-[#A30B37] uppercase tracking-widest block mb-1">
              [ RESTRICTED ACCESS ]
            </span>
            <h1 className="text-xl font-black uppercase text-black">
              CHIEF INSPECTOR CONSOLE
            </h1>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 text-left">
            <div>
              <label className="block text-xs font-bold uppercase mb-1.5 text-black">
                MASTER HOST KEY:
              </label>
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Enter configured access key"
                className="w-full bg-white border-2 border-black p-3 text-xs font-mono font-bold text-black outline-none shadow-[2px_2px_0px_#000] focus:border-[#A30B37]"
                required
              />
            </div>

            {authError && (
              <p className="text-xs text-[#A30B37] font-bold">{authError}</p>
            )}

            <button
              type="submit"
              className="w-full py-3.5 bg-[#A30B37] hover:bg-[#85082c] text-white border-2 border-black font-bold text-xs uppercase tracking-wider shadow-[3px_3px_0px_#000] active:translate-x-[2px] active:translate-y-[2px]"
            >
              AUTHENTICATE COMMAND ACCESS
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── MAIN ADMIN DASHBOARD ─────────────────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col min-h-screen bg-[#fbfbf9] text-black font-mono">

      {/* ── HEADER ─────────────────────────────────────────────────── */}
      <header className="bg-white border-b-4 border-black px-4 md:px-8 py-3 flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div>
          <span className="text-[10px] font-bold text-[#A30B37] uppercase tracking-widest block">
            [ HOST COMMAND ROOM ]
          </span>
          <h1 className="text-lg md:text-xl font-black uppercase text-black leading-tight">
            {config?.eventName?.trim() || "MURDLE"} — CHIEF INSPECTOR CONSOLE
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="px-3 py-1 border-2 border-black bg-[#fff5e2] text-xs font-black uppercase text-black shadow-[2px_2px_0px_#000]">
            ROUND {currentRound} OF {totalRounds}
          </span>

          <a
            href="/projector"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-[#fff5e2] border-2 border-black text-xs font-bold uppercase hover:bg-black hover:text-white transition shadow-[2px_2px_0px_#000]"
            title="Open live projector display in a new browser tab"
          >
            <Tv className="w-3.5 h-3.5" />
            <span>PROJECTOR</span>
            <ExternalLink className="w-3 h-3" />
          </a>

          <button
            onClick={handleExportCSV}
            disabled={!submissions.length}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-white border-2 border-black text-xs font-bold uppercase hover:bg-[#fff5e2] transition shadow-[2px_2px_0px_#000] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>EXPORT EXCEL SHEET</span>
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-6xl mx-auto w-full p-4 md:p-8 space-y-6">

        {/* ── STATS BAR ───────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: "Total Squads", value: submissions.length, color: "text-black" },
            { label: "Investigating", value: activeCount, color: "text-black" },
            { label: "Submitted", value: submittedCount, color: "text-[#A30B37]" },
            {
              label: `Round ${currentRound} / ${totalRounds}`,
              value: isBetweenRounds ? "BETWEEN" : isEventCompleted ? "COMPLETE" : roundStatus.toUpperCase(),
              color: roundStatus === "active" || isEventCompleted ? "text-[#A30B37]" : "text-[#6b7280]",
            },
          ].map((stat) => (
            <div key={stat.label} className="bg-white border-2 border-black p-3 shadow-[3px_3px_0px_#000] text-center">
              <div className={`text-xl font-black ${stat.color}`}>{stat.value}</div>
              <div className="text-[10px] font-bold uppercase text-[#6b7280] mt-0.5">{stat.label}</div>
            </div>
          ))}
        </div>

        {casesError || casesData?.error ? <p role="alert">Case library unavailable. Reload to retry.</p> :
          <CaseLibrary data={casesData} password={adminPassword} waiting={roundStatus === "waiting"}/>}

        {/* ── MAIN CONTROL ROW ────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">

          {/* ── CARD 1: ROUND CHRONOMETER ─────────────────── */}
          <div className="bg-white border-[3px] border-black shadow-[4px_4px_0px_#000] p-5 space-y-4">
            <div className="flex justify-between items-center border-b-2 border-black pb-2">
              <h2 className="text-xs font-black uppercase flex items-center gap-2">
                <Clock className="w-3.5 h-3.5" />
                ROUND CHRONOMETER · {currentRound} OF {totalRounds}
              </h2>
              <span className={`text-[10px] font-black uppercase px-2 py-0.5 border-2 ${
                roundStatus === "active"
                  ? "border-black bg-[#A30B37] text-white animate-pulse"
                  : isEventCompleted
                  ? "border-black bg-black text-white"
                  : isBetweenRounds
                  ? "border-black bg-[#fff5e2] text-[#A30B37]"
                  : "border-black bg-[#fff5e2] text-black"
              }`}>
                {roundStatus === "active"
                  ? "● LIVE"
                  : isBetweenRounds
                  ? "ROUND DONE"
                  : isEventCompleted
                  ? "EVENT DONE"
                  : "STANDBY"}
              </span>
            </div>

            {/* Giant Timer Display */}
            <div className={`text-center py-5 border-2 border-black shadow-[inset_2px_2px_0px_#00000020] ${
              timeLeftSeconds < 180 && roundStatus === "active" ? "bg-[#A30B37]" : "bg-[#fff5e2]"
            }`}>
              <span className={`text-5xl md:text-6xl font-black tracking-widest ${
                timeLeftSeconds < 180 && roundStatus === "active" ? "text-white" : "text-black"
              }`}>
                {formatTime(timeLeftSeconds)}
              </span>
              {timeLeftSeconds < 180 && roundStatus === "active" && (
                <div className="text-white text-[10px] font-bold uppercase mt-1 animate-pulse">
                  ⚠ TIME CRITICAL
                </div>
              )}
            </div>

            {/* Primary Round Button */}
            <div className="space-y-2">
              {roundStatus === "waiting" && (
                <button
                  disabled={!ready}
                  onClick={() => sendConfigAction({ action: "start_round" }, `Round 1 of ${totalRounds} started.`)}
                  className="w-full py-3 bg-[#A30B37] hover:bg-[#85082c] text-white border-[3px] border-black text-sm font-black uppercase flex items-center justify-center gap-2 shadow-[3px_3px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition disabled:opacity-40"
                >
                  <Play className="w-4 h-4" />
                  {ready
                    ? totalRounds > 1
                      ? `START EVENT (ROUND 1 OF ${totalRounds})`
                      : "START ROUND FOR ALL TEAMS"
                    : "ADD A CASE TO START"}
                </button>
              )}

              {roundStatus === "active" && (
                <button
                  onClick={() => setIsEndAllModalOpen(true)}
                  className="w-full py-3 bg-black hover:bg-[#222] text-white border-[3px] border-black text-sm font-black uppercase flex items-center justify-center gap-2 shadow-[3px_3px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition"
                >
                  <Square className="w-4 h-4" />
                  {isFinalRound && totalRounds > 1
                    ? `END FINAL ROUND (${currentRound} OF ${totalRounds})`
                    : `END ROUND (${currentRound} OF ${totalRounds})`}
                </button>
              )}

              {isBetweenRounds && (
                <div className="space-y-2">
                  <p className="border-2 border-black bg-[#fff5e2] p-3 text-center text-xs font-bold uppercase text-black">
                    Round {currentRound} complete. Teams stay registered — scores & answers remain hidden until Round {totalRounds} finishes.
                  </p>
                  <button
                    disabled={!ready}
                    onClick={() => sendConfigAction({ action: "next_round" }, `Round ${currentRound + 1} of ${totalRounds} started.`)}
                    className="w-full py-3 bg-[#A30B37] hover:bg-[#85082c] text-white border-[3px] border-black text-sm font-black uppercase flex items-center justify-center gap-2 shadow-[3px_3px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition disabled:opacity-40"
                  >
                    <ArrowRight className="w-4 h-4" />
                    START NEXT ROUND (ROUND {currentRound + 1} OF {totalRounds})
                  </button>
                </div>
              )}

              {isEventCompleted && (
                <div className="space-y-2">
                  <p className="border-2 border-black bg-[#f5f5f5] p-3 text-center text-xs font-bold uppercase text-[#6b7280]">
                    {totalRounds > 1
                      ? `All ${totalRounds} rounds completed — cumulative leaderboard & answers are now revealed.`
                      : "Round ended — final leaderboard & answers are now visible to squads."}
                  </p>
                  <button
                    onClick={() => setIsWipeModalOpen(true)}
                    className="w-full py-3 bg-[#A30B37] hover:bg-[#85082c] text-white border-[3px] border-black text-sm font-black uppercase flex items-center justify-center gap-2 shadow-[3px_3px_0px_#000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition"
                    title="Clear all active teams and results while keeping saved mysteries and clue images"
                  >
                    <RotateCcw className="w-4 h-4" />
                    START NEW EVENT
                  </button>
                </div>
              )}

              {/* Secondary Controls */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => sendConfigAction({ action: "adjust_time", adjustSeconds: 300 })}
                  className="py-2 border-2 border-black bg-white hover:bg-[#fff5e2] text-xs font-bold uppercase flex items-center justify-center gap-1 shadow-[2px_2px_0px_#000]"
                  title="Add 5 minutes"
                >
                  <Plus className="w-3 h-3" />
                  5 MIN
                </button>
                <button
                  onClick={() => sendConfigAction({ action: "adjust_time", adjustSeconds: -300 })}
                  className="py-2 border-2 border-black bg-white hover:bg-[#fff5e2] text-xs font-bold uppercase flex items-center justify-center gap-1 shadow-[2px_2px_0px_#000]"
                  title="Remove 5 minutes"
                >
                  <Minus className="w-3 h-3" />
                  5 MIN
                </button>
                <button
                  onClick={() => setIsWipeModalOpen(true)}
                  className="py-2 border-2 border-black bg-white hover:bg-[#fff5e2] text-xs font-bold uppercase flex items-center justify-center gap-1 shadow-[2px_2px_0px_#000]"
                  title="Reset event — clears active teams while preserving saved mysteries and clue images"
                >
                  <RotateCcw className="w-3 h-3" />
                  RESET EVENT
                </button>
              </div>

              {/* Custom Duration Setter */}
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={customDuration}
                  onChange={(e) => setCustomDuration(e.target.value)}
                  className="flex-1 border-2 border-black bg-white px-3 py-1.5 text-xs font-bold text-black outline-none shadow-[2px_2px_0px_#000] focus:border-[#A30B37]"
                  placeholder="Duration (mins)"
                />
                <button
                  onClick={() => sendConfigAction({ action: "set_duration", durationMinutes: Number(customDuration) }, "Duration updated.")}
                  className="px-3 py-1.5 border-2 border-black bg-[#fff5e2] hover:bg-black hover:text-white text-xs font-bold uppercase shadow-[2px_2px_0px_#000]"
                >
                  SET DURATION
                </button>
              </div>
            </div>
          </div>

          {/* ── CARD 2: EVENT SETUP (ROUNDS & LABELS) ───────────── */}
          <div className="space-y-4">
            {/* Number of Rounds Selector */}
            <div className="bg-white border-[3px] border-black shadow-[4px_4px_0px_#000] p-4 space-y-2.5">
              <div className="flex justify-between items-center border-b-2 border-black pb-1.5">
                <h2 className="text-xs font-black uppercase text-black">EVENT ROUNDS SETUP</h2>
                <span className="text-[10px] font-black uppercase text-[#A30B37]">
                  {totalRounds === 1 ? "SINGLE ROUND" : `${totalRounds} ROUNDS`}
                </span>
              </div>
              <p className="text-[11px] text-[#6b7280] leading-relaxed">
                Select how many rounds to play before starting the event. Teams register once and automatically rotate to a different mystery each round.
              </p>
              <div className="flex gap-2 items-center">
                <input
                  type="number"
                  min="1"
                  max="20"
                  disabled={roundStatus !== "waiting"}
                  value={totalRoundsInput}
                  onChange={(e) => setTotalRoundsInput(e.target.value)}
                  className="flex-1 border-2 border-black bg-white px-3 py-1.5 text-xs font-bold text-black outline-none shadow-[2px_2px_0px_#000] focus:border-[#A30B37] disabled:bg-[#f5f5f5] disabled:text-[#6b7280]"
                  aria-label="Number of rounds"
                />
                <button
                  disabled={roundStatus !== "waiting"}
                  onClick={() => sendConfigAction({ action: "set_total_rounds", totalRounds: Number(totalRoundsInput) }, `Event set to ${Number(totalRoundsInput)} round(s).`)}
                  className="px-3 py-1.5 border-2 border-black bg-[#fff5e2] hover:bg-black hover:text-white text-xs font-bold uppercase shadow-[2px_2px_0px_#000] disabled:opacity-40"
                >
                  SET ROUNDS
                </button>
              </div>
              {roundStatus !== "waiting" && (
                <p className="text-[10px] font-bold uppercase text-[#6b7280]">
                  Reset event to change total rounds.
                </p>
              )}
              {availableCases.length > 0 && totalRounds > availableCases.length && (
                <p className="text-[10px] font-bold text-[#A30B37] bg-[#fff5e2] border border-black p-2">
                  Note: {totalRounds} rounds configured with {availableCases.length} case(s). Cases will avoid repeating until all have been played, then cycle.
                </p>
              )}
            </div>

            {/* Event Name Editor */}
            <div className="bg-white border-2 border-black shadow-[3px_3px_0px_#000] p-4 space-y-2">
              <h2 className="text-[10px] font-black uppercase text-black">EVENT NAME (SHOWN ON PROJECTOR & LOBBY)</h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  placeholder="e.g. MURDLE CHAMPIONSHIP 2026"
                  maxLength={80}
                  className="flex-1 border-2 border-black bg-white px-3 py-1.5 text-xs font-bold text-black outline-none shadow-[2px_2px_0px_#000] focus:border-[#A30B37] placeholder-[#6b7280]"
                />
                <button
                  onClick={() => sendConfigAction({ action: "update_event_name", eventName }, "Event name saved.")}
                  className="px-3 py-1.5 border-2 border-black bg-[#fff5e2] hover:bg-black hover:text-white text-xs font-bold uppercase shadow-[2px_2px_0px_#000]"
                >
                  SAVE
                </button>
              </div>
            </div>

            {/* Round Name Editor */}
            <div className="bg-white border-2 border-black shadow-[3px_3px_0px_#000] p-4 space-y-2">
              <h2 className="text-[10px] font-black uppercase text-black">ROUND NAME / LABEL</h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={roundName}
                  onChange={(e) => setRoundName(e.target.value)}
                  placeholder="e.g. Round 1"
                  maxLength={80}
                  className="flex-1 border-2 border-black bg-white px-3 py-1.5 text-xs font-bold text-black outline-none shadow-[2px_2px_0px_#000] focus:border-[#A30B37] placeholder-[#6b7280]"
                />
                <button
                  onClick={() => sendConfigAction({ action: "update_round_name", roundName }, "Round label saved.")}
                  className="px-3 py-1.5 border-2 border-black bg-[#fff5e2] hover:bg-black hover:text-white text-xs font-bold uppercase shadow-[2px_2px_0px_#000]"
                >
                  SAVE
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── LIVE SQUAD ROSTER TABLE ──────────────────────────────────── */}
        <div className="bg-white border-[3px] border-black shadow-[4px_4px_0px_#000]">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center p-4 border-b-2 border-black gap-2">
            <div>
              <h2 className="text-sm font-black uppercase flex items-center gap-2">
                <Users className="w-4 h-4" />
                {totalRounds > 1 ? "LIVE SQUAD ROSTER & CUMULATIVE STANDINGS" : "LIVE SQUAD ROSTER & LEADERBOARD"}
              </h2>
              <p className="text-[10px] text-[#6b7280] uppercase mt-0.5">
                Auto-refreshes every 2 seconds · Tie-breaker: total time taken
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-bold uppercase flex-wrap">
              <span>{submissions.length} <span className="text-[#6b7280]">Registered</span></span>
              <span className="text-[#A30B37]">{submittedCount} <span className="text-[#6b7280]">Submitted</span></span>
              <span>{activeCount} <span className="text-[#6b7280]">Active</span></span>
              <button
                onClick={handleExportCSV}
                disabled={!submissions.length}
                className="ml-2 flex items-center space-x-1.5 px-3 py-1 bg-[#fff5e2] hover:bg-black hover:text-white border-2 border-black text-[11px] font-black uppercase transition shadow-[2px_2px_0px_#000] disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>EXPORT EXCEL SHEET</span>
              </button>
            </div>
          </div>

          {submissions.length === 0 ? (
            <div className="p-12 text-center">
              <Users className="w-8 h-8 text-[#6b7280] mx-auto mb-3" />
              <p className="text-xs text-[#6b7280] uppercase">
                No squads registered yet. Share the app URL or open Projector Mode for the QR code!
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b-2 border-black bg-[#f5f5f5] text-black font-black uppercase">
                    <th className="p-3 text-left">Rank</th>
                    <th className="p-3 text-left">Squad</th>
                    <th className="p-3 text-left">Current Case</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-center">{totalRounds > 1 ? "Correct (Total)" : "Correct"}</th>
                    <th className="p-3 text-center">{totalRounds > 1 ? "Score (Total)" : "Score"}</th>
                    <th className="p-3 text-center">{totalRounds > 1 ? "Time (Total)" : "Time"}</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black">
                  {submissions.map((s: any, idx: number) => {
                    const status = s.teamStatus || (s.isSubmitted ? "submitted" : "active");
                    const isFinished = s.isSubmitted || status === "submitted" || status === "ended";
                    const cumScore = typeof s.cumulativeScore === "number" ? s.cumulativeScore : (s.score || 0);
                    const totCorrect = typeof s.totalCorrectCount === "number" ? s.totalCorrectCount : (s.breakdown?.correctCount || 0);
                    const totTime = typeof s.totalTimeTakenSeconds === "number" ? s.totalTimeTakenSeconds : (s.timeTakenSeconds || 0);
                    const rankClass =
                      isEventCompleted && idx === 0
                        ? "bg-[#f5c542]"
                        : isEventCompleted && idx === 1
                        ? "bg-[#d1d5db]"
                        : isEventCompleted && idx === 2
                        ? "bg-[#d99559]"
                        : "bg-[#fff5e2]";
                    return (
                      <tr key={s.teamName} className={`hover:bg-[#fbfbf9] ${idx === 0 && isEventCompleted ? "bg-[#f5c542]/20" : ""}`}>
                        <td className="p-3 font-black">
                          <span className={`w-7 h-7 border-2 border-black ${rankClass} flex items-center justify-center font-black text-xs`}>
                            #{idx + 1}
                          </span>
                        </td>

                        <td className="p-3">
                          <button
                            onClick={() => openAnswerReview(s.teamName)}
                            className="flex items-center gap-2 font-bold uppercase text-left hover:text-[#A30B37]"
                            title="Review this squad's answers"
                          >
                            <div className="w-6 h-6 border border-black bg-[#fff5e2] flex items-center justify-center flex-shrink-0">
                              <SquadIconDisplay iconId={s.squadBadge || "search"} className="w-3.5 h-3.5" />
                            </div>
                            <span className="truncate max-w-[120px] underline decoration-dotted underline-offset-2">{s.teamName}</span>
                          </button>
                        </td>

                        <td className="p-3">
                          <select
                            value={s.caseId || ""}
                            disabled={status !== "waiting" || s.isSubmitted}
                            onChange={async (event) => {
                              const result = await sendSubUpdate({ action: "assign_case", teamName: s.teamName, caseId: event.target.value });
                              if (!result.success) setReviewError(result.error || "Unable to update assigned case.");
                            }}
                            className="w-full min-w-[150px] border-2 border-black bg-white px-2 py-1 text-[10px] font-bold uppercase text-[#A30B37] outline-none disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#6b7280]"
                            title={status === "waiting" && !s.isSubmitted ? "Swap cases within this group of waiting squads" : "Cases can only be changed before the round starts"}
                          >
                            {availableCases.map((caseFile) => (
                              <option key={caseFile.id} value={caseFile.id}>{caseFile.title}</option>
                            ))}
                            {!availableCases.some((caseFile) => caseFile.id === s.caseId) && (
                              <option value={s.caseId}>{s.caseId?.replace(/-/g, " ") || "—"}</option>
                            )}
                          </select>
                        </td>

                        <td className="p-3 text-center">
                          {isFinished ? (
                            <span className="inline-block whitespace-nowrap px-2 py-0.5 border-2 border-black bg-[#A30B37] text-white text-[10px] font-black uppercase">
                              {status === "ended" && !s.isSubmitted ? "ENDED" : "SEALED"}
                            </span>
                          ) : status === "active" ? (
                            <span className="inline-block whitespace-nowrap px-2 py-0.5 border-2 border-black bg-[#fff5e2] text-black text-[10px] font-black uppercase animate-pulse">
                              ACTIVE
                            </span>
                          ) : (
                            <span className="inline-block whitespace-nowrap px-2 py-0.5 border-2 border-black bg-[#f5f5f5] text-[#6b7280] text-[10px] font-black uppercase">
                              WAITING
                            </span>
                          )}
                        </td>

                        <td className="p-3 text-center font-black">
                          <span className={totCorrect > 0 ? "text-[#A30B37]" : "text-[#6b7280]"}>
                            {totCorrect}
                          </span>
                          {totalRounds === 1 && <span className="text-[#6b7280]">/{questionCount(s)}</span>}
                          {totalRounds > 1 && (
                            <div className="text-[10px] text-[#6b7280] font-bold">
                              R{currentRound}: {s.breakdown?.correctCount || 0}/{questionCount(s)}
                            </div>
                          )}
                        </td>

                        <td className="p-3 text-center font-black">
                          <div>
                            {cumScore}
                            <span className="text-[#6b7280] font-bold text-[10px] ml-0.5">pts</span>
                          </div>
                          {totalRounds > 1 && (
                            <div className="text-[10px] text-[#6b7280] font-bold">
                              R{currentRound}: {s.score || 0}
                            </div>
                          )}
                        </td>

                        <td className="p-3 text-center text-[#6b7280] font-bold">
                          <div>{totTime}s</div>
                          {totalRounds > 1 && (
                            <div className="text-[10px]">R{currentRound}: {s.timeTakenSeconds || 0}s</div>
                          )}
                        </td>

                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {!isFinished && (
                              <button
                                disabled={s.teamStatus !== "active"}
                                onClick={() => sendSubAction({ action: "force_submit", teamName: s.teamName })}
                                className="px-2 py-1 border-2 border-black bg-[#fff5e2] hover:bg-[#A30B37] hover:text-white font-bold text-[10px] uppercase shadow-[1px_1px_0px_#000] whitespace-nowrap transition disabled:opacity-40"
                                title="Force end this team's round"
                              >
                                FORCE END
                              </button>
                            )}

                            <button
                              onClick={() => sendSubAction({ action: "delete_team", teamName: s.teamName })}
                              className="px-2 py-1 border-2 border-black bg-white hover:bg-[#A30B37] hover:text-white font-bold text-[10px] uppercase shadow-[1px_1px_0px_#000] transition"
                              title="Remove this team from roster"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm border-2 border-black bg-white p-3 text-xs font-bold text-black shadow-[4px_4px_0px_#000]">
          {statusMessage}
        </div>
      )}

      {reviewError && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm border-2 border-black bg-[#fff5e2] p-3 text-xs font-bold text-[#A30B37] shadow-[4px_4px_0px_#000]">
          {reviewError}
        </div>
      )}

      {answerReview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-white border-[3px] border-black p-5 shadow-[6px_6px_0px_#000]">
            <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-3 mb-4">
              <div>
                <p className="text-[10px] font-bold uppercase text-[#A30B37]">[ Squad answer review ]</p>
                <h2 className="text-base font-black uppercase">{answerReview.teamName}</h2>
                {!answerReview.loading && (
                  <p className="text-[10px] font-bold uppercase text-[#6b7280]">
                    Round {answerReview.roundNumber || currentRound}: {answerReview.caseTitle}
                  </p>
                )}
              </div>
              <button
                onClick={() => setAnswerReview(null)}
                className="w-7 h-7 border-2 border-black bg-white hover:bg-black hover:text-white font-bold text-xs shadow-[2px_2px_0px_#000]"
                title="Close answer review"
              >
                ✕
              </button>
            </div>
            {answerReview.loading ? (
              <p className="py-8 text-center text-xs font-bold uppercase animate-pulse">Loading squad answers...</p>
            ) : (
              <div className="space-y-4">
                {!answerReview.isSubmitted && (
                  <p className="border-2 border-black bg-[#fff5e2] p-3 text-xs font-bold uppercase">
                    This squad has not submitted the current round yet. Correct answers are shown for host review only.
                  </p>
                )}
                <div className="space-y-3">
                  {answerReview.questions.map((question: any) => (
                    <div key={question.id} className="border-2 border-black p-3 text-xs space-y-2">
                      <p className="font-black uppercase">{question.label}</p>
                      <p className="text-[#6b7280]">{question.question}</p>
                      <div className="grid gap-2 md:grid-cols-2">
                        <p><span className="font-bold uppercase">Squad answer:</span> {question.submittedAnswer}</p>
                        <p><span className="font-bold uppercase">Correct answer:</span> {question.correctAnswer}</p>
                      </div>
                      {answerReview.isSubmitted && (
                        <span className={`inline-block border-2 border-black px-2 py-1 text-[10px] font-black uppercase ${question.isCorrect ? "bg-[#A30B37] text-white" : "bg-[#f5f5f5] text-[#6b7280]"}`}>
                          {question.isCorrect ? "Correct" : "Wrong"}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {Array.isArray(answerReview.previousRounds) && answerReview.previousRounds.length > 0 && (
                  <div className="space-y-3 pt-4 border-t-2 border-black">
                    <h3 className="text-xs font-black uppercase text-[#A30B37]">Previous Rounds</h3>
                    {answerReview.previousRounds.map((prev: any) => (
                      <div key={prev.roundNumber} className="space-y-2">
                        <p className="text-[11px] font-black uppercase bg-[#f5f5f5] border border-black px-2 py-1">
                          Round {prev.roundNumber}: {prev.caseTitle}
                        </p>
                        {prev.questions.map((q: any) => (
                          <div key={q.id} className="border border-black p-2.5 text-xs space-y-1">
                            <p className="font-bold uppercase">{q.label}</p>
                            <div className="grid gap-1 md:grid-cols-2">
                              <p><span className="font-bold uppercase">Squad:</span> {q.submittedAnswer}</p>
                              <p><span className="font-bold uppercase">Correct:</span> {q.correctAnswer}</p>
                            </div>
                            <span className={`inline-block border border-black px-1.5 py-0.5 text-[10px] font-black uppercase ${q.isCorrect ? "bg-[#A30B37] text-white" : "bg-[#f5f5f5] text-[#6b7280]"}`}>
                              {q.isCorrect ? "Correct" : "Wrong"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── RESET EVENT / WIPE CONFIRMATION MODAL ──────────────────────── */}
      {isWipeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md bg-[#fff5e2] border-[3px] border-black p-6 text-center shadow-[6px_6px_0px_#000]">
            <AlertTriangle className="w-10 h-10 text-[#A30B37] mx-auto mb-3" />
            <h3 className="text-base font-black uppercase text-[#A30B37] mb-2">
              [ RESET EVENT & CLEAR TEAMS? ]
            </h3>
            <p className="text-xs text-black mb-6 leading-relaxed">
              This removes all active teams, submissions, and scores to start a fresh event from Round 1.
              <strong> All saved mysteries and clue images will be preserved.</strong>
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setIsWipeModalOpen(false)}
                className="flex-1 py-2.5 border-2 border-black bg-white text-black font-bold text-xs uppercase hover:bg-[#f5f5f5] shadow-[2px_2px_0px_#000]"
              >
                CANCEL
              </button>
              <button
                onClick={() => {
                  sendConfigAction({ action: "reset_round" }, "Event reset. Saved mysteries preserved.");
                  setIsWipeModalOpen(false);
                }}
                className="flex-1 py-2.5 bg-[#A30B37] hover:bg-[#85082c] text-white border-2 border-black font-bold text-xs uppercase shadow-[2px_2px_0px_#000]"
              >
                RESET EVENT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── END ROUND CONFIRMATION MODAL ──────────────────────────────── */}
      {isEndAllModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md bg-white border-[3px] border-black p-6 text-center shadow-[6px_6px_0px_#000]">
            <Square className="w-10 h-10 text-black mx-auto mb-3" />
            <h3 className="text-base font-black uppercase text-black mb-2">
              {isFinalRound
                ? `[ END FINAL ROUND (${currentRound} OF ${totalRounds})? ]`
                : `[ END ROUND ${currentRound} OF ${totalRounds}? ]`}
            </h3>
            <p className="text-xs text-black mb-6 leading-relaxed">
              {isFinalRound
                ? "This closes the final round for ALL active teams and reveals the cumulative leaderboard and correct answers."
                : `This closes Round ${currentRound} for ALL active teams. Teams remain registered with their scores saved. Answers and rankings stay hidden until Round ${totalRounds} finishes.`}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setIsEndAllModalOpen(false)}
                className="flex-1 py-2.5 border-2 border-black bg-white text-black font-bold text-xs uppercase hover:bg-[#f5f5f5] shadow-[2px_2px_0px_#000]"
              >
                CANCEL
              </button>
              <button
                onClick={() => {
                  sendConfigAction(
                    { action: "end_round" },
                    isFinalRound ? "Final round ended. Results revealed." : `Round ${currentRound} ended.`
                  );
                  setIsEndAllModalOpen(false);
                }}
                className="flex-1 py-2.5 bg-black hover:bg-[#222] text-white border-2 border-black font-bold text-xs uppercase shadow-[2px_2px_0px_#000]"
              >
                {isFinalRound ? "END FINAL ROUND" : `END ROUND ${currentRound}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
