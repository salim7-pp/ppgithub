// GH Builder — يرفع مشروعك إلى GitHub، يشغّل Actions، ينتظر البناء وينزّل الناتج
// لا يحتاج أي مكتبات خارجية: Node.js 18 أو أحدث فقط
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const T = require('./templates');

if (typeof fetch !== 'function') {
  console.error('Node.js 18+ is required. Download LTS from https://nodejs.org');
  process.exit(1);
}

const API = process.env.GH_API || 'https://api.github.com';
const KEY = crypto.randomBytes(16).toString('hex');
const IS_WIN = process.platform === 'win32';
const CONF_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'gh-builder');
const CONF_FILE = path.join(CONF_DIR, 'config.json');
const DEFAULT_EXCLUDES = 'node_modules, .git, dist, build, out, .gradle, .idea, .vscode, __pycache__, venv, .venv, .dart_tool, release';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- الإعدادات ----------
function loadConf() { try { return JSON.parse(fs.readFileSync(CONF_FILE, 'utf8')); } catch { return {}; } }
function saveConf(c) { fs.mkdirSync(CONF_DIR, { recursive: true }); fs.writeFileSync(CONF_FILE, JSON.stringify(c, null, 2)); }
let conf = loadConf();
let token = conf.token || null;

// ---------- أحداث مباشرة للواجهة (SSE) ----------
const clients = new Set();
const history = [];
function emit(ev) {
  history.push(ev);
  if (history.length > 2000) history.splice(0, history.length - 2000);
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(line);
}
const log = (msg) => { emit({ type: 'log', msg }); };

// ---------- GitHub API مع إعادة المحاولة ----------
const NET_ERR = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket|fetch failed|network|terminated|UND_ERR/i;

async function gh(method, url, body, opt = {}) {
  const full = url.startsWith('http') ? url : API + url;
  let lastErr;
  for (let attempt = 1; attempt <= (opt.tries || 5); attempt++) {
    try {
      const res = await fetch(full, {
        method,
        headers: {
          Authorization: `Bearer ${opt.token || token}`,
          Accept: opt.accept || 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'gh-builder',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'follow'
      });
      if (opt.raw && res.ok) return res;
      const text = await res.text();
      let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!res.ok) {
        const e = new Error(`GitHub ${res.status}: ${(data && data.message) || text || res.statusText}`);
        e.status = res.status; e.data = data;
        if (res.status >= 500 || res.status === 429 || res.status === 408 || (res.status === 400 && /malformed/i.test(text))) {
          if (!opt.quiet) log(`🌐 خطأ مؤقت من GitHub (${res.status})، إعادة المحاولة ${attempt}...`); lastErr = e; await sleep(1500 * attempt); continue; }
        throw e;
      }
      return { data, headers: res.headers };
    } catch (e) {
      if (e.status) throw e;
      const msg = String(e && (e.cause && e.cause.code || e.message) || e);
      if (!NET_ERR.test(msg + ' ' + (e.cause ? e.cause.message : ''))) throw e;
      lastErr = e;
      if (!opt.quiet) log(`🌐 انقطاع في الاتصال (${msg})، إعادة المحاولة ${attempt}...`);
      await sleep(2000 * attempt);
    }
  }
  throw lastErr;
}

// ---------- جمع ملفات المشروع ----------
function collectFiles(root, excludes, skipWorkflows) {
  const ex = new Set(excludes.filter(s => !s.includes('*')).map(s => s.toLowerCase()));
  const pats = excludes.filter(s => s.includes('*')).map(s => new RegExp('^' + s.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));
  const matchPat = (name) => pats.some(re => re.test(name.toLowerCase()));
  const out = [];
  let total = 0;
  const skipped = [];
  (function walk(dir, rel) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (ex.has(e.name.toLowerCase())) continue;
        if (skipWorkflows && r.toLowerCase() === '.github/workflows') continue;
        walk(p, r);
      } else if (e.isFile()) {
        if (ex.has(e.name.toLowerCase()) || matchPat(e.name)) continue;
        const size = fs.statSync(p).size;
        if (size > 95 * 1024 * 1024) { skipped.push(r); continue; }
        out.push({ rel: r, abs: p, size });
        total += size;
        if (out.length > 20000) throw new Error('عدد الملفات كبير جدًا (أكثر من 20000). أضف المجلدات غير الضرورية إلى قائمة الاستثناء.');
      }
    }
  })(root, '');
  return { files: out, total, skipped };
}

