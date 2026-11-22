// Client galleries: private download links with a countdown, stored in Cloudflare R2 (binding GALLERY).
//
// Free-storage guard: R2's free tier includes 10 GB-month of storage. Cloudflare averages each day's peak
// over the month, so what counts is GB × days stored ("GB-days"). Every gallery is planned and checked
// against a 9 GB-month cap per calendar month (1 GB kept back as a safety margin), and galleries are
// deleted when their timer ends, so storage stays inside the free tier.
//
// Files are stored as g/<gallery>/<file>/<variant>:  o = original, p = preview (1080p MP4 or 2048 px photo),
// t = thumbnail (photo) or poster (video). Big files go up in 48 MB parts (Pages accepts up to 100 MB a request).
import { db, audit, setting } from './db.js';
import { requireMarketing, requireAdmin } from './auth.js';
import { fail, now, str, uuid, json } from './util.js';

const GB = 1e9;
export const CAP_GB_MONTH = 9;
const USD_PER_GB_MONTH = 0.015;
const OPS_A_GUARD = 900000;   // free tier: 1,000,000 Class A operations a month
const OPS_B_GUARD = 9500000;  // free tier: 10,000,000 Class B operations a month
const FREE_GB_MONTH = 10;
const SINGLE_MAX = 90 * 1024 * 1024;
const PART = 48 * 1024 * 1024;
const MAX_DAYS = 30;
const DRAFT_DAYS = 3;
const KINDS = new Set(['photo', 'video', 'file']);
const VARIANTS = new Set(['o', 'p', 't']);
const DAY = 864e5;

function bucket(env) {
  if (!env.GALLERY) fail(503, 'storageOff', 'Cloudflare R2 storage is not switched on yet.');
  return env.GALLERY;
}
const objectKey = (gid, fid, v) => `g/${gid}/${fid}/${v}`;
const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const monthDays = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const nextMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };
const int = (v, min = 0, max = Number.MAX_SAFE_INTEGER) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null; };
const real = (v, max = 1e7) => { const n = +v; return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 1000) / 1000 : null; };
const clampDays = (v) => int(v, 1, MAX_DAYS) || 7;

function newCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(14))].map((b) => a[b % a.length]).join('');
}

async function countOps(env, a, b = 0) {
  try {
    await db(env).prepare('INSERT INTO r2_ops(month,a,b) VALUES(?,?,?) ON CONFLICT(month) DO UPDATE SET a=a+excluded.a, b=b+excluded.b')
      .bind(utcDay().slice(0, 7), a, b).run();
  } catch (e) { console.error('ops', e); }
}

// ---------- Budget (GB-days per calendar month, UTC) ----------

async function timelines(env, exclude = null) {
  const since = new Date(Date.now() - 70 * DAY).toISOString();
  const rows = (await db(env).prepare('SELECT id,title,status,bytes,planned_bytes,days,created_at,stored_from,expires_at,deleted_at FROM galleries WHERE deleted_at IS NULL OR deleted_at>?').bind(since).all()).results;
  const today = utcDay();
  return rows.filter((g) => g.id !== exclude).map((g) => {
    const start = utcDay(Date.parse(g.stored_from || g.created_at));
    let end;
    if (g.deleted_at) end = utcDay(Date.parse(g.deleted_at));
    else if (g.status === 'live') end = utcDay(Math.max(Date.parse(g.expires_at), Date.now()));
    else end = utcDay(Date.now() + g.days * DAY); // a draft is counted as if it were published now
    const use = g.deleted_at ? g.bytes : Math.max(g.bytes, g.planned_bytes || 0);
    return { id: g.id, title: g.title, start: start > today && !g.deleted_at ? today : start, end, use, bytes: g.bytes, live: !g.deleted_at };
  });
}

function dailyBytes(lines, month) {
  const n = monthDays(month), out = new Array(n).fill(0);
  for (const g of lines) {
    if (!g.use) continue;
    for (let d = 1; d <= n; d++) {
      const day = `${month}-${String(d).padStart(2, '0')}`;
      if (day >= g.start && day <= g.end) out[d - 1] += g.use;
    }
  }
  return out;
}

const gbDays = (daily) => daily.reduce((s, b) => s + b, 0) / GB;

// Would storing `bytes` from `start` to `end` (UTC days, inclusive) stay inside the cap in every month touched?
function check(lines, bytes, start, end, capGbMonth = CAP_GB_MONTH) {
  const months = [];
  for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = nextMonth(m)) {
    const daily = dailyBytes([...lines, { start, end, use: bytes }], m);
    const used = gbDays(daily), cap = capGbMonth * monthDays(m);
    months.push({ month: m, gbDays: used, cap, ok: used <= cap + 1e-9 });
  }
  return { ok: months.every((m) => m.ok), months };
}

