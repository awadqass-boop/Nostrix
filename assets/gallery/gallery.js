/* Nostrix client gallery: private link page at /gallery/<code>.
   The folder intro is a vanilla port of the folder animation (spring physics, three cards and a glass flap). */
(() => {
  "use strict";
  const app = document.getElementById("g-app");
  const code = (location.pathname.match(/^\/gallery\/([A-Za-z0-9]{10,20})\/?$/) || [])[1];
  const DAY = 864e5;
  let lang = /^ar\b/i.test(navigator.language || "") ? "ar" : "en";
  try { const saved = localStorage.getItem("nostrix_language_v1"); if (saved === "ar" || saved === "en") lang = saved; } catch { /* default */ }
  const L = (en, ar) => lang === "ar" ? ar : en;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (k, cls = "") => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${k}"/></svg>`;
  const nf = (v, d = 0) => new Intl.NumberFormat(lang === "ar" ? "ar-AE" : "en-GB", { maximumFractionDigits: d }).format(v);
  function size(b) {
    if (b >= 1e9) return nf(b / 1e9, b >= 1e10 ? 1 : 2) + " GB";
    if (b >= 1e6) return nf(b / 1e6, b >= 1e8 ? 0 : 1) + " MB";
    return nf(Math.max(1, Math.round(b / 1e3))) + " KB";
  }
  const dur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
  const res = (w, h) => { if (!w || !h) return ""; const s = Math.min(w, h), l = Math.max(w, h); return l >= 7000 ? "8K" : l >= 5000 ? "6K" : l >= 3800 || s >= 2000 ? "4K" : s >= 1400 || l >= 2500 ? "1440p" : s >= 1000 || l >= 1900 ? "1080p" : s >= 700 || l >= 1260 ? "720p" : s + "p"; };
  const fps = (f) => f ? nf(Math.abs(f - Math.round(f)) < 0.05 ? Math.round(f) : f, 2) + " fps" : "";
  const ext = (n) => (String(n).split(".").pop() || "").toUpperCase();
  const url = (f, v, dl) => `/api/g/${code}/${f.id}/${v}${dl ? "?dl=1" : ""}`;
  const seeded = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
  const countdown = (ms) => {
    if (ms <= 0) return L("Expired", "انتهى");
    const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5), m = Math.floor(ms % 36e5 / 6e4), s = Math.floor(ms % 6e4 / 1e3);
    const p = (n) => String(n).padStart(2, "0");
    return d ? `${d}${L("d", "ي")} ${p(h)}${L("h", "س")} ${p(m)}${L("m", "د")} ${p(s)}${L("s", "ث")}` : `${p(h)}:${p(m)}:${p(s)}`;
  };
  let data = null, offset = 0, filter = "all", selecting = false;
  const selected = new Set();
  const nowMs = () => Date.now() + offset;
  function setLang(next) {
    lang = next; try { localStorage.setItem("nostrix_language_v1", lang); } catch { /* ignore */ }
    document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }
  setLang(lang);

  // ---------- spring physics (stiffness/damping like the original motion springs) ----------
  class Spring {
    constructor(value, apply) { this.x = value; this.v = 0; this.target = value; this.apply = apply; this.k = 120; this.c = 13; this.timer = null; }
    to(target, delay = 0, opts = {}) {
      clearTimeout(this.timer);
      const go = () => { this.target = target; if (opts.k) this.k = opts.k; if (opts.c) this.c = opts.c; Spring.wake(this); };
      if (reduce) { this.x = target; this.v = 0; this.target = target; this.apply(this.x); return; }
      delay ? (this.timer = setTimeout(go, delay * 1000)) : go();
    }
    step(dt) {
      const a = -this.k * (this.x - this.target) - this.c * this.v;
      this.v += a * dt; this.x += this.v * dt;
      if (Math.abs(this.v) < 0.01 && Math.abs(this.x - this.target) < 0.01) { this.x = this.target; this.v = 0; this.apply(this.x); return false; }
      this.apply(this.x); return true;
    }
    static wake(s) {
      Spring.live.add(s);
      if (Spring.raf) return;
      let last = performance.now();
      const loop = (t) => {
        let dt = Math.min(0.05, (t - last) / 1000); last = t;
        const steps = Math.ceil(dt / (1 / 240)); dt /= steps;
        for (const sp of [...Spring.live]) { let alive = true; for (let i = 0; i < steps && alive; i++) alive = sp.step(dt); if (!alive) Spring.live.delete(sp); }
        Spring.raf = Spring.live.size ? requestAnimationFrame(loop) : 0;
      };
      Spring.raf = requestAnimationFrame(loop);
    }
  }
  Spring.live = new Set(); Spring.raf = 0;

  // ---------- the folder ----------
  const FLAP = "M0 25C0 11.1929 11.1929 0 25 0H136.084C143.044 0 149.689 2.90139 154.42 8.00608L178.08 33.5343C182.811 38.639 189.456 41.5404 196.416 41.5404H296C309.807 41.5404 321 52.7333 321 66.5404V216C321 229.807 309.807 241 296 241H25C11.1929 241 0 229.807 0 216V25Z";
  const CARD_STATES = [
    { closed: { y: -10, x: 40, r: 10 }, hover: { y: -30, x: 40, r: 14 }, open: { y: -160, x: 70, r: 18 }, delayOpen: 0.1, delayHover: 0.12 },
    { closed: { y: -20, x: 3, r: 2 }, hover: { y: -35, x: 3, r: -1 }, open: { y: -180, x: 0, r: -3 }, delayOpen: 0.05, delayHover: 0.06 },
    { closed: { y: -22, x: -40, r: -5 }, hover: { y: -44, x: -40, r: -9 }, open: { y: -170, x: -65, r: -14 }, delayOpen: 0, delayHover: 0 }
  ];
  function cardLines() {
    const rows = [];
    for (let i = 0; i < 9; i++) { const y = 60.99 + i * 14.12; rows.push(`<rect x="14.8" y="${y}" width="64.5" height="5.9" rx="2.9"/><rect x="84.4" y="${y}" width="64.5" height="5.9" rx="2.9"/>`); }
    return `<svg viewBox="0 0 164 214" width="164" height="214"><rect width="163" height="213" rx="20" fill="#F1F1F1" stroke="#E0E0E0"/><g fill="#D4D4D4"><rect x="14.1" y="31.2" width="134.8" height="11.9" rx="5.9"/>${rows.join("")}</g></svg>`;
  }
  function folderHtml(images) {
    return `<div class="folder" data-folder role="button" tabindex="0" aria-label="${L("Open the gallery", "افتح المعرض")}">
      <div class="f-stage">
        <div class="f-back"></div>
        <div class="f-cards">${[0, 1, 2].map((i) => `<div class="f-card" data-card="${i}">${images[i] ? `<img src="${esc(images[i])}" alt="" decoding="async">` : cardLines()}</div>`).join("")}</div>
        <div class="f-flap" data-flap>
          <div class="f-glass"></div>
          <svg width="321" height="241" viewBox="0 0 321 241" fill="none"><defs><filter id="f-inset" x="-25" y="-25" width="372" height="292" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="b"/><feBlend in="SourceGraphic" in2="b" result="shape"/><feColorMatrix in="SourceAlpha" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="a"/><feGaussianBlur stdDeviation="2.65"/><feComposite in2="a" operator="arithmetic" k2="-1" k3="1"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.08 0"/><feBlend in2="shape"/></filter></defs>
            <g filter="url(#f-inset)"><path d="${FLAP}" fill="#292929" fill-opacity="0.25"/><path d="M25 .5h111.084c6.821 0 13.333 2.843 17.97 7.846l23.659 25.528A24.5 24.5 0 0 0 196.416 42.04H296c13.531 0 24.5 10.969 24.5 24.5V216c0 13.531-10.969 24.5-24.5 24.5H25C11.469 240.5.5 229.531.5 216V25C.5 11.469 11.469.5 25 .5Z" stroke="#979797"/></g></svg>
        </div>
      </div>
    </div>`;
  }
  function mountFolder(el, onOpen) {
    const cards = [...el.querySelectorAll("[data-card]")];
    const flap = el.querySelector("[data-flap]");
    const springs = cards.map((card, i) => {
      const st = CARD_STATES[i].closed, s = { x: 0, y: 0, r: 0 };
      const paint = () => { card.style.transform = `translate(${s.x}px, ${s.y}px) rotate(${s.r}deg)`; };
      const mk = (key) => new Spring(st[key === "r" ? "r" : key], (v) => { s[key] = v; paint(); });
      const sp = { x: mk("x"), y: mk("y"), r: mk("r") };
      s.x = st.x; s.y = st.y; s.r = st.r; paint();
      return sp;
    });
    let rx = -15;
    const flapSpring = new Spring(-15, (v) => { rx = v; flap.style.transform = `translate(-50%, -50%) rotateX(${v}deg)`; });
    flapSpring.apply(-15);
    let hovered = false, open = false;
    const update = () => {
      const state = open ? "open" : hovered ? "hover" : "closed";
      cards.forEach((_, i) => {
        const c = CARD_STATES[i], t = c[state], d = open ? c.delayOpen : hovered ? c.delayHover : 0;
        springs[i].y.to(t.y, d); springs[i].x.to(t.x, d); springs[i].r.to(t.r, d);
      });
      flapSpring.to(open ? -55 : hovered ? -45 : -15, 0, { k: 120, c: 14 });
    };
    const finePointer = matchMedia("(hover: hover)").matches;
    el.addEventListener("pointerenter", () => { if (finePointer && !open) { hovered = true; update(); } });
    el.addEventListener("pointerleave", () => { if (!open) { hovered = false; update(); } });
    const trigger = () => { if (open) return; open = true; update(); setTimeout(onOpen, reduce ? 0 : 720); };
    el.addEventListener("click", trigger);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); trigger(); } });
    const fit = () => { const s = Math.min(1.05, Math.max(0.6, (Math.min(innerWidth, 520) - 48) / 321), Math.max(0.6, (innerHeight - 330) / 430)); el.style.setProperty("--fs", s.toFixed(3)); el.parentElement?.style.setProperty("--fsw", s.toFixed(3)); };
    fit(); addEventListener("resize", fit);
    return { open: trigger };
  }

  // ---------- loading ----------
  async function load() {
    if (!code) return notFound();
    let r, body;
    try { r = await fetch(`/api/g/${code}`, { cache: "no-store" }); body = await r.json(); }
    catch { return failed(); }
    if (r.status === 410) return expired(body);
    if (!r.ok) return notFound();
    data = body;
    offset = Date.parse(data.now) - Date.now();
    document.title = `${data.title} · Nostrix`;
    intro();
  }
  function shell(inner, cls = "") { app.className = cls; app.innerHTML = inner; }
  const brand = () => `<a class="g-brand" href="/" translate="no" aria-label="Nostrix"><svg viewBox="0 0 34 15" aria-hidden="true"><use href="#i-logo"/></svg><span>NOSTRIX</span></a>`;
  const langBtn = () => `<button class="g-lang" type="button" data-lang>${lang === "ar" ? "EN" : "ع"}</button>`;
  function notFound() {
    shell(`<main class="g-center">${brand()}<div class="g-ghost">${folderHtml([])}</div><h1>${L("This gallery link doesn't exist", "رابط المعرض هذا غير موجود")}</h1><p>${L("Check the link you were sent, or message Nostrix and we'll send it again.", "تحقق من الرابط المرسل إليك، أو راسل نوستريكس لنرسله مجدداً.")}</p><a class="g-btn" href="https://wa.me/971561195226" target="_blank" rel="noopener noreferrer">${ic("whatsapp")}${L("Message Nostrix", "راسل نوستريكس")}</a></main>`, "is-center");
    mountFolder(app.querySelector("[data-folder]"), () => {});
  }
  function failed() {
    shell(`<main class="g-center">${brand()}<h1>${L("Couldn't load the gallery", "تعذّر تحميل المعرض")}</h1><p>${L("Check your connection and try again.", "تحقق من اتصالك وحاول مجدداً.")}</p><button class="g-btn" type="button" onclick="location.reload()">${L("Try again", "حاول مجدداً")}</button></main>`, "is-center");
  }
  function expired(b) {
    shell(`<main class="g-center">${brand()}<div class="g-ghost closed">${folderHtml([])}</div><h1>${L("This gallery has expired", "انتهت صلاحية هذا المعرض")}</h1><p>${b?.title ? `<bdi>${esc(b.title)}</bdi> · ` : ""}${L("The files were removed when the timer ended. Need them again? Message Nostrix.", "حُذفت الملفات عند انتهاء المؤقت. تحتاجها مجدداً؟ راسل نوستريكس.")}</p><a class="g-btn" href="https://wa.me/971561195226" target="_blank" rel="noopener noreferrer">${ic("whatsapp")}${L("Message Nostrix", "راسل نوستريكس")}</a></main>`, "is-center");
  }

  // ---------- intro with the folder ----------
  function intro() {
    const photos = data.files.filter((f) => f.kind === "photo" && f.thumb);
    const covers = [...photos, ...data.files.filter((f) => f.kind === "video" && f.thumb)].slice(0, 3).map((f) => url(f, "t"));
    const counts = summary();
    const left = Date.parse(data.expiresAt) - nowMs();
    shell(`<main class="g-intro">
      <header class="g-top">${brand()}${langBtn()}</header>
      <section class="g-hero">
        <p class="g-kicker">${data.client ? `<bdi>${esc(data.client)}</bdi> · ` : ""}${L("Your Nostrix gallery", "معرضك من نوستريكس")}</p>
        <div class="g-folder-wrap">${folderHtml(covers)}</div>
        <h1><bdi>${esc(data.title)}</bdi></h1>
        <p class="g-meta">${counts}</p>
        <p class="g-timer ${left < DAY ? "soon" : ""}">${ic("clock")}<span data-timer>${countdown(left)}</span> ${L("left to download", "متبقية للتحميل")}</p>
        <button class="g-open" type="button" data-open>${L("Tap the folder to open", "اضغط على المجلد لفتحه")}</button>
      </section>
    </main>`, "is-intro");
    const f = mountFolder(app.querySelector("[data-folder]"), reveal);
    app.querySelector("[data-open]").addEventListener("click", () => f.open());
    covers.forEach((src) => { const i = new Image(); i.src = src; });
    startTimer();
  }
  function summary() {
    const p = data.files.filter((f) => f.kind === "photo").length, v = data.files.filter((f) => f.kind === "video").length, o = data.files.filter((f) => f.kind === "file").length;
    return [p ? `${nf(p)} ${L(p === 1 ? "photo" : "photos", "صورة")}` : "", v ? `${nf(v)} ${L(v === 1 ? "video" : "videos", "فيديو")}` : "", o ? `${nf(o)} ${L(o === 1 ? "file" : "files", "ملف")}` : "", size(data.files.reduce((s, f) => s + f.size, 0))].filter(Boolean).join(" · ");
  }
  let timerHandle = null;
  function startTimer() {
    clearInterval(timerHandle);
    const tickFn = () => {
      const left = Date.parse(data.expiresAt) - nowMs();
      document.querySelectorAll("[data-timer]").forEach((el) => { el.textContent = countdown(left); el.closest(".g-timer,.g-chip")?.classList.toggle("soon", left < DAY); });
      if (left <= 0) { clearInterval(timerHandle); setTimeout(() => location.reload(), 1500); }
    };
    tickFn(); timerHandle = setInterval(tickFn, 1000);
  }

  // ---------- the gallery ----------
  function reveal() {
    app.classList.add("leaving");
    setTimeout(() => { render(); window.scrollTo(0, 0); }, reduce ? 0 : 380);
  }
  // Featured photos for the slideshow: the ones starred in the hub, otherwise the best 8.
  function featured(photos) {
    const starred = photos.filter((f) => f.featured);
    if (starred.length) return starred;
    if (photos.length <= 8) return photos;
    const wide = photos.filter((f) => f.w && f.h && f.w >= f.h), pool = wide.length >= 5 ? wide : photos;
    const step = pool.length / 8;
    return Array.from({ length: 8 }, (_, i) => pool[Math.floor(i * step)]);
  }
  const fsOk = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFs(el) {
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
  }
  function showHtml(list, total) {
    return `<section class="g-show" data-show aria-roledescription="carousel" aria-label="${L("Featured photos", "صور مختارة")}">
      <div class="g-slides">${list.map((f, i) => `<figure class="g-slide" data-slide="${i}" data-id="${f.id}"><img class="g-slide-bg" alt="" aria-hidden="true"><img class="g-slide-img" alt="${esc(f.name)}"></figure>`).join("")}</div>
      <div class="g-show-shade" aria-hidden="true"></div>
      ${list.length > 1 ? `<div class="g-progress" aria-hidden="true">${list.map(() => "<i><b></b></i>").join("")}</div>` : ""}
      <div class="g-show-info">
        <p class="g-kicker">${data.client ? `<bdi>${esc(data.client)}</bdi> · ` : ""}${L("Your Nostrix gallery", "معرضك من نوستريكس")}</p>
        <h1><bdi>${esc(data.title)}</bdi></h1>
        <p class="g-meta">${summary()}</p>
        <div class="g-show-btns"><button class="g-btn primary big" type="button" data-viewall>${L(`View all ${nf(total)} photos`, `عرض كل الصور (${nf(total)})`)}${ic("down")}</button><button class="g-btn glass big" type="button" data-all>${ic("down")}${L("Download all", "تحميل الكل")}</button></div>
      </div>
      <div class="g-show-ctrl">
        ${list.length > 1 ? `<span class="g-count" data-scount></span><button class="g-icon glass" type="button" data-sprev aria-label="${L("Previous", "السابق")}">${ic("left")}</button><button class="g-icon glass" type="button" data-splay aria-label="${L("Pause", "إيقاف مؤقت")}"><span class="g-pp"></span></button><button class="g-icon glass" type="button" data-snext aria-label="${L("Next", "التالي")}">${ic("right")}</button>` : ""}
        ${fsOk() ? `<button class="g-icon glass" type="button" data-fs aria-label="${L("Full screen", "ملء الشاشة")}">${ic("expand")}</button>` : ""}
      </div>
      <button class="g-scrollcue" type="button" data-viewall aria-label="${L("View all photos", "عرض كل الصور")}"><span></span></button>
    </section>`;
  }
  let show = null;
  function mountShow(list) {
    const root = app.querySelector("[data-show]"); if (!root) return;
    const slides = [...root.querySelectorAll("[data-slide]")], bars = [...root.querySelectorAll(".g-progress i")];
    const SLIDE = 6000;
    let i = -1, paused = false, timer = null, startedAt = 0, left = SLIDE;
    const src = (f) => url(f, f.preview ? "p" : "o");
    const load = (k) => {
      const fig = slides[k]; if (!fig || fig.dataset.loaded) return;
      fig.dataset.loaded = "1";
      const f = list[k], img = fig.querySelector(".g-slide-img"), bg = fig.querySelector(".g-slide-bg");
      const ratio = f.w && f.h ? f.w / f.h : 1.5;
      const fit = () => { const v = innerWidth / innerHeight; fig.classList.toggle("contain", ratio / v < 0.72 || ratio / v > 1.6); };
      fit(); addEventListener("resize", fit);
      bg.src = f.thumb ? url(f, "t") : src(f);
      img.onload = () => fig.classList.add("ready");
      img.src = src(f);
    };
    const go = (k, dir = 1) => {
      if (!slides.length) return;
      const n = (k + slides.length) % slides.length;
      slides.forEach((fig, j) => { fig.classList.toggle("on", j === n); if (j === n) { fig.classList.remove("kb-a", "kb-b"); void fig.offsetWidth; fig.classList.add(n % 2 ? "kb-b" : "kb-a"); } });
      bars.forEach((b, j) => { b.className = j < n ? "done" : j === n ? "now" : ""; });
      i = n; load(n); load(n + 1); load(n - 1 + slides.length);
      const c = root.querySelector("[data-scount]"); if (c) c.textContent = `${String(n + 1).padStart(2, "0")} / ${String(slides.length).padStart(2, "0")}`;
      left = SLIDE; schedule();
    };
    const schedule = () => {
      clearTimeout(timer);
      if (paused || slides.length < 2) return;
      startedAt = Date.now();
      timer = setTimeout(() => go(i + 1), left);
    };
    const setPaused = (p) => {
      if (p && !paused) left = Math.max(400, left - (Date.now() - startedAt));
      paused = p; root.classList.toggle("paused", p); clearTimeout(timer);
      const b = root.querySelector("[data-splay]"); if (b) b.setAttribute("aria-label", p ? L("Play", "تشغيل") : L("Pause", "إيقاف مؤقت"));
      if (!p) schedule();
    };
    root.addEventListener("click", (e) => {
      if (e.target.closest("[data-snext]")) return go(i + 1);
      if (e.target.closest("[data-sprev]")) return go(i - 1, -1);
      if (e.target.closest("[data-splay]")) return setPaused(!paused);
      if (e.target.closest("[data-fs]")) return toggleFs(root);
      if (e.target.closest("button, a")) return;
      if (e.target.closest(".g-slide")) openViewer(list[i].id);
    });
    let sx = null;
    root.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
    root.addEventListener("touchend", (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 45) go(i + (dx < 0 ? 1 : -1)); sx = null; }, { passive: true });
    const onKey = (e) => {
      if (document.querySelector("dialog[open]") || !show?.visible) return;
      if (e.key === "ArrowRight") go(i + (lang === "ar" ? -1 : 1));
      if (e.key === "ArrowLeft") go(i + (lang === "ar" ? 1 : -1));
      if (e.key === " " && e.target === document.body) { e.preventDefault(); setPaused(!paused); }
    };
    if (window.__gShowKey) removeEventListener("keydown", window.__gShowKey);
    window.__gShowKey = onKey;
    addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", () => { if (document.hidden) setPaused(true); });
    const state = { visible: true, pause: () => setPaused(true), destroy: () => { paused = true; clearTimeout(timer); } };
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([e]) => {
        state.visible = e.isIntersecting;
        app.querySelector(".g-bar")?.classList.toggle("over", e.intersectionRatio > 0.12);
        if (!e.isIntersecting && !paused) { clearTimeout(timer); } else if (e.isIntersecting && !paused) schedule();
      }, { threshold: [0, 0.12, 0.5] }).observe(root);
    }
    if (reduce) paused = true;
    go(0);
    return state;
  }
  function masonry() {
    const box = app.querySelector("[data-masonry]"); if (!box) return;
    const photos = data.files.filter((f) => f.kind === "photo");
    const w = box.clientWidth || innerWidth;
    const cols = w >= 1250 ? 4 : w >= 820 ? 3 : 2;
    if (+box.dataset.cols === cols && box.children.length) return;
    box.dataset.cols = cols;
    const heights = new Array(cols).fill(0), buckets = Array.from({ length: cols }, () => []);
    for (const f of photos) {
      const k = heights.indexOf(Math.min(...heights));
      buckets[k].push(f); heights[k] += (f.w && f.h ? f.h / f.w : 0.75) + 0.16;
    }
    box.innerHTML = buckets.map((b) => `<div class="g-col">${b.map(printCard).join("")}</div>`).join("");
    dropIn(box); imgFade(box);
  }
  function imgFade(scope) {
    scope.querySelectorAll(".g-ph img").forEach((img) => {
      const ok = () => img.classList.add("ok");
      if (img.complete && img.naturalWidth) ok(); else { img.addEventListener("load", ok, { once: true }); img.addEventListener("error", ok, { once: true }); }
    });
  }
  let resizeT = null;
  addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(masonry, 180); });
  function render() {
    const photos = data.files.filter((f) => f.kind === "photo"), videos = data.files.filter((f) => f.kind === "video"), files = data.files.filter((f) => f.kind === "file");
    const tabs = [["all", L("Everything", "الكل"), data.files.length], ["photo", L("Photos", "الصور"), photos.length], ["video", L("Videos", "الفيديو"), videos.length], ["file", L("Files", "الملفات"), files.length]].filter((t) => t[0] === "all" || t[2]);
    const showK = (k) => filter === "all" || filter === k;
    const feat = photos.length ? featured(photos) : [];
    show?.destroy?.();
    shell(`<header class="g-bar ${feat.length ? "over" : ""}">
        <div class="g-bar-in">${brand()}<div class="g-title"><b><bdi>${esc(data.title)}</bdi></b><span>${summary()}</span></div>
        <span class="g-chip" title="${L("Available until", "متاح حتى")} ${new Date(data.expiresAt).toLocaleString(lang === "ar" ? "ar-AE" : "en-GB", { dateStyle: "medium", timeStyle: "short" })}">${ic("clock")}<span data-timer></span></span>
        ${langBtn()}<button class="g-btn primary" type="button" data-all>${ic("down")}<span>${L("Download all", "تحميل الكل")}</span></button></div>
      </header>
      ${feat.length ? showHtml(feat, photos.length) : ""}
      <main class="g-main" id="g-all">
        ${data.note ? `<p class="g-note"><bdi>${esc(data.note)}</bdi></p>` : ""}
        <nav class="g-tabs" aria-label="${L("Filter", "تصفية")}">${tabs.map(([k, l, n]) => `<button type="button" data-filter="${k}" class="${filter === k ? "on" : ""}">${l}<small>${nf(n)}</small></button>`).join("")}
          <span class="g-spacer"></span><button type="button" class="g-select ${selecting ? "on" : ""}" data-select>${ic("select")}${selecting ? L("Done selecting", "إنهاء التحديد") : L("Select", "تحديد")}</button></nav>
        ${photos.length && showK("photo") ? `<section class="g-sec"><h2>${L("All photos", "كل الصور")}<small>${nf(photos.length)}</small></h2><div class="g-table" data-masonry></div></section>` : ""}
        ${videos.length && showK("video") ? `<section class="g-sec"><h2>${L("Screening room", "غرفة العرض")}<small>${nf(videos.length)}</small></h2><div class="g-videos">${videos.map(videoCard).join("")}</div></section>` : ""}
        ${files.length && showK("file") ? `<section class="g-sec"><h2>${L("Originals & RAW files", "الملفات الأصلية وRAW")}<small>${nf(files.length)}</small></h2><div class="g-files">${files.map(fileCard).join("")}</div></section>` : ""}
        <footer class="g-foot">${brand()}<p>${L("Files are deleted automatically when the timer ends. Download everything you need before then.", "تُحذف الملفات تلقائياً عند انتهاء المؤقت. حمّل كل ما تحتاجه قبل ذلك.")}</p></footer>
      </main>
      <div class="g-selbar" ${selected.size ? "" : "hidden"}><span data-selcount></span><button class="g-btn" type="button" data-clearsel>${L("Clear", "مسح")}</button><button class="g-btn primary" type="button" data-dlsel>${ic("down")}${L("Download selected", "تحميل المحدد")}</button></div>
      <div class="g-toast" role="status" aria-live="polite"></div>`, "is-gallery" + (selecting ? " selecting" : "") + (feat.length ? " has-show" : ""));
    startTimer(); masonry(); dropIn(app.querySelector(".g-main")); updateSel();
    show = feat.length ? mountShow(feat) : null;
  }
  function printCard(f) {
    const r = (seeded(f.id) - 0.5) * 5, ratio = f.w && f.h ? f.h / f.w : 0.75;
    return `<figure class="g-print ${selected.has(f.id) ? "sel" : ""}" data-id="${f.id}" style="--r:${r.toFixed(2)}deg">
      <button type="button" class="g-print-btn" data-view="${f.id}" aria-label="${L("View", "عرض")} ${esc(f.name)}"><span class="g-ph" style="aspect-ratio:${f.w || 4}/${f.h || 3};--ar:${ratio}"><img ${f.thumb ? `src="${url(f, "t")}"` : `src="${url(f, f.preview ? "p" : "o")}"`} alt="${esc(f.name)}" loading="lazy" decoding="async" ${f.w ? `width="${f.w}" height="${f.h}"` : ""}></span></button>
      <figcaption><bdi>${esc(f.name)}</bdi><a href="${url(f, "o", 1)}" download class="g-mini" aria-label="${L("Download", "تحميل")} ${esc(f.name)}" data-count>${ic("down")}</a></figcaption>
      <button type="button" class="g-tick" data-tick="${f.id}" aria-pressed="${selected.has(f.id)}" aria-label="${L("Select", "تحديد")} ${esc(f.name)}">${ic("check")}</button>
    </figure>`;
  }
  function videoCard(f) {
    const plays = f.preview || f.playable;
    const spec = `${res(f.w, f.h)}${f.fps ? " · " + fps(f.fps) : ""}${f.duration ? " · " + dur(f.duration) : ""}`;
    return `<article class="g-video ${selected.has(f.id) ? "sel" : ""}" data-id="${f.id}">
      <button type="button" class="g-video-btn" data-play="${f.id}" aria-label="${plays ? L("Play", "تشغيل") : L("Details", "التفاصيل")} ${esc(f.name)}">
        ${f.thumb ? `<img src="${url(f, "t")}" alt="" loading="lazy" decoding="async">` : `<span class="g-video-ph"></span>`}
        <span class="g-reel" aria-hidden="true"></span>
        <span class="g-play">${plays ? ic("play") : ic("down")}</span>
        <span class="g-badges"><b>${esc(res(f.w, f.h) || ext(f.name))}</b>${f.preview ? `<i>${L("Preview", "معاينة")} ${esc(res(f.pw, f.ph))}</i>` : !plays ? `<i>${L("Download to watch", "حمّل للمشاهدة")}</i>` : ""}</span>
      </button>
      <div class="g-video-info"><div><bdi>${esc(f.name)}</bdi><small>${spec} · ${size(f.size)}</small></div><a class="g-mini" href="${url(f, "o", 1)}" download aria-label="${L("Download original", "تحميل الأصلي")}" data-count>${ic("down")}</a></div>
      <button type="button" class="g-tick" data-tick="${f.id}" aria-pressed="${selected.has(f.id)}" aria-label="${L("Select", "تحديد")} ${esc(f.name)}">${ic("check")}</button>
    </article>`;
  }
  function fileCard(f) {
    return `<article class="g-file ${selected.has(f.id) ? "sel" : ""}" data-id="${f.id}"><span class="g-ext">${esc(ext(f.name)).slice(0, 5)}</span><div><bdi>${esc(f.name)}</bdi><small>${size(f.size)}</small></div><a class="g-btn" href="${url(f, "o", 1)}" download data-count>${ic("down")}${L("Download", "تحميل")}</a>
      <button type="button" class="g-tick" data-tick="${f.id}" aria-pressed="${selected.has(f.id)}" aria-label="${L("Select", "تحديد")} ${esc(f.name)}">${ic("check")}</button></article>`;
  }
  function dropIn(scope = app) {
    const items = [...scope.querySelectorAll(".g-print:not(.in), .g-video:not(.in), .g-file:not(.in)")];
    if (reduce || !("IntersectionObserver" in window)) { items.forEach((x) => x.classList.add("in")); return; }
    let batch = 0, batchTimer = null;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const d = Math.min(batch++, 14) * 55;
        e.target.style.setProperty("--d", d + "ms");
        e.target.classList.add("in");
      }
      clearTimeout(batchTimer); batchTimer = setTimeout(() => (batch = 0), 200);
    }, { rootMargin: "0px 0px -6% 0px" });
    items.forEach((x) => io.observe(x));
  }

  // ---------- viewer ----------
  let viewIndex = -1, viewList = [];
  function openViewer(id) {
    viewList = data.files.filter((f) => f.kind === "photo");
    viewIndex = viewList.findIndex((f) => f.id === id);
    if (viewIndex < 0) return;
    const d = document.createElement("dialog");
    d.className = "g-viewer";
    d.innerHTML = `<div class="g-v-top"><span data-vcount></span><bdi data-vname></bdi><span class="g-spacer"></span><a class="g-btn primary" data-vdl data-count download>${ic("down")}<span>${L("Download original", "تحميل الأصلي")}</span></a>${fsOk() ? `<button class="g-icon" type="button" data-vfs aria-label="${L("Full screen", "ملء الشاشة")}">${ic("expand")}</button>` : ""}<button class="g-icon" type="button" data-vclose aria-label="${L("Close", "إغلاق")}">${ic("close")}</button></div>
      <div class="g-v-stage"><button class="g-icon g-v-nav prev" type="button" data-vprev aria-label="${L("Previous", "السابق")}">${ic("left")}</button><figure class="g-v-fig"><img data-vimg alt=""><span class="g-spinner" aria-hidden="true"></span></figure><button class="g-icon g-v-nav next" type="button" data-vnext aria-label="${L("Next", "التالي")}">${ic("right")}</button></div>
      <div class="g-v-strip" data-vstrip>${viewList.map((f, i) => `<button type="button" data-vgo="${i}" aria-label="${esc(f.name)}"><img src="${url(f, "t")}" alt="" loading="lazy"></button>`).join("")}</div>`;
    document.body.appendChild(d);
    d.showModal();
    const show = (i, dir = 0) => {
      viewIndex = (i + viewList.length) % viewList.length;
      const f = viewList[viewIndex], img = d.querySelector("[data-vimg]"), fig = d.querySelector(".g-v-fig");
      fig.classList.remove("ready"); fig.style.setProperty("--dir", dir);
      fig.classList.remove("slide"); void fig.offsetWidth; fig.classList.add("slide");
      img.onload = () => fig.classList.add("ready");
      img.src = url(f, f.preview ? "p" : "o"); img.alt = f.name;
      d.querySelector("[data-vname]").textContent = `${f.name} · ${size(f.size)}${f.w ? ` · ${nf(f.w)}×${nf(f.h)}` : ""}`;
      d.querySelector("[data-vcount]").textContent = `${nf(viewIndex + 1)} / ${nf(viewList.length)}`;
      d.querySelector("[data-vdl]").href = url(f, "o", 1);
      d.querySelectorAll("[data-vgo]").forEach((b, k) => { b.classList.toggle("on", k === viewIndex); if (k === viewIndex) b.scrollIntoView({ block: "nearest", inline: "center", behavior: reduce ? "auto" : "smooth" }); });
      const next = viewList[(viewIndex + 1) % viewList.length]; if (next) { const p = new Image(); p.src = url(next, next.preview ? "p" : "o"); }
    };
    const close = () => { if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); d.close(); d.remove(); };
    show?.pause();
    d.addEventListener("click", (e) => {
      if (e.target.closest("[data-vclose]")) close();
      else if (e.target.closest("[data-vfs]")) toggleFs(d);
      else if (e.target.closest("[data-vprev]")) show(viewIndex - 1, -1);
      else if (e.target.closest("[data-vnext]")) show(viewIndex + 1, 1);
      else if (e.target.closest("[data-vgo]")) { const i = +e.target.closest("[data-vgo]").dataset.vgo; show(i, i > viewIndex ? 1 : -1); }
      else if (e.target.classList.contains("g-v-stage")) close();
    });
    d.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") show(viewIndex + (lang === "ar" ? -1 : 1), lang === "ar" ? -1 : 1); if (e.key === "ArrowLeft") show(viewIndex + (lang === "ar" ? 1 : -1), lang === "ar" ? 1 : -1); });
    d.addEventListener("close", () => d.remove());
    let sx = null;
    const stage = d.querySelector(".g-v-stage");
    stage.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
    stage.addEventListener("touchend", (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) show(viewIndex + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); sx = null; }, { passive: true });
    show(viewIndex);
  }

  // ---------- video player with the preview note ----------
  const NOTE_KEY = "nx_gallery_preview_note";
  function noteDismissed() { try { return localStorage.getItem(NOTE_KEY) === "hide"; } catch { return false; } }
  function openVideo(id) {
    const f = data.files.find((x) => x.id === id); if (!f) return;
    const plays = f.preview || f.playable;
    const d = document.createElement("dialog");
    d.className = "g-player";
    const orig = `${res(f.w, f.h) || ext(f.name)}${f.fps ? ", " + fps(f.fps) : ""}, ${size(f.size)}`;
    const prev = `${res(f.pw, f.ph)}${f.pfps ? ", " + fps(f.pfps) : ""}`;
    const note = f.preview ? `<div class="g-pnote" data-pnote><div class="g-pnote-card">
        <span class="g-pnote-badge">${L("Preview", "معاينة")}</span>
        <h2>${L("You're watching a preview", "أنت تشاهد نسخة معاينة")}</h2>
        <p>${L(`This video previews in <b>${esc(prev)}</b> so it plays smoothly on any connection.`, `تُعرض هذه المعاينة بدقة <b>${esc(prev)}</b> لتعمل بسلاسة على أي اتصال.`)}</p>
        <p>${L(`Download it to get the original: <b>${esc(orig)}</b>.`, `حمّله للحصول على الأصلي: <b>${esc(orig)}</b>.`)}</p>
        <label class="g-check"><input type="checkbox" data-hide-note> ${L("Don't show this again", "لا تُظهر هذا مجدداً")}</label>
        <div class="g-pnote-btns"><button class="g-btn primary" type="button" data-pplay autofocus>${ic("play")}${L("Play preview", "تشغيل المعاينة")}</button><a class="g-btn" href="${url(f, "o", 1)}" download data-count>${ic("down")}${L("Download original", "تحميل الأصلي")}</a></div>
      </div></div>` : "";
    d.innerHTML = `<div class="g-v-top"><bdi>${esc(f.name)}</bdi><span class="g-spacer"></span><a class="g-btn primary" href="${url(f, "o", 1)}" download data-count>${ic("down")}<span>${L("Download original", "تحميل الأصلي")}</span></a><button class="g-icon" type="button" data-vclose aria-label="${L("Close", "إغلاق")}">${ic("close")}</button></div>
      <div class="g-p-stage">${plays ? `<video playsinline controls preload="metadata" ${f.thumb ? `poster="${url(f, "t")}"` : ""}></video>${f.preview ? `<span class="g-p-label">${L("Preview", "معاينة")} ${esc(res(f.pw, f.ph))}</span>` : ""}` :
        `<div class="g-p-none">${f.thumb ? `<img src="${url(f, "t")}" alt="">` : ""}<p>${L("This format can't play in the browser. Download it to watch the original", "لا يمكن تشغيل هذه الصيغة في المتصفح. حمّله لمشاهدة الأصلي")} (${esc(orig)}).</p></div>`}${f.preview && !noteDismissed() ? note : ""}</div>`;
    document.body.appendChild(d);
    d.showModal();
    const video = d.querySelector("video");
    if (video) video.src = url(f, f.preview ? "p" : "o");
    const close = () => { if (video) { video.pause(); video.removeAttribute("src"); video.load(); } d.close(); d.remove(); };
    d.addEventListener("click", (e) => {
      if (e.target.closest("[data-vclose]")) close();
      if (e.target.closest("[data-pplay]")) {
        if (d.querySelector("[data-hide-note]")?.checked) { try { localStorage.setItem(NOTE_KEY, "hide"); } catch { /* ignore */ } }
        d.querySelector("[data-pnote]")?.classList.add("gone");
        setTimeout(() => d.querySelector("[data-pnote]")?.remove(), 300);
        video?.play().catch(() => {});
      }
    });
    d.addEventListener("close", () => { if (document.body.contains(d)) close(); });
    if (video && (!f.preview || noteDismissed())) video.play().catch(() => {});
  }

  // ---------- downloads ----------
  function toast(text, keep) {
    const t = app.querySelector(".g-toast"); if (!t) return;
    t.innerHTML = text; t.classList.add("on");
    clearTimeout(toast.h); if (!keep) toast.h = setTimeout(() => t.classList.remove("on"), 3200);
  }
  async function downloadMany(list) {
    if (!list.length) return;
    const total = list.reduce((s, f) => s + f.size, 0);
    if (window.showDirectoryPicker && list.length > 1) {
      let dir;
      try { dir = await window.showDirectoryPicker({ mode: "readwrite" }); } catch { return; }
      let done = 0;
      for (const [i, f] of list.entries()) {
        try {
          const handle = await dir.getFileHandle(f.name, { create: true });
          const w = await handle.createWritable();
          const r = await fetch(url(f, "o", 1));
          if (!r.ok) throw new Error("download");
          const reader = r.body.getReader();
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            await w.write(value); done += value.length;
            toast(`${L("Saving", "جارٍ الحفظ")} ${nf(i + 1)} / ${nf(list.length)} · ${size(done)} / ${size(total)}<span class="g-tbar"><i style="width:${(done / total * 100).toFixed(1)}%"></i></span>`, true);
          }
          await w.close();
        } catch { toast(L(`Couldn't save ${esc(f.name)}. Try that one again.`, `تعذّر حفظ ${esc(f.name)}. حاول مجدداً.`)); return; }
      }
      toast(`✓ ${L("All saved to the folder you chose.", "تم الحفظ في المجلد الذي اخترته.")}`);
      return;
    }
    toast(L(`Downloading ${nf(list.length)} files one by one. If your browser asks, allow multiple downloads.`, `يتم تحميل ${nf(list.length)} ملفات واحداً تلو الآخر. إذا طلب المتصفح، اسمح بالتحميل المتعدد.`), true);
    for (const [i, f] of list.entries()) {
      const a = document.createElement("a"); a.href = url(f, "o", 1); a.download = f.name; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
      toast(`${L("Started", "بدأ")} ${nf(i + 1)} / ${nf(list.length)}`, true);
      await new Promise((r) => setTimeout(r, 1100));
    }
    toast(`✓ ${L("All downloads started. Check your Downloads folder.", "بدأت كل التحميلات. تحقق من مجلد التنزيلات.")}`);
  }
  function updateSel() {
    const bar = app.querySelector(".g-selbar"); if (!bar) return;
    bar.hidden = !selected.size;
    const list = data.files.filter((f) => selected.has(f.id));
    const c = bar.querySelector("[data-selcount]"); if (c) c.textContent = `${nf(selected.size)} ${L("selected", "محدد")} · ${size(list.reduce((s, f) => s + f.size, 0))}`;
  }

  // ---------- events ----------
  app.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest("[data-lang]")) { setLang(lang === "ar" ? "en" : "ar"); if (!data) return location.reload(); app.classList.contains("is-intro") ? intro() : render(); return; }
    if (!data) return;
    const tick = t.closest("[data-tick]");
    if (tick) { const id = tick.dataset.tick; selected.has(id) ? selected.delete(id) : selected.add(id); const card = tick.closest("[data-id]"); card.classList.toggle("sel", selected.has(id)); tick.setAttribute("aria-pressed", selected.has(id)); updateSel(); return; }
    if (selecting && t.closest(".g-print-btn, .g-video-btn")) { const card = t.closest("[data-id]"); card.querySelector("[data-tick]").click(); return; }
    const v = t.closest("[data-view]"); if (v) { openViewer(v.dataset.view); return; }
    const p = t.closest("[data-play]"); if (p) { openVideo(p.dataset.play); return; }
    if (t.closest("[data-viewall]")) { show?.pause(); document.getElementById("g-all")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); return; }
    const fl = t.closest("[data-filter]"); if (fl) { filter = fl.dataset.filter; render(); document.getElementById("g-all")?.scrollIntoView(); return; }
    if (t.closest("[data-select]")) { selecting = !selecting; if (!selecting) selected.clear(); render(); document.getElementById("g-all")?.scrollIntoView(); return; }
    if (t.closest("[data-clearsel]")) { selected.clear(); render(); document.getElementById("g-all")?.scrollIntoView(); return; }
    if (t.closest("[data-dlsel]")) { downloadMany(data.files.filter((f) => selected.has(f.id))); return; }
    if (t.closest("[data-all]")) { downloadMany(data.files.filter((f) => filter === "all" || f.kind === filter)); return; }
  });
  load();
})();
