import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ImageUp, Loader2, PencilRuler, RotateCcw, ScanLine, Sparkles, Sun, Maximize } from "lucide-react";
import { toast } from "sonner";
import { AppScreen, Section } from "@/components/layout/AppScreen";
import { PageHeader } from "@/components/navigation/PageHeader";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/common/States";
import { detectDamage, getInferenceMode, MODE_LABEL } from "@/services/ai/damageDetectionService";
import { prepareImage, saveReport, type ReportSource } from "@/lib/reports";
import { DamageEditor } from "@/components/damage/DamageEditor";
import { ScanProgress } from "@/components/damage/ScanProgress";
import type { DamageDetection } from "@/types";
import { fetchVehicles, readSelectedVehicleId } from "@/lib/queries";
import { VehiclePicker } from "@/components/vehicle/VehiclePicker";

export const Route = createFileRoute("/_authenticated/scan")({
  head: () => ({
    meta: [
      { title: "Scan your vehicle — Car Sense AI" },
      {
        name: "description",
        content:
          "Take or upload a photo of your vehicle and let Car Sense AI identify visible dents, scratches, cracks and broken parts.",
      },
      { property: "og:title", content: "Scan your vehicle — Car Sense AI" },
      {
        property: "og:description",
        content: "Capture a photo and get damage detection with a repair estimate in seconds.",
      },
    ],
  }),
  component: ScanScreen,
});

function ScanScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const cameraInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ file: File; url: string; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [review, setReview] = useState<{ detections: DamageDetection[]; source: ReportSource; summary?: string } | null>(null);

  const vehicles = useQuery({ queryKey: ["vehicles"], queryFn: fetchVehicles });
  const mode = useQuery({ queryKey: ["inference-mode"], queryFn: getInferenceMode });
  const hasAi = mode.data !== undefined && mode.data !== "demo";
  const analysing = busy?.startsWith("AI") ?? false;

  useEffect(() => {
    const list = vehicles.data ?? [];
    if (list.length === 0) return;
    const stored = readSelectedVehicleId();
    setVehicleId(stored && list.some((v) => v.id === stored) ? stored : list[0]!.id);
  }, [vehicles.data]);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  async function handlePicked(picked: File | undefined) {
    if (!picked) return;
    if (!picked.type.startsWith("image/")) {
      setError("Please choose a photo (JPG or PNG).");
      return;
    }
    setError(null);
    setReview(null);
    setBusy("Preparing photo…");
    try {
      const prepared = await prepareImage(picked);
      setPhoto({ ...prepared, url: URL.createObjectURL(prepared.file) });
    } catch {
      setError("This photo could not be opened. Try another one.");
    } finally {
      setBusy(null);
    }
  }

  async function analyse() {
    if (!photo) return;
    setError(null);
    setBusy("AI is inspecting the photo…");
    try {
      const result = await detectDamage(photo.file);
      // boxes from the AI are measured on the same compressed image we keep
      const sx = photo.width / (result.imageWidth || photo.width);
      const sy = photo.height / (result.imageHeight || photo.height);
      const detections = result.detections.map((d) => ({ ...d, bbox: { x: d.bbox.x * sx, y: d.bbox.y * sy, width: d.bbox.width * sx, height: d.bbox.height * sy } }));
      setReview({ detections, source: result.source, ...(result.summary ? { summary: result.summary } : {}) });
      if (!detections.length) toast.info("No visible damage found. Draw a box if the AI missed something.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Damage analysis is temporarily unavailable. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function save(detections: DamageDetection[]) {
    if (!photo || !review) return;
    setBusy("Saving report…");
    try {
      const changed = JSON.stringify(detections) !== JSON.stringify(review.detections);
      const reportId = await saveReport({
        file: photo.file, width: photo.width, height: photo.height, vehicleId,
        source: review.source === "manual" ? "manual" : changed ? "edited" : review.source,
        detections, summary: review.summary ?? null,
      });
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
      toast.success("Damage report saved.");
      navigate({ to: "/analysis/$reportId", params: { reportId } });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The report could not be saved.");
      setBusy(null);
    }
  }

  function reset() {
    setPhoto(null);
    setReview(null);
    setError(null);
  }

  return (
    <AppScreen>
      <PageHeader title="Scan Vehicle" description={mode.data && mode.data !== "server" ? MODE_LABEL[mode.data] : undefined} backTo="/" />

      {mode.data === "demo" ? (
        <p className="mx-4 mt-4 rounded-2xl border border-[oklch(0.84_0.14_85/0.3)] bg-[oklch(0.84_0.14_85/0.08)] px-3.5 py-2.5 text-xs text-muted-foreground">
          AI detection is not connected, so you mark the damage yourself and the app prices the repair. For automatic
          detection, add a free Gemini API key on the{" "}
          <Link to="/profile" className="font-medium text-primary underline">Profile</Link> screen (or set
          <code className="mx-1">GEMINI_API_KEY</code>in Vercel).
        </p>
      ) : null}



      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-2">
      <div className="lg:col-span-8">
      <Section title={review ? (review.source === "manual" ? "Mark the damage" : "Check what the AI found") : "Photo"}>
        <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(event) => { void handlePicked(event.target.files?.[0]); event.target.value = ""; }} />
        <input ref={uploadInput} type="file" accept="image/*" className="sr-only" onChange={(event) => { void handlePicked(event.target.files?.[0]); event.target.value = ""; }} />

        {review && photo ? (
          <>
            {review.summary ? <p className="mb-3 rounded-lg border border-border bg-surface backdrop-blur-xl px-3 py-2.5 text-sm">{review.summary}</p> : null}
            <DamageEditor
              src={photo.url}
              width={photo.width}
              height={photo.height}
              initial={review.detections}
              saving={busy !== null}
              saveLabel={busy ?? "Save report"}
              onSave={save}
              onCancel={() => setReview(null)}
            />
          </>
        ) : photo ? (
          <figure className="hud-corners relative overflow-hidden rounded-3xl border border-primary/30 bg-muted shadow-[var(--shadow-raised)]">
            <img src={photo.url} alt="Selected vehicle photo" className={"block w-full transition-all duration-500 " + (busy ? "scale-[1.02] brightness-75 saturate-50" : "")} />
            {busy ? (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute inset-0 bg-[linear-gradient(oklch(0.83_0.145_200/0.12)_1px,transparent_1px),linear-gradient(90deg,oklch(0.83_0.145_200/0.12)_1px,transparent_1px)] bg-[size:28px_28px]" />
                <div className="absolute inset-x-0 h-24 -translate-y-full animate-scan-vert bg-gradient-to-b from-transparent to-primary/40">
                  <div className="absolute inset-x-0 bottom-0 h-[2px] bg-primary shadow-[0_0_20px_4px_var(--primary)]" />
                </div>
                <div className="absolute inset-x-0 bottom-4 flex justify-center">
                  <span className="glass font-display inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-primary">
                    <Loader2 className="size-4 animate-spin" aria-hidden /> {busy}
                  </span>
                </div>
              </div>
            ) : (
              <span className="glass absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold text-primary">
                <span className="size-1.5 rounded-full bg-primary shadow-[0_0_8px_var(--primary)]" /> Photo ready
              </span>
            )}
          </figure>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => cameraInput.current?.click()}
              disabled={busy !== null}
              className="hud-corners group relative flex aspect-[4/3] w-full flex-col items-center justify-center overflow-hidden rounded-3xl border border-dashed border-primary/35 bg-[radial-gradient(ellipse_at_center,oklch(0.83_0.145_200/0.12),transparent_70%)] text-center transition-colors hover:border-primary/70 disabled:opacity-60"
            >
              <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(oklch(1_0_0/0.04)_1px,transparent_1px),linear-gradient(90deg,oklch(1_0_0/0.04)_1px,transparent_1px)] bg-[size:32px_32px]" />
              <div className="pointer-events-none absolute inset-x-6 h-16 animate-scan-vert bg-gradient-to-b from-transparent to-primary/20">
                <div className="absolute inset-x-0 bottom-0 h-px bg-primary/80 shadow-[0_0_14px_2px_var(--primary)]" />
              </div>
              <span className="bg-brand relative flex size-20 items-center justify-center rounded-3xl text-primary-foreground shadow-[var(--shadow-glow)] transition-transform group-hover:scale-105">
                {busy ? <Loader2 className="size-9 animate-spin" aria-hidden /> : <Camera className="size-9" aria-hidden />}
              </span>
              <span className="font-display relative mt-4 text-xl font-bold">{busy ?? "Tap to take a photo"}</span>
              <span className="relative mt-1 text-sm text-muted-foreground">Point at the damaged panel</span>
            </button>
            <Button type="button" variant="outline" className="min-h-12 w-full text-base" onClick={() => uploadInput.current?.click()} disabled={busy !== null}>
              <ImageUp className="size-5" aria-hidden /> Upload from gallery
            </Button>
            <ul className="grid grid-cols-3 gap-2 pt-1">
              {[
                { icon: Maximize, text: "Stand 1–2 m away" },
                { icon: Sun, text: "Use good light" },
                { icon: ScanLine, text: "Fill the frame" },
              ].map(({ icon: Icon, text }) => (
                <li key={text} className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-surface px-2 py-3 text-center text-[11px] text-muted-foreground backdrop-blur-xl">
                  <Icon className="size-4 text-primary" aria-hidden />
                  {text}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>
      </div>
      <div className="lg:col-span-4 lg:sticky lg:top-6">
      <Section title="Vehicle">
        <VehiclePicker vehicles={vehicles.data ?? []} loading={vehicles.isLoading} selectedId={vehicleId} onSelect={setVehicleId} />
      </Section>
        <Section title="How it works" className="hidden lg:block">
          <ol className="space-y-3">
            {[
              ["1", "Upload a clear photo of the damaged area."],
              ["2", "AI marks each damaged part — or you draw the boxes."],
              ["3", "Review type, part and severity, then save."],
              ["4", "Get the repair estimate, PDF report and claim letter."],
            ].map(([n, t]) => (
              <li key={n} className="flex gap-3 rounded-2xl border border-border bg-surface p-3 text-sm text-muted-foreground backdrop-blur-xl">
                <span className="font-display flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-sm font-bold text-primary">{n}</span>
                {t}
              </li>
            ))}
          </ol>
        </Section>
      </div>
      </div>

      {error ? (
        <div className="px-4 pb-2">
          <ErrorState message={error} onRetry={() => setError(null)} />
        </div>
      ) : null}

      {photo && !review ? (
        <div className="sticky bottom-24 z-20 mx-3 rounded-3xl glass px-3 py-3 shadow-[var(--shadow-raised)]">
          {analysing ? (
            <ScanProgress />
          ) : busy ? (
            <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <span aria-live="polite">{busy}</span>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="min-h-12 flex-1" onClick={reset}>
                <RotateCcw className="size-4" aria-hidden /> Retake
              </Button>
              {hasAi ? (
                <Button type="button" className="min-h-12 flex-[1.4] text-base" onClick={analyse}><Sparkles className="size-4" aria-hidden /> Analyze Damage</Button>
              ) : (
                <Button type="button" className="min-h-12 flex-[1.4] text-base" onClick={() => setReview({ detections: [], source: "manual" })} disabled={mode.isLoading}>
                  <PencilRuler className="size-4" aria-hidden /> Mark Damage
                </Button>
              )}
            </div>
          )}
        </div>
      ) : null}
    </AppScreen>
  );
}