function overBudget(result) {
  const bad = result.months.find((m) => !m.ok);
  fail(409, 'overBudget', `This goes over the free storage for ${bad.month}: ${bad.gbDays.toFixed(1)} of ${bad.cap.toFixed(0)} GB-days. Use fewer days, fewer files, or delete an older gallery.`);
}

// ---------- Spending protection ----------
// Off by default: nothing may go over the free tier. Only an admin can allow a paid amount, in the hub.
async function billing(env) {
  let b = {};
  try { b = JSON.parse(await setting(env, 'gallery_billing') || '{}'); } catch { b = {}; }
  const allowPaid = !!b.allowPaid, maxUsd = allowPaid ? Math.min(50, Math.max(0, +b.maxUsd || 0)) : 0;
  return { allowPaid, maxUsd, by: b.by || null, at: b.at || null };
}
async function capOf(env) {
  const b = await billing(env);
  return CAP_GB_MONTH + (b.allowPaid ? b.maxUsd / USD_PER_GB_MONTH : 0);
}
async function opsNow(env) {
  return (await db(env).prepare('SELECT a,b FROM r2_ops WHERE month=?').bind(utcDay().slice(0, 7)).first()) || { a: 0, b: 0 };
}
async function guardUploads(env) {
  const [ops, b] = await Promise.all([opsNow(env), billing(env)]);
  if (!b.allowPaid && ops.a >= OPS_A_GUARD) fail(429, 'opsLimit', "This month's free upload operations are almost used up, so uploads are paused until the 1st to keep R2 free. The owner can allow paid usage in Storage.");
}

