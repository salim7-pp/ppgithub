// GH Builder — نسخة الهاتف
// يرفع مشروعك (ZIP) إلى GitHub، يشغّل Actions، ثم يعطيك رابط تنزيل التطبيق الناتج
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const mb = (n) => (n / 1048576).toFixed(1) + ' م.ب';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const store = {
  get(k, d = null) { try { const v = localStorage.getItem('ghb_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ghb_' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('ghb_' + k); } catch {} }
};

const API = store.get('api') || 'https://api.github.com';
const EXCLUDE_DIRS = new Set(['node_modules', '.git', '__macosx', 'dist', 'build', 'out', '.gradle', '.idea', '.vscode', '__pycache__', 'venv', '.venv', '.dart_tool']);
let token = store.get('token');
let project = null;   // { files: [{path, size, read()}], detect, name }
let cancelled = false;
let running = false;

// ---------------- GitHub API ----------------
function log(msg) { const l = $('log'); l.textContent += msg + '\n'; l.scrollTop = 1e9; }

async function gh(method, url, body, opt = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= (opt.tries || 5); attempt++) {
    let res;
    try {
      res = await fetch(url.startsWith('http') ? url : API + url, {
        method,
        headers: Object.assign({
          Authorization: 'Bearer ' + (opt.token || token),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store'
      });
    } catch (e) {
      lastErr = new Error('انقطاع في الاتصال');
      if (!opt.quiet) log(`🌐 انقطاع في الاتصال، إعادة المحاولة ${attempt}...`);
      await sleep(2000 * attempt);
      continue;
    }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (res.ok) return { data, headers: res.headers };
    let m = (data && data.message) || res.statusText;
    if (/not accessible by personal access token/i.test(m)) m += ' — ' + 'التوكن من نوع fine-grained ولا يملك صلاحية لهذا المستودع أو لإنشاء مستودعات. أنشئ توكن classic مع repo و workflow، ثم سجّل الخروج وادخل به.';
    const e = new Error(`GitHub ${res.status}: ${m}`);
    e.status = res.status;
    if (res.status >= 500 || res.status === 429 || res.status === 408 || (res.status === 400 && /malformed/i.test(text))) {
      lastErr = e;
      if (!opt.quiet) log(`🌐 خطأ مؤقت (${res.status})، إعادة المحاولة ${attempt}...`);
      await sleep(2000 * attempt);
      continue;
    }
    throw e;
  }
  throw lastErr;
}

// ---------------- الدخول ----------------
function showUser(u) {
  $('userBox').classList.toggle('hidden', !u);
  $('loginSec').classList.toggle('hidden', !!u);
  $('app').classList.toggle('hidden', !u);
  if (u) { $('avatar').src = u.avatar || ''; $('login').textContent = u.login; loadRepos(); }
}

$('loginBtn').onclick = async () => {
  const t = $('token').value.trim();
  const msg = $('loginMsg'); msg.replaceChildren();
  if (!t) return;
  $('loginBtn').disabled = true;
  try {
    const { data, headers } = await gh('GET', '/user', null, { token: t, tries: 3 });
    const scopes = headers.get('x-oauth-scopes');
    if (t.startsWith('github_pat_') || scopes === null) {
      msg.append(el('div', { className: 'warnbox', textContent: 'تنبيه: هذا توكن fine-grained وقد لا يستطيع إنشاء مستودعات أو تشغيل البناء. الأفضل توكن classic مع repo و workflow.' }));
    } else if (!/\bworkflow\b/.test(scopes)) {
      msg.append(el('div', { className: 'warnbox', textContent: 'تنبيه: التوكن بدون صلاحية workflow — سيفشل الرفع. أنشئ توكن جديد وفعّل repo و workflow.' }));
    }
    token = t; store.set('token', t);
    const u = { login: data.login, avatar: data.avatar_url };
    store.set('user', u); $('token').value = '';
    showUser(u);
  } catch (e) {
    msg.append(el('div', { className: 'warnbox', textContent: 'فشل الدخول: ' + e.message }));
  }
  $('loginBtn').disabled = false;
};
$('logout').onclick = () => { if (!confirm('تسجيل الخروج وحذف التوكن من هذا الهاتف؟')) return; store.del('token'); store.del('user'); token = null; showUser(null); };

async function loadRepos() {
  const sel = $('repo');
  sel.replaceChildren(el('option', { value: '', textContent: 'جارٍ التحميل…' }));
  try {
    const all = [];
    for (let page = 1; page <= 3; page++) {
      const { data } = await gh('GET', `/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator&page=${page}`);
      all.push(...data);
      if (data.length < 100) break;
    }
    sel.replaceChildren(el('option', { value: '', textContent: `— اختر (${all.length}) —` }),
      ...all.map(r => el('option', { value: r.full_name, textContent: r.full_name + (r.private ? ' 🔒' : '') })));
    const last = store.get('lastRepo'); if (last) sel.value = last;
  } catch (e) { sel.replaceChildren(el('option', { value: '', textContent: 'خطأ: ' + e.message })); }
}
$('reloadRepos').onclick = loadRepos;
document.querySelectorAll('input[name=repoMode]').forEach(r => r.onchange = () => {
  const isNew = document.querySelector('input[name=repoMode]:checked').value === 'new';
  $('repoNew').classList.toggle('hidden', !isNew);
  $('repoExisting').classList.toggle('hidden', isNew);
});

// ---------------- قراءة المشروع ----------------
function excluded(path) {
  const parts = path.split('/');
  if (parts.some(p => EXCLUDE_DIRS.has(p.toLowerCase()))) return true;
  const name = parts[parts.length - 1];
  return name === '.DS_Store' || name === 'Thumbs.db';
}

async function loadProject(fileList) {
  const box = $('analysis');
  box.classList.remove('hidden'); box.textContent = 'جارٍ القراءة…';
  const list = [...fileList];
  let files = [];
  let name = 'my-app';
  try {
    const zipFile = list.find(f => /\.zip$/i.test(f.name));
    if (zipFile) {
      name = zipFile.name.replace(/\.zip$/i, '');
      const zip = await JSZip.loadAsync(zipFile);
      const entries = Object.values(zip.files).filter(e => !e.dir);
      let paths = entries.map(e => e.name.replace(/\\/g, '/'));
      // إزالة المجلد العلوي إن كان كل شيء بداخله
      const firsts = new Set(paths.map(p => p.split('/')[0]));
      let strip = '';
      if (firsts.size === 1 && paths.every(p => p.includes('/'))) { strip = [...firsts][0] + '/'; name = [...firsts][0]; }
      entries.forEach((e, i) => {
        const p = paths[i].slice(strip.length);
        if (!p || excluded(p)) return;
        files.push({ path: p, size: (e._data && e._data.uncompressedSize) || 0, read: () => e.async('uint8array') });
      });
    } else {
      for (const f of list) files.push({ path: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
      const h = list.find(f => /\.html?$/i.test(f.name));
      if (h) name = h.name.replace(/\.html?$/i, '');
    }
    if (!files.length) throw new Error('الملف فارغ');
    const texts = {};
    const pj = files.find(f => f.path === 'package.json');
    if (pj) texts['package.json'] = new TextDecoder().decode(await pj.read());
    const d = GHB.detectList(files.map(f => f.path), (p) => texts[p] || null);
    if (d.type === 'html') d.type = 'html-apk';  // على الهاتف: الافتراضي تطبيق أندرويد
    project = { files, detect: d, name };
    $('fileLabel').textContent = list.map(f => f.name).join('، ');
    const total = files.reduce((a, f) => a + f.size, 0);
    box.replaceChildren(
      el('div', {}, 'النوع: ', el('span', { className: 'badge', textContent: GHB.TYPES[d.type] })),
      el('div', { className: 'muted', textContent: `${files.length} ملف — ${mb(total)}` })
    );
    const big = files.filter(f => f.size > 95 * 1048576);
    if (big.length) box.append(el('div', { className: 'warnbox', textContent: 'ملفات أكبر من 95 م.ب لن تُرفع: ' + big.map(f => f.path).join(', ') }));
    else if (total > 80 * 1048576) box.append(el('div', { className: 'warnbox', textContent: 'المشروع كبير؛ قد يستغرق الرفع وقتًا طويلًا عبر الهاتف.' }));
    fillForm();
  } catch (e) {
    project = null;
    box.replaceChildren(el('div', { className: 'warnbox', textContent: 'تعذر قراءة الملف: ' + e.message }));
  }
}
$('file').onchange = (e) => { if (e.target.files.length) loadProject(e.target.files); };

function fillSelect(sel, items, value) {
  sel.replaceChildren(...items.map(i => el('option', { value: i, textContent: i })));
  if (value) sel.value = value;
}

function fillForm() {
  const d = project.detect;
  $('projOpts').classList.remove('hidden');
  const types = Object.entries(GHB.TYPES).filter(([k]) => k !== 'own' || d.hasOwn);
  $('type').replaceChildren(...types.map(([k, v]) => el('option', { value: k, textContent: v })));
  $('type').value = d.type;
  $('appName').value = project.name;
  fillSelect($('htmlEntry'), d.htmlFiles.length ? d.htmlFiles : ['index.html'], d.htmlEntry);
  fillSelect($('pyEntry'), d.pyFiles.length ? d.pyFiles : ['main.py'], d.pyEntry);
  if (!$('newRepo').value) $('newRepo').value = GHB.asciiSlug(project.name, 'my-app');
  onType();
}

function opts() {
  const d = project ? project.detect : {};
  return {
    appName: $('appName').value || (project && project.name), version: $('version').value,
    htmlEntry: $('htmlEntry').value, icon: d.icon, pyEntry: $('pyEntry').value,
    noConsole: $('noConsole').checked, flutterTarget: $('flutterTarget').value,
    hasGradlew: d.hasGradlew, isForge: d.isForge, release: true
  };
}
function regen() { $('yaml').value = GHB.workflow($('type').value, opts()); }
function onType() {
  const t = $('type').value;
  const map = { html: 'optHtml', 'html-apk': 'optHtml', python: 'optPython', flutter: 'optFlutter' };
  ['optHtml', 'optPython', 'optFlutter'].forEach(id => $(id).classList.toggle('hidden', map[t] !== id));
  $('yaml').disabled = t === 'own';
  regen();
}
$('type').onchange = onType;
['appName', 'pyEntry', 'noConsole', 'flutterTarget'].forEach(id => $(id).addEventListener('change', regen));

// ---------------- أدوات ----------------
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function gitSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  const h = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function mapLimit(items, limit, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx]); }
  }));
}