function resolveProject(p) {
  if (!p) throw new Error('حدد مجلد المشروع');
  p = p.trim().replace(/^"|"$/g, '');
  if (!fs.existsSync(p)) throw new Error('المسار غير موجود: ' + p);
  const st = fs.statSync(p);
  if (st.isFile()) {
    if (/\.html?$/i.test(p)) return { dir: path.dirname(p), htmlEntry: path.basename(p) };
    return { dir: path.dirname(p) };
  }
  return { dir: p };
}

function analyze(p, excludes) {
  const { dir, htmlEntry } = resolveProject(p);
  const { files, total, skipped } = collectFiles(dir, excludes, false);
  const d = T.detectList(files.map(f => f.rel), (rel) => {
    try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch { return null; }
  });
  if (htmlEntry) { d.type = 'html'; d.htmlEntry = htmlEntry; }
  return {
    dir, ...d,
    appName: path.basename(dir),
    fileCount: files.length, totalSize: total, skipped,
    largest: files.filter(f => f.size >= 5 * 1024 * 1024).sort((a, b) => b.size - a.size).slice(0, 8).map(f => ({ rel: f.rel, size: f.size })),
    types: T.TYPES
  };
}

// ---------- مهمة البناء ----------
let job = null;

async function mapLimit(items, limit, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx], idx); }
  }));
}

async function ensureRepo(o) {
  if (o.newRepo) {
    log(`📦 إنشاء مستودع جديد: ${o.newRepo.name}...`);
    try {
      const { data } = await gh('POST', '/user/repos', { name: o.newRepo.name, private: !!o.newRepo.private, auto_init: true, description: 'Created by GH Builder' });
      await sleep(2500);
      return data.full_name;
    } catch (e) {
      if (e.status === 422) throw new Error('يوجد مستودع بهذا الاسم مسبقًا. اختره من القائمة أو غيّر الاسم.');
      throw e;
    }
  }
  if (!o.repo) throw new Error('اختر مستودعًا');
  return o.repo;
}

async function getHead(full, branch) {
  for (let i = 0; i < 6; i++) {
    try {
      const { data } = await gh('GET', `/repos/${full}/git/ref/heads/${encodeURIComponent(branch)}`, null, { quiet: true });
      return data.object.sha;
    } catch (e) {
      if (e.status !== 404 && e.status !== 409) throw e;
      if (i === 0) {
        // مستودع فارغ: إنشاء أول ملف عبر Contents API
        try {
          await gh('PUT', `/repos/${full}/contents/README.md`, { message: 'Initial commit', content: Buffer.from(`# ${full.split('/')[1]}\n`).toString('base64') });
        } catch (e2) { if (e2.status !== 422) throw e2; }
      }
      await sleep(2000);
    }
  }
  throw new Error('تعذر قراءة الفرع ' + branch);
}

