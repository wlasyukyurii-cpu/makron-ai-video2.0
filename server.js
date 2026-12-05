import express from "express";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(express.json({ limit: "40mb" }));
app.use(express.static("public"));

const BASE = (process.env.AGNES_BASE_URL || "https://apihub.agnes-ai.com").replace(/\/$/, "");
const MODEL = "agnes-video-2.5-flash";
const ALLOWED_SECONDS = ["4", "5", "6", "8", "10", "12"];
const ALLOWED_RATIOS = ["16:9", "9:16", "1:1", "3:4", "4:3", "21:9"];
const MAX_IMAGE_CHARS = 20 * 1024 * 1024;

function requireKey(res) {
  if (!process.env.AGNES_API_KEY) {
    res.status(503).json({ error: "На сервері не налаштовано Agnes API Key. Перевірте змінну AGNES_API_KEY у Render." });
    return false;
  }
  return true;
}
function validImage(value) {
  return typeof value === "string" && value.startsWith("data:image/") && value.length <= MAX_IMAGE_CHARS;
}
function upstreamError(data, status) {
  if (status === 429 || status === 503 || status === 502) return "Сервер тимчасово перевантажений. Спробуйте ще раз трохи пізніше.";
  return data?.error?.message || data?.message || data?.detail || "Не вдалося надіслати запит до Agnes.";
}

app.get("/api/health", (_req, res) => res.json({ ok: true, model: MODEL }));

app.post("/api/generate", async (req, res) => {
  if (!requireKey(res)) return;
  const { prompt, seconds, aspect_ratio, mode = "text", first_frame, last_frame } = req.body || {};
  if (typeof prompt !== "string" || !prompt.trim()) return res.status(400).json({ error: "Введіть промпт для відео." });
  if (!ALLOWED_SECONDS.includes(String(seconds))) return res.status(400).json({ error: "Оберіть тривалість від 4 до 12 секунд із доступного списку." });
  if (!ALLOWED_RATIOS.includes(aspect_ratio)) return res.status(400).json({ error: "Оберіть один із шести доступних форматів відео." });

  const payload = {
    model: MODEL,
    prompt: prompt.trim(),
    seconds: String(seconds),
    size: "720P",
    aspect_ratio,
    n: 1
  };
  if (mode === "text") {
    payload.mode = "text";
  } else if (mode === "image") {
    if (!validImage(first_frame)) return res.status(400).json({ error: "Завантажте зображення JPG, PNG або WEBP розміром до 15 МБ." });
    payload.mode = "keyframe";
    payload.first_frame = first_frame;
  } else if (mode === "keyframe") {
    if (!validImage(first_frame) || !validImage(last_frame)) return res.status(400).json({ error: "Завантажте перший і останній кадри у форматі зображення." });
    payload.mode = "keyframe";
    payload.first_frame = first_frame;
    payload.last_frame = last_frame;
  } else {
    return res.status(400).json({ error: "Невідомий режим генерації." });
  }

  try {
    const upstream = await fetch(`${BASE}/v1/videos`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.AGNES_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(upstream.status).json({ error: upstreamError(data, upstream.status), details: data });
    const videoId = data.video_id || data.id || data.task_id;
    if (!videoId) return res.status(502).json({ error: "Agnes не повернула номер завдання. Спробуйте ще раз." });
    return res.json({ video_id: videoId, model: MODEL, raw_status: data.status || "queued" });
  } catch (err) {
    return res.status(502).json({ error: "Сервер тимчасово перевантажений. Спробуйте ще раз трохи пізніше." });
  }
});

app.get("/api/status/:videoId", async (req, res) => {
  if (!requireKey(res)) return;
  try {
    const url = new URL(`${BASE}/agnesapi`);
    url.searchParams.set("video_id", req.params.videoId);
    url.searchParams.set("model_name", MODEL);
    const upstream = await fetch(url, { headers: { Authorization: `Bearer ${process.env.AGNES_API_KEY}` } });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(upstream.status).json({ error: upstreamError(data, upstream.status) });
    const videoUrl = data.url || data.video_url || data.metadata?.url || data.data?.url || null;
    res.json({
      status: data.status || data.state || "processing",
      progress: data.progress ?? data.percentage ?? null,
      video_url: videoUrl,
      error: data.error || data.message || data.fail_reason || null
    });
  } catch {
    res.status(502).json({ error: "Не вдалося перевірити стан генерації. Спробуйте ще раз." });
  }
});

app.get("*", (_req, res) => res.sendFile(process.cwd() + "/public/index.html"));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`MACRON AI VIDEO 2.0 працює на порту ${port}`));