const ORDER = ['upload', 'queue', 'build', 'files', 'done'];
function setStage(s) {
  const divs = [...document.querySelectorAll('#stages div')];
  if (s === 'failed') { const on = divs.find(d => d.className === 'on'); if (on) on.className = 'bad'; return; }
  const idx = ORDER.indexOf(s);
  divs.forEach((d, i) => d.className = i < idx ? 'ok' : i === idx ? (s === 'done' ? 'ok' : 'on') : '');
  if (s !== 'upload') $('progWrap').classList.add('hidden');
}
function progress(pct, label) {
  $('progWrap').classList.remove('hidden');
  $('progLabel').textContent = label + ' — ' + pct + '%';
  $('progBar').style.width = pct + '%';
}
function setRunning(on) {
  running = on;
  $('go').disabled = on;
  $('go').textContent = on ? '⏳ جارٍ العمل…' : '🚀 رفع وبناء';
  $('cancel').classList.toggle('hidden', !on);
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}

// ---------------- الرفع ----------------
async function getHead(full, branch) {
  for (let i = 0; i < 6; i++) {
    try {
      const { data } = await gh('GET', `/repos/${full}/git/ref/heads/${encodeURIComponent(branch)}`, null, { quiet: true });
      return data.object.sha;
    } catch (e) {
      if (e.status !== 404 && e.status !== 409) throw e;
      if (i === 0) {
        try { await gh('PUT', `/repos/${full}/contents/README.md`, { message: 'Initial commit', content: btoa('# ' + full.split('/')[1] + '\n') }); }
        catch (e2) { if (e2.status !== 422) throw e2; }
      }
      await sleep(2000);
    }
  }
  throw new Error('تعذر قراءة الفرع ' + branch);
}

