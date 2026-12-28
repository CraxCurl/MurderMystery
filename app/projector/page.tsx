"use client";

import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import confetti from "canvas-confetti";
import { QRCodeSVG } from "qrcode.react";
import {
  Clock,
  Trophy,
  Users,
  Maximize2,
  Minimize2,
  Sparkles,
  CheckCircle2,
  Lock,
  BellRing,
} from "lucide-react";
import SquadIconDisplay from "@/components/SquadIconDisplay";

const fetcher = (url: string) => fetch(url).then((res) => res.json());

function formatTime(totalSecs: number) {
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function ProjectorPage() {
  const { data } = useSWR("/api/projector", fetcher, { refreshInterval: 2000 });
  const [joinUrl, setJoinUrl] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [timeLeftSeconds, setTimeLeftSeconds] = useState<number>(900);
  const [showCeremony, setShowCeremony] = useState(false);
  const [recentClueAlert, setRecentClueAlert] = useState<string>("");
  const seenCluesRef = useRef<Set<string>>(new Set());
  const seenRoundRef = useRef<number>(0);
  const confettiFiredRef = useRef(false);

  const config = data?.config;
  const stats = data?.stats || { totalTeams: 0, waitingCount: 0, investigatingCount: 0, submittedCount: 0 };
  const teams: Array<{ teamName: string; squadBadge: string; status: string }> = data?.teams || [];
  const revealedClues: Array<{
    id: string;
    title: string;
    tag: string;
    timestamp: string;
    type: string;
    content: string;
    alt?: string;
    imageOnly?: boolean;
    releasedAt?: number;
    imageUrl?: string;
  }> = data?.revealedClues || [];
  const leaderboard: Array<{
    teamName: string;
    squadBadge: string;
    cumulativeScore: number;
    totalCorrectCount: number;
    totalQuestionsCount: number;
    totalTimeTakenSeconds: number;
    roundsPlayed: number;
  }> = data?.leaderboard || [];

  const totalRounds = Math.max(1, Number(config?.totalRounds || 1));
  const currentRound = Math.max(1, Number(config?.currentRound || 1));
  const roundStatus = config?.roundStatus || "waiting";
  const isFinalRoundEnded = Boolean(config?.isFinalRoundEnded);
  const isBetweenRounds = roundStatus === "ended" && currentRound < totalRounds;
  const eventTitle = config?.eventName?.trim() || "MURDLE";

  // Registration URL for QR code
  useEffect(() => {
    if (typeof window !== "undefined") {
      setJoinUrl(window.location.origin);
    }
  }, []);

  // Track fullscreen state
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen API rejections
    }
  };

  // Synchronized countdown timer
  useEffect(() => {
    if (!config) return;
    if (roundStatus !== "active" || !config.roundStartedAt) {
      setTimeLeftSeconds((config.timerDurationMinutes || 15) * 60);
      return;
    }
    const startMs = new Date(config.roundStartedAt).getTime();
    const nowMs = config.serverTime ? Date.parse(config.serverTime) : Date.now();
    const elapsedSeconds = Math.floor((nowMs - startMs) / 1000);
    const totalSeconds = (config.timerDurationMinutes || 15) * 60;
    setTimeLeftSeconds(Math.max(0, totalSeconds - elapsedSeconds));
  }, [config, roundStatus]);

  useEffect(() => {
    if (roundStatus !== "active") return;
    const interval = setInterval(() => {
      setTimeLeftSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [roundStatus]);

  const fireConfettiBurst = () => {
    const colors = ["#A30B37", "#f5c542", "#000000", "#fff5e2", "#d99559"];
    confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 }, colors });
    setTimeout(() => {
      confetti({ particleCount: 70, angle: 60, spread: 60, origin: { x: 0, y: 0.65 }, colors });
      confetti({ particleCount: 70, angle: 120, spread: 60, origin: { x: 1, y: 0.65 }, colors });
    }, 350);
  };

  // Reset confetti flag when a new event starts; fire automatically when final round finishes
  useEffect(() => {
    if (!isFinalRoundEnded) {
      confettiFiredRef.current = false;
      setShowCeremony(false);
      return;
    }
    if (isFinalRoundEnded && !confettiFiredRef.current) {
      confettiFiredRef.current = true;
      fireConfettiBurst();
    }
  }, [isFinalRoundEnded]);

  // Highlight newly revealed clues live during active rounds
  useEffect(() => {
    if (roundStatus !== "active") {
      seenCluesRef.current = new Set();
      seenRoundRef.current = 0;
      setRecentClueAlert("");
      return;
    }
    if (seenRoundRef.current !== currentRound) {
      seenRoundRef.current = currentRound;
      seenCluesRef.current = new Set(revealedClues.map(c => c.id));
      return;
    }
    const newlyReleased = revealedClues.filter(c => !seenCluesRef.current.has(c.id));
    if (newlyReleased.length > 0) {
      newlyReleased.forEach(c => seenCluesRef.current.add(c.id));
      const label = newlyReleased.map(c => c.title?.trim() || "Image clue").join(" · ");
      setRecentClueAlert(label);
    }
  }, [revealedClues, roundStatus, currentRound]);

  useEffect(() => {
    if (!recentClueAlert) return;
    const t = setTimeout(() => setRecentClueAlert(""), 8000);
    return () => clearTimeout(t);
  }, [recentClueAlert]);

  const winner = leaderboard[0];
  const topThree = leaderboard.slice(0, 3);

  const podiumColors = [
    { label: "GOLD · 1ST PLACE", bg: "bg-[#f5c542]", border: "border-black", badge: "🥇" },
    { label: "SILVER · 2ND PLACE", bg: "bg-[#d1d5db]", border: "border-black", badge: "🥈" },
    { label: "BRONZE · 3RD PLACE", bg: "bg-[#d99559]", border: "border-black", badge: "🥉" },
  ];

  const submittedPct = stats.totalTeams > 0
    ? Math.round((stats.submittedCount / stats.totalTeams) * 100)
    : 0;

  return (
    <div className="min-h-screen bg-[#fbfbf9] text-black font-mono flex flex-col p-6 md:p-10 relative">
      {/* Top Broadcast Bar */}
      <header className="w-full max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 pb-4 border-b-4 border-black mb-6">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="px-3 py-1 border-2 border-black bg-[#fff5e2] text-xs font-black uppercase tracking-widest shadow-[2px_2px_0px_#000]">
            {eventTitle} // LIVE BROADCAST
          </span>
          <span className="px-3 py-1 border-2 border-black bg-white text-xs font-black uppercase tracking-widest">
            {totalRounds === 1 ? "SINGLE ROUND" : `${totalRounds} ROUNDS`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isFinalRoundEnded && leaderboard.length > 0 && (
            <button
              onClick={() => {
                setShowCeremony(prev => !prev);
                if (!showCeremony) fireConfettiBurst();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#A30B37] hover:bg-[#85082c] text-white border-2 border-black text-xs font-bold uppercase shadow-[2px_2px_0px_#000] transition"
            >
              {showCeremony ? (
                <>
                  <Trophy className="w-3.5 h-3.5" />
                  <span>LEADERBOARD</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>WINNER SCREEN</span>
                </>
              )}
            </button>
          )}
          <button
            onClick={toggleFullscreen}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-black hover:text-white border-2 border-black text-xs font-bold uppercase shadow-[2px_2px_0px_#000] transition"
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{isFullscreen ? "EXIT FULLSCREEN" : "FULLSCREEN"}</span>
          </button>
        </div>
      </header>

      {/* ── STATE 1: BEFORE THE EVENT STARTS ─────────────────────────── */}
      {roundStatus === "waiting" && (
        <main className="flex-1 w-full max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Event Banner & Registered Teams */}
          <section className="lg:col-span-8 flex flex-col space-y-6">
            <div className="bg-[#fff5e2] border-[4px] border-black p-6 md:p-8 shadow-[6px_6px_0px_#000]">
              <div className="flex items-center justify-between flex-wrap gap-2 border-b-2 border-black pb-2 mb-4">
                <span className="text-xs font-black uppercase tracking-widest text-[#A30B37]">
                  [ THE DAILY MYSTERY DOSSIER ]
                </span>
                <span className="text-xs font-black uppercase text-black px-2 py-0.5 bg-white border-2 border-black">
                  {totalRounds === 1 ? "1 ROUND EVENT" : `${totalRounds} ROUNDS`}
                </span>
              </div>
              <h1 className="text-4xl md:text-6xl font-black uppercase tracking-wider text-black leading-tight">
                {eventTitle}
              </h1>
              <div className="mt-4 inline-flex items-center gap-2 px-4 py-2 border-2 border-black bg-white text-sm font-black uppercase tracking-wider shadow-[3px_3px_0px_#000]">
                <span className="w-3 h-3 bg-[#A30B37] animate-ping" />
                <span>WAITING FOR HOST TO START...</span>
              </div>
            </div>

            <div className="bg-white border-[4px] border-black p-6 shadow-[6px_6px_0px_#000] flex-1">
              <div className="flex justify-between items-center border-b-2 border-black pb-3 mb-4">
                <h2 className="text-base md:text-lg font-black uppercase flex items-center gap-2">
                  <Users className="w-5 h-5" />
                  REGISTERED TEAMS
                </h2>
                <span className="px-3 py-1 border-2 border-black bg-[#fff5e2] text-sm font-black">
                  {stats.totalTeams} {stats.totalTeams === 1 ? "TEAM" : "TEAMS"}
                </span>
              </div>

              {teams.length === 0 ? (
                <div className="py-12 text-center text-sm font-bold uppercase text-[#6b7280]">
                  Scan the QR code to register your squad!
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1">
                  {teams.map((team) => (
                    <div
                      key={team.teamName}
                      className="flex items-center gap-3 p-3 border-2 border-black bg-[#fbfbf9] shadow-[3px_3px_0px_#000]"
                    >
                      <div className="w-10 h-10 border-2 border-black bg-[#fff5e2] flex items-center justify-center flex-shrink-0">
                        <SquadIconDisplay iconId={team.squadBadge} className="w-5 h-5 text-black" />
                      </div>
                      <span className="text-sm font-black uppercase truncate">{team.teamName}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Right: QR Code for Team Registration */}
          <aside className="lg:col-span-4 bg-white border-[4px] border-black p-6 shadow-[6px_6px_0px_#000] text-center flex flex-col items-center space-y-4">
            <div className="w-full border-b-2 border-black pb-2">
              <h2 className="text-base font-black uppercase tracking-wider text-[#A30B37]">
                [ SCAN TO REGISTER ]
              </h2>
            </div>

            <div className="p-4 border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
              {joinUrl ? (
                <QRCodeSVG
                  value={joinUrl}
                  size={240}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#000000"
                />
              ) : (
                <div className="w-[240px] h-[240px] flex items-center justify-center text-xs font-bold uppercase text-[#6b7280]">
                  Generating QR...
                </div>
              )}
            </div>

            {joinUrl && (
              <div className="w-full p-2.5 border-2 border-black bg-[#fff5e2] text-xs md:text-sm font-black break-all">
                {joinUrl}
              </div>
            )}

            <p className="text-xs font-bold uppercase text-[#6b7280] leading-relaxed">
              Register once for all {totalRounds === 1 ? "rounds" : `${totalRounds} rounds`}.
            </p>
          </aside>
        </main>
      )}

      {/* ── STATE 2: DURING EACH ROUND ────────────────────────────────── */}
      {roundStatus === "active" && (
        <main className="flex-1 w-full max-w-6xl mx-auto flex flex-col items-center justify-start space-y-6 text-center">
          <div className="space-y-2">
            <span className="inline-block px-5 py-2 border-[3px] border-black bg-[#A30B37] text-white text-lg md:text-2xl font-black uppercase tracking-widest shadow-[4px_4px_0px_#000]">
              ROUND {currentRound} OF {totalRounds}
            </span>
            <h1 className="text-3xl md:text-5xl font-black uppercase tracking-wide text-black">
              {eventTitle}
            </h1>
            {config?.activeCaseTitle && (
              <p className="text-sm md:text-lg font-bold uppercase tracking-wider text-[#6b7280]">
                {config.activeCaseTitle}
              </p>
            )}
          </div>

          {/* Synchronized Giant Countdown Timer */}
          <div
            className={`inline-flex items-center space-x-5 px-10 md:px-16 py-5 md:py-7 border-[5px] border-black shadow-[8px_8px_0px_#000] ${
              timeLeftSeconds < 180 ? "bg-[#A30B37] text-white" : "bg-[#fff5e2] text-black"
            }`}
          >
            <Clock className={`w-10 h-10 md:w-14 md:h-14 ${timeLeftSeconds < 180 ? "animate-pulse" : ""}`} />
            <span className="text-6xl sm:text-7xl md:text-8xl font-black tracking-widest tabular-nums">
              {formatTime(timeLeftSeconds)}
            </span>
          </div>

          {/* Team Status Counters — NO scores, rankings, or answers */}
          <div className="w-full max-w-4xl grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border-[3px] border-black p-5 shadow-[5px_5px_0px_#000]">
              <div className="text-4xl md:text-5xl font-black text-black">{stats.totalTeams}</div>
              <div className="text-xs md:text-sm font-black uppercase tracking-widest text-[#6b7280] mt-1">
                TOTAL TEAMS
              </div>
            </div>

            <div className="bg-white border-[3px] border-black p-5 shadow-[5px_5px_0px_#000]">
              <div className="text-4xl md:text-5xl font-black text-black">{stats.investigatingCount}</div>
              <div className="text-xs md:text-sm font-black uppercase tracking-widest text-[#6b7280] mt-1">
                INVESTIGATING
              </div>
            </div>

            <div className="bg-[#fff5e2] border-[3px] border-black p-5 shadow-[5px_5px_0px_#000]">
              <div className="text-4xl md:text-5xl font-black text-[#A30B37]">{stats.submittedCount}</div>
              <div className="text-xs md:text-sm font-black uppercase tracking-widest text-black mt-1">
                SUBMITTED
              </div>
            </div>
          </div>

          {/* Submission Progress Bar */}
          <div className="w-full max-w-4xl space-y-2">
            <div className="w-full h-5 border-[3px] border-black bg-white shadow-[3px_3px_0px_#000] overflow-hidden">
              <div
                className="h-full bg-[#A30B37] transition-all duration-500"
                style={{ width: `${submittedPct}%` }}
              />
            </div>
            <div className="flex justify-between items-center text-xs font-black uppercase text-[#6b7280]">
              <span className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                SCORES & ANSWERS SEALED UNTIL FINAL ROUND
              </span>
              <span>{submittedPct}% SUBMITTED</span>
            </div>
          </div>

          {/* Live Revealed Clue Alert Banner */}
          {recentClueAlert && (
            <div
              role="status"
              className="w-full max-w-5xl border-[4px] border-black bg-[#A30B37] text-white p-4 shadow-[6px_6px_0px_#000] flex items-center justify-center gap-3 animate-pulse"
            >
              <BellRing className="w-6 h-6 flex-shrink-0" />
              <span className="text-sm md:text-lg font-black uppercase tracking-wider">
                NEW CLUE REVEALED: {recentClueAlert}
              </span>
            </div>
          )}

          {/* Live Revealed Clues (Synchronized with all teams) */}
          {revealedClues.length > 0 && (
            <section className="w-full max-w-6xl bg-white border-[4px] border-black p-5 md:p-6 shadow-[6px_6px_0px_#000] text-left space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 border-b-2 border-black pb-2">
                <h2 className="text-sm md:text-base font-black uppercase flex items-center gap-2">
                  <BellRing className="w-4 h-4 text-[#A30B37]" />
                  <span>REVEALED CLUES ({revealedClues.length})</span>
                </h2>
                <span className="text-[11px] font-bold uppercase text-[#6b7280]">
                  LIVE · SYNCHRONIZED WITH ALL TEAMS
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {revealedClues.map((ev, idx) =>
                  ev.imageOnly && ev.imageUrl ? (
                    <div
                      key={ev.id}
                      className="border-[3px] border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden flex items-center justify-center"
                    >
                      <img
                        src={ev.imageUrl}
                        alt="Clue image"
                        className="w-full max-h-[420px] object-contain bg-[#fbfbf9]"
                      />
                    </div>
                  ) : (
                    <div
                      key={ev.id}
                      className="p-4 border-[3px] border-black bg-[#fbfbf9] shadow-[4px_4px_0px_#000] space-y-2"
                    >
                      <div className="flex flex-wrap justify-between items-center gap-1.5 border-b border-black pb-1.5">
                        <span className="text-xs md:text-sm font-black uppercase text-black">
                          <span className="text-[#A30B37] mr-1.5">CLUE #{idx + 1}:</span>
                          {ev.title}
                        </span>
                        <span className="text-[10px] font-bold uppercase text-[#6b7280]">
                          {ev.tag ? `[${ev.tag}] ` : ""}{ev.timestamp}
                        </span>
                      </div>
                      {ev.imageUrl && (
                        <img
                          src={ev.imageUrl}
                          alt={ev.alt || ev.title}
                          className="w-full max-h-[320px] object-contain border border-black bg-white"
                        />
                      )}
                      {ev.content && (
                        <pre className="p-3 bg-white border border-black text-xs md:text-sm font-mono text-black whitespace-pre-wrap leading-relaxed overflow-x-auto">
                          {ev.content}
                        </pre>
                      )}
                    </div>
                  )
                )}
              </div>
            </section>
          )}
        </main>
      )}

      {/* ── STATE 3: BETWEEN ROUNDS ───────────────────────────────────── */}
      {isBetweenRounds && (
        <main className="flex-1 w-full max-w-4xl mx-auto flex flex-col items-center justify-center text-center space-y-8">
          <div className="w-full bg-white border-[5px] border-black p-8 md:p-12 shadow-[8px_8px_0px_#000] space-y-6">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 border-2 border-black bg-[#fff5e2] text-sm font-black uppercase tracking-widest">
              <CheckCircle2 className="w-5 h-5 text-[#A30B37]" />
              <span>ROUND {currentRound} OF {totalRounds}</span>
            </div>

            <h1 className="text-4xl md:text-6xl font-black uppercase tracking-wider text-black">
              ROUND {currentRound} COMPLETED
            </h1>

            <div className="w-full border-t-4 border-b-2 border-black h-2" />

            <div className="bg-[#fff5e2] border-[3px] border-black p-6 shadow-[4px_4px_0px_#000] space-y-2">
              <div className="text-xs md:text-sm font-black uppercase tracking-widest text-[#6b7280]">
                UP NEXT
              </div>
              <div className="text-3xl md:text-5xl font-black uppercase text-[#A30B37]">
                ROUND {currentRound + 1} OF {totalRounds}
              </div>
              <p className="text-xs md:text-sm font-bold uppercase text-black pt-2">
                {stats.submittedCount} / {stats.totalTeams} TEAMS SEALED · NEW MYSTERIES READY
              </p>
            </div>

            <div className="inline-flex items-center gap-3 px-6 py-3 border-2 border-black bg-[#f5f5f5] text-sm md:text-base font-black uppercase tracking-wider">
              <span className="w-3 h-3 bg-[#A30B37] animate-ping" />
              <span>WAITING FOR HOST TO START NEXT ROUND...</span>
            </div>

            <p className="text-xs font-bold uppercase text-[#6b7280] flex items-center justify-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              FINAL SCORES & RANKINGS REVEALED AFTER ROUND {totalRounds}
            </p>
          </div>
        </main>
      )}

      {/* ── STATE 4: AFTER FINAL ROUND ────────────────────────────────── */}
      {isFinalRoundEnded && (
        showCeremony && winner ? (
          /* Dedicated Full-Screen Winner Announcement Ceremony */
          <main className="flex-1 w-full max-w-5xl mx-auto flex flex-col items-center justify-center text-center space-y-8">
            <div className="w-full bg-[#fff5e2] border-[5px] border-black p-8 md:p-14 shadow-[10px_10px_0px_#000] space-y-6">
              <div className="inline-flex items-center gap-2 px-5 py-2 border-[3px] border-black bg-[#f5c542] text-sm md:text-base font-black uppercase tracking-widest shadow-[3px_3px_0px_#000]">
                <Trophy className="w-5 h-5" />
                <span>GRAND CHAMPION ANNOUNCEMENT</span>
              </div>

              <div className="text-6xl">🥇</div>

              <h1 className="text-4xl sm:text-6xl md:text-7xl font-black uppercase tracking-wider text-black break-words">
                {winner.teamName}
              </h1>

              <div className="flex items-center justify-center gap-4 flex-wrap">
                <div className="px-6 py-3 border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
                  <div className="text-[11px] font-bold uppercase text-[#6b7280]">CUMULATIVE SCORE</div>
                  <div className="text-3xl md:text-4xl font-black text-[#A30B37]">
                    {winner.cumulativeScore} PTS
                  </div>
                </div>
                <div className="px-6 py-3 border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
                  <div className="text-[11px] font-bold uppercase text-[#6b7280]">TOTAL CORRECT</div>
                  <div className="text-3xl md:text-4xl font-black text-black">
                    {winner.totalCorrectCount}
                  </div>
                </div>
                <div className="px-6 py-3 border-[3px] border-black bg-white shadow-[4px_4px_0px_#000]">
                  <div className="text-[11px] font-bold uppercase text-[#6b7280]">TOTAL TIME</div>
                  <div className="text-3xl md:text-4xl font-black text-black">
                    {winner.totalTimeTakenSeconds}s
                  </div>
                </div>
              </div>

              <div className="pt-4 flex flex-wrap justify-center gap-3">
                <button
                  onClick={fireConfettiBurst}
                  className="px-5 py-3 border-[3px] border-black bg-[#f5c542] hover:bg-black hover:text-white text-sm font-black uppercase shadow-[4px_4px_0px_#000] transition"
                >
                  🎉 CELEBRATE AGAIN
                </button>
                <button
                  onClick={() => setShowCeremony(false)}
                  className="px-5 py-3 border-[3px] border-black bg-white hover:bg-black hover:text-white text-sm font-black uppercase shadow-[4px_4px_0px_#000] transition"
                >
                  VIEW FULL LEADERBOARD
                </button>
              </div>
            </div>
          </main>
        ) : (
          /* Cumulative Leaderboard with Gold / Silver / Bronze Top 3 */
          <main className="flex-1 w-full max-w-6xl mx-auto flex flex-col space-y-6">
            <div className="text-center space-y-2">
              <span className="inline-flex items-center gap-2 px-4 py-1 border-2 border-black bg-[#A30B37] text-white text-xs font-black uppercase tracking-widest shadow-[3px_3px_0px_#000]">
                <Trophy className="w-4 h-4" />
                <span>{totalRounds > 1 ? `FINAL RESULTS · ALL ${totalRounds} ROUNDS COMPLETE` : "FINAL RESULTS"}</span>
              </span>
              <h1 className="text-3xl md:text-5xl font-black uppercase tracking-wide text-black">
                {winner ? `WINNER: ${winner.teamName}` : "FINAL LEADERBOARD"}
              </h1>
            </div>

            {/* Gold / Silver / Bronze Podium Cards */}
            {topThree.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {topThree.map((team, idx) => {
                  const style = podiumColors[idx];
                  return (
                    <div
                      key={team.teamName}
                      className={`${style.bg} border-[4px] ${style.border} p-5 shadow-[6px_6px_0px_#000] text-center flex flex-col justify-between space-y-3`}
                    >
                      <div className="text-xs font-black uppercase tracking-widest border-b-2 border-black pb-2">
                        {style.badge} {style.label}
                      </div>
                      <div className="flex items-center justify-center gap-3">
                        <div className="w-10 h-10 border-2 border-black bg-white flex items-center justify-center flex-shrink-0">
                          <SquadIconDisplay iconId={team.squadBadge} className="w-5 h-5 text-black" />
                        </div>
                        <div className="text-xl md:text-2xl font-black uppercase truncate">
                          {team.teamName}
                        </div>
                      </div>
                      <div className="text-3xl md:text-4xl font-black text-black">
                        {team.cumulativeScore} <span className="text-base">PTS</span>
                      </div>
                      <div className="flex justify-center gap-4 text-xs font-black uppercase border-t-2 border-black pt-2">
                        <span>{team.totalCorrectCount} CORRECT</span>
                        <span>•</span>
                        <span>{team.totalTimeTakenSeconds}s</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Full Cumulative Leaderboard Table */}
            <div className="flex-1 bg-white border-[4px] border-black p-5 md:p-6 shadow-[6px_6px_0px_#000] overflow-y-auto">
              <div className="flex justify-between items-center border-b-2 border-black pb-3 mb-4">
                <h2 className="text-sm md:text-base font-black uppercase">
                  [ {totalRounds > 1 ? "CUMULATIVE SQUAD LEADERBOARD" : "SQUAD LEADERBOARD"} ]
                </h2>
                <span className="text-xs font-bold text-[#6b7280] uppercase">
                  {leaderboard.length} SQUADS · TIE-BREAKER: TOTAL TIME
                </span>
              </div>

              {leaderboard.length === 0 ? (
                <p className="text-center text-sm text-[#6b7280] py-8 uppercase font-bold">
                  No teams recorded.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b-2 border-black bg-[#f5f5f5] font-black uppercase text-xs">
                        <th className="p-3">Rank</th>
                        <th className="p-3">Team</th>
                        <th className="p-3 text-center">Total Correct</th>
                        <th className="p-3 text-center">Total Time</th>
                        <th className="p-3 text-right">Cumulative Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black">
                      {leaderboard.map((s, idx) => {
                        const rowBg =
                          idx === 0
                            ? "bg-[#f5c542]/45"
                            : idx === 1
                            ? "bg-[#d1d5db]/55"
                            : idx === 2
                            ? "bg-[#d99559]/45"
                            : "bg-white";
                        return (
                          <tr key={s.teamName} className={rowBg}>
                            <td className="p-3 font-black">
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 border-2 border-black bg-white text-xs">
                                #{idx + 1}
                                {idx === 0 ? " 🥇" : idx === 1 ? " 🥈" : idx === 2 ? " 🥉" : ""}
                              </span>
                            </td>
                            <td className="p-3">
                              <div className="flex items-center gap-2.5 font-black uppercase">
                                <div className="w-8 h-8 border-2 border-black bg-white flex items-center justify-center flex-shrink-0">
                                  <SquadIconDisplay iconId={s.squadBadge} className="w-4 h-4" />
                                </div>
                                <span>{s.teamName}</span>
                              </div>
                            </td>
                            <td className="p-3 text-center font-black text-[#A30B37]">
                              {s.totalCorrectCount}
                              {s.totalQuestionsCount > 0 && (
                                <span className="text-[#6b7280] font-bold">/{s.totalQuestionsCount}</span>
                              )}
                            </td>
                            <td className="p-3 text-center font-bold text-black">
                              {s.totalTimeTakenSeconds}s
                            </td>
                            <td className="p-3 text-right text-lg md:text-xl font-black text-black">
                              {s.cumulativeScore} PTS
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </main>
        )
      )}
    </div>
  );
}

