/* Nostrix Marketing hub: client galleries, the free-storage planner and the video converter.
   Videos are converted on this computer (WebCodecs through the Mediabunny library), so it costs nothing.
   Files go straight to Cloudflare R2 through the Nostrix API in parts, and uploads resume if they stop. */
window.NXDelivery = (() => {
  "use strict";
  const MB_URL = "/staff/website/vendor/mediabunny-1.66.2.min.mjs";
  const GB = 1e9, DAY = 864e5;
  const RAW = new Set(["cr2","cr3","crw","nef","nrw","arw","srf","sr2","raf","dng","orf","rw2","pef","srw","x3f","3fr","iiq","erf","kdc","mrw","rwl"]);
  const IMAGES = new Set(["jpg","jpeg","png","webp","avif","gif","heic","heif","tif","tiff","bmp"]);
  const VIDEOS = new Set(["mp4","mov","m4v","mkv","webm","avi","mts","m2ts","mxf","3gp","hevc"]);
  const PRESETS = {
    hq: { short: 1080, rate: (fps) => fps > 40 ? 14e6 : 10e6, en: "1080p · High quality (recommended)", ar: "1080p · جودة عالية (موصى به)" },
    balanced: { short: 1080, rate: (fps) => fps > 40 ? 9e6 : 6.5e6, en: "1080p · Balanced (smaller file)", ar: "1080p · متوازن (ملف أصغر)" },
    social: { short: 720, rate: (fps) => fps > 40 ? 6e6 : 4e6, en: "720p · Social and phones", ar: "720p · للتواصل الاجتماعي والجوال" }
  };
  let H = null, mbPromise = null, listening = false, tick = null;
  const S = { view: "list", list: null, budget: null, detail: null, plan: null, jobs: new Map(), conv: null, verify: null, calcGb: 10 };

  // ---------- small helpers ----------
  const L = (en, ar) => H.L(en, ar);
  const esc = (v) => H.esc(v);
  const ic = (k) => H.ic(k);
  const root = () => document.getElementById("dl-root");
  const nf = (v, d = 0) => new Intl.NumberFormat(H.locale(), { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(v);
  function size(b) {
    b = +b || 0;
    if (b >= 1e12) return nf(b / 1e12, 2) + " TB";
    if (b >= 1e9) return nf(b / 1e9, b >= 1e11 ? 0 : b >= 1e10 ? 1 : 2) + " GB";
    if (b >= 1e6) return nf(b / 1e6, b >= 1e8 ? 0 : 1) + " MB";
    return nf(Math.max(1, Math.round(b / 1e3))) + " KB";
  }
  function dur(s) {
    s = Math.max(0, Math.round(+s || 0));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
  }
  function left(ms) {
    if (ms <= 0) return L("Ended", "انتهى");
    const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    return d ? `${d}${L("d", "ي")} ${h}${L("h", "س")}` : h ? `${h}${L("h", "س")} ${m}${L("m", "د")}` : `${Math.max(1, m)}${L("m", "د")}`;
  }
  const when = (iso, withTime = true) => iso ? H.date(iso, withTime ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", year: "numeric" }) : "";
  const res = (w, h) => {
    if (!w || !h) return "";
    const s = Math.min(w, h), l = Math.max(w, h);
    return l >= 7000 ? "8K" : l >= 5000 ? "6K" : l >= 3800 || s >= 2000 ? "4K" : s >= 1400 || l >= 2500 ? "1440p" : s >= 1000 || l >= 1900 ? "1080p" : s >= 700 || l >= 1260 ? "720p" : s + "p";
  };
  const fpsLabel = (f) => f ? (Math.abs(f - Math.round(f)) < 0.05 ? nf(Math.round(f)) : nf(f, 2)) + " fps" : "";
  const extOf = (name) => (String(name).split(".").pop() || "").toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mb = () => (mbPromise ||= import(MB_URL));

  async function call(method, path, body) {
    const res = await fetch("/api" + path, {
      method, credentials: "same-origin",
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = (res.headers.get("content-type") || "").includes("json") ? await res.json() : null;
    if (!res.ok) { const e = new Error(data?.error || "unavailable"); e.detail = data?.message || ""; e.status = res.status; throw e; }
    return data;
  }
  const errText = (e) => e?.detail || (e?.message === "storageOff" ? L("Cloudflare R2 storage is not switched on yet.", "تخزين Cloudflare R2 غير مفعّل بعد.") : L("Something went wrong. Try again.", "حدث خطأ. حاول مرة أخرى."));

  // ---------- budget maths (mirrors server/gallery.js) ----------
  const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
  function monthsFor(b) { return { [b.month]: b.current, [b.next]: b.following }; }
  // Adds `bytes` for `days` (stored today through today+days) and returns each month's GB-days.
  function fit(bytes, days, extra = null) {
    const b = S.budget; if (!b) return { ok: true, months: [] };
    const months = monthsFor(b), start = b.today, end = isoDay(Date.parse(b.today + "T12:00:00Z") + days * DAY);
    const out = [];
    for (const m of [b.month, b.next]) {
      const mm = months[m]; if (!mm) continue;
      let sum = mm.daily.reduce((s, x) => s + x, 0);
      let touched = 0;
      for (let d = 1; d <= mm.days; d++) {
        const day = `${m}-${String(d).padStart(2, "0")}`;
        const inRange = day >= start && day <= end;
        if (inRange) { sum += bytes; touched++; }
        if (extra && day >= extra.start && day <= extra.end) sum += extra.bytes;
      }
      out.push({ month: m, gbDays: sum / GB, cap: mm.cap, touched, show: touched > 0 || m === b.month, ok: sum / GB <= mm.cap + 1e-9 });
    }
    if (end.slice(0, 7) > b.next) return { ok: false, months: out.filter((m) => m.show), tooLong: true };
    return { ok: out.every((m) => m.ok), months: out.filter((m) => m.show), storedDays: days + 1 };
  }
  function maxDays(bytes) {
    let best = 0;
    for (let d = 1; d <= (S.budget?.maxDays || 30); d++) if (fit(bytes, d).ok) best = d; else break;
    return best;
  }
  // Largest gallery that still fits for `days`, optionally on top of another planned gallery.
  function maxBytes(days, extra = null) {
    const b = S.budget; if (!b) return 0;
    const months = monthsFor(b), start = b.today, end = isoDay(Date.parse(b.today + "T12:00:00Z") + days * DAY);
    if (end.slice(0, 7) > b.next) return 0;
    let best = Infinity;
    for (const m of [b.month, b.next]) {
      const mm = months[m]; let sum = mm.daily.reduce((s, x) => s + x, 0), k = 0;
      for (let d = 1; d <= mm.days; d++) {
        const day = `${m}-${String(d).padStart(2, "0")}`;
        if (day >= start && day <= end) k++;
        if (extra && day >= extra.start && day <= extra.end) sum += extra.bytes;
      }
      if (k) best = Math.min(best, (mm.cap * GB - sum) / k);
    }
    return Math.max(0, best === Infinity ? 0 : best);
  }
  const monthName = (m) => H.date(m + "-15", { month: "long" });

  // ---------- reading files ----------
  function kindOf(file) {
    const e = extOf(file.name), t = file.type || "";
    if (VIDEOS.has(e) || t.startsWith("video/")) return "video";
    if (RAW.has(e)) return "file";
    if (IMAGES.has(e) || t.startsWith("image/")) return "photo";
    return "file";
  }
  function estimateVideo(p, presetKey = "hq") {
    const preset = PRESETS[presetKey];
    const fps = p.fps || 30, rate = preset.rate(fps);
    const short = Math.min(p.w, p.h);
    const scale = short > preset.short ? preset.short / short : 1;
    return { bytes: Math.round((rate + 192e3) * (p.duration || 0) / 8 * 1.03), w: even(p.w * scale), h: even(p.h * scale), fps, rate };
  }
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  async function probe(file) {
    const M = await mb();
    const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    try {
      const vt = await input.getPrimaryVideoTrack();
      if (!vt) return { ok: false, reason: L("No video track found.", "لا يوجد مسار فيديو.") };
      const [duration, w, h, codec, canDecode, fmt] = await Promise.all([input.computeDuration(), vt.getDisplayWidth(), vt.getDisplayHeight(), vt.getCodec(), vt.canDecode(), input.getFormat()]);
      let fps = 0, bitrate = 0;
      try { const st = await vt.computePacketStats(150); fps = st.averagePacketRate; } catch { /* unknown */ }
      bitrate = duration ? file.size * 8 / duration : 0;
      let canEncode = false;
      try { canEncode = await M.canEncodeVideo("avc", { width: 1920, height: 1080, bitrate: 10e6 }); } catch { canEncode = false; }
      return { ok: true, duration, w, h, codec, canDecode, canEncode, fps, bitrate, container: fmt?.name || "" };
    } catch (e) {
      return { ok: false, reason: L("This video could not be read in the browser.", "تعذّرت قراءة هذا الفيديو في المتصفح.") };
    } finally { try { input.dispose(); } catch { /* ignore */ } }
  }
  // Does the original play smoothly in every browser as it is?
  function plan4video(it) {
    const p = it.probe;
    if (!p) return;
    if (!p.ok) { it.mode = "none"; it.est = { p: 0, t: 0 }; it.note = p.reason + " " + L("Clients can still download it.", "يمكن للعملاء تحميله مع ذلك."); return; }
    const plays = p.codec === "avc" && Math.min(p.w, p.h) <= 1080 && p.bitrate <= 16e6 && ["mp4", "m4v", "mov"].includes(it.ext);
    if (plays) { it.mode = it.userMode === "none" ? "none" : "original"; it.est = { p: 0, t: 0.2e6 }; it.note = L("Plays in every browser as it is, so no preview copy is needed.", "يعمل في كل المتصفحات كما هو، فلا حاجة لنسخة معاينة."); return; }
    if (!p.canDecode || !p.canEncode) {
      it.mode = "none"; it.est = { p: 0, t: 0 };
      it.note = (p.codec === "prores" ? L("ProRes can't be converted in the browser. ", "لا يمكن تحويل ProRes في المتصفح. ") : L("This browser can't convert this video. ", "هذا المتصفح لا يستطيع تحويل هذا الفيديو. ")) + L("Clients can download it, but there's no preview. Export an H.264/HEVC MP4 to get one.", "يمكن تحميله لكن دون معاينة. صدّر ملف MP4 بترميز H.264/HEVC للحصول على معاينة.");
      return;
    }
    if (it.userMode === "none") { it.mode = "none"; it.est = { p: 0, t: 0.2e6 }; it.note = L("Original only: clients download it, no preview copy.", "الأصلي فقط: يحمّله العملاء دون نسخة معاينة."); return; }
    const e = estimateVideo(p);
    it.mode = "preview"; it.est = { p: e.bytes, t: 0.2e6 };
    it.note = L(`Preview ${e.h >= e.w ? e.w : e.h}p ${fpsLabel(e.fps)} at ${nf(e.rate / 1e6, 1)} Mbps, about ${size(e.bytes)}.`, `معاينة ${e.h >= e.w ? e.w : e.h}p ${fpsLabel(e.fps)} بمعدل ${nf(e.rate / 1e6, 1)} ميغابت/ث، نحو ${size(e.bytes)}.`);
  }
  async function readEntry(entry, out) {
    if (entry.isFile) { await new Promise((r) => entry.file((f) => { out.push(f); r(); }, r)); return; }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((r) => reader.readEntries(r, () => r([])));
        if (!batch.length) break;
        for (const e of batch) await readEntry(e, out);
      }
    }
  }
  async function filesFromDrop(dt) {
    const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!items.length) return [...dt.files];
    const out = [];
    for (const e of items) await readEntry(e, out);
    return out;
  }
  const junk = (f) => /^\./.test(f.name) || /^(thumbs\.db|desktop\.ini)$/i.test(f.name) || f.size === 0;

  function makeItems(files, startSort = 0) {
    return files.filter((f) => !junk(f)).map((file, i) => {
      const kind = kindOf(file), ext = extOf(file.name);
      const it = { key: Math.random().toString(36).slice(2), file, name: file.name, size: file.size, ext, kind, sort: startSort + i, est: { p: 0, t: 0 }, mode: "", note: "", state: "waiting", sent: 0 };
      if (kind === "photo") it.est = { p: Math.min(file.size, 0.45e6), t: Math.min(file.size, 0.08e6) };
      if (kind === "file" && RAW.has(ext)) it.note = L("RAW file: download only (browsers can't show RAW).", "ملف RAW: للتحميل فقط (المتصفحات لا تعرض RAW).");
      return it;
    });
  }
  async function probeVideos(items, repaint) {
    for (const it of items.filter((x) => x.kind === "video" && !x.probe)) {
      it.probing = true; repaint();
      it.probe = await probe(it.file).catch(() => ({ ok: false, reason: L("This video could not be read.", "تعذّرت قراءة الفيديو.") }));
      it.probing = false; plan4video(it); repaint();
    }
  }
  const itemBytes = (it) => it.size + (it.est?.p || 0) + (it.est?.t || 0);
  function totals(items) {
    const t = { photos: 0, videos: 0, others: 0, original: 0, previews: 0, thumbs: 0, all: 0, probing: 0 };
    for (const it of items) {
      t[it.kind === "photo" ? "photos" : it.kind === "video" ? "videos" : "others"]++;
      t.original += it.size; t.previews += it.est?.p || 0; t.thumbs += it.est?.t || 0;
      if (it.probing || (it.kind === "video" && !it.probe)) t.probing++;
    }
    t.all = t.original + t.previews + t.thumbs;
    return t;
  }

  // ---------- making previews on this computer ----------
  let webpOk = null;
  async function encodeCanvas(canvas, quality) {
    if (webpOk !== false) {
      const b = await canvas.convertToBlob({ type: "image/webp", quality });
      if (b.type === "image/webp") { webpOk = true; return b; }
      webpOk = false;
    }
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  async function scaled(source, w, h, longEdge, quality) {
    const s = Math.min(1, longEdge / Math.max(w, h));
    const c = new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
    const x = c.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.drawImage(source, 0, 0, c.width, c.height);
    return encodeCanvas(c, quality);
  }
  async function photoVariants(it) {
    let bmp;
    try { bmp = await createImageBitmap(it.file, { imageOrientation: "from-image" }); } catch { return null; }
    try {
      const w = bmp.width, h = bmp.height;
      const needP = Math.max(w, h) > 2048 || it.size > 2.5e6 || !["jpg", "jpeg", "webp", "png", "gif", "avif"].includes(it.ext);
      const p = needP ? await scaled(bmp, w, h, 2048, 0.86) : null;
      const t = await scaled(bmp, w, h, 720, 0.8);
      return { w, h, p, t };
    } finally { bmp.close(); }
  }
  // Converts a video to an H.264/AAC MP4 with the moov at the start (plays instantly, seeks without buffering).
  async function convertVideo(file, presetKey, onProgress, control = {}) {
    const M = await mb();
    const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error(L("No video track found.", "لا يوجد مسار فيديو."));
    const [w, h] = [await vt.getDisplayWidth(), await vt.getDisplayHeight()];
    let fps = 30; try { fps = (await vt.computePacketStats(150)).averagePacketRate || 30; } catch { /* default */ }
    const preset = PRESETS[presetKey] || PRESETS.hq;
    const sc = Math.min(1, preset.short / Math.min(w, h));
    const ow = even(w * sc), oh = even(h * sc);
    let target, format, handle = null, name = null, dir = null, writable = null;
    try {
      dir = await navigator.storage.getDirectory();
      name = "nx-preview-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".mp4";
      handle = await dir.getFileHandle(name, { create: true });
      writable = await handle.createWritable();
      target = new M.StreamTarget(writable, { chunked: true });
      format = new M.Mp4OutputFormat({ fastStart: "reserve" });
    } catch {
      if (writable) try { await writable.abort(); } catch { /* ignore */ }
      if (dir && name) try { await dir.removeEntry(name); } catch { /* ignore */ }
      handle = null; name = null;
      target = new M.BufferTarget();
      format = new M.Mp4OutputFormat({ fastStart: "in-memory" });
    }
    const output = new M.Output({ format, target });
    const conversion = await M.Conversion.init({
      input, output, tracks: "primary",
      video: { width: ow, height: oh, fit: "contain", codec: "avc", bitrate: preset.rate(fps), keyFrameInterval: 2, forceTranscode: true },
      audio: { codec: "aac", bitrate: 192e3 },
      showWarnings: false
    });
    if (!conversion.isValid) {
      input.dispose();
      throw new Error(L("This browser can't convert this video.", "هذا المتصفح لا يستطيع تحويل هذا الفيديو."));
    }
    const audioDropped = conversion.discardedTracks.some((d) => d.track.type === "audio");
    control.cancel = () => conversion.cancel();
    const started = performance.now();
    let duration = 0; try { duration = await input.computeDuration(); } catch { /* unknown */ }
    conversion.onProgress = (p, t) => onProgress?.({ p, done: t, duration, elapsed: (performance.now() - started) / 1000 });
    try { await conversion.execute(); }
    catch (e) {
      if (name) try { await dir.removeEntry(name); } catch { /* ignore */ }
      throw e;
    } finally { input.dispose(); }
    let blob;
    if (handle) {
      try { await writable.close(); } catch { /* closed by the library */ }
      blob = await handle.getFile();
    } else blob = new Blob([target.buffer], { type: "video/mp4" });
    const cleanup = async () => { if (name) try { await dir.removeEntry(name); } catch { /* ignore */ } };
    return { blob, w: ow, h: oh, fps, audioDropped, seconds: (performance.now() - started) / 1000, cleanup };
  }
  async function posterOf(blob) {
    const M = await mb();
    const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
    try {
      const vt = await input.getPrimaryVideoTrack();
      if (!vt || !(await vt.canDecode())) return null;
      const d = await input.computeDuration();
      const w = await vt.getDisplayWidth(), h = await vt.getDisplayHeight();
      const s = Math.min(1, 1280 / Math.max(w, h));
      const sink = new M.CanvasSink(vt, { width: even(w * s), height: even(h * s), fit: "contain" });
      const frame = await sink.getCanvas(Math.min(Math.max(0, d * 0.12), 4)) || await sink.getCanvas(0);
      if (!frame) return null;
      const c = frame.canvas;
      if (c.convertToBlob) return c.convertToBlob({ type: "image/jpeg", quality: 0.84 });
      return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.84));
    } catch { return null; } finally { try { input.dispose(); } catch { /* ignore */ } }
  }

  // ---------- uploading (in parts, resumable) ----------
  let active = 0; const waiters = [];
  async function slot() { if (active < 4) { active++; return; } await new Promise((r) => waiters.push(r)); active++; }
  function release() { active--; const n = waiters.shift(); if (n) n(); }
  function xhrPut(url, blob, type, onProgress, job) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      job?.xhrs.add(x);
      x.open("PUT", url);
      x.setRequestHeader("Content-Type", type || "application/octet-stream");
      x.upload.onprogress = (e) => onProgress?.(e.loaded);
      x.onload = () => { job?.xhrs.delete(x); if (x.status >= 200 && x.status < 300) resolve(); else { let d = {}; try { d = JSON.parse(x.responseText); } catch { /* ignore */ } const e = new Error(d.error || "upload"); e.detail = d.message; e.status = x.status; reject(e); } };
      x.onerror = () => { job?.xhrs.delete(x); const e = new Error("network"); e.detail = L("Connection lost. Retrying…", "انقطع الاتصال. إعادة المحاولة…"); reject(e); };
      x.onabort = () => { job?.xhrs.delete(x); reject(new Error("cancelled")); };
      x.send(blob);
    });
  }
  async function retry(fn, job, it) {
    let wait = 2000;
    for (let i = 0; ; i++) {
      if (job?.cancelled) throw new Error("cancelled");
      try { return await fn(); }
      catch (e) {
        if (e.message === "cancelled" || (e.status && e.status < 500 && e.status !== 408 && e.status !== 429) || i >= 6) throw e;
        if (it) { it.msg = L("Connection problem, retrying…", "مشكلة في الاتصال، إعادة المحاولة…"); paintJob(); }
        await sleep(wait); wait = Math.min(wait * 2, 30000);
      }
    }
  }
  async function upload(fid, v, blob, it, job) {
    const type = blob.type || (v === "p" && it.kind === "video" ? "video/mp4" : "application/octet-stream");
    const st = await retry(() => call("POST", `/gallery-files/${fid}/${v}/start`, { size: blob.size, type }), job, it);
    const base = it.sent;
    if (st.mode === "single") {
      await slot();
      try { await retry(() => xhrPut(`/api/gallery-files/${fid}/${v}`, blob, type, (n) => { it.sent = base + n; paintJob(); }, job), job, it); }
      finally { release(); }
      it.sent = base + blob.size;
      return;
    }
    const parts = Math.ceil(blob.size / st.partSize), done = new Set(st.done || []);
    const progress = new Map();
    for (const n of done) progress.set(n, Math.min(st.partSize, blob.size - (n - 1) * st.partSize));
    const sum = () => { let s = 0; for (const x of progress.values()) s += x; it.sent = base + s; paintJob(); };
    sum();
    const queue = [];
    for (let n = 1; n <= parts; n++) if (!done.has(n)) queue.push(n);
    const worker = async () => {
      while (queue.length) {
        if (job?.cancelled) throw new Error("cancelled");
        const n = queue.shift();
        const chunk = blob.slice((n - 1) * st.partSize, Math.min(blob.size, n * st.partSize));
        await slot();
        try { await retry(() => xhrPut(`/api/gallery-files/${fid}/${v}/${n}`, chunk, "application/octet-stream", (b) => { progress.set(n, b); sum(); }, job), job, it); }
        finally { release(); }
        progress.set(n, chunk.size); sum();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    await retry(() => call("POST", `/gallery-files/${fid}/${v}/complete`), job, it);
    it.sent = base + blob.size;
  }

  // ---------- upload jobs ----------
  let convertLock = Promise.resolve();
  function startJob(gid, items) {
    let job = S.jobs.get(gid);
    if (job && job.running) { job.items.push(...items); job.total += items.reduce((s, i) => s + itemBytes(i), 0); kick(job); return job; }
    job = { gid, items, running: true, cancelled: false, xhrs: new Set(), started: Date.now(), total: items.reduce((s, i) => s + itemBytes(i), 0), controls: new Set() };
    S.jobs.set(gid, job);
    kick(job);
    return job;
  }
  function kick(job) {
    if (job.workers) return;
    job.workers = Promise.all([1, 2, 3].map(async () => {
      for (;;) {
        if (job.cancelled) return;
        const it = job.items.find((x) => x.state === "waiting");
        if (!it) return;
        it.state = "working";
        try { await processItem(job, it); it.state = "done"; it.msg = ""; }
        catch (e) { if (job.cancelled) { it.state = "cancelled"; return; } it.state = "error"; it.msg = errText(e); console.error(e); }
        paintJob();
      }
    })).then(async () => {
      job.workers = null; job.running = false; job.ended = Date.now(); paintJob();
      if (!job.cancelled && S.view === "detail:" + job.gid) { await openDetail(job.gid, true); }
      if (!job.cancelled && job.items.every((i) => i.state === "done")) H.toast(L("All files uploaded.", "تم رفع كل الملفات."));
    });
  }
  async function processItem(job, it) {
    let variants = null;
    if (it.kind === "photo") {
      it.stage = L("Making previews", "إنشاء المعاينات"); paintJob();
      variants = await photoVariants(it);
      if (!variants) { it.kind = "file"; it.est = { p: 0, t: 0 }; }
    }
    const p = it.probe?.ok ? it.probe : null;
    it.stage = L("Starting", "البدء"); paintJob();
    const reg = await retry(() => call("POST", `/galleries/${job.gid}/files`, {
      name: it.name, kind: it.kind, mime: it.file.type || "", size: it.size, sort: it.sort,
      w: variants?.w || p?.w, h: variants?.h || p?.h, duration: p?.duration, fps: p?.fps, codec: p?.codec,
      expect: Math.round((variants ? (variants.p?.size || 0) + variants.t.size : 0) + (it.kind === "video" ? (it.est?.p || 0) + (it.est?.t || 0) : 0))
    }), job, it);
    it.fid = reg.file.id;
    if (reg.file.status === "ready") { it.sent = itemBytes(it); return; }
    it.sent = 0;
    if (it.kind === "photo") {
      it.stage = L("Uploading", "جارٍ الرفع"); paintJob();
      await upload(it.fid, "t", variants.t, it, job);
      if (variants.p) await upload(it.fid, "p", variants.p, it, job);
      await upload(it.fid, "o", it.file, it, job);
      await retry(() => call("POST", `/gallery-files/${it.fid}/ready`, { w: variants.w, h: variants.h }), job, it);
      return;
    }
    if (it.kind === "video") {
      let made = null, poster = null;
      const original = upload(it.fid, "o", it.file, it, job);
      if (it.mode === "preview") {
        const prev = convertLock; let unlock; convertLock = new Promise((r) => (unlock = r));
        await prev;
        try {
          if (job.cancelled) throw new Error("cancelled");
          it.stage = L("Converting to 1080p", "التحويل إلى 1080p"); it.conv = 0; paintJob();
          const control = {}; job.controls.add(control);
          try { made = await convertVideo(it.file, "hq", (x) => { it.conv = x.p; it.convEta = x.p > 0.02 ? x.elapsed / x.p - x.elapsed : null; paintJob(); }, control); }
          catch (e) { if (job.cancelled) throw e; console.error(e); made = null; it.msg = L("Preview failed, uploading the original only.", "تعذّرت المعاينة، يُرفع الأصلي فقط."); }
          job.controls.delete(control);
        } finally { unlock(); }
        it.conv = null;
        it.est.p = made ? made.blob.size : 0;
      }
      it.stage = L("Making poster", "إنشاء صورة الغلاف"); paintJob();
      poster = await posterOf(made ? made.blob : it.file);
      it.stage = L("Uploading", "جارٍ الرفع"); paintJob();
      await original;
      if (made) { await upload(it.fid, "p", made.blob, it, job); await made.cleanup(); }
      if (poster) { it.est.t = poster.size; await upload(it.fid, "t", poster, it, job); }
      await retry(() => call("POST", `/gallery-files/${it.fid}/ready`, made ? { pw: made.w, ph: made.h, pfps: made.fps } : { playable: it.mode === "original" }), job, it);
      it.msg = "";
      return;
    }
    it.stage = L("Uploading", "جارٍ الرفع"); paintJob();
    await upload(it.fid, "o", it.file, it, job);
    await retry(() => call("POST", `/gallery-files/${it.fid}/ready`, {}), job, it);
  }
  function cancelJob(gid) {
    const job = S.jobs.get(gid); if (!job) return;
    job.cancelled = true;
    for (const x of job.xhrs) x.abort();
    for (const c of job.controls) c.cancel?.();
  }
  const jobRunning = () => [...S.jobs.values()].some((j) => j.running);
  window.addEventListener("beforeunload", (e) => { if (jobRunning()) { e.preventDefault(); e.returnValue = ""; } });

  function jobStats(job) {
    const sent = job.items.reduce((s, i) => s + Math.min(i.sent || 0, itemBytes(i)), 0);
    const doneN = job.items.filter((i) => i.state === "done").length;
    const errN = job.items.filter((i) => i.state === "error").length;
    job.total = job.items.reduce((s2, i) => s2 + itemBytes(i), 0);
    const secs = (Date.now() - job.started) / 1000;
    const speed = secs > 2 ? sent / secs : 0;
    const eta = speed > 0 ? (job.total - sent) / speed : null;
    return { sent, doneN, errN, speed, eta, pct: job.total ? Math.min(1, sent / job.total) : 0 };
  }
  let paintQueued = false;
  function paintJob() {
    if (paintQueued) return; paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      const box = document.getElementById("dl-job");
      if (!box) return;
      const gid = box.dataset.gid, job = S.jobs.get(gid);
      if (job) box.innerHTML = jobHtml(job);
    });
  }
  function jobHtml(job) {
    const s = jobStats(job);
    if (!job.running && !job.cancelled && !s.errN) return `<div class="dl-job-head"><b>✓ ${L("Upload finished", "اكتمل الرفع")} · ${nf(job.items.length)} ${L("files", "ملف")} · ${size(job.total)}</b><span class="meta">${L("took", "استغرق")} ${dur(((job.ended || Date.now()) - job.started) / 1000)}</span></div>`;
    const order = { working: 0, error: 1, waiting: 2, cancelled: 3, done: 4 };
    const rows = [...job.items].sort((a, b) => order[a.state] - order[b.state]).slice(0, 80);
    const head = job.running
      ? `${L("Uploading", "جارٍ الرفع")} ${nf(s.doneN)} / ${nf(job.items.length)} · ${size(s.sent)} / ${size(job.total)}${s.speed ? " · " + size(s.speed) + "/s" : ""}${s.eta != null && isFinite(s.eta) ? " · " + L("about ", "نحو ") + dur(s.eta) + L(" left", " متبقية") : ""}`
      : job.cancelled ? L("Upload stopped. Drop the same files again to resume.", "توقف الرفع. اسحب الملفات نفسها مجدداً للاستكمال.")
        : s.errN ? L(`${s.errN} files failed.`, `فشل ${s.errN} ملفات.`) : L("Upload finished.", "اكتمل الرفع.");
    return `<div class="dl-job-head"><b>${head}</b>${job.running ? `<button class="btn" type="button" data-dl="cancel-job">${L("Stop", "إيقاف")}</button>` : s.errN ? `<button class="btn primary" type="button" data-dl="retry-job">${L("Retry failed files", "إعادة محاولة الملفات الفاشلة")}</button>` : ""}</div>
      <div class="dl-bar big"><i style="width:${(s.pct * 100).toFixed(1)}%"></i></div>
      <p class="meta dl-keep">${job.running ? L("Keep this tab open until it finishes. You can use other hub pages meanwhile.", "أبقِ هذه الصفحة مفتوحة حتى ينتهي الرفع. يمكنك استخدام صفحات المركز الأخرى في الأثناء.") : ""}</p>
      <ul class="dl-rows">${rows.map((i) => {
        const tot = itemBytes(i), pct = i.state === "done" ? 1 : tot ? Math.min(1, (i.sent || 0) / tot) : 0;
        const label = i.state === "done" ? "✓ " + L("Done", "تم") : i.state === "error" ? "⚠️ " + esc(i.msg) : i.state === "waiting" ? L("Waiting", "بالانتظار") : i.state === "cancelled" ? L("Stopped", "متوقف") :
          esc(i.stage || "") + (i.conv != null && i.stage && /1080/.test(i.stage) ? ` ${nf(i.conv * 100)}%${i.convEta != null ? " · " + dur(i.convEta) + L(" left", " متبقية") : ""}` : "") + (i.msg ? " · " + esc(i.msg) : "");
        return `<li class="${i.state}"><span class="dl-kind ${i.kind}">${kindIcon(i.kind)}</span><span class="dl-row-name"><bdi>${esc(i.name)}</bdi><small>${size(i.size)} · ${label}</small></span><span class="dl-bar"><i style="width:${(pct * 100).toFixed(1)}%"></i></span></li>`;
      }).join("")}</ul>`;
  }
  const kindIcon = (k) => k === "photo" ? "▣" : k === "video" ? "▶" : "◆";

  // ---------- views ----------
  async function page(name, helpers) {
    H = helpers; listen();
    if (name === "galleries") {
      if (S.view.startsWith("detail:")) { try { await openDetail(S.view.slice(7), false); } catch { S.view = "list"; } }
      if (S.view === "list") await loadList();
      if (S.view === "new") { if (!S.plan) newPlan(); if (!S.budget) await loadBudget(); }
      return `<div id="dl-root" data-page="galleries">${galleriesHtml()}</div>`;
    }
    if (name === "storage") { await loadList(); return `<div id="dl-root" data-page="storage">${storageHtml()}</div>`; }
    if (name === "converter") return `<div id="dl-root" data-page="converter">${converterHtml()}</div>`;
    return "";
  }
  function start() {
    clearInterval(tick);
    tick = setInterval(() => {
      document.querySelectorAll("[data-countdown]").forEach((el) => { el.textContent = left(Date.parse(el.dataset.countdown) - Date.now()); });
    }, 30000);
    paintJob();
  }
  async function loadList() { const r = await call("GET", "/galleries"); S.list = r.galleries; S.budget = r.budget; }
  async function loadBudget() { S.budget = await call("GET", "/galleries/budget"); }
  async function openDetail(id, paintNow) {
    const r = await call("GET", "/galleries/" + id);
    S.detail = r; S.budget = r.budget; S.view = "detail:" + id;
    if (paintNow) paint();
  }
  function paint() {
    const el = root(); if (!el) return;
    const p = el.dataset.page;
    el.innerHTML = p === "galleries" ? galleriesHtml() : p === "storage" ? storageHtml() : converterHtml();
    start();
  }
  const head = (title, note, tools = "") => `<header class="section-head"><div><h1>${title}</h1>${note ? `<p class="subhead">${note}</p>` : ""}</div>${tools ? `<div class="dl-head-tools">${tools}</div>` : ""}</header>`;

  function storageOffCard() {
    return S.budget && !S.budget.storageOn ? `<article class="card card-pad dl-warn"><b>${L("Storage is not switched on yet", "التخزين غير مفعّل بعد")}</b><p class="meta">${L("The owner needs to turn on Cloudflare R2 (free tier) once. Everything else is ready.", "يحتاج المالك إلى تفعيل Cloudflare R2 (الباقة المجانية) مرة واحدة. كل شيء آخر جاهز.")}</p></article>` : "";
  }
  function budgetStrip() {
    const b = S.budget; if (!b) return "";
    const c = b.current, pctUsed = Math.min(100, c.used / c.cap * 100), pctCommitted = Math.min(100, c.committed / c.cap * 100);
    return `<a class="card card-pad dl-strip" href="#storage"><div><span class="meta">${L("Free storage this month", "التخزين المجاني هذا الشهر")}</span><b>${nf(c.committed, 0)} / ${nf(c.cap)} GB-days</b><small class="meta">${L("Stored now", "المخزّن الآن")}: ${size(b.storedNow)} · ${L("renews", "يتجدد")} ${when(b.renews, false)} · ${b.billing?.allowPaid ? "💳 " + L(`paid allowed up to $${nf(b.billing.maxUsd, 2)}`, `مدفوع حتى ${nf(b.billing.maxUsd, 2)}$`) : "🛡️ " + L("hard limit on, $0", "حد صارم، 0$")}</small></div>
      <div class="dl-meter"><i class="committed" style="width:${pctCommitted}%"></i><i class="used" style="width:${pctUsed}%"></i></div></a>`;
  }

  function galleriesHtml() {
    if (S.view === "new") return planHtml();
    if (S.view.startsWith("detail:") && S.detail) return detailHtml();
    const rows = S.list || [];
    const live = rows.filter((g) => g.status === "live"), drafts = rows.filter((g) => g.status === "draft"), old = rows.filter((g) => g.status !== "live" && g.status !== "draft");
    const card = (g) => {
      const job = S.jobs.get(g.id);
      const st = g.status === "live" ? `<span class="dl-pill live"><i></i>${L("Live", "منشور")} · <span data-countdown="${esc(g.expiresAt)}">${left(Date.parse(g.expiresAt) - Date.now())}</span></span>`
        : g.status === "draft" ? `<span class="dl-pill draft">${job?.running ? L("Uploading", "جارٍ الرفع") + " " + nf(jobStats(job).pct * 100) + "%" : L("Draft · not shared yet", "مسودة · لم تُشارك بعد")}</span>`
          : `<span class="dl-pill gone">${g.status === "expired" ? L("Expired · files deleted", "انتهى · حُذفت الملفات") : L("Deleted", "محذوف")}</span>`;
      const cover = g.cover && g.status !== "expired" && g.status !== "deleted" ? `<img src="/api/gallery-files/${esc(g.cover)}/t" alt="" loading="lazy">` : `<span class="dl-cover-empty">${ic("image")}</span>`;
      return `<article class="card dl-gcard ${g.status}" data-dl-open="${esc(g.id)}" tabindex="0" role="button" aria-label="${esc(g.title)}">
        <div class="dl-cover">${cover}</div>
        <div class="dl-gbody"><div class="dl-gtop">${st}</div><h3><bdi>${esc(g.title)}</bdi></h3><p class="meta">${g.client ? `<bdi>${esc(g.client)}</bdi> · ` : ""}${size(g.bytes || g.plannedBytes)} · ${nf(g.files)} ${L("files", "ملف")}</p>
        ${g.status === "live" ? `<p class="meta">👁 ${nf(g.views)} · ⬇ ${nf(g.downloads)}${g.lastViewAt ? " · " + L("opened ", "فُتح ") + when(g.lastViewAt) : ""}</p>` : g.deletedAt ? `<p class="meta">${esc(g.deleteReason || "")} · ${when(g.deletedAt)}</p>` : `<p class="meta">${L("Created", "أُنشئ")} ${when(g.createdAt)}</p>`}</div></article>`;
    };
    return head(L("Client galleries", "معارض العملاء"), L("Private download links with a timer. Files are deleted automatically when the timer ends, so storage stays free.", "روابط تحميل خاصة بمؤقت. تُحذف الملفات تلقائياً عند انتهاء المؤقت ليبقى التخزين مجانياً."),
      `<button class="btn primary" type="button" data-dl="new">${ic("plus")}${L("New gallery", "معرض جديد")}</button>`) +
      storageOffCard() + budgetStrip() +
      (rows.length ? "" : `<article class="card card-pad dl-empty"><div class="dl-empty-art" aria-hidden="true"><span></span><span></span><span></span></div><h2>${L("No galleries yet", "لا توجد معارض بعد")}</h2><p class="meta">${L("Create one, drop in the photos and videos, and send the client their private link.", "أنشئ معرضاً، اسحب الصور والفيديوهات، وأرسل للعميل رابطه الخاص.")}</p><button class="btn primary" type="button" data-dl="new">${L("Create the first gallery", "أنشئ أول معرض")}</button></article>`) +
      (live.length ? `<h2 class="dl-h2">${L("Live", "منشورة")}</h2><div class="dl-ggrid">${live.map(card).join("")}</div>` : "") +
      (drafts.length ? `<h2 class="dl-h2">${L("Drafts", "مسودات")}</h2><p class="meta">${L("Drafts that aren't published within 3 days are deleted to keep storage free.", "تُحذف المسودات غير المنشورة خلال 3 أيام للحفاظ على مجانية التخزين.")}</p><div class="dl-ggrid">${drafts.map(card).join("")}</div>` : "") +
      (old.length ? `<h2 class="dl-h2">${L("Ended", "منتهية")}</h2><div class="dl-ggrid old">${old.map(card).join("")}</div>` : "");
  }

  // ----- new gallery planner -----
  function newPlan() { S.plan = { title: "", client: "", note: "", days: 7, items: [], error: "" }; }
  function planHtml() {
    const P = S.plan, t = totals(P.items), b = S.budget;
    const f = fit(t.all, P.days), best = maxDays(t.all);
    const tdays = [1, 3, 7, 14, 21, 30];
    return head(L("New gallery", "معرض جديد"), L("Nothing is uploaded until you press Create and upload. Everything below is worked out on this computer.", "لا يُرفع شيء حتى تضغط إنشاء ورفع. كل ما يلي يُحسب على هذا الجهاز."),
      `<button class="btn" type="button" data-dl="back">${ic("back")}${L("All galleries", "كل المعارض")}</button>`) + storageOffCard() +
      `<div class="dl-plan">
        <div class="dl-plan-main">
          <article class="card card-pad dl-form">
            <label>${L("Gallery name", "اسم المعرض")}<input name="title" maxlength="120" value="${esc(P.title)}" placeholder="${L("e.g. Ahmed & Sara wedding", "مثال: زفاف أحمد وسارة")}" data-plan="title"></label>
            <label>${L("Client name (optional)", "اسم العميل (اختياري)")}<input name="client" maxlength="120" value="${esc(P.client)}" data-plan="client"></label>
            <label class="wide">${L("Message to the client (optional)", "رسالة للعميل (اختياري)")}<textarea rows="2" maxlength="600" data-plan="note" placeholder="${L("Shown at the top of their gallery", "تظهر أعلى معرضه")}">${esc(P.note)}</textarea></label>
          </article>
          ${dropHtml("plan")}
          ${P.items.length ? itemsHtml(P.items, t) : ""}
        </div>
        <aside class="dl-plan-side">
          <article class="card card-pad dl-sum">
            <h2>${L("Gallery size", "حجم المعرض")}</h2>
            <table class="dl-table"><tbody>
              <tr><td>${L("Photos", "صور")} <small>${nf(t.photos)}</small></td><td>${size(P.items.filter((i) => i.kind === "photo").reduce((s, i) => s + i.size, 0))}</td></tr>
              <tr><td>${L("Videos", "فيديوهات")} <small>${nf(t.videos)}</small></td><td>${size(P.items.filter((i) => i.kind === "video").reduce((s, i) => s + i.size, 0))}</td></tr>
              <tr><td>${L("Other files", "ملفات أخرى")} <small>${nf(t.others)}</small></td><td>${size(P.items.filter((i) => i.kind === "file").reduce((s, i) => s + i.size, 0))}</td></tr>
              <tr><td>${L("Previews and posters", "المعاينات والأغلفة")} <small>${L("estimated", "تقديري")}</small></td><td>${size(t.previews + t.thumbs)}</td></tr>
              <tr class="total"><td>${L("Total in Cloudflare", "الإجمالي في Cloudflare")}</td><td>${size(t.all)}</td></tr>
            </tbody></table>
            ${t.probing ? `<p class="meta">${L("Reading video details…", "جارٍ قراءة تفاصيل الفيديو…")}</p>` : ""}
          </article>
          <article class="card card-pad dl-days">
            <h2>${L("Keep online for", "مدة الإتاحة")}</h2>
            <div class="dl-days-row"><input type="range" min="1" max="${b?.maxDays || 30}" value="${P.days}" data-plan="days" aria-label="${L("Days online", "أيام الإتاحة")}"><output>${nf(P.days)} ${L(P.days === 1 ? "day" : "days", "يوم")}</output></div>
            <div class="dl-quick">${[3, 7, 14, 30].map((d) => `<button type="button" class="${P.days === d ? "on" : ""}" data-dl-days="${d}">${nf(d)}</button>`).join("")}${best ? `<button type="button" data-dl-days="${best}" class="max">${L("Max free", "أقصى مجاني")}: ${nf(best)}</button>` : ""}</div>
            <div class="dl-verdict ${f.ok ? "ok" : "bad"}">${t.all ? (f.ok ? `✅ ${L("Free.", "مجاني.")} ` : `❌ ${L("Over the free storage.", "يتجاوز التخزين المجاني.")} `) : ""}
              ${t.all ? f.months.map((m) => `<span>${monthName(m.month)}: ${nf(m.gbDays, 0)} / ${nf(m.cap)} GB-days</span>`).join("") : `<span>${L("Add files to see if it fits.", "أضف ملفات لمعرفة إن كانت ضمن المجاني.")}</span>`}</div>
            <p class="meta">${L(`Stored for ${P.days + 1} calendar days (Cloudflare counts the upload day and the last day). Uses ${nf(t.all / GB * (P.days + 1), 1)} GB-days.`, `يُخزّن ${P.days + 1} أيام تقويمية (تحتسب Cloudflare يوم الرفع واليوم الأخير). يستهلك ${nf(t.all / GB * (P.days + 1), 1)} GB-days.`)}</p>
            <table class="dl-table compact"><thead><tr><th>${L("Days", "الأيام")}</th><th>${L("Free?", "مجاني؟")}</th></tr></thead><tbody>${tdays.map((d) => { const x = fit(t.all, d); return `<tr class="${d === P.days ? "sel" : ""}"><td>${nf(d)}</td><td>${t.all ? (x.ok ? "✅" : "❌") : "–"}</td></tr>`; }).join("")}</tbody></table>
          </article>
          <article class="card card-pad">
            <h2>${L("After this gallery, you could still add", "بعد هذا المعرض يمكنك إضافة")}</h2>
            <table class="dl-table compact"><tbody>${[3, 7, 14, 30].map((d) => `<tr><td>${nf(d)} ${L("days", "أيام")}</td><td>${size(maxBytes(d, t.all ? { start: b?.today, end: isoDay(Date.parse((b?.today || "2026-01-01") + "T12:00:00Z") + P.days * DAY), bytes: t.all } : null))}</td></tr>`).join("")}</tbody></table>
            <p class="meta">${L("Free storage renews on", "يتجدد التخزين المجاني في")} ${b ? when(b.renews, false) : ""}.</p>
          </article>
          <p class="error-text" role="alert">${esc(P.error || "")}</p>
          <button class="btn primary dl-go" type="button" data-dl="create" ${!P.items.length || !f.ok || t.probing || !b?.storageOn ? "disabled" : ""}>${L("Create and upload", "إنشاء ورفع")} · ${size(t.all)}</button>
        </aside>
      </div>`;
  }
  function dropHtml(where) {
    return `<label class="dl-drop" data-drop="${where}" tabindex="0">
      <input type="file" multiple data-pick="${where}" hidden>
      <span class="dl-drop-art" aria-hidden="true"><i></i><i></i><i></i></span>
      <b>${L("Drop photos, videos or whole folders here", "اسحب الصور أو الفيديوهات أو مجلدات كاملة إلى هنا")}</b>
      <span class="meta">${L("or", "أو")} <u>${L("choose files", "اختر ملفات")}</u> · <button type="button" class="linkish" data-pick-folder="${where}">${L("choose a folder", "اختر مجلداً")}</button></span>
      <input type="file" webkitdirectory data-pick="${where}" data-folder hidden>
    </label>`;
  }
  function itemsHtml(items, t) {
    const videos = items.filter((i) => i.kind === "video");
    const others = items.filter((i) => i.kind === "file");
    const photos = items.filter((i) => i.kind === "photo");
    return `<article class="card card-pad dl-items">
      <div class="dl-items-head"><h2>${nf(items.length)} ${L("files", "ملف")}</h2><button class="btn subtle" type="button" data-dl="clear">${L("Clear all", "مسح الكل")}</button></div>
      ${photos.length ? `<details open><summary>${L("Photos", "الصور")} · ${nf(photos.length)} · ${size(photos.reduce((s, i) => s + i.size, 0))}</summary><ul class="dl-flist">${photos.slice(0, 400).map(fileRow).join("")}${photos.length > 400 ? `<li class="meta">+ ${nf(photos.length - 400)}</li>` : ""}</ul></details>` : ""}
      ${videos.length ? `<details open><summary>${L("Videos", "الفيديوهات")} · ${nf(videos.length)} · ${size(videos.reduce((s, i) => s + i.size, 0))}</summary><ul class="dl-flist">${videos.map(videoRow).join("")}</ul></details>` : ""}
      ${others.length ? `<details open><summary>${L("Download-only files", "ملفات للتحميل فقط")} · ${nf(others.length)}</summary><ul class="dl-flist">${others.map(fileRow).join("")}</ul></details>` : ""}
    </article>`;
  }
  const fileRow = (i) => `<li><span class="dl-kind ${i.kind}">${kindIcon(i.kind)}</span><span class="dl-row-name"><bdi>${esc(i.name)}</bdi><small>${size(i.size)}${i.note ? " · " + esc(i.note) : ""}</small></span><button type="button" class="icon-btn" data-dl-drop-item="${i.key}" aria-label="${L("Remove", "إزالة")}">${ic("close")}</button></li>`;
  function videoRow(i) {
    const p = i.probe;
    const spec = i.probing || !p ? L("Reading…", "جارٍ القراءة…") : p.ok ? `${res(p.w, p.h)} ${fpsLabel(p.fps)} · ${dur(p.duration)} · ${(p.codec || "").toUpperCase()} · ${nf(p.bitrate / 1e6, 0)} Mbps` : "";
    const choice = p?.ok && p.canDecode && p.canEncode && i.mode !== "original" ? `<select data-dl-vmode="${i.key}" aria-label="${L("Preview", "المعاينة")}"><option value="preview" ${i.mode === "preview" ? "selected" : ""}>${L("Make a 1080p preview", "إنشاء معاينة 1080p")}</option><option value="none" ${i.mode === "none" ? "selected" : ""}>${L("Original only", "الأصلي فقط")}</option></select>` : "";
    return `<li class="dl-vrow"><span class="dl-kind video">▶</span><span class="dl-row-name"><bdi>${esc(i.name)}</bdi><small>${size(i.size)} · ${spec}</small><small class="dl-vnote">${esc(i.note || "")}</small></span>${choice}<button type="button" class="icon-btn" data-dl-drop-item="${i.key}" aria-label="${L("Remove", "إزالة")}">${ic("close")}</button></li>`;
  }

  // ----- gallery detail -----
  function detailHtml() {
    const { gallery: g, files } = S.detail, job = S.jobs.get(g.id);
    const ready = files.filter((f) => f.status === "ready"), unfinished = files.filter((f) => f.status !== "ready");
    const live = g.status === "live", draft = g.status === "draft", gone = !!g.deletedAt;
    const pubDays = S.pubDays || g.days;
    const pf = fit(g.bytes, pubDays);
    const wa = `https://wa.me/?text=${encodeURIComponent(`${g.client ? g.client + ", y" : "Y"}our Nostrix gallery "${g.title}" is ready: ${g.link}\nAvailable until ${new Date(g.expiresAt || Date.now()).toLocaleString("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} (UAE time).`)}`;
    return head(`<bdi>${esc(g.title)}</bdi>`, g.client ? `<bdi>${esc(g.client)}</bdi>` : "", `<button class="btn" type="button" data-dl="back">${ic("back")}${L("All galleries", "كل المعارض")}</button>`) + storageOffCard() +
      (live ? `<article class="card card-pad dl-link">
          <div class="dl-link-row"><span class="dl-pill live"><i></i>${L("Live", "منشور")}</span><b class="dl-count"><span data-countdown="${esc(g.expiresAt)}">${left(Date.parse(g.expiresAt) - Date.now())}</span> ${L("left", "متبقية")}</b><span class="meta">${L("until", "حتى")} ${when(g.expiresAt)}</span></div>
          <div class="dl-url"><input readonly value="${esc(g.link)}" aria-label="${L("Gallery link", "رابط المعرض")}"><button class="btn primary" type="button" data-dl-copy="${esc(g.link)}">${L("Copy link", "نسخ الرابط")}</button><a class="btn" href="${esc(g.link)}" target="_blank" rel="noopener">${L("Open", "فتح")}${ic("external")}</a><a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">${ic("whatsapp")}WhatsApp</a></div>
          <div class="dl-extend"><span class="meta">${L("Change the timer", "تغيير المؤقت")}</span>${[1, 3, 7].map((d) => `<button class="btn" type="button" data-dl-extend="${d}" ${fitExtend(g, d) ? "" : "disabled title=\"" + L("Not free", "غير مجاني") + "\""}>+${nf(d)} ${L(d === 1 ? "day" : "days", "يوم")}</button>`).join("")}<button class="btn" type="button" data-dl-extend="-1">−1 ${L("day", "يوم")}</button><button class="btn reject" type="button" data-dl="delete">${ic("trash")}${L("End now and delete", "إنهاء الآن وحذف")}</button></div>
        </article>` : "") +
      (gone ? `<article class="card card-pad dl-warn"><b>${g.status === "expired" ? L("This gallery expired and its files were deleted.", "انتهى هذا المعرض وحُذفت ملفاته.") : L("This gallery was deleted.", "تم حذف هذا المعرض.")}</b><p class="meta">${esc(g.deleteReason || "")} · ${when(g.deletedAt)}</p></article>` : "") +
      `<div class="kpis dl-kpis">
        <div class="kpi"><span>${L("Size", "الحجم")}</span><strong>${size(g.bytes)}</strong><small>${nf(g.photos)} ${L("photos", "صور")} · ${nf(g.videos)} ${L("videos", "فيديو")} · ${nf(g.others)} ${L("other", "أخرى")}</small></div>
        <div class="kpi"><span>${L("Opened", "مرات الفتح")}</span><strong>${nf(g.views)}</strong><small>${g.lastViewAt ? L("last ", "آخرها ") + when(g.lastViewAt) : L("not opened yet", "لم يُفتح بعد")}</small></div>
        <div class="kpi"><span>${L("Downloads", "التحميلات")}</span><strong>${nf(g.downloads)}</strong><small>${L("original files", "ملفات أصلية")}</small></div>
        <div class="kpi"><span>${L("Storage used", "التخزين المستهلك")}</span><strong>${nf(g.bytes / GB * ((live ? Math.ceil((Date.parse(g.expiresAt) - Date.parse(g.storedFrom)) / DAY) : pubDays) + 1), 1)}</strong><small>GB-days</small></div>
      </div>` +
      (draft && !job?.running ? `<article class="card card-pad dl-publish">
          <h2>${ready.length ? L("Ready to share", "جاهز للمشاركة") : L("Add files to this gallery", "أضف ملفات إلى هذا المعرض")}</h2>
          ${ready.length ? `<p class="meta">${L("Publishing creates the private link and starts the client's timer.", "النشر يُنشئ الرابط الخاص ويبدأ مؤقت العميل.")}</p>
          <div class="dl-days-row"><input type="range" min="1" max="${S.budget?.maxDays || 30}" value="${pubDays}" data-dl-pubdays aria-label="${L("Days online", "أيام الإتاحة")}"><output>${nf(pubDays)} ${L("days", "يوم")}</output></div>
          <div class="dl-verdict ${pf.ok ? "ok" : "bad"}">${pf.ok ? "✅ " + L("Free", "مجاني") : "❌ " + L("Over the free storage", "يتجاوز التخزين المجاني")} ${pf.months.map((m) => `<span>${monthName(m.month)}: ${nf(m.gbDays, 0)} / ${nf(m.cap)} GB-days</span>`).join("")}</div>
          <button class="btn primary dl-go" type="button" data-dl="publish" ${pf.ok && !unfinished.length ? "" : "disabled"}>${L("Publish and get the link", "نشر والحصول على الرابط")}</button>
          ${unfinished.length ? `<p class="meta">${L(`${unfinished.length} files didn't finish uploading. Drop the same files below to resume, or remove them.`, `لم يكتمل رفع ${unfinished.length} ملفات. اسحب الملفات نفسها بالأسفل للاستكمال أو احذفها.`)}</p>` : ""}` : ""}
          <button class="btn reject subtle" type="button" data-dl="delete">${ic("trash")}${L("Delete draft", "حذف المسودة")}</button>
        </article>` : "") +
      (job ? `<article class="card card-pad dl-jobcard" id="dl-job" data-gid="${esc(g.id)}">${jobHtml(job)}</article>` : "") +
      (!gone ? `<h2 class="dl-h2">${L("Add more files", "إضافة ملفات")}</h2>${dropHtml("detail")}${S.addPlan?.length ? addPlanHtml(g) : ""}` : "") +
      (files.length ? `<h2 class="dl-h2">${L("Files", "الملفات")} · ${nf(files.length)}</h2><p class="meta">★ ${L(`Star up to 15 photos for the full-screen slideshow the client sees first (${files.filter((f) => f.featured).length} starred). With none starred, the best 8 are picked automatically.`, `ميّز حتى 15 صورة لعرض الشرائح بملء الشاشة الذي يراه العميل أولاً (${files.filter((f) => f.featured).length} مميزة). إن لم تميّز شيئاً تُختار أفضل 8 تلقائياً.`)}</p><ul class="dl-tiles">${files.map((f) => tile(f, g)).join("")}</ul>` : "");
  }
  function fitExtend(g, d) {
    if (!S.budget) return true;
    const end = Date.parse(g.expiresAt) + d * DAY;
    if ((end - Date.parse(g.publishedAt)) / DAY > (S.budget.maxDays || 30) + 1) return false;
    const from = isoDay(Date.parse(g.expiresAt) + DAY), to = isoDay(end);
    return from > to || fit(0, 0, { start: from, end: to, bytes: g.bytes }).ok;
  }
  function addPlanHtml(g) {
    const t = totals(S.addPlan);
    const days = g.status === "live" ? Math.max(1, Math.ceil((Date.parse(g.expiresAt) - Date.now()) / DAY)) : g.days;
    const f = fit(t.all, days);
    return `<article class="card card-pad dl-addplan">${itemsHtml(S.addPlan, t)}<div class="dl-verdict ${f.ok ? "ok" : "bad"}">${f.ok ? "✅ " + L("Fits in the free storage", "ضمن التخزين المجاني") : "❌ " + L("Over the free storage", "يتجاوز التخزين المجاني")} · ${size(t.all)}</div>
      <button class="btn primary" type="button" data-dl="upload-more" ${f.ok && !t.probing ? "" : "disabled"}>${L("Upload", "رفع")} ${nf(S.addPlan.length)} ${L("files", "ملف")}</button></article>`;
  }
  function tile(f, g) {
    const thumb = f.t ? `<img src="/api/gallery-files/${esc(f.id)}/t" alt="" loading="lazy">` : `<span class="dl-tile-ph">${kindIcon(f.kind)}</span>`;
    const badge = f.kind === "video" ? `<span class="dl-tbadge">${res(f.w, f.h)}${f.fps ? " " + nf(Math.round(f.fps)) : ""}${f.p ? " → " + res(f.pw, f.ph) : ""}</span>` : f.kind === "file" ? `<span class="dl-tbadge">${esc(extOf(f.name).toUpperCase())}</span>` : "";
    const star = f.kind === "photo" && f.status === "ready" && !g.deletedAt ? `<button type="button" class="dl-star ${f.featured ? "on" : ""}" data-dl-feature="${esc(f.id)}" aria-pressed="${!!f.featured}" aria-label="${L("Show in the slideshow", "إظهار في العرض")}" title="${L("Show in the slideshow", "إظهار في العرض")}">★</button>` : "";
    return `<li class="dl-tile ${f.status !== "ready" ? "unfinished" : ""} ${f.featured ? "featured" : ""}">${thumb}${badge}${star}<div><bdi>${esc(f.name)}</bdi><small>${size(f.o || f.size)}${f.status !== "ready" ? " · " + L("unfinished", "غير مكتمل") : f.downloads ? " · ⬇ " + nf(f.downloads) : ""}</small></div>${!g.deletedAt ? `<button type="button" class="icon-btn" data-dl-rmfile="${esc(f.id)}" aria-label="${L("Remove file", "حذف الملف")}">${ic("trash")}</button>` : ""}</li>`;
  }

  // ----- spending protection -----
  function protectionCard() {
    const b = S.budget; if (!b?.billing) return "";
    const bill = b.billing, admin = !!H.session?.is_admin;
    if (!bill.allowPaid) return `<article class="card card-pad dl-shield on">
        <div class="dl-shield-icon" aria-hidden="true">🛡️</div>
        <div><h2>${L("Hard limit is on: Cloudflare can't charge you", "الحد الصارم مفعّل: لا يمكن لـ Cloudflare أن تحاسبك")}</h2>
        <p class="meta">${L("The hub blocks every upload, timer change or download that would go past R2's free tier (storage kept under 9 of the free 10 GB-month, uploads under 900,000 and downloads under 9.5 million a month). Nothing can be charged unless the owner allows it here.", "يمنع المركز أي رفع أو تمديد أو تنزيل يتجاوز الباقة المجانية في R2 (التخزين أقل من 9 من 10 GB-month المجانية، والرفع أقل من 900 ألف، والتنزيل أقل من 9.5 مليون شهرياً). لا يمكن احتساب أي رسوم إلا إذا سمح المالك بذلك هنا.")}</p>
        ${admin ? `<details class="dl-allow"><summary>${L("Allow paid storage for bigger deliveries", "السماح بتخزين مدفوع للتسليمات الأكبر")}</summary>
          <p class="meta">${L("Only if you choose. You set the most Cloudflare may charge per month ($0.015 per extra GB-month). The hub still blocks anything above that amount.", "فقط إذا اخترت ذلك. تحدد أقصى مبلغ شهري يمكن أن تحاسبك عليه Cloudflare (0.015$ لكل GB-month إضافي). يظل المركز يمنع أي شيء فوق هذا المبلغ.")}</p>
          <label class="dl-calc">${L("Most per month", "الحد الأقصى شهرياً")} $<input type="number" min="0.5" max="50" step="0.5" value="2" data-dl-maxusd> <small class="meta" data-dl-maxusd-note></small></label>
          <button class="btn reject" type="button" data-dl="billing-on">${L("Allow paid storage", "السماح بالتخزين المدفوع")}</button></details>` : `<p class="meta">${L("Only the owner can change this.", "يمكن للمالك فقط تغيير ذلك.")}</p>`}</div></article>`;
    return `<article class="card card-pad dl-shield paid">
        <div class="dl-shield-icon" aria-hidden="true">💳</div>
        <div><h2>${L(`Paid storage allowed, up to $${nf(bill.maxUsd, 2)} a month`, `التخزين المدفوع مسموح، حتى ${nf(bill.maxUsd, 2)}$ شهرياً`)}</h2>
        <p class="meta">${L("Allowed by", "سمح به")} ${esc(bill.by || "")} · ${when(bill.at)} · ${L("Estimated charge this month", "الرسوم التقديرية هذا الشهر")}: <b>$${nf(b.estimatedUsd || 0, 2)}</b></p>
        ${admin ? `<button class="btn primary" type="button" data-dl="billing-off">🛡️ ${L("Turn the free-only hard limit back on", "إعادة تفعيل الحد المجاني الصارم")}</button>` : ""}</div></article>`;
  }

  // ----- storage -----
  function storageHtml() {
    const b = S.budget; if (!b) return "";
    const c = b.current, n = b.following;
    const todayIdx = +b.today.slice(8, 10) - 1;
    const maxDay = Math.max(c.cap / c.days * GB * 1.3, ...c.daily, ...n.daily) || GB;
    const W = 640, Hh = 170, bw = W / c.days;
    const capY = Hh - (c.cap / c.days * GB) / maxDay * Hh;
    const bars = c.daily.map((v, i) => { const h = v / maxDay * Hh; return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(Hh - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" class="${i < todayIdx ? "past" : i === todayIdx ? "now" : "future"}"><title>${b.month}-${String(i + 1).padStart(2, "0")}: ${size(v)}</title></rect>`; }).join("");
    const live = (S.list || []).filter((g) => !g.deletedAt);
    const calcDays = [1, 3, 7, 14, 21, 30];
    const gbIn = S.calcGb;
    const opsA = b.ops.a, opsB = b.ops.b;
    const ver = S.verify;
    return head(L("Storage", "التخزين"), L("Cloudflare R2 free tier: 10 GB-month of storage, 1 million uploads and 10 million downloads every month, with free download traffic. Galleries are planned to stay inside 9 GB-month so nothing is ever charged.", "الباقة المجانية في Cloudflare R2: ‏10 GB-month تخزين و1 مليون عملية رفع و10 ملايين عملية تنزيل شهرياً، مع تنزيلات مجانية. تُخطَّط المعارض لتبقى ضمن 9 GB-month فلا تُدفع أي رسوم."),
      `<button class="btn" type="button" data-dl="verify">${L("Check with Cloudflare", "تحقّق من Cloudflare")}</button>`) + storageOffCard() + protectionCard() +
      (ver ? `<article class="card card-pad ${Math.abs(ver.bytes - ver.tracked) > 50e6 ? "dl-warn" : "dl-ok"}"><b>${L("Cloudflare says", "تقول Cloudflare")}: ${nf(ver.objects)} ${L("files", "ملف")} · ${size(ver.bytes)}</b><p class="meta">${L("The hub's records", "سجلات المركز")}: ${size(ver.tracked)} · ${when(ver.at)}${Math.abs(ver.bytes - ver.tracked) > 50e6 ? " · " + L("Different: an upload may still be in progress, or old files are waiting to be cleaned up.", "يوجد فرق: قد يكون هناك رفع جارٍ أو ملفات قديمة بانتظار التنظيف.") : " · ✅ " + L("Matches", "مطابق")}</p></article>` : "") +
      `<div class="kpis dl-kpis">
        <div class="kpi main"><span>${L("Free budget this month", "الميزانية المجانية هذا الشهر")} · ${monthName(b.month)}</span><strong>${nf(c.committed, 0)} <small>/ ${nf(c.cap)} GB-days</small></strong><small>${nf(c.used, 1)} ${L("used so far", "مستهلك حتى الآن")} · ${nf(Math.max(0, c.cap - c.committed), 0)} ${L("still free", "متاح مجاناً")}</small></div>
        <div class="kpi"><span>${L("Stored now", "المخزّن الآن")}</span><strong>${size(b.storedNow)}</strong><small>${nf(live.length)} ${L("galleries", "معارض")}</small></div>
        <div class="kpi"><span>${L("Free allowance renews", "يتجدد المجاني")}</span><strong>${when(b.renews, false)}</strong><small>${L("in", "بعد")} ${nf(Math.ceil((Date.parse(b.renews + "T00:00:00Z") - Date.now()) / DAY))} ${L("days", "أيام")}</small></div>
      </div>
      <article class="card card-pad"><div class="card-head"><h2>${L("Daily storage this month", "التخزين اليومي هذا الشهر")}</h2><span class="meta">${L("Bars: GB stored each day (planned days are lighter). Line: the daily average that keeps the month free.", "الأعمدة: GB المخزّنة يومياً (الأيام المخطّطة أفتح). الخط: المتوسط اليومي الذي يبقي الشهر مجانياً.")}</span></div>
        <div class="dl-meter big"><i class="committed" style="width:${Math.min(100, c.committed / c.cap * 100)}%"></i><i class="used" style="width:${Math.min(100, c.used / c.cap * 100)}%"></i></div>
        <svg class="dl-chart" viewBox="0 0 ${W} ${Hh + 18}" role="img" aria-label="${L("Daily storage chart", "مخطط التخزين اليومي")}">${bars}<line x1="0" x2="${W}" y1="${capY.toFixed(1)}" y2="${capY.toFixed(1)}" class="cap"/><text x="${W - 4}" y="${(capY - 4).toFixed(1)}" text-anchor="end">${nf(c.cap / c.days, 1)} GB/${L("day avg", "متوسط يومي")}</text>${[1, 8, 15, 22, c.days].map((d) => `<text x="${((d - 0.5) * bw).toFixed(1)}" y="${Hh + 14}" text-anchor="middle">${d}</text>`).join("")}</svg>
        <p class="meta">${L("Next month already planned", "الشهر القادم مخطّط حالياً")}: ${nf(n.committed, 0)} / ${nf(n.cap)} GB-days.</p></article>
      <div class="dl-two">
        <article class="card card-pad"><h2>${L("How big can a new gallery be?", "ما أقصى حجم لمعرض جديد؟")}</h2><p class="meta">${L("Starting today, staying free.", "ابتداءً من اليوم، ويبقى مجانياً.")}</p>
          <table class="dl-table"><thead><tr><th>${L("Online for", "مدة الإتاحة")}</th><th>${L("Max size", "أقصى حجم")}</th></tr></thead><tbody>${calcDays.map((d) => `<tr><td>${nf(d)} ${L(d === 1 ? "day" : "days", "يوم")}</td><td><b>${size(maxBytes(d))}</b></td></tr>`).join("")}</tbody></table>
          <label class="dl-calc">${L("Or: how long can", "أو: كم يوماً يمكن إتاحة")} <input type="number" min="0.1" step="0.1" value="${gbIn}" data-dl-calc> GB ${L("stay online?", "؟")} <b>${(() => { const d = maxDays(gbIn * GB); return d ? nf(d) + " " + L("days", "يوم") : L("Not free right now", "غير مجاني حالياً"); })()}</b></label>
        </article>
        <article class="card card-pad"><h2>${L("Monthly operations", "العمليات الشهرية")}</h2>
          <p class="dl-op"><span>${L("Uploads and changes (Class A)", "الرفع والتغييرات (الفئة A)")}</span><b>${nf(opsA)} / 1,000,000</b></p><div class="dl-meter"><i class="used" style="width:${Math.min(100, opsA / 1e6 * 100)}%"></i></div>
          <p class="dl-op"><span>${L("Views and downloads (Class B)", "المشاهدات والتنزيلات (الفئة B)")}</span><b>${nf(opsB)} / 10,000,000</b></p><div class="dl-meter"><i class="used" style="width:${Math.min(100, opsB / 1e7 * 100)}%"></i></div>
          <p class="meta">${L("Download traffic is always free on R2. Counted by the hub; Cloudflare's own count can differ slightly.", "حركة التنزيل مجانية دائماً في R2. يحسبها المركز وقد تختلف قليلاً عن عدّ Cloudflare.")}</p></article>
      </div>
      <article class="card card-pad"><h2>${L("Galleries this month", "معارض هذا الشهر")}</h2>
        ${live.length ? `<table class="dl-table"><thead><tr><th>${L("Gallery", "المعرض")}</th><th>${L("Size", "الحجم")}</th><th>${L("Ends", "ينتهي")}</th><th>${L("Share of budget", "من الميزانية")}</th></tr></thead><tbody>${live.map((g) => {
          const end = g.status === "live" ? g.expiresAt : new Date(Date.now() + g.days * DAY).toISOString();
          const start = Math.max(Date.parse(g.storedFrom || g.createdAt), Date.parse(b.month + "-01T00:00:00Z"));
          const monthEnd = Date.parse(b.next + "-01T00:00:00Z") - 1;
          const daysIn = Math.max(0, Math.floor((Math.min(Date.parse(end), monthEnd) - start) / DAY) + 1);
          const use = Math.max(g.bytes, g.status === "draft" ? g.plannedBytes : 0) / GB * daysIn;
          return `<tr><td><button class="linkish" type="button" data-dl-open="${esc(g.id)}"><bdi>${esc(g.title)}</bdi></button> <small class="meta">${g.status === "draft" ? L("draft", "مسودة") : ""}</small></td><td>${size(g.bytes || g.plannedBytes)}</td><td>${when(end)}</td><td>${nf(use, 1)} GB-days · ${nf(use / c.cap * 100, 0)}%</td></tr>`;
        }).join("")}</tbody></table>` : `<p class="meta">${L("No galleries stored right now.", "لا توجد معارض مخزّنة حالياً.")}</p>`}
      </article>
      <article class="card card-pad dl-explain"><h2>${L("How the free storage works", "كيف يعمل التخزين المجاني")}</h2><ul>
        <li>${L("Cloudflare averages each day's stored size over the month. 10 GB for 30 days, 20 GB for 15 days and 40 GB for 7 days each use about the same free month.", "تحسب Cloudflare متوسط الحجم المخزّن يومياً على مدار الشهر. ‏10 GB لمدة 30 يوماً أو 20 GB لمدة 15 يوماً أو 40 GB لمدة 7 أيام تستهلك تقريباً الشهر المجاني نفسه.")}</li>
        <li>${L("A day counts if a file was stored at any point that day, so the upload day and the last day both count.", "يُحتسب اليوم إذا خُزّن ملف في أي وقت منه، لذا يُحتسب يوم الرفع واليوم الأخير.")}</li>
        <li>${L("The hub blocks anything that would go over 9 GB-month (1 GB kept as a safety margin), and deletes galleries when their timer ends.", "يمنع المركز أي شيء يتجاوز 9 GB-month (مع هامش أمان 1 GB)، ويحذف المعارض عند انتهاء مؤقتها.")}</li>
        <li>${L("Deleting a gallery early frees space from that day on. Days already used stay counted until the allowance renews on the 1st.", "حذف معرض مبكراً يحرّر المساحة من ذلك اليوم. الأيام المستهلكة تبقى محسوبة حتى يتجدد المجاني في أول الشهر.")}</li>
      </ul></article>`;
  }

  // ----- converter -----
  function converterHtml() {
    const C = S.conv;
    const p = C?.probe;
    let body = "";
    if (C) {
      const est = p?.ok ? estimateVideo(p, C.preset) : null;
      body = `<article class="card card-pad dl-conv">
        <div class="dl-conv-file"><span class="dl-kind video">▶</span><div><b><bdi>${esc(C.file.name)}</bdi></b><small class="meta">${size(C.file.size)}${p?.ok ? ` · ${res(p.w, p.h)} (${nf(p.w)}×${nf(p.h)}) · ${fpsLabel(p.fps)} · ${dur(p.duration)} · ${(p.codec || "?").toUpperCase()} · ${nf(p.bitrate / 1e6, 1)} Mbps` : C.probing ? " · " + L("Reading…", "جارٍ القراءة…") : ""}</small></div><button class="btn subtle" type="button" data-dl="conv-clear" ${C.state === "running" ? "disabled" : ""}>${L("Choose another", "اختيار آخر")}</button></div>
        ${p && !p.ok ? `<p class="error-text">${esc(p.reason)}</p>` : ""}
        ${p?.ok && (!p.canDecode || !p.canEncode) ? `<p class="error-text">${p.codec === "prores" ? L("ProRes can't be converted in the browser. Export an H.264 or HEVC MP4 from your editor first.", "لا يمكن تحويل ProRes في المتصفح. صدّر ملف MP4 بترميز H.264 أو HEVC من برنامج المونتاج أولاً.") : L("This browser can't convert this video. Try Chrome on a Mac.", "هذا المتصفح لا يستطيع تحويل هذا الفيديو. جرّب Chrome على جهاز Mac.")}</p>` : ""}
        ${p?.ok && p.canDecode && p.canEncode ? `<div class="dl-presets">${Object.entries(PRESETS).map(([k, v]) => `<label class="${C.preset === k ? "on" : ""}"><input type="radio" name="dl-preset" value="${k}" ${C.preset === k ? "checked" : ""} ${C.state === "running" ? "disabled" : ""}><b>${esc(L(v.en, v.ar))}</b><small>${(() => { const e = estimateVideo(p, k); return `${Math.min(e.w, e.h)}p · ${fpsLabel(e.fps)} · ${nf(e.rate / 1e6, 1)} Mbps · ≈ ${size(e.bytes)}`; })()}</small></label>`).join("")}</div>
        <div class="dl-conv-est"><div><span class="meta">${L("Original", "الأصلي")}</span><b>${size(C.file.size)}</b></div><span aria-hidden="true">→</span><div><span class="meta">${L("Estimated preview", "المعاينة التقديرية")}</span><b>≈ ${size(est.bytes)}</b></div><div><span class="meta">${L("Smaller by", "أصغر بنسبة")}</span><b>${nf(Math.max(0, (1 - est.bytes / C.file.size) * 100))}%</b></div></div>
        ${C.state === "running" ? `<div class="dl-bar big"><i style="width:${(C.pct * 100).toFixed(1)}%"></i></div><p class="meta" id="dl-conv-status">${nf(C.pct * 100)}% · ${C.speed ? nf(C.speed, 1) + "× " + L("real time", "الوقت الحقيقي") + " · " : ""}${C.eta != null ? L("about ", "نحو ") + dur(C.eta) + L(" left", " متبقية") : L("starting…", "جارٍ البدء…")}</p><button class="btn" type="button" data-dl="conv-cancel">${L("Cancel", "إلغاء")}</button>`
          : C.state === "done" ? "" : `<button class="btn primary dl-go" type="button" data-dl="conv-run">${L("Convert", "تحويل")}</button>`}` : ""}
        ${C.error ? `<p class="error-text" role="alert">${esc(C.error)}</p>` : ""}
        ${C.state === "done" && C.result ? `<div class="dl-conv-done"><video src="${esc(C.result.url)}" controls playsinline preload="metadata"></video><div><b>✓ ${L("Done", "تم")} · ${size(C.result.size)}</b><p class="meta">${Math.min(C.result.w, C.result.h)}p · ${fpsLabel(C.result.fps)} · ${L("took", "استغرق")} ${dur(C.result.seconds)}${C.result.audioDropped ? " · " + L("audio couldn't be converted and was left out", "تعذّر تحويل الصوت فتم حذفه") : ""}</p><a class="btn primary" href="${esc(C.result.url)}" download="${esc(C.file.name.replace(/\.[^.]+$/, "") + "-" + Math.min(C.result.w, C.result.h) + "p.mp4")}">${L("Download MP4", "تحميل MP4")}</a></div></div>` : ""}
      </article>`;
    }
    return head(L("Video converter", "محوّل الفيديو"), L("Makes a smooth, high-quality preview copy of any 4K video. It runs on this computer, so it's free and your file never leaves the Mac unless you upload it.", "يصنع نسخة معاينة سلسة وعالية الجودة من أي فيديو 4K. يعمل على هذا الجهاز، لذا فهو مجاني ولا يغادر ملفك الجهاز إلا إذا رفعته.")) +
      (C ? body : `<label class="dl-drop" data-drop="conv" tabindex="0"><input type="file" accept="video/*,.mov,.mp4,.m4v,.mkv,.webm" data-pick="conv" hidden><span class="dl-drop-art film" aria-hidden="true"><i></i><i></i><i></i></span><b>${L("Drop a video here", "اسحب فيديو إلى هنا")}</b><span class="meta">${L("or", "أو")} <u>${L("choose a video", "اختر فيديو")}</u> · MP4, MOV, MKV, WebM</span></label>`) +
      `<article class="card card-pad dl-explain"><h2>${L("What it makes", "ماذا ينتج")}</h2><ul>
        <li>${L("H.264 MP4 with AAC audio: plays on every phone, browser and TV.", "ملف MP4 بترميز H.264 وصوت AAC: يعمل على كل الهواتف والمتصفحات والشاشات.")}</li>
        <li>${L("Same frame rate as the original (4K 30 becomes 1080p 30, 4K 60 becomes 1080p 60).", "نفس معدل الإطارات الأصلي (‏4K 30 يصبح 1080p 30، و4K 60 يصبح 1080p 60).")}</li>
        <li>${L("Starts playing instantly and skips without buffering: the file index is placed at the start and there is a keyframe every 2 seconds.", "يبدأ التشغيل فوراً ويتنقّل دون تقطيع: فهرس الملف في بدايته وإطار مفتاحي كل ثانيتين.")}</li>
        <li>${L("Keep this tab open while it converts. ProRes isn't supported in browsers; export an MP4 first.", "أبقِ الصفحة مفتوحة أثناء التحويل. ProRes غير مدعوم في المتصفحات؛ صدّر MP4 أولاً.")}</li></ul></article>`;
  }
  async function convPick(file) {
    if (S.conv?.result?.url) URL.revokeObjectURL(S.conv.result.url);
    S.conv = { file, preset: "hq", probing: true, state: "idle" }; paint();
    S.conv.probe = await probe(file); S.conv.probing = false; paint();
  }
  async function convRun() {
    const C = S.conv; if (!C || C.state === "running") return;
    C.state = "running"; C.pct = 0; C.eta = null; C.speed = 0; C.error = ""; C.control = {}; paint();
    try {
      const r = await convertVideo(C.file, C.preset, (x) => {
        C.pct = x.p; C.eta = x.p > 0.02 ? x.elapsed / x.p - x.elapsed : null; C.speed = x.elapsed > 0 ? x.done / x.elapsed : 0;
        const bar = root()?.querySelector(".dl-conv .dl-bar i"), s = document.getElementById("dl-conv-status");
        if (bar) bar.style.width = (C.pct * 100).toFixed(1) + "%";
        if (s) s.textContent = `${nf(C.pct * 100)}% · ${C.speed ? nf(C.speed, 1) + "× " + L("real time", "الوقت الحقيقي") + " · " : ""}${C.eta != null ? L("about ", "نحو ") + dur(C.eta) + L(" left", " متبقية") : ""}`;
      }, C.control);
      C.result = { url: URL.createObjectURL(r.blob), size: r.blob.size, w: r.w, h: r.h, fps: r.fps, seconds: r.seconds, audioDropped: r.audioDropped, cleanup: r.cleanup };
      C.state = "done";
    } catch (e) {
      C.state = "idle";
      C.error = /cancel/i.test(String(e?.message || e)) ? L("Cancelled.", "أُلغي.") : L("The conversion failed: ", "فشل التحويل: ") + (e?.message || e);
    }
    paint();
  }

  // ---------- events ----------
  async function takeFiles(where, files) {
    if (where === "conv") { const f = files.find((x) => kindOf(x) === "video") || files[0]; if (f) convPick(f); return; }
    if (where === "plan") {
      const items = makeItems(files, S.plan.items.length);
      S.plan.items.push(...items); paint();
      probeVideos(items, () => paint());
      return;
    }
    if (where === "detail") {
      S.addPlan = [...(S.addPlan || []), ...makeItems(files, (S.detail?.files.length || 0) + (S.addPlan?.length || 0))]; paint();
      probeVideos(S.addPlan, () => paint());
    }
  }
  function listen() {
    if (listening) return; listening = true;
    const app = document.getElementById("app");
    app.addEventListener("click", async (e) => {
      const el = e.target.closest?.("#dl-root [data-dl], #dl-root [data-dl-open], #dl-root [data-dl-days], #dl-root [data-dl-drop-item], #dl-root [data-dl-copy], #dl-root [data-dl-extend], #dl-root [data-dl-rmfile], #dl-root [data-dl-feature], #dl-root [data-pick-folder]");
      if (!el) return;
      const a = el.dataset.dl;
      if (el.dataset.pickFolder) { e.preventDefault(); el.closest(".dl-drop").querySelector("input[data-folder]").click(); return; }
      if (el.dataset.dlOpen) { e.preventDefault(); if (root()?.dataset.page !== "galleries") { S.view = "detail:" + el.dataset.dlOpen; location.hash = "galleries"; return; } try { S.addPlan = []; S.pubDays = null; await openDetail(el.dataset.dlOpen, true); window.scrollTo(0, 0); } catch (x) { H.toast(errText(x)); } return; }
      if (el.dataset.dlDays) { S.plan.days = +el.dataset.dlDays; paint(); return; }
      if (el.dataset.dlDropItem) {
        const k = el.dataset.dlDropItem;
        if (S.plan) S.plan.items = S.plan.items.filter((i) => i.key !== k);
        if (S.addPlan) S.addPlan = S.addPlan.filter((i) => i.key !== k);
        paint(); return;
      }
      if (el.dataset.dlCopy) { try { await navigator.clipboard.writeText(el.dataset.dlCopy); H.toast(L("Link copied.", "تم نسخ الرابط.")); } catch { H.toast(el.dataset.dlCopy); } return; }
      if (el.dataset.dlExtend) {
        const g = S.detail.gallery; el.disabled = true;
        try { await call("PATCH", "/galleries/" + g.id, { extend: +el.dataset.dlExtend }); await openDetail(g.id, true); H.toast(L("Timer updated.", "تم تحديث المؤقت.")); }
        catch (x) { H.toast(errText(x)); el.disabled = false; }
        return;
      }
      if (el.dataset.dlFeature) {
        const f = S.detail.files.find((x) => x.id === el.dataset.dlFeature); if (!f) return;
        try { await call("PATCH", "/gallery-files/" + f.id, { featured: !f.featured }); f.featured = !f.featured; paint(); }
        catch (x) { H.toast(errText(x)); }
        return;
      }
      if (el.dataset.dlRmfile) {
        if (!(await H.confirmBox(L("Remove this file from the gallery?", "حذف هذا الملف من المعرض؟"), L("Remove", "حذف")))) return;
        try { await call("DELETE", "/gallery-files/" + el.dataset.dlRmfile); await openDetail(S.detail.gallery.id, true); } catch (x) { H.toast(errText(x)); }
        return;
      }
      if (a === "new") { newPlan(); S.view = "new"; if (root()?.dataset.page !== "galleries") { location.hash = "galleries"; return; } if (!S.budget) await loadBudget().catch(() => {}); paint(); return; }
      if (a === "back") { S.view = "list"; S.detail = null; S.addPlan = []; await loadList().catch(() => {}); paint(); return; }
      if (a === "clear") { if (S.view === "new") S.plan.items = []; else S.addPlan = []; paint(); return; }
      if (a === "create") {
        const P = S.plan, t = totals(P.items);
        if (!P.title.trim()) { P.error = L("Give the gallery a name.", "أعطِ المعرض اسماً."); paint(); root()?.querySelector('[data-plan="title"]')?.focus(); return; }
        el.disabled = true;
        try {
          const r = await call("POST", "/galleries", { title: P.title, client: P.client, note: P.note, days: P.days, plannedBytes: Math.round(t.all) });
          const items = P.items; S.plan = null; S.pubDays = P.days;
          startJob(r.gallery.id, items);
          await openDetail(r.gallery.id, true);
          window.scrollTo(0, 0);
        } catch (x) { P.error = errText(x); el.disabled = false; paint(); }
        return;
      }
      if (a === "upload-more") { const items = S.addPlan; S.addPlan = []; startJob(S.detail.gallery.id, items); paint(); return; }
      if (a === "cancel-job") { cancelJob(S.detail.gallery.id); return; }
      if (a === "retry-job") { const job = S.jobs.get(S.detail.gallery.id); job.items.forEach((i) => { if (i.state === "error") { i.state = "waiting"; i.msg = ""; } }); job.running = true; job.cancelled = false; job.started = Date.now(); kick(job); paint(); return; }
      if (a === "publish") {
        el.disabled = true;
        try { const g = S.detail.gallery; await call("POST", `/galleries/${g.id}/publish`, { days: S.pubDays || g.days }); await openDetail(g.id, true); H.toast(L("Published. Copy the link and send it to the client.", "تم النشر. انسخ الرابط وأرسله للعميل.")); }
        catch (x) { H.toast(errText(x)); el.disabled = false; }
        return;
      }
      if (a === "delete") {
        const g = S.detail.gallery;
        if (!(await H.confirmBox(L(`Delete "${g.title}" and all its files now? The client's link stops working.`, `حذف "${g.title}" وكل ملفاته الآن؟ سيتوقف رابط العميل.`), L("Delete", "حذف")))) return;
        cancelJob(g.id);
        try { await call("DELETE", "/galleries/" + g.id); S.jobs.delete(g.id); S.view = "list"; S.detail = null; await loadList(); paint(); H.toast(L("Gallery deleted.", "تم حذف المعرض.")); }
        catch (x) { H.toast(errText(x)); }
        return;
      }
      if (a === "verify") {
        el.disabled = true;
        try { S.verify = await call("GET", "/galleries/verify"); await loadList(); paint(); } catch (x) { H.toast(errText(x)); el.disabled = false; }
        return;
      }
      if (a === "billing-on") {
        const usd = Math.round(Math.min(50, Math.max(0.5, +root()?.querySelector("[data-dl-maxusd]")?.value || 0)) * 100) / 100;
        if (!(await H.confirmBox(L(`Allow Cloudflare to charge up to $${usd} a month for gallery storage? You can turn the hard limit back on at any time.`, `السماح لـ Cloudflare بمحاسبتك حتى ${usd}$ شهرياً لتخزين المعارض؟ يمكنك إعادة تفعيل الحد الصارم في أي وقت.`), L("Allow", "سماح")))) return;
        try { await call("PUT", "/galleries/billing", { allowPaid: true, maxUsd: usd }); await loadList(); paint(); H.toast(L("Paid storage allowed.", "تم السماح بالتخزين المدفوع.")); } catch (x) { H.toast(errText(x)); }
        return;
      }
      if (a === "billing-off") {
        try { await call("PUT", "/galleries/billing", { allowPaid: false }); await loadList(); paint(); H.toast(L("Hard limit is back on. Nothing can be charged.", "عاد الحد الصارم. لا يمكن احتساب أي رسوم.")); } catch (x) { H.toast(errText(x)); }
        return;
      }
      if (a === "conv-run") { convRun(); return; }
      if (a === "conv-cancel") { S.conv?.control?.cancel?.(); return; }
      if (a === "conv-clear") { if (S.conv?.result) { URL.revokeObjectURL(S.conv.result.url); S.conv.result.cleanup?.(); } S.conv = null; paint(); return; }
    });
    app.addEventListener("keydown", (e) => {
      const card = e.target.closest?.("#dl-root [data-dl-open][role=button]");
      if (card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); card.click(); }
    });
    app.addEventListener("input", (e) => {
      const f = e.target;
      if (!f.closest?.("#dl-root")) return;
      if (f.dataset.plan && S.plan) {
        if (f.dataset.plan === "days") { S.plan.days = +f.value; const o = f.parentElement.querySelector("output"); if (o) o.textContent = nf(S.plan.days) + " " + L(S.plan.days === 1 ? "day" : "days", "يوم"); return; }
        S.plan[f.dataset.plan] = f.value; S.plan.error = "";
        return;
      }
      if (f.hasAttribute("data-dl-pubdays")) { S.pubDays = +f.value; const o = f.parentElement.querySelector("output"); if (o) o.textContent = nf(S.pubDays) + " " + L("days", "يوم"); return; }
      if (f.hasAttribute("data-dl-maxusd")) { const n = f.parentElement.querySelector("[data-dl-maxusd-note]"); if (n) n.textContent = "≈ " + nf((+f.value || 0) / 0.015, 0) + " " + L("extra GB-month", "GB-month إضافية"); return; }
      if (f.hasAttribute("data-dl-calc")) { S.calcGb = Math.max(0.1, +f.value || 0.1); const out = f.parentElement.querySelector("b"); const d = maxDays(S.calcGb * GB); out.textContent = d ? nf(d) + " " + L("days", "يوم") : L("Not free right now", "غير مجاني حالياً"); }
    });
    app.addEventListener("change", (e) => {
      const f = e.target;
      if (!f.closest?.("#dl-root")) return;
      if (f.dataset.pick && f.files?.length) { const files = [...f.files]; f.value = ""; takeFiles(f.dataset.pick, files); return; }
      if (f.dataset.dlVmode) {
        const list = [...(S.plan?.items || []), ...(S.addPlan || [])], it = list.find((i) => i.key === f.dataset.dlVmode);
        if (it) { it.userMode = f.value; plan4video(it); paint(); }
        return;
      }
      if (f.name === "dl-preset" && S.conv) { S.conv.preset = f.value; paint(); return; }
      if (f.dataset.plan === "days" || f.hasAttribute("data-dl-pubdays")) { paint(); root()?.querySelector(f.dataset.plan ? '[data-plan="days"]' : "[data-dl-pubdays]")?.focus(); }
    });
    app.addEventListener("dragover", (e) => { const z = e.target.closest?.("#dl-root [data-drop]"); if (z) { e.preventDefault(); z.classList.add("over"); } });
    app.addEventListener("dragleave", (e) => { const z = e.target.closest?.("#dl-root [data-drop]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("over"); });
    app.addEventListener("drop", async (e) => {
      const z = e.target.closest?.("#dl-root [data-drop]"); if (!z) return;
      e.preventDefault(); z.classList.remove("over");
      const files = await filesFromDrop(e.dataTransfer);
      if (files.length) takeFiles(z.dataset.drop, files);
    });
  }

  return { page, start, test: { fit, maxDays, maxBytes, estimateVideo, probe, convertVideo, posterOf, photoVariants, S, takeFiles } };
})();