async function push(cfg) {
  let full = cfg.repo;
  if (cfg.newRepo) {
    log(`📦 إنشاء مستودع ${cfg.newRepo.name}...`);
    try {
      const { data } = await gh('POST', '/user/repos', { name: cfg.newRepo.name, private: cfg.newRepo.private, auto_init: true, description: 'Created by GH Builder' });
      full = data.full_name; log('⏳ انتظار تجهيز المستودع...'); await sleep(8000);
    } catch (e) {
      if (e.status === 422) throw new Error('يوجد مستودع بهذا الاسم. اختره من "موجود" أو غيّر الاسم.');
      throw e;
    }
  }
  const { data: info } = await gh('GET', `/repos/${full}`);
  const branch = info.default_branch || 'main';
  log(`📁 ${full} (${branch})`);
  const headSha = await getHead(full, branch);
  const { data: headCommit } = await gh('GET', `/repos/${full}/git/commits/${headSha}`);

  const type = cfg.type;
  const prefix = GHB.SITE_PREFIX[type] || '';
  const files = project.files.filter(f => f.size <= 95 * 1048576)
    .filter(f => type === 'own' || !/^\.github\/workflows\//i.test(f.path));
  const cacheKey = 'up_' + full;
  const cache = new Set(store.get(cacheKey, []));
  const tree = [];
  const total = files.reduce((a, f) => a + f.size, 0) || 1;
  let doneBytes = 0, doneCount = 0, reused = 0, sinceSave = 0;
  setStage('upload');
  log(`⬆️ رفع ${files.length} ملف (${mb(total)})...`);
  const one = async (f) => {
    if (cancelled) throw new Error('تم الإيقاف');
    const bytes = await f.read();
    const sha = await gitSha(bytes);
    if (!cache.has(sha)) {
      if (bytes.length > 2 * 1048576) log(`⬆️ ${f.path} (${mb(bytes.length)})...`);
      try { await gh('POST', `/repos/${full}/git/blobs`, { content: b64(bytes), encoding: 'base64' }, { tries: 6 }); }
      catch (e) { throw new Error(`فشل رفع ${f.path}: ${e.message}`); }
      cache.add(sha);
      if (++sinceSave >= 5) { store.set(cacheKey, [...cache]); sinceSave = 0; }
    } else reused++;
    tree.push({ path: prefix + f.path, mode: /(^|\/)gradlew$|\.sh$/.test(f.path) ? '100755' : '100644', type: 'blob', sha });
    doneBytes += f.size; doneCount++;
    progress(Math.floor(doneBytes / total * 100), `رفع ${doneCount}/${files.length}`);
  };
  try {
    await mapLimit(files.filter(f => f.size <= 2 * 1048576), 3, one);
    for (const f of files.filter(f => f.size > 2 * 1048576).sort((a, b) => a.size - b.size)) await one(f);
  } finally { store.set(cacheKey, [...cache]); }
  if (reused) log(`♻️ ${reused} ملف كان مرفوعًا سابقًا`);

  const extra = Object.assign({}, GHB.wrapperFiles(type, cfg.opts));
  if (type !== 'own') extra['.github/workflows/gh-builder.yml'] = cfg.yaml;
  for (const [p, c] of Object.entries(extra)) {
    if (c && c.copyOf) { const s = tree.find(t => t.path === c.copyOf); if (s) tree.push({ path: p, mode: '100644', type: 'blob', sha: s.sha }); continue; }
    const content = c && c.b64 ? c.b64 : b64(new TextEncoder().encode(c));
    const { data } = await gh('POST', `/repos/${full}/git/blobs`, { content, encoding: 'base64' });
    tree.push({ path: p, mode: '100644', type: 'blob', sha: data.sha });
  }
  const body = { tree };
  if (!cfg.replace) body.base_tree = headCommit.tree.sha;
  let newTree;
  try { ({ data: newTree } = await gh('POST', `/repos/${full}/git/trees`, body)); }
  catch (e) {
    if (e.status === 422) { store.del(cacheKey); throw new Error('بعض الملفات المرفوعة سابقًا لم تعد موجودة. اضغط "رفع وبناء" مرة أخرى.'); }
    throw e;
  }
  const { data: commit } = await gh('POST', `/repos/${full}/git/commits`, { message: 'GH Builder (mobile): ' + new Date().toLocaleString(), tree: newTree.sha, parents: [headSha] });
  try { await gh('PATCH', `/repos/${full}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false }); }
  catch (e) { if (e.status === 403 || e.status === 404) throw new Error('رفض GitHub التحديث. تأكد أن التوكن فيه صلاحيتا repo و workflow.'); throw e; }
  log(`✅ تم الرفع (${commit.sha.slice(0, 7)})`);
  return { full, sha: commit.sha, branch };
}

// ---------------- المتابعة ----------------
// المستودعات الجديدة المنشأة عبر الـ API قد لا تشغّل Actions عند أول رفع،
// لذلك نفعّل Actions ونشغّل الـ workflow يدويًا (workflow_dispatch) إن لم يبدأ وحده
async function kickWorkflows(job, round) {
  const { full, branch, own } = job;
  if (round === 1) {
    try {
      const { data } = await gh('GET', `/repos/${full}/actions/permissions`, null, { quiet: true, tries: 2 });
      log('   ℹ️ Actions في المستودع: ' + (data.enabled ? 'مفعّلة' : 'معطّلة'));
    } catch (e) { log('   ⚠️ قراءة إعدادات Actions: ' + e.message); }
    try { await gh('PUT', `/repos/${full}/actions/permissions`, { enabled: true, allowed_actions: 'all' }, { quiet: true, tries: 2 }); }
    catch (e) { log('   ⚠️ تفعيل Actions: ' + e.message); }
  }
  if (round >= 2) {
    // رفع إضافي (commit فارغ) يعمل مثل الرفع الثاني إلى مستودع جاهز
    try {
      const { data: c } = await gh('GET', `/repos/${full}/git/commits/${job.sha}`, null, { quiet: true });
      const { data: nc } = await gh('POST', `/repos/${full}/git/commits`, { message: 'GH Builder: trigger build', tree: c.tree.sha, parents: [job.sha] });
      await gh('PATCH', `/repos/${full}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: nc.sha, force: false });
      job.shas = (job.shas || []).concat(job.sha); job.sha = nc.sha; store.set('job', job);
      log('   ⬆️ رفع إضافي لتحريك البناء (' + nc.sha.slice(0, 7) + ')');
      await sleep(3000);
    } catch (e) { log('   ⚠️ الرفع الإضافي: ' + e.message); }
  }
  let names = own ? [] : ['gh-builder.yml'];
  try {
    const { data } = await gh('GET', `/repos/${full}/actions/workflows?per_page=100`, null, { quiet: true });
    const list = data.workflows || [];
    if (round === 1) log('   ℹ️ ملفات workflow المسجّلة في GitHub: ' + (list.length ? list.map(w => w.path.split('/').pop() + ' (' + w.state + ')').join('، ') : 'لا شيء بعد'));
    if (own) names = list.map(w => w.path.split('/').pop());
  } catch {}
  for (const n of names) {
    try { await gh('POST', `/repos/${full}/actions/workflows/${encodeURIComponent(n)}/dispatches`, { ref: branch }, { quiet: true, tries: 2 }); log('   ▶️ طُلب تشغيل ' + n); }
    catch (e) { log('   ⚠️ تشغيل ' + n + ': ' + e.message); }
  }
}
// البحث عن عمليات البناء الخاصة بهذا الرفع:
// أولًا ببصمة الرفع (head_sha)، ثم بآخر العمليات التي بدأت بعد الرفع على نفس الفرع
async function findRuns(st) {
  const ids = new Set();
  const out = [];
  const add = (r) => { if (r && !ids.has(r.id)) { ids.add(r.id); out.push(r); } };
  try {
    const { data } = await gh('GET', `/repos/${st.full}/actions/runs?head_sha=${st.sha}&per_page=20`, null, { quiet: true });
    (data.workflow_runs || []).forEach(add);
  } catch {}
  try {
    const { data } = await gh('GET', `/repos/${st.full}/actions/runs?per_page=20`, null, { quiet: true });
    const since = st.started - 120000;
    for (const r of data.workflow_runs || []) {
      if (r.head_sha === st.sha || ((st.shas || []).includes(r.head_sha)) ||
          (Date.parse(r.created_at) >= since && (!st.branch || r.head_branch === st.branch))) add(r);
    }
  } catch {}
  return out;
}
const ICON = { success: '✔', failure: '✖', cancelled: '⏹', skipped: '–', in_progress: '◌', queued: '·' };