export async function saveBilling(ctx, input) {
  const user = await requireAdmin(ctx);
  const allowPaid = !!input.allowPaid;
  const maxUsd = allowPaid ? Math.round(Math.min(50, Math.max(0, +input.maxUsd || 0)) * 100) / 100 : 0;
  if (allowPaid && !maxUsd) fail(400, 'maxUsd', 'Set the most you allow per month, between $0.01 and $50.');
  const value = { allowPaid, maxUsd, by: user.display_name || user.email, at: now() };
  await db(ctx.env).prepare("INSERT INTO settings(key,value) VALUES('gallery_billing',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(value)).run();
  await audit(ctx.env, user, 'gallery', allowPaid ? 'Allowed paid storage' : 'Turned the free-only hard limit back on', null, allowPaid ? `Up to $${maxUsd} a month` : null);
  return { ok: true, billing: await billing(ctx.env) };
}

export async function budget(ctx) {
  await requireMarketing(ctx);
  maybeSweep(ctx);
  return budgetData(ctx.env);
}

async function budgetData(env) {
  const lines = await timelines(env);
  const today = utcDay(), month = today.slice(0, 7), next = nextMonth(month);
  const todayIndex = +today.slice(8, 10) - 1;
  const cur = dailyBytes(lines, month), nxt = dailyBytes(lines, next);
  const ops = await db(env).prepare('SELECT a,b FROM r2_ops WHERE month=?').bind(month).first();
  const bill = await billing(env), cap = CAP_GB_MONTH + (bill.allowPaid ? bill.maxUsd / USD_PER_GB_MONTH : 0);
  const overGbMonth = Math.max(0, gbDays(cur) / monthDays(month) - FREE_GB_MONTH);
  return {
    billing: bill, estimatedUsd: Math.round(overGbMonth * USD_PER_GB_MONTH * 100) / 100, opsGuard: { a: OPS_A_GUARD, b: OPS_B_GUARD },
    today, month, next,
    capGbMonth: cap, freeGbMonth: FREE_GB_MONTH, maxDays: MAX_DAYS,
    storedNow: lines.filter((g) => g.live).reduce((s, g) => s + g.bytes, 0),
    current: { days: monthDays(month), daily: cur, used: gbDays(cur.slice(0, todayIndex + 1)), committed: gbDays(cur), cap: cap * monthDays(month) },
    following: { days: monthDays(next), daily: nxt, committed: gbDays(nxt), cap: cap * monthDays(next) },
    renews: next + '-01',
    ops: { a: ops?.a || 0, b: ops?.b || 0, freeA: 1e6, freeB: 1e7 },
    storageOn: !!env.GALLERY
  };
}

// ---------- Galleries (staff) ----------

const linkOf = (ctx, code) => new URL(ctx.request.url).origin + '/gallery/' + code;

function galleryOut(ctx, g) {
  return {
    id: g.id, code: g.code, link: linkOf(ctx, g.code), title: g.title, client: g.client, note: g.note, status: g.deleted_at ? 'deleted' : g.status,
    days: g.days, bytes: g.bytes, plannedBytes: g.planned_bytes, files: g.files, photos: g.photos, videos: g.videos, others: g.others,
    views: g.views, downloads: g.downloads, lastViewAt: g.last_view_at, createdAt: g.created_at, storedFrom: g.stored_from,
    publishedAt: g.published_at, expiresAt: g.expires_at, deletedAt: g.deleted_at, deleteReason: g.delete_reason, cover: g.cover
  };
}

async function getGallery(env, id) {
  const g = await db(env).prepare('SELECT * FROM galleries WHERE id=?').bind(id).first();
  if (!g) fail(404, 'notFound', 'Gallery not found.');
  return g;
}

export async function list(ctx) {
  await requireMarketing(ctx);
  maybeSweep(ctx);
  const since = new Date(Date.now() - 45 * DAY).toISOString();
  const rows = (await db(ctx.env).prepare('SELECT * FROM galleries WHERE deleted_at IS NULL OR deleted_at>? ORDER BY created_at DESC LIMIT 200').bind(since).all()).results;
  return { galleries: rows.map((g) => galleryOut(ctx, g)), budget: await budgetData(ctx.env) };
}

export async function create(ctx, input) {
  const user = await requireMarketing(ctx);
  bucket(ctx.env);
  await guardUploads(ctx.env);
  const title = str(input.title, 120);
  if (!title) fail(400, 'title', 'Give the gallery a name.');
  const days = clampDays(input.days);
  const planned = int(input.plannedBytes, 0, 2e12) || 0;
  const today = utcDay();
  const result = check(await timelines(ctx.env), planned, today, utcDay(Date.now() + days * DAY), await capOf(ctx.env));
  if (!result.ok) overBudget(result);
  const id = uuid(), stamp = now();
  await db(ctx.env).prepare('INSERT INTO galleries(id,code,title,client,note,status,days,planned_bytes,created_by,created_at,stored_from,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, newCode(), title, str(input.client, 120), str(input.note, 600), 'draft', days, planned, user.id, stamp, stamp, stamp).run();
  await audit(ctx.env, user, 'gallery', 'Created gallery', title, `${days} days · ${(planned / GB).toFixed(2)} GB planned`);
  return { gallery: galleryOut(ctx, await getGallery(ctx.env, id)) };
}

export async function detail(ctx, id) {
  await requireMarketing(ctx);
  const g = await getGallery(ctx.env, id);
  const files = (await db(ctx.env).prepare('SELECT * FROM gallery_files WHERE gallery_id=? ORDER BY sort, created_at').bind(id).all()).results;
  const ups = (await db(ctx.env).prepare('SELECT u.key,u.file_id,u.variant,u.part_size,u.total,(SELECT COUNT(*) FROM gallery_parts p WHERE p.key=u.key) AS done FROM gallery_uploads u JOIN gallery_files f ON f.id=u.file_id WHERE f.gallery_id=?').bind(id).all()).results;
  return { gallery: galleryOut(ctx, g), files: files.map(fileOut), uploads: ups, budget: await budgetData(ctx.env) };
}

function fileOut(f) {
  return {
    id: f.id, name: f.name, kind: f.kind, mime: f.mime, size: f.size, status: f.status,
    w: f.w, h: f.h, duration: f.duration, fps: f.fps, codec: f.codec, pw: f.pw, ph: f.ph, pfps: f.pfps,
    o: f.o_size, p: f.p_size, t: f.t_size, playable: !!f.playable, downloads: f.downloads, sort: f.sort, featured: !!f.featured
  };
}

export async function update(ctx, id, input) {
  const user = await requireMarketing(ctx);
  const g = await getGallery(ctx.env, id);
  if (g.deleted_at) fail(410, 'deleted', 'This gallery was deleted.');
  const sets = [], vals = [];
  if ('title' in input) { const t = str(input.title, 120); if (!t) fail(400, 'title', 'Give the gallery a name.'); sets.push('title=?'); vals.push(t); }
  if ('client' in input) { sets.push('client=?'); vals.push(str(input.client, 120)); }
  if ('note' in input) { sets.push('note=?'); vals.push(str(input.note, 600)); }
  let detailText = '';
  if ('days' in input && g.status === 'draft') {
    const days = clampDays(input.days);
    const r = check(await timelines(ctx.env, id), Math.max(g.bytes, g.planned_bytes || 0), utcDay(Date.parse(g.stored_from)), utcDay(Date.now() + days * DAY), await capOf(ctx.env));
    if (!r.ok) overBudget(r);
    sets.push('days=?'); vals.push(days); detailText = days + ' days';
  }
  if ('extend' in input && g.status === 'live') {
    const add = int(input.extend, -29, 30);
    if (!add) fail(400, 'extend', 'Choose how many days to add.');
    const end = Math.max(Date.now() + 3600e3, Date.parse(g.expires_at) + add * DAY);
    const totalDays = Math.ceil((end - Date.parse(g.published_at)) / DAY);
    if (add > 0 && totalDays > MAX_DAYS + 1) fail(400, 'tooLong', `A gallery can stay online for up to ${MAX_DAYS} days.`);
    if (add > 0) {
      const r = check(await timelines(ctx.env, id), g.bytes, utcDay(Date.parse(g.stored_from)), utcDay(end), await capOf(ctx.env));
      if (!r.ok) overBudget(r);
    }
    sets.push('expires_at=?'); vals.push(new Date(end).toISOString());
    detailText = (add > 0 ? 'Extended by ' : 'Shortened by ') + Math.abs(add) + ' days';
  }
  if ('cover' in input) { sets.push('cover=?'); vals.push(str(input.cover, 60)); }
  if (!sets.length) return { gallery: galleryOut(ctx, g) };
  sets.push('updated_at=?'); vals.push(now());
  await db(ctx.env).prepare(`UPDATE galleries SET ${sets.join(',')} WHERE id=?`).bind(...vals, id).run();
  await audit(ctx.env, user, 'gallery', 'Changed gallery', g.title, detailText || null);
  return { gallery: galleryOut(ctx, await getGallery(ctx.env, id)) };
}

export async function publish(ctx, id, input) {
  const user = await requireMarketing(ctx);
  const g = await getGallery(ctx.env, id);
  if (g.deleted_at) fail(410, 'deleted', 'This gallery was deleted.');
  if (g.status === 'live') return { gallery: galleryOut(ctx, g) };
  const ready = (await db(ctx.env).prepare("SELECT COUNT(*) AS n FROM gallery_files WHERE gallery_id=? AND status='ready'").bind(id).first()).n;
  if (!ready) fail(400, 'empty', 'Upload at least one file first.');
  const days = clampDays(input.days ?? g.days);
  const expires = Date.now() + days * DAY;
  const r = check(await timelines(ctx.env, id), g.bytes, utcDay(Date.parse(g.stored_from)), utcDay(expires), await capOf(ctx.env));
  if (!r.ok) overBudget(r);
  const stamp = now();
  await db(ctx.env).prepare("UPDATE galleries SET status='live', days=?, published_at=?, expires_at=?, planned_bytes=bytes, updated_at=? WHERE id=?")
    .bind(days, stamp, new Date(expires).toISOString(), stamp, id).run();
  await audit(ctx.env, user, 'gallery', 'Published gallery', g.title, `${days} days · ${(g.bytes / GB).toFixed(2)} GB`);
  return { gallery: galleryOut(ctx, await getGallery(ctx.env, id)) };
}

export async function remove(ctx, id) {
  const user = await requireMarketing(ctx);
  const g = await getGallery(ctx.env, id);
  if (!g.deleted_at) {
    await removeGallery(ctx.env, g, 'Deleted by ' + (user.display_name || user.email));
    await audit(ctx.env, user, 'gallery', 'Deleted gallery', g.title, `${(g.bytes / GB).toFixed(2)} GB freed`);
  }
  return { ok: true };
}

// ---------- Files and uploads (staff) ----------

async function recount(env, gid) {
  const DB = db(env);
  const f = await DB.prepare("SELECT COALESCE(SUM(o_size+p_size+t_size),0) AS bytes, SUM(status='ready') AS files, SUM(status='ready' AND kind='photo') AS photos, SUM(status='ready' AND kind='video') AS videos, SUM(status='ready' AND kind='file') AS others FROM gallery_files WHERE gallery_id=?").bind(gid).first();
  const p = await DB.prepare('SELECT COALESCE(SUM(p.size),0) AS bytes FROM gallery_parts p JOIN gallery_uploads u ON u.key=p.key JOIN gallery_files f ON f.id=u.file_id WHERE f.gallery_id=?').bind(gid).first();
  const cover = await DB.prepare("SELECT id FROM gallery_files WHERE gallery_id=? AND status='ready' AND t_size>0 ORDER BY kind='photo' DESC, sort LIMIT 1").bind(gid).first();
  await DB.prepare('UPDATE galleries SET bytes=?, files=?, photos=?, videos=?, others=?, cover=COALESCE(cover,?), updated_at=? WHERE id=?')
    .bind((f.bytes || 0) + (p.bytes || 0), f.files || 0, f.photos || 0, f.videos || 0, f.others || 0, cover?.id || null, now(), gid).run();
}

async function editableFile(ctx, fid) {
  await requireMarketing(ctx);
  const f = await db(ctx.env).prepare('SELECT f.*, g.deleted_at AS g_deleted, g.title AS g_title FROM gallery_files f JOIN galleries g ON g.id=f.gallery_id WHERE f.id=?').bind(fid).first();
  if (!f) fail(404, 'notFound', 'File not found.');
  if (f.g_deleted) fail(410, 'deleted', 'This gallery was deleted.');
  return f;
}

export async function addFile(ctx, gid, input) {
  await requireMarketing(ctx);
  bucket(ctx.env);
  const g = await getGallery(ctx.env, gid);
  if (g.deleted_at) fail(410, 'deleted', 'This gallery was deleted.');
  const name = (str(input.name, 200) || 'file').replace(/[\\/\u0000-\u001f]/g, '_');
  const kind = KINDS.has(input.kind) ? input.kind : 'file';
  const size = int(input.size, 0, 5e12);
  if (size === null) fail(400, 'size', 'Missing file size.');
  const extra = int(input.expect, 0, 5e11) || 0;
  // Same file again (same name and size, not finished): reuse it so the upload resumes.
  const existing = await db(ctx.env).prepare('SELECT * FROM gallery_files WHERE gallery_id=? AND name=? AND size=?').bind(gid, name, size).first();
  if (existing) return { file: fileOut(existing), resumed: existing.status !== 'ready' };
  const end = g.status === 'live' ? Date.parse(g.expires_at) : Date.now() + g.days * DAY;
  const current = Math.max(g.bytes, g.status === 'draft' ? g.planned_bytes || 0 : 0);
  const pending = (await db(ctx.env).prepare("SELECT COALESCE(SUM(size),0) AS n FROM gallery_files WHERE gallery_id=? AND status!='ready'").bind(gid).first()).n;
  const need = g.status === 'draft' ? Math.max(current, g.bytes + pending + size + extra) : g.bytes + pending + size + extra;
  const r = check(await timelines(ctx.env, gid), need, utcDay(Date.parse(g.stored_from)), utcDay(end), await capOf(ctx.env));
  if (!r.ok) overBudget(r);
  const id = uuid();
  const sort = int(input.sort, 0, 1e6) ?? 0;
  await db(ctx.env).prepare('INSERT INTO gallery_files(id,gallery_id,name,kind,mime,size,w,h,duration,fps,codec,sort,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, gid, name, kind, str(input.mime, 100), size, int(input.w, 0, 1e5), int(input.h, 0, 1e5), real(input.duration), real(input.fps, 1000), str(input.codec, 60), sort, 'uploading', now()).run();
  return { file: fileOut(await db(ctx.env).prepare('SELECT * FROM gallery_files WHERE id=?').bind(id).first()), resumed: false };
}

export async function startUpload(ctx, fid, v, input) {
  const f = await editableFile(ctx, fid);
  if (!VARIANTS.has(v)) fail(400, 'variant');
  const size = int(input.size, 1, 5e12);
  if (!size) fail(400, 'size', 'Empty file.');
  if (v === 'o' && size !== f.size) fail(400, 'size', 'The file changed since it was added.');
  const key = objectKey(f.gallery_id, fid, v);
  await guardUploads(ctx.env);
  if (size <= SINGLE_MAX) return { mode: 'single' };
  const DB = db(ctx.env);
  const up = await DB.prepare('SELECT * FROM gallery_uploads WHERE key=?').bind(key).first();
  if (up && up.total === size) {
    const done = (await DB.prepare('SELECT n FROM gallery_parts WHERE key=? ORDER BY n').bind(key).all()).results.map((r) => r.n);
    return { mode: 'multi', partSize: up.part_size, done };
  }
  if (up) await abortUpload(ctx.env, up);
  const type = str(input.type, 100) || 'application/octet-stream';
  const mp = await bucket(ctx.env).createMultipartUpload(key, { httpMetadata: { contentType: type } });
  await countOps(ctx.env, 1);
  await DB.prepare('INSERT INTO gallery_uploads(key,file_id,variant,upload_id,part_size,total,type,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(key, fid, v, mp.uploadId, PART, size, type, now()).run();
  return { mode: 'multi', partSize: PART, done: [] };
}

function contentLength(request) {
  const n = +request.headers.get('content-length');
  if (!Number.isFinite(n) || n <= 0) fail(411, 'length', 'Missing upload size.');
  if (n > 100 * 1024 * 1024) fail(413, 'tooLarge', 'Upload part too large.');
  return n;
}

export async function putSingle(ctx, fid, v) {
  const f = await editableFile(ctx, fid);
  if (!VARIANTS.has(v)) fail(400, 'variant');
  const n = contentLength(ctx.request);
  if (v === 'o' && n !== f.size) fail(400, 'size', 'The file size does not match.');
  if (n > SINGLE_MAX + 1024) fail(413, 'tooLarge', 'Use a multipart upload for this file.');
  const type = (ctx.request.headers.get('content-type') || 'application/octet-stream').slice(0, 100);
  await bucket(ctx.env).put(objectKey(f.gallery_id, fid, v), ctx.request.body, { httpMetadata: { contentType: type } });
  await countOps(ctx.env, 1);
  await db(ctx.env).prepare(`UPDATE gallery_files SET ${v}_size=? WHERE id=?`).bind(n, fid).run();
  await recount(ctx.env, f.gallery_id);
  return { ok: true, size: n };
}

export async function putPart(ctx, fid, v, partNumber) {
  const f = await editableFile(ctx, fid);
  const key = objectKey(f.gallery_id, fid, v);
  const DB = db(ctx.env);
  const up = await DB.prepare('SELECT * FROM gallery_uploads WHERE key=?').bind(key).first();
  if (!up) fail(409, 'noUpload', 'Start the upload again.');
  const n = int(partNumber, 1, 10000);
  const parts = Math.ceil(up.total / up.part_size);
  if (!n || n > parts) fail(400, 'part', 'Bad part number.');
  const expected = n < parts ? up.part_size : up.total - up.part_size * (parts - 1);
  if (contentLength(ctx.request) !== expected) fail(400, 'size', 'Part size does not match.');
  const part = await bucket(ctx.env).resumeMultipartUpload(key, up.upload_id).uploadPart(n, ctx.request.body);
  await countOps(ctx.env, 1);
  await DB.prepare('INSERT OR REPLACE INTO gallery_parts(key,n,etag,size) VALUES(?,?,?,?)').bind(key, n, part.etag, expected).run();
  return { ok: true, n };
}

export async function completeUpload(ctx, fid, v) {
  const f = await editableFile(ctx, fid);
  const key = objectKey(f.gallery_id, fid, v);
  const DB = db(ctx.env);
  const up = await DB.prepare('SELECT * FROM gallery_uploads WHERE key=?').bind(key).first();
  if (!up) fail(409, 'noUpload', 'Start the upload again.');
  const rows = (await DB.prepare('SELECT n,etag FROM gallery_parts WHERE key=? ORDER BY n').bind(key).all()).results;
  const parts = Math.ceil(up.total / up.part_size);
  if (rows.length !== parts) fail(409, 'missingParts', `Only ${rows.length} of ${parts} parts arrived. Resume the upload.`);
  await bucket(ctx.env).resumeMultipartUpload(key, up.upload_id).complete(rows.map((r) => ({ partNumber: r.n, etag: r.etag })));
  await countOps(ctx.env, 1);
  await DB.batch([
    DB.prepare(`UPDATE gallery_files SET ${v}_size=? WHERE id=?`).bind(up.total, fid),
    DB.prepare('DELETE FROM gallery_parts WHERE key=?').bind(key),
    DB.prepare('DELETE FROM gallery_uploads WHERE key=?').bind(key)
  ]);
  await recount(ctx.env, f.gallery_id);
  return { ok: true, size: up.total };
}

export async function fileReady(ctx, fid, input) {
  const f = await editableFile(ctx, fid);
  if (!f.o_size) fail(409, 'notUploaded', 'The original file has not finished uploading.');
  await db(ctx.env).prepare("UPDATE gallery_files SET status='ready', pw=?, ph=?, pfps=?, playable=?, w=COALESCE(?,w), h=COALESCE(?,h) WHERE id=?")
    .bind(int(input.pw, 0, 1e5), int(input.ph, 0, 1e5), real(input.pfps, 1000), input.playable ? 1 : 0, int(input.w, 0, 1e5), int(input.h, 0, 1e5), fid).run();
  await recount(ctx.env, f.gallery_id);
  return { ok: true };
}

// Star a photo for the full-screen slideshow at the top of the client's gallery (up to 15).
export async function featureFile(ctx, fid, input) {
  const f = await editableFile(ctx, fid);
  const on = !!input.featured;
  if (on && !f.featured) {
    const n = (await db(ctx.env).prepare('SELECT COUNT(*) AS n FROM gallery_files WHERE gallery_id=? AND featured=1').bind(f.gallery_id).first()).n;
    if (n >= 15) fail(400, 'tooMany', 'Up to 15 photos can be in the slideshow.');
  }
  await db(ctx.env).prepare('UPDATE gallery_files SET featured=? WHERE id=?').bind(on ? 1 : 0, fid).run();
  return { ok: true, featured: on };
}

export async function removeFile(ctx, fid) {
  const f = await editableFile(ctx, fid);
  const DB = db(ctx.env);
  for (const up of (await DB.prepare('SELECT * FROM gallery_uploads WHERE file_id=?').bind(fid).all()).results) await abortUpload(ctx.env, up);
  await bucket(ctx.env).delete(['o', 'p', 't'].map((v) => objectKey(f.gallery_id, fid, v)));
  await DB.prepare('DELETE FROM gallery_files WHERE id=?').bind(fid).run();
  await DB.prepare('UPDATE galleries SET cover=NULL WHERE id=? AND cover=?').bind(f.gallery_id, fid).run();
  await recount(ctx.env, f.gallery_id);
  return { ok: true };
}

// Thumbnails and previews for the hub (any status).
export async function staffFile(ctx, fid, v) {
  const f = await editableFile(ctx, fid);
  if (!VARIANTS.has(v)) fail(404, 'notFound');
  const obj = await bucket(ctx.env).get(objectKey(f.gallery_id, fid, v));
  if (!obj) fail(404, 'notFound', 'File not found.');
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'private, max-age=3600');
  headers.set('content-length', String(obj.size));
  return new Response(obj.body, { headers });
}

async function abortUpload(env, up) {
  try { await bucket(env).resumeMultipartUpload(up.key, up.upload_id).abort(); } catch { /* already gone */ }
  const DB = db(env);
  await DB.batch([DB.prepare('DELETE FROM gallery_parts WHERE key=?').bind(up.key), DB.prepare('DELETE FROM gallery_uploads WHERE key=?').bind(up.key)]);
}

// Asks Cloudflare directly how much is stored (lists the bucket).
export async function verify(ctx) {
  await requireMarketing(ctx);
  const b = bucket(ctx.env);
  let cursor, objects = 0, bytes = 0, calls = 0;
  do {
    const page = await b.list({ cursor, limit: 1000 });
    calls++;
    for (const o of page.objects) { objects++; bytes += o.size; }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && calls < 40);
  await countOps(ctx.env, calls);
  const ours = (await budgetData(ctx.env)).storedNow;
  return { objects, bytes, tracked: ours, complete: !cursor, at: now() };
}

// ---------- Deleting expired galleries ----------

async function removeGallery(env, g, reason) {
  const DB = db(env);
  if (env.GALLERY) {
    for (const up of (await DB.prepare('SELECT u.* FROM gallery_uploads u JOIN gallery_files f ON f.id=u.file_id WHERE f.gallery_id=?').bind(g.id).all()).results) await abortUpload(env, up);
    let cursor, rounds = 0;
    do {
      const page = await env.GALLERY.list({ prefix: `g/${g.id}/`, cursor, limit: 1000 });
      if (page.objects.length) await env.GALLERY.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor && ++rounds < 30);
  }
  const stamp = now();
  await DB.batch([
    DB.prepare('DELETE FROM gallery_files WHERE gallery_id=?').bind(g.id),
    DB.prepare('UPDATE galleries SET deleted_at=?, delete_reason=?, status=?, updated_at=? WHERE id=?').bind(stamp, reason, g.status === 'live' ? 'expired' : g.status, stamp, g.id)
  ]);
}

export async function sweep(env) {
  const stamp = now();
  const due = (await db(env).prepare(
    "SELECT * FROM galleries WHERE deleted_at IS NULL AND ((status='live' AND expires_at<=?) OR (status='draft' AND created_at<=?)) LIMIT 5"
  ).bind(stamp, new Date(Date.now() - DRAFT_DAYS * DAY).toISOString()).all()).results;
  for (const g of due) {
    await removeGallery(env, g, g.status === 'live' ? 'Timer ended' : `Draft not published within ${DRAFT_DAYS} days`);
    await audit(env, null, 'gallery', g.status === 'live' ? 'Gallery expired and was deleted' : 'Unpublished draft deleted', g.title, `${(g.bytes / GB).toFixed(2)} GB freed`);
  }
  await db(env).prepare('DELETE FROM galleries WHERE deleted_at IS NOT NULL AND deleted_at<?').bind(new Date(Date.now() - 100 * DAY).toISOString()).run();
  return { deleted: due.length };
}

// Runs the clean-up at most every 5 minutes, after the response, whenever the hub or a gallery is opened.
export function maybeSweep(ctx) {
  const job = (async () => {
    const last = +(await setting(ctx.env, 'gallery_sweep') || 0);
    if (Date.now() - last < 5 * 60e3) return;
    await db(ctx.env).prepare("INSERT INTO settings(key,value) VALUES('gallery_sweep',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(Date.now())).run();
    await sweep(ctx.env);
  })().catch((e) => console.error('sweep', e));
  if (ctx.waitUntil) ctx.waitUntil(job);
}

// ---------- Public gallery (no sign-in, private link) ----------

async function publicGallery(ctx, code) {
  if (!/^[A-Za-z0-9]{10,20}$/.test(code)) fail(404, 'notFound', 'This gallery link does not exist.');
  const g = await db(ctx.env).prepare('SELECT * FROM galleries WHERE code=?').bind(code).first();
  if (!g || !g.published_at) fail(404, 'notFound', 'This gallery link does not exist.');
  if (g.deleted_at || Date.parse(g.expires_at) <= Date.now()) {
    if (!g.deleted_at) maybeSweep(ctx);
    const e = new Error('expired'); e.gallery = g; throw e;
  }
  return g;
}

const NOINDEX = { 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };

export async function publicView(ctx, code) {
  let g;
  try { g = await publicGallery(ctx, code); }
  catch (e) {
    if (e.message !== 'expired') throw e;
    return json({ error: 'expired', title: e.gallery.title, expiredAt: e.gallery.expires_at || e.gallery.deleted_at }, 410, NOINDEX);
  }
  maybeSweep(ctx);
  const files = (await db(ctx.env).prepare("SELECT * FROM gallery_files WHERE gallery_id=? AND status='ready' ORDER BY sort, created_at").bind(g.id).all()).results;
  ctx.waitUntil?.(db(ctx.env).prepare('UPDATE galleries SET views=views+1, last_view_at=? WHERE id=?').bind(now(), g.id).run());
  return json({
    title: g.title, client: g.client, note: g.note, publishedAt: g.published_at, expiresAt: g.expires_at, now: now(), bytes: g.bytes,
    files: files.map((f) => ({ id: f.id, name: f.name, kind: f.kind, size: f.o_size || f.size, w: f.w, h: f.h, duration: f.duration, fps: f.fps, codec: f.codec, pw: f.pw, ph: f.ph, pfps: f.pfps, preview: f.p_size > 0, thumb: f.t_size > 0, playable: !!f.playable, mime: f.mime, featured: !!f.featured }))
  }, 200, NOINDEX);
}

const asciiName = (s) => s.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');

export async function publicFile(ctx, code, fid, v, url) {
  let g;
  try { g = await publicGallery(ctx, code); } catch (e) { if (e.message === 'expired') fail(410, 'expired', 'This gallery has expired.'); throw e; }
  if (!VARIANTS.has(v)) fail(404, 'notFound');
  const f = await db(ctx.env).prepare("SELECT * FROM gallery_files WHERE id=? AND gallery_id=? AND status='ready'").bind(fid, g.id).first();
  if (!f || !f[v + '_size']) fail(404, 'notFound', 'File not found.');
  const req = ctx.request;
  const [ops, bill] = await Promise.all([opsNow(ctx.env), billing(ctx.env)]);
  if (!bill.allowPaid && ops.b >= OPS_B_GUARD) fail(429, 'opsLimit', 'This gallery is very busy this month. Please try again after the 1st, or contact Nostrix.');
  const obj = await bucket(ctx.env).get(objectKey(g.id, fid, v), { range: req.headers, onlyIf: req.headers });
  if (!obj) fail(404, 'notFound', 'File not found.');
  const headers = new Headers(NOINDEX);
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', v === 'o' ? 'private, max-age=3600' : 'private, max-age=86400');
  const download = url.searchParams.get('dl') === '1';
  if (download) {
    headers.set('content-disposition', `attachment; filename="${asciiName(f.name)}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  }
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers });
  let status = 200, first = 0;
  const hasRange = req.headers.has('range') && obj.range;
  if (hasRange) {
    const r = obj.range;
    let start, length;
    if ('suffix' in r && r.suffix !== undefined) { length = Math.min(r.suffix, obj.size); start = obj.size - length; }
    else { start = r.offset || 0; length = r.length ?? obj.size - start; }
    first = start;
    status = 206;
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${obj.size}`);
    headers.set('content-length', String(length));
  } else headers.set('content-length', String(obj.size));
  const tasks = [countOps(ctx.env, 0, 1)];
  if (download && first === 0) {
    const DB = db(ctx.env);
    tasks.push(DB.batch([DB.prepare('UPDATE gallery_files SET downloads=downloads+1 WHERE id=?').bind(fid), DB.prepare('UPDATE galleries SET downloads=downloads+1 WHERE id=?').bind(g.id)]));
  }
  ctx.waitUntil?.(Promise.all(tasks).catch(() => {}));
  return new Response(obj.body, { status, headers });
}
