// Vercel serverless function: Gemini vision damage detection.
// GET  → { configured }            (lets the app know AI is available)
// POST { image: base64, mimeType } → { is_vehicle, summary, detections:[{class,severity,part,confidence,box_2d}] }
const PARTS = [
  "front_bumper", "rear_bumper", "front_door", "rear_door", "bonnet", "boot", "fender", "quarter_panel",
  "grille", "roof", "windshield", "rear_windshield", "side_window", "headlight", "tail_light", "fog_light", "side_mirror", "wheel",
];
const PROMPT = `You are an expert motor-insurance damage assessor in India. Inspect this photo carefully, panel by panel.
List EVERY separate visible damage on the vehicle (car, SUV, bike or auto). One entry per damaged part — a crash usually damages several parts (for example: broken headlight + dented bumper + cracked grille + bent bonnet), so do not stop at the first one.
Look especially for: broken or cracked headlights and tail lights (shattered lens, missing pieces, exposed bulb), smashed or cracked bumpers, dented or bent panels, crumpled bonnet, damaged grille, broken side mirrors, cracked windshield or windows, scratches and scuffs, missing or hanging parts, flat or damaged wheels.
For each damage give:
- "class": "scratch" (paint scratch/scuff), "dent" (deformed or bent metal/plastic), "crack" (cracked glass or plastic), or "broken_part" (shattered, smashed, missing, hanging or detached part)
- "severity": "minor" (cosmetic, polish/touch-up), "moderate" (panel repair/repaint), or "severe" (part must be replaced, or structural)
- "part": one of ${PARTS.join(", ")}
- "confidence": 0 to 1
- "box_2d": [ymin, xmin, ymax, xmax] tightly around that damage only, normalised to 0-1000
Do not report dirt, reflections, shadows, stickers, water drops or normal panel gaps as damage. If there is no visible damage, return an empty list.
Return JSON only: {"is_vehicle": boolean, "summary": "one or two plain sentences for the owner naming what is damaged", "detections": [...]}`;

export const config = { api: { bodyParser: { sizeLimit: "4mb" } }, maxDuration: 60 };

export default async function handler(req, res) {
  const key = process.env.GEMINI_API_KEY;
  if (req.method === "GET") return res.status(200).json({ configured: Boolean(key) });
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  if (!key) return res.status(501).json({ error: "GEMINI_API_KEY is not set on the server." });
  const { image, mimeType = "image/jpeg" } = req.body || {};
  if (!image || typeof image !== "string") return res.status(400).json({ error: "No image received." });
  if (image.length > 5_500_000) return res.status(413).json({ error: "Photo is too large." });
  // Main model first, then a lighter backup. Low "thinking" keeps the answer fast,
  // and a stuck or busy model hands over to the backup straight away.
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-3.8-flash", "gemini-3.5-flash-lite"])];
  let lastError = "AI service error";
  for (const model of models) {
    const thinking = model.startsWith("gemini-3")
      ? { thinkingConfig: { thinkingLevel: model.includes("lite") ? "minimal" : "low" } }
      : {};
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: mimeType, data: image } }, { text: PROMPT }] }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json", ...thinking },
        }),
        signal: AbortSignal.timeout(25_000),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const text = (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
        return res.status(200).json(JSON.parse(text));
      }
      lastError = d?.error?.message || `AI service responded with ${r.status}`;
    } catch (e) {
      lastError = e?.name === "TimeoutError" ? "The AI took too long." : e?.message || String(e);
    }
  }
  return res.status(502).json({ error: "The AI is busy right now. Please tap Try again in a minute. (" + lastError + ")" });
}