async function monitor(job) {
  setStage('queue');
  $('progSec').classList.remove('hidden');
  let runs = [];
  const KICK = { 6: 1, 16: 2, 32: 3, 50: 4 };
  for (let i = 0; i < 80 && !runs.length; i++) {
    if (cancelled) throw new Error('تم الإيقاف');
    if (i) await sleep(3000);
    runs = await findRuns(job);
    if (!runs.length && job.branch && KICK[i]) {
      log(KICK[i] === 1 ? '🔁 البناء لم يبدأ تلقائيًا (يحدث في المستودعات الجديدة)، تشغيله يدويًا...' : '🔁 محاولة أخرى لتشغيل البناء...');
      await kickWorkflows(job, KICK[i]);
    }
  }
  if (!runs.length) throw new Error('لم يبدأ البناء خلال 4 دقائق. افتح المستودع على GitHub ← تبويب Actions وتأكد أنها مفعّلة، ثم أعد المحاولة.');
  $('runLink').href = runs[0].html_url; $('runLink').classList.remove('hidden');
  if (!job.logged) { log('▶️ بدأ البناء'); job.logged = true; store.set('job', job); }
  while (true) {
    if (cancelled) throw new Error('تم الإيقاف');
    const states = [], jobs = [];
    for (const r of runs) {
      const { data: run } = await gh('GET', `/repos/${job.full}/actions/runs/${r.id}`, null, { quiet: true });
      states.push(run);
      const { data: j } = await gh('GET', `/repos/${job.full}/actions/runs/${r.id}/jobs?per_page=50`, null, { quiet: true });
      jobs.push(...j.jobs);
    }
    job.runIds = states.map(r => r.id); store.set('job', job);
    if (states.some(r => r.status === 'in_progress')) setStage('build');
    const sec = Math.round((Date.now() - job.started) / 1000);
    $('elapsed').textContent = `الوقت: ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('jobs').replaceChildren(...jobs.map(x => el('div', { className: 'job' },
      el('b', { textContent: `${ICON[x.conclusion || x.status] || '·'} ${x.name}` }),
      ...(x.steps || []).map(s => el('div', { className: 'step ' + (s.conclusion || s.status) },
        el('span', { textContent: ICON[s.conclusion || s.status] || '·' }), el('span', { textContent: s.name }))))));
    if (states.every(r => r.status === 'completed')) return { runs: states, jobs };
    await sleep(6000);
  }
}

async function showFiles(job, runs, jobs) {
  const ok = runs.every(r => r.conclusion === 'success');
  const res = $('result');
  res.className = 'result ' + (ok ? 'ok' : 'bad');
  res.replaceChildren();
  if (!ok) {
    setStage('failed');
    res.append(el('b', { textContent: '❌ فشل البناء على GitHub' }));
    const failed = jobs.filter(j => j.conclusion === 'failure');
    let text = '';
    for (const j of failed) {
      try {
        const r = await fetch(`${API}/repos/${job.full}/actions/jobs/${j.id}/logs`, { headers: { Authorization: 'Bearer ' + token } });
        if (r.ok) {
          const lines = (await r.text()).split(/\r?\n/).map(l => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''));
          const i = lines.findIndex(l => l.includes('##[error]'));
          const from = i > 0 ? Math.max(0, i - 50) : Math.max(0, lines.length - 80);
          text += `== ${j.name} ==\n` + lines.slice(from, from + 100).join('\n') + '\n';
        }
      } catch {}
    }
    if (text) {
      res.append(el('p', { className: 'muted', textContent: 'آخر سطور سجل الخطأ:' }), el('pre', { textContent: text }),
        el('button', { textContent: 'نسخ السجل', onclick: () => copyText(text) }));
    } else if (failed[0]) {
      res.append(el('p', {}, el('a', { href: failed[0].html_url, target: '_blank', rel: 'noopener', textContent: 'افتح سجل الخطأ على GitHub ↗' })));
    }
    return;
  }
  setStage('files');
  // البحث عن الإصدار (Release) الذي أنشأه الـ workflow
  let assets = [];
  const tags = runs.map(r => 'build-' + r.run_number);
  const hasRelease = jobs.some(j => (j.steps || []).some(s => /^publish release$|gh-release/i.test(s.name) && s.conclusion === 'success'));
  for (let i = 0; i < (hasRelease ? 20 : 3) && !assets.length; i++) {
    if (i) { await sleep(4000); if (i === 1) log('⏳ انتظار ظهور ملفات الإصدار...'); }
    for (const tag of tags) {
      try {
        const { data } = await gh('GET', `/repos/${job.full}/releases/tags/${encodeURIComponent(tag)}`, null, { quiet: true, tries: 2 });
        if (data.assets && data.assets.length) { assets = data.assets; break; }
      } catch {}
    }
    if (!assets.length) {
      try {
        const { data } = await gh('GET', `/repos/${job.full}/releases?per_page=10`, null, { quiet: true, tries: 2 });
        const rel = data.find(x => tags.includes(x.tag_name));
        if (rel && rel.assets) assets = rel.assets;
      } catch {}
    }
  }
  setStage('done');
  res.append(el('b', { textContent: '🎉 تم البناء بنجاح!' }));
  if (assets.length) {
    for (const a of assets) {
      res.append(el('div', { className: 'asset' },
        el('span', { textContent: `${a.name} — ${mb(a.size)}` }),
        el('a', { className: 'btn primary', href: a.browser_download_url, target: '_blank', rel: 'noopener', textContent: '⬇️ تنزيل' })));
    }
    res.append(el('p', { className: 'muted', textContent: 'يفتح التنزيل في المتصفح. إن كان المستودع خاصًا يجب أن تكون مسجّلًا في GitHub داخل المتصفح. بعد التنزيل افتح ملف APK للتثبيت (قد يطلب الهاتف السماح بالتثبيت من مصادر غير معروفة).' }));
  } else {
    if (hasRelease) {
      res.append(el('p', {}, 'ملف التطبيق منشور في صفحة الإصدارات (أحدث إصدار في الأعلى):'),
        el('a', { className: 'btn primary wide', href: `https://github.com/${job.full}/releases`, target: '_blank', rel: 'noopener', textContent: '⬇️ فتح صفحة الإصدارات' }));
    } else {
      res.append(el('p', {}, 'ملف workflow الخاص بمشروعك لا ينشر إصدارًا، لذلك الملفات موجودة في صفحة البناء ضمن قسم Artifacts (ملف zip بداخله التطبيق):'),
        el('a', { className: 'btn primary wide', href: runs[0].html_url + '#artifacts', target: '_blank', rel: 'noopener', textContent: '⬇️ فتح صفحة البناء (Artifacts)' }),
        el('p', { className: 'muted', textContent: 'لزر تنزيل مباشر في المرة القادمة: اختر نوع بناء من أنواع GH Builder (مثل أندرويد أو HTML ← apk) بدل "استخدام workflow الموجود في المشروع".' }));
    }
  }
}

