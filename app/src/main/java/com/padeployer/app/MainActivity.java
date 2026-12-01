package com.padeployer.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ProtocolException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * ناشر المواقع على PythonAnywhere — نسخة أندرويد.
 * يختار المستخدم ملفات موقعه (html / py / zip) فيرفعها التطبيق إلى حسابه
 * وينشئ تطبيق الويب ويضبطه ويعيد تشغيله تلقائيًا.
 */
public class MainActivity extends Activity {

    static final int PICK_FILES = 1;
    static final String[] REGIONS = {"US", "EU"};
    static final String[] KIND_LABELS = {"تلقائي", "موقع ثابت HTML", "Flask (بايثون)"};
    static final String[] KINDS = {"auto", "static", "flask"};
    static final String[] PY_VERSIONS = {"python313", "python312", "python311", "python310"};
    static final Set<String> SKIP = new HashSet<>(Arrays.asList(
            "__pycache__", ".git", ".venv", "venv", "env", ".idea", ".vscode",
            ".DS_Store", "node_modules", "__MACOSX"));
    static final String[] FLASK_CANDIDATES =
            {"app.py", "flask_app.py", "main.py", "server.py", "wsgi_app.py"};

    EditText user, token, remoteDir, module, var;
    Spinner region, kind, pyver;
    TextView sourceLabel, log;
    Button go, openBtn;
    final List<Uri> picked = new ArrayList<>();
    String siteUrl;
    SharedPreferences prefs;
    JSONObject accounts;
    final Handler ui = new Handler(Looper.getMainLooper());

    // ------------------------------------------------------------------ UI
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("cfg", MODE_PRIVATE);
        try {
            accounts = new JSONObject(prefs.getString("accounts", "{}"));
        } catch (Exception e) {
            accounts = new JSONObject();
        }

        ScrollView scroll = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        col.setPadding(dp(16), dp(12), dp(16), dp(24));
        scroll.addView(col);

        TextView title = new TextView(this);
        title.setText("🚀 ناشر المواقع على PythonAnywhere");
        title.setTextSize(20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);

        LinearLayout accRow = row();
        Button savedBtn = button("📋 حساباتي");
        savedBtn.setOnClickListener(v -> showAccounts());
        Button newBtn = button("➕ حساب جديد");
        newBtn.setOnClickListener(v -> newAccount());
        accRow.addView(savedBtn, weight());
        accRow.addView(newBtn, weight());
        col.addView(accRow);

