
import { useEffect, useState } from "react";
import { useLocation, Link } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "../lib/auth";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { CrownMark } from "@/components/Brand";
import { Loader2, AlertCircle, ChevronLeft } from "lucide-react";
import { Footer } from "@/components/Footer";
import { COPY } from "@workspace/copy";

// ─── Shared CTA button ───────────────────────────────────────────────────────
function Cta({
  onClick,
  type = "button",
  disabled = false,
  pending = false,
  pendingLabel,
  bg,
  color,
  children,
}: {
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  pending?: boolean;
  pendingLabel?: string;
  bg: string;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type={type}
      disabled={disabled || pending}
      onClick={onClick}
      className="w-full font-extrabold text-base disabled:opacity-60 transition-opacity"
      style={{
        height: 58,
        borderRadius: 18,
        background: bg,
        color,
        letterSpacing: ".06em",
        boxShadow: `0 10px 30px ${bg}55`,
        border: "none",
        cursor: disabled || pending ? "not-allowed" : "pointer",
      }}
    >
      {pending ? (
        <span className="flex items-center justify-center gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          {pendingLabel ?? "…"}
        </span>
      ) : children}
    </button>
  );
}

// ─── Gate (4-step onboarding) ────────────────────────────────────────────────
export default function Gate() {
  // ── New local UI state (onboarding steps) ───────────────────────────────
  const [onboardingStep, setOnboardingStep] = useState(0);

  // ── Existing auth state (unchanged) ─────────────────────────────────────
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [step, setStep] = useState<"code" | "name">("code");
  const [pending, setPending] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [nameError, setNameError] = useState("");
  // Card Draw: the name typed is already in the game. Only a one-time code
  // from the host brings that player back; a different name joins as new.
  const [rejoinNeeded, setRejoinNeeded] = useState(false);
  const [rejoinCode, setRejoinCode] = useState("");
  const [rejoinError, setRejoinError] = useState("");
  const { loginUser } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  // Code handed off from the Home page (?code=XXXX, already verified there)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preCode = params.get("code");
    if (!preCode) return;

    const upper = preCode.toUpperCase();

    // Fast path: player is already logged in — just add this game to their session
    const storedUser = (() => {
      try {
        const s = localStorage.getItem("trivia_user");
        return s ? (JSON.parse(s) as { id: number; name: string }) : null;
      } catch { return null; }
    })();

    if (storedUser) {
      setPending(true);
      fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code: upper }),
      })
        .then(async (res) => {
          if (!res.ok) {
            // Code invalid/expired — fall through to full onboarding
            setCode(upper);
            setStep("name");
            setOnboardingStep(3);
            return;
          }
          const data = await res.json() as { id: number; name: string; gameId: number | null };
          if (data.gameId) {
            try {
              const joinRes = await fetch(`/api/games/${data.gameId}/join`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({}),
              });
              // 201 = joined, 409 = already a participant — both are success
              if (joinRes.ok || joinRes.status === 409) {
                setLocation(`/game/${data.gameId}`);
                return;
              }
            } catch {
              // Network error — show error
            }
          }
          setCodeError(COPY.join.error.couldNotJoin);
          setStep("code");
          setOnboardingStep(2);
        })
        .catch(() => {
          // Network error — fall through to full onboarding
          setCode(upper);
          setStep("name");
          setOnboardingStep(3);
        })
        .finally(() => setPending(false));
      return;
    }

    // Normal path: not logged in — skip to name entry step
    setCode(upper);
    setStep("name");
    setOnboardingStep(3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Existing handlers (logic unchanged; only UI state calls added) ────────
  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      setCodeError(COPY.join.error.enterCode);
      return;
    }
    setCodeError("");
    setPending(true);
    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code: trimmed }),
      });
      if (res.status === 429) {
        toast({ variant: "destructive", title: COPY.join.error.tooManyAttempts });
        return;
      }
      if (!res.ok) {
        toast({ variant: "destructive", title: COPY.join.error.connectionError });
        return;
      }
      const data = await res.json();
      if (!data.valid) {
        setCodeError(COPY.join.error.wrongCode);
        return;
      }
      if (data.role === "admin") {
        setLocation("/admin-login");
        return;
      }
      setStep("name");
      setOnboardingStep(3); // advance UI to name step
    } catch {
      toast({ variant: "destructive", title: COPY.join.error.connectionError });
    } finally {
      setPending(false);
    }
  };

  const handleNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(COPY.join.error.enterName);
      return;
    }
    if (trimmed.length > 50) {
      setNameError(COPY.join.error.nameTooLong);
      return;
    }
    setNameError("");
    const typedRejoinCode = rejoinCode.trim();
    if (rejoinNeeded && !typedRejoinCode) {
      setRejoinError(COPY.cardDrawRejoin.enterCode);
      return;
    }
    setRejoinError("");
    setPending(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          name: trimmed,
          ...(rejoinNeeded ? { rejoinCode: typedRejoinCode } : {}),
        }),
      });
      if (res.status === 401) {
        setStep("code");
        setOnboardingStep(2); // send back to code step
        setCodeError(COPY.join.error.codeExpired);
        return;
      }
      if (!res.ok) {
        const errBody = await res.json().catch(() => null) as { error?: string; code?: string } | null;
        if (errBody?.code === "content_filtered" && errBody.error) {
          setNameError(errBody.error);
        } else if (errBody?.code === "name_in_use") {
          // Ask for the host's rejoin code. Nothing is joined yet.
          setRejoinNeeded(true);
          setRejoinCode("");
        } else if (errBody?.code === "rejoin_code_invalid") {
          setRejoinError(COPY.cardDrawRejoin.codeRefused);
        } else {
          toast({ variant: "destructive", title: COPY.join.error.somethingWrong });
        }
        return;
      }
      const user = await res.json();
      loginUser({ id: user.id, name: user.name });
      if (user.gameId) {
        try {
          const joinRes = await fetch(`/api/games/${user.gameId}/join`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({}),
          });
          if (joinRes.ok || joinRes.status === 409) {
            setLocation(`/game/${user.gameId}`);
            return;
          }
        } catch {
          // fall through to error
        }
      }
      setStep("code");
      setOnboardingStep(2);
      setCodeError(COPY.join.error.couldNotJoin);
    } catch {
      toast({ variant: "destructive", title: COPY.join.error.connectionError });
    } finally {
      setPending(false);
    }
  };

  // ── Navigation helpers ───────────────────────────────────────────────────
  const goNext = () => setOnboardingStep((s) => s + 1);
  const goBack = () => {
    if (onboardingStep <= 0) return;
    if (onboardingStep === 3) setStep("code"); // reset auth step when going back from name
    setOnboardingStep((s) => s - 1);
  };

  // ── Shared motion config ─────────────────────────────────────────────────
  const slide = {
    initial: { opacity: 0, y: 12 },
    animate: { opacity: 1, y: 0 },
    exit:    { opacity: 0, y: -12 },
    transition: { duration: 0.28, type: "tween" } as const,
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col relative overflow-hidden"
      style={{ background: "#0d0f15" }}
    >
      {/* ── Ambient sparkles (flat, subtle) ── */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute animate-pulse" style={{ top: "14%", left: "16%", width: 5, height: 5, borderRadius: "50%", background: "#ffe500", opacity: 0.5 }} />
        <div className="absolute animate-pulse" style={{ top: "28%", right: "20%", width: 4, height: 4, borderRadius: "50%", background: "#ff0080", opacity: 0.5 }} />
        <div className="absolute animate-pulse" style={{ bottom: "22%", left: "30%", width: 4, height: 4, borderRadius: "50%", background: "#ffe500", opacity: 0.5 }} />
      </div>
      {/* ── Top bar: back + progress dots ── */}
      <div className="relative z-10 flex items-center justify-between px-[22px] pt-14 pb-2">
        {/* Back chevron — hidden on step 0 */}
        {onboardingStep > 0 ? (
          <button
            onClick={goBack}
            className="flex items-center justify-center"
            style={{
              width: 36, height: 36, borderRadius: "50%",
              background: "rgba(255,255,255,.10)",
              border: "none", cursor: "pointer",
            }}
            aria-label={COPY.join.goBack}
          >
            <ChevronLeft className="h-5 w-5 text-white" />
          </button>
        ) : (
          <div style={{ width: 36 }} />
        )}

        {/* Progress indicator */}
        <div className="flex items-center gap-2">
          {[0, 1, 2, 3].map((s) => (
            <div
              key={s}
              style={{
                width: s === onboardingStep ? 24 : 8,
                height: 8,
                borderRadius: 4,
                background: s === onboardingStep ? "#ffe500" : "rgba(255,255,255,.22)",
                boxShadow: s === onboardingStep ? "0 0 8px rgba(255,229,0,.65)" : "none",
                transition: "width 300ms ease, background 300ms ease",
              }}
            />
          ))}
        </div>

        <div style={{ width: 36 }} />
      </div>
      {/* ── Screen content ── */}
      <div className="relative z-10 flex-1 flex flex-col px-[22px] pb-8">
        <AnimatePresence mode="wait">

          {/* ── Step 0: Welcome (mirrors the Home hero) ── */}
          {onboardingStep === 0 && (
            <motion.div key="s0" {...slide} className="flex-1 flex flex-col items-center justify-center gap-4 text-center">
              <CrownMark width={78} gemHoles />
              <h1
                className="font-extrabold"
                style={{ fontSize: 44, letterSpacing: "-.035em", lineHeight: 0.88, margin: 0 }}
              >
                <span style={{ color: "#ffe500" }}>QUEEN</span>
                <br />
                <span style={{ color: "#ff0080" }}>TRIVIA</span>
              </h1>
              <p style={{ fontSize: 15, fontWeight: 500, color: "#b7a8d0", lineHeight: 1.4, margin: 0 }}>
                {COPY.join.tagline}
              </p>

              <div
                className="w-full flex flex-col items-center"
                style={{
                  gap: 13,
                  padding: "18px 16px",
                  borderRadius: 20,
                  background: "rgba(255,255,255,.03)",
                  border: "1px solid #2a2233",
                  boxShadow: "0 20px 50px -24px rgba(255,0,128,.45)",
                }}
              >
                <div className="font-bold" style={{ fontSize: 10, letterSpacing: ".16em", color: "#66728a" }}>
                  {COPY.join.enterRoomCode}
                </div>
                <div
                  className="w-full text-center font-extrabold"
                  style={{
                    fontFamily: "ui-monospace,monospace",
                    fontSize: 22,
                    letterSpacing: "0.18em",
                    color: "rgba(255,255,255,.2)",
                    background: "rgba(0,0,0,.25)",
                    border: "1.5px solid #2a2233",
                    borderRadius: 13,
                    padding: "12px",
                  }}
                >
                  {COPY.join.codeExample}
                </div>
                <Cta bg="#ffe500" color="#041016" onClick={goNext}>{COPY.join.letsPlay}</Cta>
              </div>
            </motion.div>
          )}

          {/* ── Step 1: How it works ── */}
          {onboardingStep === 1 && (
            <motion.div key="s1" {...slide} className="flex-1 flex flex-col justify-center gap-8">
              <h2
                className="font-extrabold"
                style={{ fontSize: 30, color: "#ffffff", letterSpacing: "-.02em" }}
              >
                {COPY.join.heresDeal}
              </h2>

              <div className="flex flex-col gap-3">
                {[
                  { bar: "#ff0080", title: COPY.join.howStep1Title, sub: COPY.join.howStep1Sub },
                  { bar: "#00ddff", title: COPY.join.howStep2Title, sub: COPY.join.howStep2Sub },
                  { bar: "#ffe500", title: COPY.join.howStep3Title, sub: COPY.join.howStep3Sub },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flex items-stretch overflow-hidden"
                    style={{ borderRadius: 16, background: "rgba(255,255,255,.05)" }}
                  >
                    <div style={{ width: 8, background: item.bar, flexShrink: 0 }} />
                    <div className="px-4 py-4 flex-1">
                      <p style={{ fontSize: 16, fontWeight: 800, color: "#ffffff" }}>{item.title}</p>
                      <p style={{ fontSize: 13, fontWeight: 500, color: "#b7a8d0", marginTop: 3 }}>{item.sub}</p>
                    </div>
                  </div>
                ))}
              </div>

              <Cta bg="#ff0080" color="#ffffff" onClick={goNext}>{COPY.join.gotIt}</Cta>
            </motion.div>
          )}

          {/* ── Step 2: Access code ── */}
          {onboardingStep === 2 && (
            <motion.div key="s2" {...slide} className="flex-1 flex flex-col justify-center gap-8">
              <div>
                <h2
                  className="font-extrabold"
                  style={{ fontSize: 32, color: "#ffffff", letterSpacing: "-.02em" }}
                >
                  {COPY.join.magicWord}
                </h2>
                <p style={{ fontSize: 15, fontWeight: 500, color: "#8b7ea3", marginTop: 8 }}>
                  {COPY.join.punchIn}
                </p>
              </div>

              <form onSubmit={handleCodeSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Input
                    value={code}
                    onChange={(e) => { setCode(e.target.value); setCodeError(""); }}
                    placeholder={COPY.join.codePlaceholder}
                    autoCapitalize="characters"
                    autoComplete="off"
                    aria-invalid={!!codeError}
                    className="text-center font-extrabold uppercase"
                    style={{
                      height: 70,
                      fontSize: 30,
                      letterSpacing: ".16em",
                      background: "rgba(0,0,0,.35)",
                      border: codeError
                        ? "2px solid rgba(239,68,68,.7)"
                        : "2px solid #00ddff",
                      borderRadius: 18,
                      color: "#ffffff",
                      boxShadow: codeError ? "none" : "0 0 14px rgba(0,221,255,.18)",
                    }}
                  />
                  {codeError && (
                    <p className="flex items-center gap-1.5 text-sm" style={{ color: "#f87171" }}>
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {codeError}
                    </p>
                  )}
                </div>
                <Cta type="submit" bg="#00ddff" color="#0a0510" pending={pending} pendingLabel={COPY.join.checking}>
                  {COPY.join.checkIt}
                </Cta>
              </form>
            </motion.div>
          )}

          {/* ── Step 3: Name + avatar ── */}
          {onboardingStep === 3 && (
            <motion.div key="s3" {...slide} className="flex-1 flex flex-col justify-center gap-8">
              <div>
                <h2
                  className="font-extrabold"
                  style={{ fontSize: 32, color: "#ffffff", letterSpacing: "-.02em" }}
                >
                  {COPY.join.youreIn}
                </h2>
                <p style={{ fontSize: 15, fontWeight: 500, color: "#8b7ea3", marginTop: 8 }}>
                  {COPY.join.whatsYourName}
                </p>
              </div>

              <form onSubmit={handleNameSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Input
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setNameError("");
                      // A different name is a different player: no code is needed.
                      setRejoinNeeded(false);
                      setRejoinError("");
                    }}
                    placeholder={COPY.join.yourName}
                    autoFocus
                    aria-invalid={!!nameError}
                    className="text-center font-extrabold uppercase"
                    style={{
                      height: 60,
                      fontSize: 22,
                      letterSpacing: ".06em",
                      background: "rgba(0,0,0,.35)",
                      border: nameError
                        ? "2px solid rgba(239,68,68,.7)"
                        : "2px solid rgba(255,255,255,.2)",
                      borderRadius: 18,
                      color: "#ffffff",
                    }}
                  />
                  {nameError && (
                    <p className="flex items-center gap-1.5 text-sm" style={{ color: "#f87171" }}>
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {nameError}
                    </p>
                  )}
                </div>
                {rejoinNeeded && (
                  <div
                    className="flex flex-col gap-2 rounded-[18px] p-4"
                    style={{ background: "rgba(255,229,0,.08)", border: "1px solid rgba(255,229,0,.35)" }}
                    data-testid="rejoin-panel"
                  >
                    <p className="font-extrabold" style={{ fontSize: 17, color: "#ffffff" }}>{COPY.cardDrawRejoin.title}</p>
                    <p style={{ fontSize: 14, fontWeight: 500, color: "#d6cfe6" }}>{COPY.cardDrawRejoin.nameInUse}</p>
                    <Input
                      value={rejoinCode}
                      onChange={(e) => { setRejoinCode(e.target.value); setRejoinError(""); }}
                      placeholder={COPY.cardDrawRejoin.codePlaceholder}
                      aria-label={COPY.cardDrawRejoin.codeLabel}
                      aria-invalid={!!rejoinError}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={12}
                      data-testid="rejoin-code-input"
                      className="text-center font-extrabold"
                      style={{
                        height: 56,
                        fontSize: 24,
                        letterSpacing: ".2em",
                        background: "rgba(0,0,0,.35)",
                        border: rejoinError
                          ? "2px solid rgba(239,68,68,.7)"
                          : "2px solid rgba(255,255,255,.2)",
                        borderRadius: 16,
                        color: "#ffffff",
                      }}
                    />
                    {rejoinError && (
                      <p className="flex items-center gap-1.5 text-sm" style={{ color: "#f87171" }} data-testid="rejoin-error">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {rejoinError}
                      </p>
                    )}
                  </div>
                )}
                <Cta
                  type="submit"
                  bg="#ffe500"
                  color="#0a0510"
                  pending={pending}
                  pendingLabel={rejoinNeeded ? COPY.cardDrawRejoin.rejoining : COPY.join.joining}
                >
                  {rejoinNeeded ? COPY.cardDrawRejoin.rejoinBtn : COPY.join.enterLobby}
                </Cta>
              </form>
            </motion.div>
          )}

        </AnimatePresence>
      </div>
      {/* ── Footer ── */}
      <div className="relative z-10 pb-4 text-center px-[22px]">
        <p style={{ fontSize: 12, fontWeight: 500, color: "#66728a" }}>
          {COPY.join.hostingTonight}{" "}
          <Link
            href="/admin-login"
            style={{ color: "#ffe500", fontWeight: 700 }}
          >
            {COPY.join.createGameFree}
          </Link>
        </p>
      </div>
      <Footer />
    </div>
  );
}