function copyText(t) {
  try { navigator.clipboard.writeText(t); return; } catch {}
  const ta = el('textarea', { value: t }); document.body.append(ta); ta.select();
  try { document.execCommand('copy'); } catch {} ta.remove();
}

async function follow(job) {
  setRunning(true); keepAwake(true);
  try {
    const { runs, jobs } = await monitor(job);
    await showFiles(job, runs, jobs);
    store.del('job');
  } catch (e) {
    log('❌ ' + e.message);
    setStage('failed');
    $('result').className = 'result bad';
    $('result').replaceChildren(el('b', { textContent: '❌ ' + e.message }));
    if (cancelled) store.del('job');
  } finally { setRunning(false); keepAwake(false); cancelled = false; }
}

$('go').onclick = async () => {
  if (!project) { alert('اختر ملف المشروع أولًا'); return; }
  const isNew = document.querySelector('input[name=repoMode]:checked').value === 'new';
  if (!isNew && !$('repo').value) { alert('اختر مستودعًا'); return; }
  if (isNew && !/^[A-Za-z0-9._-]+$/.test($('newRepo').value)) { alert('اسم المستودع: حروف لاتينية وأرقام و - فقط'); return; }
  if (!isNew && $('replace').checked && !confirm(`سيتم استبدال محتوى ${$('repo').value} بالمشروع. متابعة؟`)) return;
  cancelled = false;
  $('progSec').classList.remove('hidden');
  $('log').textContent = ''; $('jobs').replaceChildren(); $('result').className = ''; $('result').replaceChildren();
  $('runLink').classList.add('hidden'); $('elapsed').textContent = '';
  document.querySelectorAll('#stages div').forEach(d => d.className = '');
  $('progSec').scrollIntoView({ behavior: 'smooth' });
  setRunning(true); keepAwake(true);
  let job;
  try {
    const cfg = {
      type: $('type').value, yaml: $('yaml').value, opts: opts(), replace: $('replace').checked,
      repo: isNew ? null : $('repo').value,
      newRepo: isNew ? { name: $('newRepo').value, private: $('newPrivate').checked } : null
    };
    const { full, sha, branch } = await push(cfg);
    store.set('lastRepo', full);
    job = { full, sha, branch, own: cfg.type === 'own', started: Date.now() };
    store.set('job', job);
  } catch (e) {
    log('❌ ' + e.message);
    setStage('failed');
    $('result').className = 'result bad';
    $('result').replaceChildren(el('b', { textContent: '❌ ' + e.message }),
      el('p', { className: 'muted', textContent: 'اضغط "رفع وبناء" مرة أخرى للمتابعة من حيث توقف الرفع.' }));
    setRunning(false); keepAwake(false);
    return;
  }
  await follow(job);
};

$('cancel').onclick = async () => {
  cancelled = true;
  const job = store.get('job');
  if (job && job.runIds) for (const id of job.runIds) { try { await gh('POST', `/repos/${job.full}/actions/runs/${id}/cancel`, null, { tries: 1 }); } catch {} }
  log('⏹️ تم الإيقاف');
};

// ---------------- البداية ----------------
(function init() {
  const u = store.get('user');
  if (token && u) showUser(u); else showUser(null);
  const job = store.get('job');
  if (token && job) {
    $('progSec').classList.remove('hidden');
    log('↩️ متابعة البناء السابق: ' + job.full);
    follow(job);
  }
})();
