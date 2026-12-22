import type { DamageDetection, RepairEstimate } from "@/types";
import { damageLabel, formatDate, humanisePart, severityLabel } from "@/lib/format";

export interface PdfReportInput {
  reportId: string;
  createdAt: string;
  source: string;
  summary?: string | null;
  vehicle?: { nickname?: string; brand?: string; model?: string; year?: number | null; registration_number?: string | null } | null;
  imageUrl: string | null;
  imageWidth: number;
  imageHeight: number;
  detections: DamageDetection[];
  estimate: RepairEstimate;
}

const SEV_RGB: Record<string, [number, number, number]> = {
  minor: [52, 199, 132],
  moderate: [240, 180, 40],
  severe: [230, 72, 52],
};
// jsPDF's built-in fonts have no ₹ glyph, so amounts use "Rs."
const inr = (n: number) => `Rs. ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n)}`;
const range = (r: { min: number; max: number }) => `${inr(r.min)} - ${inr(r.max)}`;

async function annotatedImage(input: PdfReportInput): Promise<{ data: string; w: number; h: number; crops: string[] } | null> {
  if (!input.imageUrl) return null;
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = input.imageUrl!;
  });
  if (!img) return null;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const sx = w / (input.imageWidth || w);
  const sy = h / (input.imageHeight || h);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  // close-ups are cut from the clean photo, before the boxes are drawn (all 4:3 so they line up)
  const crops = input.detections.map((d) => {
    const cx = (d.bbox.x + d.bbox.width / 2) * sx;
    const cy = (d.bbox.y + d.bbox.height / 2) * sy;
    let cw = Math.max(d.bbox.width * sx * 1.35, d.bbox.height * sy * 1.35 * (4 / 3), w * 0.18);
    cw = Math.min(cw, w, h * (4 / 3));
    const ch = cw * 0.75;
    const crop = document.createElement("canvas");
    crop.width = 480;
    crop.height = 360;
    crop.getContext("2d")?.drawImage(img, Math.max(0, Math.min(w - cw, cx - cw / 2)), Math.max(0, Math.min(h - ch, cy - ch / 2)), cw, ch, 0, 0, 480, 360);
    return crop.toDataURL("image/jpeg", 0.85);
  });
  const line = Math.max(3, Math.round(w / 260));
  ctx.font = `bold ${Math.max(14, Math.round(w / 55))}px sans-serif`;
  input.detections.forEach((d, i) => {
    const [r, g, b] = SEV_RGB[d.severity] ?? [0, 200, 230];
    const x = d.bbox.x * sx, y = d.bbox.y * sy, bw = d.bbox.width * sx, bh = d.bbox.height * sy;
    ctx.fillStyle = `rgba(${r},${g},${b},0.14)`;
    ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = `rgb(${r},${g},${b})`;
    ctx.lineWidth = line;
    ctx.strokeRect(x, y, bw, bh);
    const label = `${i + 1}. ${damageLabel(d.class)}`;
    const tw = ctx.measureText(label).width + 12;
    const th = Math.max(20, Math.round(w / 40));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x - line / 2, Math.max(0, y - th), tw, th);
    ctx.fillStyle = "#0d1220";
    ctx.fillText(label, x + 6 - line / 2, Math.max(th * 0.75, y - th * 0.27));
  });
  return { data: canvas.toDataURL("image/jpeg", 0.88), w, h, crops };
}

export const reportFileName = (createdAt: string) => `CarSense-Report-${formatDate(createdAt).replace(/\s+/g, "-")}.pdf`;