        col.addView(label("اسم المستخدم"));
        user = edit("username", InputType.TYPE_CLASS_TEXT);
        col.addView(user);
        col.addView(label("API Token"));
        token = edit("الرمز من صفحة Account", InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        col.addView(token);
        col.addView(label("المنطقة"));
        region = spinner(REGIONS);
        col.addView(region);

        col.addView(label("ملفات الموقع"));
        Button pick = button("📁 اختر الملفات (html / py / zip)");
        pick.setOnClickListener(v -> pickFiles());
        col.addView(pick);
        sourceLabel = new TextView(this);
        sourceLabel.setText("لم تُختر ملفات بعد");
        col.addView(sourceLabel);

        col.addView(label("نوع الموقع"));
        kind = spinner(KIND_LABELS);
        col.addView(kind);
        col.addView(label("المجلد على السيرفر"));
        remoteDir = edit("mysite", InputType.TYPE_CLASS_TEXT);
        col.addView(remoteDir);
        col.addView(label("إصدار بايثون"));
        pyver = spinner(PY_VERSIONS);
        col.addView(pyver);

        col.addView(label("Flask (اختياري): اسم الملف واسم المتغير"));
        LinearLayout fl = row();
        module = edit("app", InputType.TYPE_CLASS_TEXT);
        var = edit("app", InputType.TYPE_CLASS_TEXT);
        fl.addView(module, weight());
        fl.addView(var, weight());
        col.addView(fl);

        go = button("🚀 ارفع وشغّل الموقع");
        go.setOnClickListener(v -> start());
        col.addView(go);
        openBtn = button("🌐 فتح الموقع");
        openBtn.setEnabled(false);
        openBtn.setOnClickListener(v -> {
            if (siteUrl != null) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(siteUrl)));
        });
        col.addView(openBtn);

        log = new TextView(this);
        log.setTextIsSelectable(true);
        log.setPadding(dp(8), dp(8), dp(8), dp(8));
        log.setBackgroundColor(0xFFF3F4F6);
        log.setTextSize(13);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        col.addView(log, lp);

        // restore last settings
        user.setText(prefs.getString("user", ""));
        token.setText(prefs.getString("token", ""));
        region.setSelection(indexOf(REGIONS, prefs.getString("region", "US")));
        remoteDir.setText(prefs.getString("remote_dir", "mysite"));
        pyver.setSelection(indexOf(PY_VERSIONS, prefs.getString("pyver", PY_VERSIONS[0])));

        setContentView(scroll);
    }

    int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    TextView label(String s) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(10), 0, dp(2));
        return t;
    }

    EditText edit(String hint, int type) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setInputType(type);
        e.setSingleLine(true);
        e.setTextDirection(View.TEXT_DIRECTION_LTR);
        return e;
    }

    Spinner spinner(String[] items) {
        Spinner s = new Spinner(this);
        ArrayAdapter<String> a = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, items);
        a.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        s.setAdapter(a);
        return s;
    }

    Button button(String s) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        return b;
    }

    LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        return r;
    }

    LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    }

    static int indexOf(String[] arr, String v) {
        for (int i = 0; i < arr.length; i++) if (arr[i].equals(v)) return i;
        return 0;
    }

    void addLog(String msg) {
        ui.post(() -> log.append(msg + "\n"));
    }

    // ----------------------------------------------------------- accounts
    void saveAccount(String u, String t, String r) {
        try {
            JSONObject a = new JSONObject();
            a.put("token", t);
            a.put("region", r);
            accounts.put(u, a);
            prefs.edit().putString("accounts", accounts.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    void showAccounts() {
        List<String> names = new ArrayList<>();
        Iterator<String> it = accounts.keys();
        while (it.hasNext()) names.add(it.next());
        if (names.isEmpty()) {
            Toast.makeText(this, "لا توجد حسابات محفوظة بعد", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] arr = names.toArray(new String[0]);
        new AlertDialog.Builder(this)
                .setTitle("حساباتي")
                .setItems(arr, (d, i) -> {
                    JSONObject a = accounts.optJSONObject(arr[i]);
                    user.setText(arr[i]);
                    if (a != null) {
                        token.setText(a.optString("token"));
                        region.setSelection(indexOf(REGIONS, a.optString("region", "US")));
                    }
                })
                .setNeutralButton("حذف الحساب المكتوب حاليًا", (d, w) -> {
                    String u = user.getText().toString().trim();
                    if (accounts.has(u)) {
                        accounts.remove(u);
                        prefs.edit().putString("accounts", accounts.toString()).apply();
                        user.setText("");
                        token.setText("");
                        Toast.makeText(this, "حُذف من القائمة (لا يُحذف من PythonAnywhere)",
                                Toast.LENGTH_LONG).show();
                    }
                })
                .setNegativeButton("إغلاق", null)
                .show();
    }

    void newAccount() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setPadding(dp(20), dp(8), dp(20), 0);

        box.addView(label("المنطقة"));
        Spinner reg = spinner(REGIONS);
        reg.setSelection(region.getSelectedItemPosition());
        box.addView(reg);

        TextView s1 = new TextView(this);
        s1.setText("① سجّل حسابًا مجانيًا: اسم المستخدم سيكون اسم موقعك. "
                + "استخدم بريدًا جديدًا ثم أكّده من رسالة التفعيل.");
        s1.setPadding(0, dp(10), 0, 0);
        box.addView(s1);
        Button signup = button("فتح صفحة التسجيل");
        signup.setOnClickListener(v -> openUrl("https://" + host(REGIONS[reg.getSelectedItemPosition()])
                + "/registration/register/beginner/"));
        box.addView(signup);

        TextView s2 = new TextView(this);
        s2.setText("② بعد الدخول اضغط Create a new API token وانسخه.");
        box.addView(s2);
        Button tokBtn = button("فتح صفحة API Token");
        tokBtn.setOnClickListener(v -> openUrl("https://" + host(REGIONS[reg.getSelectedItemPosition()])
                + "/account/#api_token"));
        box.addView(tokBtn);

        box.addView(label("③ الصق البيانات هنا"));
        EditText u = edit("اسم المستخدم", InputType.TYPE_CLASS_TEXT);
        EditText t = edit("API Token", InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        box.addView(u);
        box.addView(t);
        TextView status = new TextView(this);
        box.addView(status);

        ScrollView sv = new ScrollView(this);
        sv.addView(box);

        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("حساب جديد")
                .setView(sv)
                .setPositiveButton("✔ تحقّق واحفظ", null)
                .setNegativeButton("إلغاء", null)
                .create();
        dlg.setOnShowListener(x -> dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String uu = u.getText().toString().trim();
            String tt = t.getText().toString().trim();
            String rr = REGIONS[reg.getSelectedItemPosition()];
            if (uu.isEmpty() || tt.isEmpty()) {
                status.setText("أدخل اسم المستخدم والرمز.");
                return;
            }
            status.setText("⏳ جارٍ التحقق من الحساب...");
            v.setEnabled(false);
            new Thread(() -> {
                String err = null;
                PA pa = new PA(uu, tt, rr);
                try {
                    pa.whoami();
                } catch (Exception e) {
                    err = e.getMessage();
                }
                String fErr = err;
                ui.post(() -> {
                    v.setEnabled(true);
                    if (fErr != null) {
                        status.setText("❌ " + fErr);
                        return;
                    }
                    saveAccount(uu, tt, rr);
                    user.setText(uu);
                    token.setText(tt);
                    region.setSelection(indexOf(REGIONS, rr));
                    log.append("✅ أُضيف الحساب «" + uu + "» — موقعه سيكون: https://" + pa.domain + "\n");
                    dlg.dismiss();
                });
            }).start();
        }));
        dlg.show();
    }

    static String host(String region) {
        return "EU".equals(region) ? "eu.pythonanywhere.com" : "www.pythonanywhere.com";
    }

    void openUrl(String url) {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
    }

    // -------------------------------------------------------------- files
    void pickFiles() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(i, PICK_FILES);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FILES || resultCode != RESULT_OK || data == null) return;
        picked.clear();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++)
                picked.add(data.getClipData().getItemAt(i).getUri());
        } else if (data.getData() != null) {
            picked.add(data.getData());
        }
        StringBuilder sb = new StringBuilder();
        for (Uri u : picked) sb.append("• ").append(displayName(u)).append("\n");
        sourceLabel.setText(sb.toString().trim());
    }

    String displayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) return c.getString(i);
            }
        } catch (Exception ignored) {
        }
        String p = uri.getLastPathSegment();
        return p == null ? "file" : p.substring(p.lastIndexOf('/') + 1);
    }

    byte[] readUri(Uri u) throws IOException {
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) throw new IOException("تعذّر فتح الملف");
            return readAll(in);
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        return o.toByteArray();
    }

    static boolean skipPath(String p) {
        for (String part : p.split("/")) if (SKIP.contains(part) || part.equals("..")) return true;
        return false;
    }

    /** يحوّل الملفات المختارة إلى قائمة (مسار نسبي ← محتوى) جاهزة للرفع */
    Map<String, byte[]> prepareFiles() throws IOException {
        Map<String, byte[]> files = new LinkedHashMap<>();
        if (picked.size() == 1) {
            Uri u = picked.get(0);
            String name = displayName(u);
            String low = name.toLowerCase(Locale.ROOT);
            byte[] data = readUri(u);
            if (low.endsWith(".zip")) unzip(data, files);
            else if (low.endsWith(".html") || low.endsWith(".htm")) files.put("index.html", data);
            else files.put(name, data);
        } else {
            List<String> htmls = new ArrayList<>();
            for (Uri u : picked) {
                String name = displayName(u);
                files.put(name, readUri(u));
                String low = name.toLowerCase(Locale.ROOT);
                if (low.endsWith(".html") || low.endsWith(".htm")) htmls.add(name);
            }
            if (!files.containsKey("index.html") && htmls.size() == 1)
                files.put("index.html", files.remove(htmls.get(0)));
        }
        return files;
    }

    static void unzip(byte[] data, Map<String, byte[]> out) throws IOException {
        Map<String, byte[]> tmp = new LinkedHashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                String n = e.getName().replace('\\', '/');
                while (n.startsWith("/")) n = n.substring(1);
                if (n.isEmpty() || skipPath(n)) continue;
                tmp.put(n, readAll(z));
            }
        }
        // إذا كان كل شيء داخل مجلد واحد، نزيله
        String prefix = null;
        boolean common = !tmp.isEmpty();
        for (String n : tmp.keySet()) {
            int i = n.indexOf('/');
            if (i < 0) { common = false; break; }
            String p = n.substring(0, i + 1);
            if (prefix == null) prefix = p;
            else if (!prefix.equals(p)) { common = false; break; }
        }
        for (Map.Entry<String, byte[]> en : tmp.entrySet()) {
            String n = common ? en.getKey().substring(prefix.length()) : en.getKey();
            out.put(n, en.getValue());
        }
    }

    /** يعيد {"flask", module} أو {"static", null} */
    static String[] detectKind(Map<String, byte[]> files) {
        for (String c : FLASK_CANDIDATES) {
            byte[] b = files.get(c);
            if (b != null && new String(b, StandardCharsets.UTF_8).toLowerCase(Locale.ROOT).contains("flask"))
                return new String[]{"flask", c.substring(0, c.length() - 3)};
        }
        for (Map.Entry<String, byte[]> e : files.entrySet()) {
            String k = e.getKey();
            if (k.endsWith(".py") && !k.contains("/")
                    && new String(e.getValue(), StandardCharsets.UTF_8).contains("Flask("))
                return new String[]{"flask", k.substring(0, k.length() - 3)};
        }
        return new String[]{"static", null};
    }

    // ------------------------------------------------------------- deploy
    void start() {
        String u = user.getText().toString().trim();
        String t = token.getText().toString().trim();
        if (u.isEmpty() || t.isEmpty() || picked.isEmpty()) {
            Toast.makeText(this, "أدخل اسم المستخدم والرمز واختر ملفات الموقع", Toast.LENGTH_LONG).show();
            return;
        }
        String r = REGIONS[region.getSelectedItemPosition()];
        String k = KINDS[kind.getSelectedItemPosition()];
        String py = PY_VERSIONS[pyver.getSelectedItemPosition()];
        String dir = remoteDir.getText().toString().trim().replaceAll("^/+|/+$", "");
        if (dir.isEmpty()) dir = "mysite";
        String mod = module.getText().toString().trim().replace(".py", "");
        if (mod.isEmpty()) mod = "app";
        String vr = var.getText().toString().trim();
        if (vr.isEmpty()) vr = "app";

        prefs.edit().putString("user", u).putString("token", t).putString("region", r)
                .putString("remote_dir", dir).putString("pyver", py).apply();

        log.setText("");
        go.setEnabled(false);
        String fDir = dir, fMod = mod, fVar = vr;
        new Thread(() -> {
            String url = null;
            try {
                url = deploy(u, t, r, k, py, fDir, fMod, fVar);
            } catch (Exception e) {
                addLog("❌ خطأ: " + e.getMessage());
            }
            String fUrl = url;
            ui.post(() -> {
                go.setEnabled(true);
                if (fUrl != null) {
                    siteUrl = fUrl;
                    openBtn.setEnabled(true);
                }
            });
        }).start();
    }

    String deploy(String u, String t, String r, String k, String py,
                  String dir, String mod, String vr) throws IOException {
        PA pa = new PA(u, t, r);
        addLog("🔐 التحقق من الحساب...");
        pa.whoami();
        addLog("✅ تم الدخول إلى الحساب");
        saveAccount(u, t, r);

        Map<String, byte[]> files = prepareFiles();
        if (files.isEmpty()) throw new IOException("لا توجد ملفات للرفع.");
        String[] det = detectKind(files);
        String siteKind = det[0];
        String module = det[1];
        if (k.equals("static")) siteKind = "static";
        else if (k.equals("flask")) {
            siteKind = "flask";
            if (module == null) module = mod;
        }
        addLog("🔎 نوع الموقع: " + (siteKind.equals("flask") ? "Flask (بايثون)" : "موقع ثابت HTML"));

        String remote = "/home/" + pa.user + "/" + dir;
        addLog("⬆️ رفع " + files.size() + " ملف إلى " + remote);
        int i = 0;
        for (Map.Entry<String, byte[]> e : files.entrySet()) {
            pa.upload(remote + "/" + e.getKey(), e.getValue());
            addLog("   [" + (++i) + "/" + files.size() + "] " + e.getKey());
        }

        if (pa.webappExists()) {
            addLog("🌐 تطبيق الويب موجود مسبقًا — سيتم تحديثه");
        } else {
            addLog("🌐 إنشاء تطبيق الويب (" + py + ")...");
            pa.createWebapp(py);
        }
        pa.setSource(remote);

        String wsgi = siteKind.equals("flask")
                ? FLASK_WSGI.replace("__ROOT__", remote).replace("__MODULE__", module)
                    .replace("__VAR__", vr)
                : STATIC_WSGI.replace("__ROOT__", remote);
        addLog("⚙️ كتابة ملف إعداد WSGI...");
        pa.upload(pa.wsgiPath(), wsgi.getBytes(StandardCharsets.UTF_8));

        if (siteKind.equals("flask") && files.containsKey("requirements.txt"))
            addLog("⚠️ وُجد requirements.txt: المكتبات غير المثبّتة مسبقًا ثبّتها من Bash console:\n"
                    + "   pip3 install --user -r " + remote + "/requirements.txt");

        addLog("🔄 إعادة تشغيل الموقع...");
        pa.reload();
        String url = "https://" + pa.domain;
        addLog("🎉 تم! موقعك يعمل على:\n   " + url);
        return url;
    }

    // --------------------------------------------------------- WSGI files
    static final String STATIC_WSGI = """
            # Auto-generated: serves a static site (HTML/CSS/JS/images)
            import os, mimetypes
            ROOT = '__ROOT__'

            def application(environ, start_response):
                path = environ.get("PATH_INFO", "/")
                full = os.path.realpath(os.path.join(ROOT, path.lstrip("/")))
                if not (full == ROOT or full.startswith(ROOT + os.sep)):
                    start_response("403 Forbidden", [("Content-Type", "text/plain")])
                    return [b"Forbidden"]
                if os.path.isdir(full):
                    full = os.path.join(full, "index.html")
                status = "200 OK"
                if not os.path.isfile(full):
                    status, full = "404 Not Found", os.path.join(ROOT, "404.html")
                    if not os.path.isfile(full):
                        start_response(status, [("Content-Type", "text/plain; charset=utf-8")])
                        return ["Page not found".encode("utf-8")]
                ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
                if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                    ctype += "; charset=utf-8"
                with open(full, "rb") as f:
                    data = f.read()
                start_response(status, [("Content-Type", ctype), ("Content-Length", str(len(data)))])
                return [data]
            """;

    static final String FLASK_WSGI = """
            # Auto-generated: runs a Flask app
            import sys, os
            path = '__ROOT__'
            if path not in sys.path:
                sys.path.insert(0, path)
            os.chdir(path)
            from __MODULE__ import __VAR__ as application
            """;

    // ---------------------------------------------------------------- API
    static class PA {
        final String user, token, base, domain;

        PA(String user, String token, String region) {
            this.user = user.trim();
            this.token = token.trim();
            base = "https://" + host(region) + "/api/v0/user/" + this.user;
            domain = ("EU".equals(region) ? this.user + ".eu.pythonanywhere.com"
                    : this.user + ".pythonanywhere.com").toLowerCase(Locale.ROOT);
        }

        static class Resp {
            int code;
            String body;
        }

        Resp call(String method, String url, byte[] body, String ctype) throws IOException {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            try {
                c.setConnectTimeout(30000);
                c.setReadTimeout(120000);
                c.setRequestMethod(method);
                c.setRequestProperty("Authorization", "Token " + token);
                if (body != null) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", ctype);
                    c.setFixedLengthStreamingMode(body.length);
                    try (OutputStream o = c.getOutputStream()) {
                        o.write(body);
                    }
                }
                Resp r = new Resp();
                r.code = c.getResponseCode();
                InputStream in = r.code >= 400 ? c.getErrorStream() : c.getInputStream();
                r.body = in == null ? "" : new String(readAll(in), StandardCharsets.UTF_8);
                return r;
            } finally {
                c.disconnect();
            }
        }

        Resp check(Resp r, String what) throws IOException {
            if (r.code == 401) throw new IOException("الرمز (API Token) أو اسم المستخدم غير صحيح.");
            if (r.code >= 400) {
                String b = r.body.length() > 300 ? r.body.substring(0, 300) : r.body;
                throw new IOException("فشل " + what + ": " + r.code + " " + b);
            }
            return r;
        }

        static String enc(String s) throws IOException {
            return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        }

        static String encodePath(String path) throws IOException {
            StringBuilder sb = new StringBuilder();
            String[] parts = path.split("/", -1);
            for (int i = 0; i < parts.length; i++) {
                if (i > 0) sb.append('/');
                sb.append(enc(parts[i]));
            }
            return sb.toString();
        }

        static byte[] form(String... kv) throws IOException {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < kv.length; i += 2) {
                if (i > 0) sb.append('&');
                sb.append(enc(kv[i])).append('=').append(enc(kv[i + 1]));
            }
            return sb.toString().getBytes(StandardCharsets.UTF_8);
        }

        static final String FORM = "application/x-www-form-urlencoded";

        void whoami() throws IOException {
            check(call("GET", base + "/cpu/", null, null), "التحقق من الحساب");
        }

        void upload(String path, byte[] data) throws IOException {
            String boundary = "----padeployer" + System.nanoTime();
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            b.write(("--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"content\"; filename=\"file\"\r\n"
                    + "Content-Type: application/octet-stream\r\n\r\n")
                    .getBytes(StandardCharsets.UTF_8));
            b.write(data);
            b.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            check(call("POST", base + "/files/path" + encodePath(path), b.toByteArray(),
                    "multipart/form-data; boundary=" + boundary), "رفع " + path);
        }

        boolean webappExists() throws IOException {
            Resp r = call("GET", base + "/webapps/" + domain + "/", null, null);
            if (r.code == 404) return false;
            check(r, "فحص تطبيق الويب");
            return true;
        }

        void createWebapp(String pyver) throws IOException {
            check(call("POST", base + "/webapps/",
                    form("domain_name", domain, "python_version", pyver), FORM),
                    "إنشاء تطبيق الويب");
        }

        void setSource(String src) throws IOException {
            byte[] body = form("source_directory", src);
            String url = base + "/webapps/" + domain + "/";
            Resp r;
            try {
                r = call("PATCH", url, body, FORM);
            } catch (ProtocolException e) {
                r = call("PUT", url, body, FORM);
            }
            check(r, "ضبط مجلد المصدر");
        }

        void reload() throws IOException {
            check(call("POST", base + "/webapps/" + domain + "/reload/", new byte[0], FORM),
                    "إعادة تشغيل الموقع");
        }

        String wsgiPath() {
            return "/var/www/" + domain.replace('.', '_') + "_wsgi.py";
        }
    }
}
