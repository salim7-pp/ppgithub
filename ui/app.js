const $ = (id) => document.getElementById(id);
let analysis = null;
let state = null;

async function api(method, url, body) {
  const r = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json', 'X-Key': window.KEY },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' م.ب';

// ---------- تسجيل الدخول ----------
function showUser(u) {
  $('userBox').classList.toggle('hidden', !u);
  $('loginSec').classList.toggle('hidden', !!u);
  if (u) { $('avatar').src = u.avatar; $('login').textContent = u.name || u.login; loadRepos(); }
}
$('loginBtn').onclick = async () => {
  const msg = $('loginMsg'); msg.replaceChildren();
  $('loginBtn').disabled = true;
  try {
    const r = await api('POST', '/api/login', { token: $('token').value, remember: $('remember').checked });
    $('token').value = '';
    showUser(r.user);
    if (r.missingScopes.length) alert('تنبيه: التوكن لا يملك الصلاحيات: ' + r.missingScopes.join('، ') + '\nقد يفشل رفع ملف الـ workflow. أنشئ توكن جديد مع تحديد repo و workflow.');
  } catch (e) { msg.append(el('div', { className: 'warnbox', textContent: 'فشل الدخول: ' + e.message })); }
  $('loginBtn').disabled = false;
};
$('logout').onclick = async () => { await api('POST', '/api/logout'); showUser(null); };

async function loadRepos() {
  const sel = $('repo');
  sel.replaceChildren(el('option', { value: '', textContent: 'جارٍ التحميل…' }));
  try {
    const { repos } = await api('GET', '/api/repos');
    sel.replaceChildren(el('option', { value: '', textContent: `— اختر مستودعًا (${repos.length}) —` }),
      ...repos.map(r => el('option', { value: r.full, textContent: r.full + (r.private ? '  🔒' : '') })));
    if (state && state.lastRepo) sel.value = state.lastRepo;
  } catch (e) { sel.replaceChildren(el('option', { value: '', textContent: 'خطأ: ' + e.message })); }
}
$('reloadRepos').onclick = loadRepos;
document.querySelectorAll('input[name=repoMode]').forEach(r => r.onchange = () => {
  const isNew = document.querySelector('input[name=repoMode]:checked').value === 'new';
  $('repoNew').classList.toggle('hidden', !isNew);
  $('repoExisting').classList.toggle('hidden', isNew);
});

// ---------- المشروع ----------
async function browse(kind, target) {
  try { const r = await api('POST', '/api/browse', { kind }); if (r.path) { target.value = r.path; target.dispatchEvent(new Event('change')); } }
  catch (e) { alert(e.message); }
}
$('browseDir').onclick = () => browse('dir', $('path'));
$('browseFile').onclick = () => browse('file', $('path'));
$('browseOut').onclick = () => browse('dir', $('outputDir'));
$('path').addEventListener('change', analyze);
$('excludes').addEventListener('change', analyze);

function fillSelect(sel, items, value) {
  sel.replaceChildren(...items.map(i => el('option', { value: i, textContent: i })));
  if (value) sel.value = value;
}

async function analyze() {
  const box = $('analysis');
  if (!$('path').value.trim()) return;
  box.classList.remove('hidden'); box.textContent = 'جارٍ الفحص…';
  try {
    const a = analysis = await api('POST', '/api/analyze', { path: $('path').value, excludes: $('excludes').value });
    box.replaceChildren(
      el('div', {}, 'تم التعرّف على: ', el('span', { className: 'badge', textContent: a.types[a.type] })),
      el('div', { className: 'muted', textContent: `${a.fileCount} ملف — ${mb(a.totalSize)} — ${a.dir}` })
    );
    if (a.totalSize > 300 * 1024 * 1024) box.append(el('div', { className: 'warnbox', textContent: 'حجم المشروع كبير؛ تأكد من استثناء المجلدات غير الضرورية.' }));
    if (a.largest && a.largest.length) {
      const w = el('div', { className: 'warnbox' }, el('div', { textContent: 'ملفات كبيرة (تبطئ الرفع). إن لم يكن المشروع يحتاجها اضغط "استثناء":' }));
      for (const f of a.largest) {
        const name = f.rel.split('/').pop();
        w.append(el('div', { className: 'row', style: 'justify-content:space-between;margin-top:4px' },
          el('span', { style: 'direction:ltr;word-break:break-all', textContent: `${f.rel} — ${mb(f.size)}` }),
          el('button', { textContent: 'استثناء', onclick: () => { $('excludes').value += ', ' + name; analyze(); } })));
      }
      box.append(w);
    }
    if (a.skipped.length) box.append(el('div', { className: 'warnbox', textContent: 'ملفات أكبر من 95 م.ب سيتم تخطيها: ' + a.skipped.join(', ') }));
    const types = Object.entries(a.types).filter(([k]) => k !== 'own' || a.hasOwn);
    $('type').replaceChildren(...types.map(([k, v]) => el('option', { value: k, textContent: v })));
    $('type').value = a.type;
    $('appName').value = a.appName; $('pyName').value = a.appName.replace(/[^A-Za-z0-9_-]+/g, '') || 'app';
    fillSelect($('htmlEntry'), a.htmlFiles.length ? a.htmlFiles : ['index.html'], a.htmlEntry);
    fillSelect($('pyEntry'), a.pyFiles.length ? a.pyFiles : ['main.py'], a.pyEntry);
    if (!$('newRepo').value) $('newRepo').value = a.appName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-app';
    onType();
  } catch (e) { analysis = null; box.replaceChildren(el('div', { className: 'warnbox', textContent: e.message })); }
}

function opts() {
  return {
    appName: $('type').value === 'python' ? $('pyName').value : $('appName').value,
    version: $('version').value, htmlEntry: $('htmlEntry').value,
    width: $('width').value, height: $('height').value, maximized: $('maximized').checked,
    icon: analysis && analysis.icon, pyEntry: $('pyEntry').value, noConsole: $('noConsole').checked,
    flutterTarget: $('flutterTarget').value, androidTask: $('androidTask').value, javaVersion: $('javaVersion').value,
    hasGradlew: analysis && analysis.hasGradlew, isForge: analysis && analysis.isForge
  };
}
async function regen() {
  const { yaml } = await api('POST', '/api/workflow', { type: $('type').value, opts: opts() });
  $('yaml').value = yaml;
}
function onType() {
  const t = $('type').value;
  const map = { html: 'optHtml', 'html-apk': 'optHtml', python: 'optPython', flutter: 'optFlutter', android: 'optAndroid' };
  document.querySelectorAll('.exeOnly').forEach(x => x.classList.toggle('hidden', t !== 'html'));
  $('htmlOut').textContent = t === 'html-apk' ? 'الناتج: تطبيق أندرويد APK جاهز للتثبيت على الهاتف' : 'الناتج: مثبّت Setup.exe + نسخة محمولة Portable.exe';
  document.querySelectorAll('.opts').forEach(o => o.classList.toggle('hidden', o.id !== map[t]));
  $('yaml').disabled = t === 'own';
  regen();
}
$('type').onchange = onType;
$('regen').onclick = regen;
['appName', 'noConsole', 'pyEntry', 'pyName', 'flutterTarget', 'androidTask', 'javaVersion'].forEach(id => $(id).addEventListener('change', regen));
fillSelect($('type'), []);

// ---------- التشغيل ----------
$('go').onclick = async () => {
  if (!analysis) { alert('اختر مجلد المشروع أولًا'); return; }
  const isNew = document.querySelector('input[name=repoMode]:checked').value === 'new';
  if (!isNew && !$('repo').value) { alert('اختر مستودعًا'); return; }
  if (isNew && !/^[A-Za-z0-9._-]+$/.test($('newRepo').value)) { alert('اسم المستودع يجب أن يكون بحروف لاتينية وأرقام و - فقط'); return; }
  if ($('replace').checked && !isNew && !confirm(`سيتم استبدال محتوى المستودع ${$('repo').value} بمحتوى المجلد (السجل القديم يبقى محفوظًا في git). متابعة؟`)) return;
  resetProgress();
  try {
    await api('POST', '/api/start', {
      path: $('path').value, type: $('type').value, yaml: $('yaml').value, opts: opts(),
      repo: isNew ? null : $('repo').value,
      newRepo: isNew ? { name: $('newRepo').value, private: $('newPrivate').checked } : null,
      replace: $('replace').checked, excludes: $('excludes').value, outputDir: $('outputDir').value
    });
    setRunning(true);
  } catch (e) { alert(e.message); }
};
$('cancel').onclick = () => api('POST', '/api/cancel');

function setRunning(on) {
  $('go').disabled = on;
  $('go').textContent = on ? '⏳ جارٍ العمل…' : '🚀 رفع وبناء وتنزيل';
  $('cancel').classList.toggle('hidden', !on);
}
function resetProgress() {
  $('log').textContent = ''; $('jobs').replaceChildren(); $('elapsed').textContent = '';
  $('result').className = 'result'; $('result').replaceChildren();
  $('runLink').classList.add('hidden'); $('progWrap').classList.add('hidden');
  document.querySelectorAll('#stages div').forEach(d => d.className = '');
}

const ORDER = ['upload', 'queue', 'build', 'download', 'done'];
function setStage(s) {
  const divs = [...document.querySelectorAll('#stages div')];
  if (s === 'failed') { const on = divs.find(d => d.className === 'on'); if (on) on.className = 'bad'; return; }
  const idx = ORDER.indexOf(s);
  divs.forEach((d, i) => d.className = i < idx ? 'ok' : i === idx ? (s === 'done' ? 'ok' : 'on') : '');
  if (s !== 'upload' && s !== 'download') $('progWrap').classList.add('hidden');
}
const ICON = { success: '✔', failure: '✖', cancelled: '⏹', skipped: '–', in_progress: '◌', queued: '·', pending: '·' };

function onEvent(ev) {
  if (ev.type === 'log') { $('log').textContent += ev.msg + '\n'; $('log').scrollTop = 1e9; }
  else if (ev.type === 'stage') setStage(ev.stage);
  else if (ev.type === 'progress') { $('progWrap').classList.remove('hidden'); $('progLabel').textContent = ev.label + ' — ' + ev.pct + '%'; $('progBar').style.width = ev.pct + '%'; }
  else if (ev.type === 'run') { $('runLink').href = ev.urls[0]; $('runLink').classList.remove('hidden'); }
  else if (ev.type === 'jobs') {
    const m = Math.floor(ev.elapsed / 60), s = ev.elapsed % 60;
    $('elapsed').textContent = `الوقت: ${m}:${String(s).padStart(2, '0')}`;
    $('jobs').replaceChildren(...ev.jobs.map(j => el('div', { className: 'job' },
      el('b', { textContent: `${ICON[j.conclusion || j.status] || '·'} ${j.run} / ${j.name}` }),
      ...j.steps.map(st => el('div', { className: 'step ' + (st.conclusion || st.status) },
        el('span', { textContent: ICON[st.conclusion || st.status] || '·' }), el('span', { textContent: st.name }))))));
  }
  else if (ev.type === 'finish') finish(ev);
}

function finish(ev) {
  setRunning(false);
  const r = $('result');
  r.replaceChildren();
  r.className = 'result ' + (ev.ok ? 'ok' : 'bad');
  if (ev.ok) {
    r.append(el('b', { textContent: '🎉 تم بناء التطبيق وتنزيله!' }));
    if (ev.files && ev.files.length) r.append(el('ul', {}, ...ev.files.map(f => el('li', { textContent: f }))));
    if (ev.dest) r.append(el('button', { className: 'primary', textContent: 'فتح المجلد', onclick: () => api('POST', '/api/open', { path: ev.dest }) }));
  } else {
    r.append(el('b', { textContent: '❌ ' + (ev.error || 'فشل البناء على GitHub') }));
    if (ev.logs) {
      r.append(el('p', { className: 'muted', textContent: 'آخر سطور سجل الخطأ (أرسلها لي إن احتجت مساعدة):' }), el('pre', { textContent: ev.logs }));
      r.append(el('button', { textContent: 'نسخ السجل', onclick: () => navigator.clipboard.writeText(ev.logs) }));
    }
  }
  if (ev.runUrls && ev.runUrls[0]) r.append(' ', el('a', { href: ev.runUrls[0], target: '_blank', rel: 'noopener', textContent: 'عرض على GitHub' }));
}

// ---------- البداية ----------
(async () => {
  state = await api('GET', '/api/state');
  $('outputDir').value = state.outputDir;
  $('excludes').value = state.excludes;
  $('remember').checked = true;
  if (state.loggedIn && state.user) showUser(state.user);
  if (state.lastPath) { $('path').value = state.lastPath; analyze(); }
  if (!state.isWin) { $('browseDir').disabled = $('browseFile').disabled = $('browseOut').disabled = true; }
  setRunning(state.running);
  const es = new EventSource('/events?k=' + window.KEY);
  es.onmessage = (m) => onEvent(JSON.parse(m.data));
})();