async function pushProject(o) {
  const full = await ensureRepo(o);
  job.repo = full;
  const { data: repoInfo } = await gh('GET', `/repos/${full}`);
  const branch = repoInfo.default_branch || 'main';
  job.repoUrl = repoInfo.html_url;
  log(`📁 المستودع: ${full} (الفرع ${branch})`);

  const headSha = await getHead(full, branch);
  const { data: headCommit } = await gh('GET', `/repos/${full}/git/commits/${headSha}`);

  const { dir } = resolveProject(o.path);
  const useOwn = o.type === 'own';
  const { files, total, skipped } = collectFiles(dir, o.excludes, !useOwn);
  if (skipped.length) log('⚠️ ملفات تجاوزت 95 م.ب وتم تخطيها: ' + skipped.join(', '));

  // مسارات الملفات داخل المستودع
  const prefix = T.SITE_PREFIX[o.type] || '';
  const entries = files.map(f => ({ path: prefix + f.rel, abs: f.abs, exec: /(^|\/)gradlew$|\.sh$/.test(f.rel) }));
  const extra = Object.assign({}, T.wrapperFiles(o.type, o.opts));
  if (!useOwn) extra['.github/workflows/gh-builder.yml'] = o.yaml;

  log(`⬆️ رفع ${entries.length} ملف (${(total / 1024 / 1024).toFixed(1)} م.ب)...`);
  emit({ type: 'stage', stage: 'upload' });
  // ذاكرة الملفات المرفوعة سابقًا لهذا المستودع (لإكمال الرفع بعد الانقطاع)
  const cacheFile = path.join(CONF_DIR, 'uploaded', full.replace('/', '__') + '.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
  let dirty = 0;
  const saveCache = () => { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch {} };
  const gitSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

  const tree = [];
  let doneBytes = 0, doneCount = 0, reused = 0;
  const totalBytes = files.reduce((a, f) => a + f.size, 0) || 1;
  const report = () => emit({ type: 'progress', pct: Math.floor(doneBytes / totalBytes * 100), label: `رفع ${doneCount}/${entries.length} — ${(doneBytes / 1048576).toFixed(1)} من ${(totalBytes / 1048576).toFixed(1)} م.ب` });
  const sizes = new Map(files.map(f => [f.abs, f.size]));
  const uploadOne = async (e) => {
    if (job.cancelled) throw new Error('تم الإلغاء');
    const buf = fs.readFileSync(e.abs);
    const sha = gitSha(buf);
    if (!cache[sha]) {
      if (buf.length > 2 * 1048576) log(`⬆️ رفع ملف كبير: ${e.path} (${(buf.length / 1048576).toFixed(1)} م.ب)...`);
      try {
        const { data } = await gh('POST', `/repos/${full}/git/blobs`, { content: buf.toString('base64'), encoding: 'base64' }, { tries: 6 });
        if (data.sha !== sha) log('⚠️ اختلاف في بصمة الملف: ' + e.path);
      } catch (err) {
        throw new Error(`فشل رفع ${e.path}: ${err.message}`);
      }
      cache[sha] = 1;
      if (++dirty % 5 === 0) saveCache();
    } else reused++;
    tree.push({ path: e.path, mode: e.exec ? '100755' : '100644', type: 'blob', sha });
    doneBytes += sizes.get(e.abs) || 0; doneCount++;
    report();
  };
  const small = entries.filter(e => (sizes.get(e.abs) || 0) <= 2 * 1048576);
  const big = entries.filter(e => (sizes.get(e.abs) || 0) > 2 * 1048576).sort((a, b) => sizes.get(a.abs) - sizes.get(b.abs));
  try {
    await mapLimit(small, 4, uploadOne);
    for (const e of big) await uploadOne(e);
  } finally { saveCache(); }
  if (reused) log(`♻️ ${reused} ملف كان مرفوعًا سابقًا (تم تخطيه)`);
  for (const [p, content] of Object.entries(extra)) {
    if (content && content.copyOf) {
      const src = tree.find(t => t.path === content.copyOf);
      if (src) tree.push({ path: p, mode: '100644', type: 'blob', sha: src.sha });
      continue;
    }
    const b64 = content && content.b64 ? content.b64 : Buffer.from(content).toString('base64');
    const { data } = await gh('POST', `/repos/${full}/git/blobs`, { content: b64, encoding: 'base64' });
    tree.push({ path: p, mode: '100644', type: 'blob', sha: data.sha });
  }

  const treeBody = { tree };
  if (!o.replace) treeBody.base_tree = headCommit.tree.sha;
  let newTree;
  try { ({ data: newTree } = await gh('POST', `/repos/${full}/git/trees`, treeBody)); }
  catch (e) {
    if (e.status === 422) { try { fs.rmSync(cacheFile, { force: true }); } catch {} throw new Error('بعض الملفات المرفوعة سابقًا لم تعد موجودة على GitHub. اضغط "رفع وبناء وتنزيل" مرة أخرى.'); }
    throw e;
  }
  const { data: commit } = await gh('POST', `/repos/${full}/git/commits`, {
    message: o.message || `GH Builder: رفع المشروع ${new Date().toLocaleString()}`,
    tree: newTree.sha, parents: [headSha]
  });
  try {
    await gh('PATCH', `/repos/${full}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false });
  } catch (e) {
    if (e.status === 404 || e.status === 403) throw new Error('رفض GitHub التحديث. تأكد أن التوكن يملك صلاحيتي repo و workflow.');
    throw e;
  }
  log(`✅ تم الرفع (commit ${commit.sha.slice(0, 7)})`);
  return { full, sha: commit.sha, branch };
}

const ST = { queued: 'في الانتظار', in_progress: 'جارٍ', completed: 'انتهى', waiting: 'في الانتظار', pending: 'في الانتظار', requested: 'في الانتظار' };

// المستودعات الجديدة المنشأة عبر الـ API قد لا تشغّل Actions عند أول رفع،
// لذلك نفعّل Actions ونشغّل الـ workflow يدويًا (workflow_dispatch) إن لم يبدأ وحده
async function kickWorkflows(full, branch, own) {
  try { await gh('PUT', `/repos/${full}/actions/permissions`, { enabled: true, allowed_actions: 'all' }, { quiet: true, tries: 2 }); } catch {}
  let names = own ? [] : ['gh-builder.yml'];
  if (own) {
    try {
      const { data } = await gh('GET', `/repos/${full}/actions/workflows?per_page=100`, null, { quiet: true });
      names = (data.workflows || []).map(w => w.path.split('/').pop());
    } catch {}
  }
  let ok = false;
  for (const n of names) {
    try { await gh('POST', `/repos/${full}/actions/workflows/${encodeURIComponent(n)}/dispatches`, { ref: branch }, { quiet: true, tries: 2 }); ok = true; }
    catch (e) { if (e.status && e.status !== 404 && e.status !== 422) log('   ⚠️ ' + e.message); }
  }
  return ok;
}

async function waitRuns(full, sha, branch, own) {
  emit({ type: 'stage', stage: 'queue' });
  log('⏳ انتظار بدء GitHub Actions...');
  let runs = [];
  for (let i = 0; i < 60 && !runs.length; i++) {
    if (job.cancelled) throw new Error('تم الإلغاء');
    await sleep(3000);
    const { data } = await gh('GET', `/repos/${full}/actions/runs?head_sha=${sha}&per_page=20`, null, { quiet: true });
    runs = data.workflow_runs || [];
    if (!runs.length && (i === 6 || i === 20 || i === 35)) {
      log(i === 6 ? '🔁 البناء لم يبدأ تلقائيًا (يحدث في المستودعات الجديدة)، تشغيله يدويًا...' : '🔁 إعادة محاولة تشغيل البناء...');
      await kickWorkflows(full, branch, own);
    }
  }
  if (!runs.length) throw new Error('لم يبدأ البناء خلال 3 دقائق. افتح المستودع على GitHub ← تبويب Actions، وتأكد أنها مفعّلة، ثم أعد المحاولة.');
  await sleep(4000);
  runs = (await gh('GET', `/repos/${full}/actions/runs?head_sha=${sha}&per_page=20`)).data.workflow_runs;
  job.runs = runs.map(r => r.id);
  log(`▶️ بدأ البناء: ${runs.map(r => r.name).join('، ')}`);
  emit({ type: 'run', urls: runs.map(r => r.html_url) });

  const start = Date.now();
  let lastStage = '';
  while (true) {
    if (job.cancelled) throw new Error('تم الإلغاء');
    const states = [];
    const jobsAll = [];
    for (const id of job.runs) {
      const { data: run } = await gh('GET', `/repos/${full}/actions/runs/${id}`, null, { quiet: true });
      states.push(run);
      const { data: j } = await gh('GET', `/repos/${full}/actions/runs/${id}/jobs?per_page=50`, null, { quiet: true });
      for (const x of j.jobs) jobsAll.push({
        id: x.id, run: run.name, name: x.name, status: x.status, conclusion: x.conclusion,
        steps: (x.steps || []).map(s => ({ name: s.name, status: s.status, conclusion: s.conclusion }))
      });
    }
    const stage = states.some(r => r.status === 'in_progress') ? 'build' : states.every(r => r.status === 'completed') ? 'done' : 'queue';
    if (stage !== lastStage && stage !== 'done') { emit({ type: 'stage', stage }); lastStage = stage; }
    emit({ type: 'jobs', jobs: jobsAll, elapsed: Math.round((Date.now() - start) / 1000) });
    if (states.every(r => r.status === 'completed')) return { runs: states, jobs: jobsAll };
    if (Date.now() - start > 6 * 3600 * 1000) throw new Error('تجاوز البناء 6 ساعات');
    await sleep(6000);
  }
}

async function failedLogs(full, jobs) {
  let out = '';
  for (const j of jobs.filter(x => x.conclusion === 'failure')) {
    try {
      const res = await gh('GET', `/repos/${full}/actions/jobs/${j.id}/logs`, null, { raw: true, quiet: true });
      const text = (await res.text()).split(/\r?\n/).map(l => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''));
      const errIdx = text.findIndex(l => /##\[error\]/.test(l));
      const from = errIdx > 0 ? Math.max(0, errIdx - 60) : Math.max(0, text.length - 100);
      out += `===== ${j.name} =====\n` + text.slice(from, from + 120).join('\n') + '\n\n';
    } catch (e) { out += `(تعذر جلب سجل ${j.name}: ${e.message})\n`; }
  }
  return out;
}

function extractZip(zip, dest) {
  return new Promise((resolve) => {
    fs.mkdirSync(dest, { recursive: true });
    execFile('tar', ['-xf', zip, '-C', dest], (err) => {
      if (!err) return resolve(true);
      if (!IS_WIN) return resolve(false);
      execFile('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`],
        (err2) => resolve(!err2));
    });
  });
}

