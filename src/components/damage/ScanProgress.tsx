import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";

const STEPS = [
  { at: 0, label: "Sending photo" },
  { at: 2, label: "Checking each panel" },
  { at: 5, label: "Marking the damage" },
];

/** Time-based progress while the AI works. It stops short of 100% until the result arrives. */
export function ScanProgress() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds((Date.now() - started) / 1000), 200);
    return () => clearInterval(timer);
  }, []);
  const percent = Math.round(95 * (1 - Math.exp(-seconds / 5)));
  const active = STEPS.filter((s) => seconds >= s.at).length - 1;

  return (
    <div className="space-y-2.5 py-1">
      <div className="flex items-center justify-between text-sm font-semibold">
        <span aria-live="polite">{seconds > 12 ? "Still working, almost there" : STEPS[active]!.label}…</span>
        <span className="font-display text-primary">{percent}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="bg-brand h-full rounded-full transition-[width] duration-300" style={{ width: `${percent}%` }} />
      </div>
      <ol className="flex justify-between gap-2 text-[11px] text-muted-foreground">
        {STEPS.map((step, i) => (
          <li key={step.label} className={"flex items-center gap-1 " + (i <= active ? "text-foreground" : "opacity-50")}>
            {i < active ? <Check className="size-3 text-primary" aria-hidden /> : i === active ? <Loader2 className="size-3 animate-spin text-primary" aria-hidden /> : null}
            {step.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