/** Lays out the A4 report: header, vehicle details, marked photo, close-ups, damage table and estimate. */
async function buildReportPdf(input: PdfReportInput) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const CW = W - 2 * M;
  let y = 0;

  const color = (c: [number, number, number]) => doc.setTextColor(...c);
  const INK: [number, number, number] = [20, 24, 32];
  const GREY: [number, number, number] = [95, 105, 120];
  const font = (size: number, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
  };
  /** Starts a new page when the next block would run into the footer. */
  const need = (height: number) => {
    if (y + height <= H - 56) return false;
    doc.addPage();
    y = M;
    return true;
  };
  const heading = (title: string, room: number) => {
    need(room + 24);
    doc.setFillColor(0, 185, 210);
    doc.rect(M, y - 9, 3, 12, "F");
    font(12, true);
    color(INK);
    doc.text(title, M + 10, y);
    y += 12;
  };

  // header band
  doc.setFillColor(13, 18, 32);
  doc.rect(0, 0, W, 92, "F");
  doc.setFillColor(0, 205, 230);
  doc.rect(0, 92, W, 3, "F");
  font(22, true);
  color([255, 255, 255]);
  doc.text("Car Sense AI", M, 46);
  font(10);
  color([165, 180, 200]);
  doc.text("Vehicle Damage Inspection Report", M, 66);
  color([255, 255, 255]);
  doc.text(`Report ID: CS-${input.reportId.slice(0, 8).toUpperCase()}`, W - M, 46, { align: "right" });
  doc.text(`Date: ${formatDate(input.createdAt)}`, W - M, 66, { align: "right" });
  y = 116;

  // vehicle details grid
  const v = input.vehicle;
  const method =
    input.source === "gemini" ? "Gemini vision AI" : input.source === "edited" ? "AI, reviewed by owner" : input.source === "api" ? "YOLOv8 model" : input.source === "manual" ? "Marked by owner" : "Demo inference";
  const worst = ["severe", "moderate", "minor"].find((s) => input.detections.some((d) => d.severity === s));
  const details: [string, string][] = [
    ["Vehicle", v ? [v.brand, v.model, v.year ? `(${v.year})` : ""].filter(Boolean).join(" ") || "-" : "Not specified"],
    ["Registration", v?.registration_number || "-"],
    ["Nickname", v?.nickname || "-"],
    ["Assessment", method],
    ["Damages found", String(input.detections.length)],
    ["Highest severity", worst ? severityLabel(worst) : "None"],
  ];
  const cell = CW / 3;
  doc.setDrawColor(218, 225, 234);
  details.forEach(([label, value], i) => {
    const x = M + (i % 3) * cell;
    const top = y + Math.floor(i / 3) * 40;
    doc.setFillColor(247, 249, 251);
    doc.rect(x, top, cell, 40, "FD");
    font(8);
    color(GREY);
    doc.text(label.toUpperCase(), x + 10, top + 15);
    font(10.5, true);
    color(INK);
    doc.text((doc.splitTextToSize(value, cell - 20) as string[])[0]!, x + 10, top + 30);
  });
  y += 104;

  // summary
  if (input.summary) {
    font(10);
    const lines = doc.splitTextToSize(input.summary.replace(/\u20B9\s?/g, "Rs. "), CW - 24) as string[];
    const bh = lines.length * 13 + 16;
    heading("Summary", bh);
    doc.setFillColor(235, 247, 250);
    doc.roundedRect(M, y, CW, bh, 6, 6, "F");
    font(10);
    color(INK);
    doc.text(lines, M + 12, y + 17);
    y += bh + 24;
  }

  // marked photo
  const photo = await annotatedImage(input);
  if (photo) {
    const scale = Math.min(CW / photo.w, 320 / photo.h);
    const pw = photo.w * scale;
    const ph = photo.h * scale;
    heading("Damaged vehicle photo", ph);
    doc.addImage(photo.data, "JPEG", M + (CW - pw) / 2, y, pw, ph);
    y += ph + 24;
  }

  // close-up of every damage, three per row
  if (photo && photo.crops.length) {
    const gap = 12;
    const tw = (CW - 2 * gap) / 3;
    const th = tw * 0.75;
    const rowHeight = th + 34;
    heading("Close-up of each damage", rowHeight);
    input.detections.forEach((d, i) => {
      if (i % 3 === 0 && i > 0) {
        y += rowHeight;
        need(rowHeight);
      }
      const x = M + (i % 3) * (tw + gap);
      doc.addImage(photo.crops[i]!, "JPEG", x, y, tw, th);
      doc.setFillColor(...(SEV_RGB[d.severity] ?? [100, 100, 100]));
      doc.rect(x, y + th, tw, 3, "F");
      font(9, true);
      color(INK);
      doc.text(`${i + 1}. ${damageLabel(d.class)}`, x, y + th + 16);
      font(8);
      color(GREY);
      doc.text((doc.splitTextToSize(humanisePart(d.part), tw) as string[])[0]!, x, y + th + 27);
    });
    y += rowHeight + 20;
  }

  // damage table
  const cols = [M, M + 34, M + 170, M + 340, M + 440];
  const tableHead = () => {
    doc.setFillColor(13, 18, 32);
    doc.rect(M, y, CW, 22, "F");
    font(9, true);
    color([255, 255, 255]);
    ["#", "Damage", "Part", "Severity", "Confidence"].forEach((h, i) => doc.text(h, cols[i]! + 8, y + 14.5));
    y += 22;
  };
  heading("Damage details", 44);
  tableHead();
  input.detections.forEach((d, i) => {
    if (need(22)) tableHead();
    if (i % 2 === 0) {
      doc.setFillColor(246, 248, 250);
      doc.rect(M, y, CW, 22, "F");
    }
    font(9);
    color(INK);
    doc.text(String(i + 1), cols[0]! + 8, y + 14.5);
    doc.text(damageLabel(d.class), cols[1]! + 8, y + 14.5);
    doc.text(humanisePart(d.part), cols[2]! + 8, y + 14.5);
    doc.setFillColor(...(SEV_RGB[d.severity] ?? [100, 100, 100]));
    doc.circle(cols[3]! + 12, y + 11, 3.5, "F");
    doc.text(severityLabel(d.severity), cols[3]! + 20, y + 14.5);
    doc.text(d.confidence < 1 ? `${Math.round(d.confidence * 100)}%` : "Owner", cols[4]! + 8, y + 14.5);
    y += 22;
  });
  if (!input.detections.length) {
    font(9);
    color(GREY);
    doc.text("No visible damage detected.", M + 8, y + 15);
    y += 22;
  }
  y += 26;

  // estimate and note stay together
  heading("Repair estimate", 110);
  const half = (CW - 12) / 2;
  const boxes = [
    { title: "Authorized service center", value: range(input.estimate.showroom) },
    { title: "Local mechanic", value: range(input.estimate.local_mechanic) },
  ];
  boxes.forEach((box, i) => {
    const x = M + i * (half + 12);
    doc.setDrawColor(210, 218, 228);
    doc.setFillColor(246, 250, 252);
    doc.roundedRect(x, y, half, 58, 6, 6, "FD");
    font(9);
    color(GREY);
    doc.text(box.title, x + 12, y + 20);
    font(14, true);
    color(INK);
    doc.text(box.value, x + 12, y + 42);
  });
  y += 76;
  font(8);
  color(GREY);
  doc.text(
    doc.splitTextToSize(
      "Estimates are indicative ranges based on typical Indian repair prices for the detected parts and severity. Actual quotes vary by city, parts availability and paint finish. This report is not an insurance assessment.",
      CW,
    ) as string[],
    M,
    y,
  );

  // footer on every page
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(225, 230, 236);
    doc.line(M, H - 40, W - M, H - 40);
    font(8);
    color(GREY);
    doc.text("Generated by Car Sense AI", M, H - 26);
    doc.text(`Page ${page} of ${pages}`, W - M, H - 26, { align: "right" });
  }

  return doc;
}

export async function downloadReportPdf(input: PdfReportInput) {
  (await buildReportPdf(input)).save(reportFileName(input.createdAt));
}

/** Opens the phone's share sheet with the PDF attached; downloads it where file sharing isn't supported. */
export async function shareReportPdf(input: PdfReportInput): Promise<"shared" | "downloaded" | "cancelled"> {
  const doc = await buildReportPdf(input);
  const name = reportFileName(input.createdAt);
  const file = new File([doc.output("blob")], name, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Vehicle Damage Report" });
      return "shared";
    } catch (error) {
      if ((error as Error).name === "AbortError") return "cancelled";
    }
  }
  doc.save(name);
  return "downloaded";
}
