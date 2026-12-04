"use client";

import { Fragment, useEffect, useState } from "react";
import { menuCountdownText } from "@/lib/menu-countdown";

/** An absolute showtime, so sleeping or a late poll never makes the clock drift. */
export default function MenuShowtime({ startsAt, width }: { startsAt: string; width: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const initial = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearTimeout(initial); clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const started = now !== null && now >= Date.parse(startsAt);
  const value = now === null ? "--:--:--" : menuCountdownText(startsAt, now);
  const fontSize = Math.floor(Math.min(width / 5.5, (width - 16) / (value.length * 0.62)));
  const parts = value.split(":");
  return (
    <div style={{ textAlign: "center", width: "100%" }}>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "0.12em", lineHeight: 1.2, textTransform: "uppercase", marginBottom: 8 }}>
        {started ? "It’s showtime" : "Show starts in"}
      </div>
      <div role="timer" aria-label="Time until showtime" aria-live="off" data-countdown-value={value}>
        <span className="sr-only">{parts[0]} hours, {parts[1]} minutes, {parts[2]} seconds</span>
        <div aria-hidden="true" style={{ display: "flex", alignItems: "start", justifyContent: "center", gap: 4, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize, fontWeight: 700, fontVariantNumeric: "tabular-nums", lineHeight: 1.1, whiteSpace: "nowrap" }}>
          {parts.map((part, index) => (
            <Fragment key={index}>
              {index ? <span>:</span> : null}
              <div style={{ flex: `${Math.max(2, part.length)} 1 0`, minWidth: 0 }}>
                <div>{part}</div>
                <div style={{ marginTop: 6, fontFamily: "inherit", fontSize: 12, fontWeight: 500, letterSpacing: "0.04em", textTransform: "uppercase" }}>{["Hours", "Minutes", "Seconds"][index]}</div>
              </div>
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