async function downloadArtifacts(full, runs, outRoot, showStage = true) {
  const n = new Date(), p2 = (x) => String(x).padStart(2, '0');
  const stamp = `${n.getFullYear()}${p2(n.getMonth() + 1)}${p2(n.getDate())}-${p2(n.getHours())}${p2(n.getMinutes())}`;
  const dest = path.join(outRoot, `${full.split('/')[1]}-${stamp}`);
  const saved = [];
  let any = false;
  for (const run of runs) {
    const { data } = await gh('GET', `/repos/${full}/actions/runs/${run.id}/artifacts?per_page=50`);
    for (const a of data.artifacts) {
      any = true;
      if (a.expired) continue;
      if (showStage) emit({ type: 'stage', stage: 'download' });
      fs.mkdirSync(dest, { recursive: true });
      const zip = path.join(dest, a.name.replace(/[\\/:*?"<>|]/g, '_') + '.zip');
      for (let attempt = 1; attempt <= 5; attempt++) {
        try {
          log(`⬇️ تنزيل ${a.name} (${(a.size_in_bytes / 1024 / 1024).toFixed(1)} م.ب)...`);
          const res = await gh('GET', `/repos/${full}/actions/artifacts/${a.id}/zip`, null, { raw: true });
          const totalLen = parseInt(res.headers.get('content-length')) || a.size_in_bytes;
          let got = 0, lastPct = -1;
          const body = Readable.fromWeb(res.body);
          body.on('data', (c) => {
            got += c.length;
            const pct = totalLen ? Math.floor(got / totalLen * 100) : 0;
            if (pct !== lastPct && pct % 2 === 0) { lastPct = pct; emit({ type: 'progress', pct, label: `تنزيل ${a.name}` }); }
          });
          await pipeline(body, fs.createWriteStream(zip));
          break;
        } catch (e) {
          if (attempt === 5) throw e;
          log(`🌐 فشل التنزيل (${e.message})، إعادة المحاولة ${attempt}...`);
          await sleep(3000 * attempt);
        }
      }
      const target = path.join(dest, a.name.replace(/[\\/:*?"<>|]/g, '_'));
      if (await extractZip(zip, target)) {
        fs.rmSync(zip, { force: true });
        saved.push(target);
        log(`📂 تم فك الضغط: ${target}`);
      } else {
        saved.push(zip);
        log(`📦 تم الحفظ: ${zip}`);
      }
    }
  }
  if (!any) log('⚠️ لم ينتج البناء أي ملفات (artifacts).');
  return { dest: saved.length ? dest : null, saved };
}

function listFiles(p) {
  const out = [];
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    if (fs.statSync(d).isFile()) { out.push(d); return; }
    for (const e of fs.readdirSync(d)) walk(path.join(d, e));
  })(p);
  return out;
}

async function runJob(o) {
  try {
    const { full, sha, branch } = await pushProject(o);
    const { runs, jobs } = await waitRuns(full, sha, branch, o.type === 'own');
    const ok = runs.every(r => r.conclusion === 'success');
    let logs = '';
    if (!ok) {
      emit({ type: 'stage', stage: 'failed' });
      log('❌ فشل البناء. جلب سجل الخطأ...');
      logs = await failedLogs(full, jobs);
    } else log('🎉 نجح البناء!');
    const outRoot = o.outputDir || path.join(os.homedir(), 'Downloads', 'GH-Builder');
    const { dest, saved } = await downloadArtifacts(full, runs, outRoot, ok);
    const files = saved.flatMap(listFiles).filter(f => /\.(exe|apk|aab|msi|zip|appimage|dmg)$/i.test(f));
    emit({ type: 'stage', stage: ok ? 'done' : 'failed' });
    emit({ type: 'finish', ok, dest, files, logs, runUrls: runs.map(r => r.html_url), repoUrl: job.repoUrl });
    if (ok && dest && IS_WIN && o.openFolder !== false) spawn('explorer', [dest], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) {
    log('❌ ' + e.message);
    emit({ type: 'stage', stage: 'failed' });
    emit({ type: 'finish', ok: false, error: e.message, repoUrl: job && job.repoUrl });
  } finally {
    job.running = false;
  }
}

// ---------- اختيار مجلد/ملف عبر نافذة ويندوز ----------
function browse(kind) {
  return new Promise((resolve, reject) => {
    if (!IS_WIN) return reject(new Error('نافذة الاختيار متاحة على ويندوز فقط. الصق المسار يدويًا.'));
    const ps = kind === 'file'
      ? `$d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='HTML|*.html;*.htm|All|*.*'; $sel={$d.FileName}`
      : `$d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='اختر مجلد المشروع'; $d.ShowNewFolderButton=$true; $sel={$d.SelectedPath}`;
    const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ${ps}; $o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if($d.ShowDialog($o) -eq 'OK'){ & $sel }`;
    execFile('powershell', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8' }, (err, stdout) => {
      if (err) return reject(err);
      resolve(stdout.trim() || null);
    });
  });
}

// ---------- الخادم ----------
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 5e6) throw new Error('too large'); }
  return s ? JSON.parse(s) : {};
}

const routes = {
  'GET /api/state': async () => ({
    loggedIn: !!token, user: conf.user || null, remember: !!conf.token,
    outputDir: conf.outputDir || path.join(os.homedir(), 'Downloads', 'GH-Builder'),
    excludes: conf.excludes || DEFAULT_EXCLUDES, lastPath: conf.lastPath || '',
    lastRepo: conf.lastRepo || '', running: !!(job && job.running), isWin: IS_WIN
  }),
  'POST /api/login': async (b) => {
    const t = String(b.token || '').trim();
    if (!t) throw new Error('أدخل التوكن');
    const { data, headers } = await gh('GET', '/user', null, { token: t, tries: 3 });
    const scopes = (headers.get('x-oauth-scopes') || '').split(',').map(s => s.trim()).filter(Boolean);
    const warn = [];
    if (headers.get('x-oauth-scopes') !== null) {
      if (!scopes.includes('repo') && !scopes.includes('public_repo')) warn.push('repo');
      if (!scopes.includes('workflow')) warn.push('workflow');
    }
    token = t;
    conf.user = { login: data.login, avatar: data.avatar_url, name: data.name };
    if (b.remember) conf.token = t; else delete conf.token;
    saveConf(conf);
    return { user: conf.user, missingScopes: warn };
  },
  'POST /api/logout': async () => { token = null; delete conf.token; delete conf.user; saveConf(conf); return {}; },
  'GET /api/repos': async () => {
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const { data } = await gh('GET', `/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator&page=${page}`);
      all.push(...data.map(r => ({ full: r.full_name, private: r.private, updated: r.pushed_at })));
      if (data.length < 100) break;
    }
    return { repos: all };
  },
  'POST /api/browse': async (b) => ({ path: await browse(b.kind) }),
  'POST /api/analyze': async (b) => {
    const ex = String(b.excludes || DEFAULT_EXCLUDES).split(',').map(s => s.trim()).filter(Boolean);
    const a = analyze(b.path, ex);
    conf.lastPath = b.path; saveConf(conf);
    return a;
  },
  'POST /api/workflow': async (b) => ({ yaml: T.workflow(b.type, b.opts || {}) }),
  'POST /api/start': async (b) => {
    if (!token) throw new Error('سجّل الدخول أولًا');
    if (job && job.running) throw new Error('هناك عملية قيد التنفيذ');
    const excludes = String(b.excludes || DEFAULT_EXCLUDES).split(',').map(s => s.trim()).filter(Boolean);
    conf.outputDir = b.outputDir; conf.excludes = b.excludes; conf.lastRepo = b.repo || ''; saveConf(conf);
    history.length = 0;
    job = { running: true, cancelled: false };
    runJob({ ...b, excludes, opts: b.opts || {} });
    return { started: true };
  },
  'POST /api/cancel': async () => {
    if (!job || !job.running) return {};
    job.cancelled = true;
    for (const id of job.runs || []) { try { await gh('POST', `/repos/${job.repo}/actions/runs/${id}/cancel`); } catch {} }
    log('⏹️ تم طلب الإلغاء');
    return {};
  },
  'POST /api/open': async (b) => {
    if (b.path && fs.existsSync(b.path)) {
      if (IS_WIN) spawn('explorer', [b.path], { detached: true, stdio: 'ignore' }).unref();
    } else if (/^https:\/\/github\.com\//.test(b.url || '')) {
      if (IS_WIN) spawn('cmd', ['/c', 'start', '', b.url], { detached: true, stdio: 'ignore' }).unref();
    }
    return {};
  }
};

function start(port, tries = 0) {
  const server = http.createServer(async (req, res) => {
    const host = req.headers.host || '';
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) { res.writeHead(403); return res.end(); }
    const url = new URL(req.url, `http://${host}`);

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = fs.readFileSync(path.join(__dirname, 'ui', 'index.html'), 'utf8').replace('__KEY__', KEY);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    if (url.pathname === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(__dirname, 'ui', 'app.js')));
    }
    if (url.pathname === '/events') {
      if (url.searchParams.get('k') !== KEY) { res.writeHead(403); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      for (const ev of history) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) { res.writeHead(404); return res.end(); }
    if (req.headers['x-key'] !== KEY) return send(res, 403, { error: 'forbidden' });
    try {
      const body = req.method === 'POST' ? await readBody(req) : {};
      send(res, 200, await route(body));
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && tries < 20) start(port + 1, tries + 1);
    else { console.error(e); process.exit(1); }
  });
  server.listen(port, '127.0.0.1', () => {
    const u = `http://127.0.0.1:${port}/`;
    console.log('\n  GH Builder is running: ' + u + '\n  Keep this window open. Close it to stop.\n');
    if (process.env.NO_OPEN) return;
    if (IS_WIN) spawn('cmd', ['/c', 'start', '', u], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [u], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [u], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  });
}

start(parseInt(process.env.PORT) || 47321);
