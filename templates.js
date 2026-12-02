// قوالب GH Builder — مشتركة بين نسخة الحاسوب ونسخة الهاتف
// كشف نوع المشروع، توليد ملف الـ workflow، وملفات الغلاف (Electron / أندرويد)
(function (root) {
  const TYPES = {
    html: 'موقع HTML ← برنامج ويندوز (exe)',
    'html-apk': 'موقع HTML ← تطبيق أندرويد (apk)',
    electron: 'تطبيق Electron ← exe',
    android: 'تطبيق أندرويد (Gradle) ← apk',
    flutter: 'تطبيق Flutter',
    python: 'برنامج بايثون ← exe',
    node: 'مشروع Node.js (npm run build)',
    own: 'استخدام workflow الموجود في المشروع',
    custom: 'workflow مخصص (اكتبه بنفسك)'
  };

  // أين توضع ملفات الموقع داخل المستودع لكل نوع
  const SITE_PREFIX = { html: 'site/', 'html-apk': 'app/src/main/assets/site/' };

  function asciiSlug(s, fallback) {
    const r = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return r || fallback || 'app';
  }

  /**
   * paths: كل مسارات الملفات (نسبية، بفاصل /)
   * readText(rel): يعيد نص الملف أو null
   */
  function detectList(paths, readText) {
    const top = new Set(paths.filter(p => !p.includes('/')).map(p => p.toLowerCase()));
    const has = (...n) => n.some(x => top.has(x.toLowerCase()));
    const hasOwn = paths.some(p => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(p));
    let pkg = null;
    if (has('package.json')) { try { pkg = JSON.parse(readText('package.json') || 'null'); } catch { pkg = null; } }
    const deps = pkg ? Object.assign({}, pkg.dependencies || {}, pkg.devDependencies || {}) : {};
    const rootFiles = paths.filter(p => !p.includes('/'));
    const htmlFiles = rootFiles.filter(f => /\.html?$/i.test(f));
    const pyFiles = rootFiles.filter(f => /\.py$/i.test(f));

    let type = 'custom';
    if (hasOwn) type = 'own';
    else if (has('pubspec.yaml')) type = 'flutter';
    else if (has('gradlew', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts')) type = 'android';
    else if (pkg && (deps.electron || deps['electron-builder'] || deps['@electron-forge/cli'])) type = 'electron';
    else if (pkg) type = 'node';
    else if (htmlFiles.length) type = 'html';
    else if (pyFiles.length) type = 'python';

    return {
      type, hasOwn,
      isForge: !!deps['@electron-forge/cli'],
      hasGradlew: has('gradlew'),
      htmlEntry: htmlFiles.find(f => /^index\.html?$/i.test(f)) || htmlFiles[0] || 'index.html',
      pyEntry: pyFiles.find(f => /^(main|app|run)\.py$/i.test(f)) || pyFiles[0] || 'main.py',
      htmlFiles, pyFiles,
      icon: rootFiles.find(f => /^icon\.png$/i.test(f)) || rootFiles.find(f => /^icon\.ico$/i.test(f)) || null
    };
  }

  const HEAD = (name, rel) => `name: ${name}
on: [push, workflow_dispatch]
${rel ? 'permissions:\n  contents: write\n' : ''}jobs:
  build:`;

  const RELEASE = (files) => `      - name: Publish release
        uses: softprops/action-gh-release@v2
        with:
          tag_name: build-\${{ github.run_number }}
          name: Build \${{ github.run_number }}
          files: ${files}
`;

  function workflow(type, o) {
    o = o || {};
    const rel = !!o.release;
    switch (type) {
      case 'html':
      case 'electron': {
        if (type === 'electron' && o.isForge) {
          return `${HEAD('Build Electron (GH Builder)', rel)}
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Install
        run: npm install --no-audit --no-fund
      - name: Make
        run: npm run make
      - uses: actions/upload-artifact@v4
        with:
          name: windows-app
          path: out/make/**
          if-no-files-found: error
${rel ? RELEASE("'out/make/**/*.exe'") : ''}`;
        }
        return `${HEAD(type === 'html' ? 'Build HTML App (GH Builder)' : 'Build Electron (GH Builder)', rel)}
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Install
        run: npm install --no-audit --no-fund
      - name: Build exe
        run: npx electron-builder --win --publish never
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
      - uses: actions/upload-artifact@v4
        with:
          name: windows-app
          path: dist/*.exe
          if-no-files-found: error
${rel ? RELEASE('dist/*.exe') : ''}`;
      }
      case 'html-apk':
        return `${HEAD('Build HTML APK (GH Builder)', true)}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 17
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'
      - name: Build APK
        run: gradle assembleRelease --no-daemon --stacktrace
      - name: Collect
        run: |
          mkdir -p out
          cp app/build/outputs/apk/release/*.apk "out/${asciiSlug(o.appName, 'app')}-\${{ github.run_number }}.apk"
      - uses: actions/upload-artifact@v4
        with:
          name: android-apk
          path: out/*.apk
          if-no-files-found: error
${RELEASE('out/*.apk')}`;
      case 'android':
        return `${HEAD('Build Android (GH Builder)', rel)}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: ${o.javaVersion || 17}
      - uses: gradle/actions/setup-gradle@v4${o.hasGradlew ? '' : `
        with:
          gradle-version: current`}
      - name: Build APK
        run: |
${o.hasGradlew ? `          chmod +x ./gradlew
          ./gradlew ${o.androidTask || 'assembleDebug'} --stacktrace` : `          gradle ${o.androidTask || 'assembleDebug'} --stacktrace`}
      - uses: actions/upload-artifact@v4
        with:
          name: android-apk
          path: '**/build/outputs/apk/**/*.apk'
          if-no-files-found: error
${rel ? RELEASE("'**/build/outputs/apk/**/*.apk'") : ''}`;
      case 'flutter':
        if (o.flutterTarget === 'windows') {
          return `${HEAD('Build Flutter Windows (GH Builder)', false)}
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with:
          channel: stable
      - run: flutter pub get
      - run: flutter build windows --release
      - uses: actions/upload-artifact@v4
        with:
          name: flutter-windows
          path: build/windows/x64/runner/Release/
          if-no-files-found: error
`;
        }
        return `${HEAD('Build Flutter APK (GH Builder)', rel)}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 17
      - uses: subosito/flutter-action@v2
        with:
          channel: stable
      - run: flutter pub get
      - run: flutter build apk --release
      - uses: actions/upload-artifact@v4
        with:
          name: flutter-apk
          path: build/app/outputs/flutter-apk/*.apk
          if-no-files-found: error
${rel ? RELEASE('build/app/outputs/flutter-apk/*.apk') : ''}`;
      case 'python':
        return `${HEAD('Build Python exe (GH Builder)', rel)}
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.12'
      - name: Install
        run: |
          python -m pip install --upgrade pip
          if (Test-Path requirements.txt) { pip install -r requirements.txt }
          pip install pyinstaller
      - name: Build exe
        run: pyinstaller --onefile ${o.noConsole ? '--noconsole ' : ''}--name "${asciiSlug(o.appName, 'app')}" "${o.pyEntry || 'main.py'}"
      - uses: actions/upload-artifact@v4
        with:
          name: python-exe
          path: dist/*.exe
          if-no-files-found: error
${rel ? RELEASE('dist/*.exe') : ''}`;
      case 'node':
        return `${HEAD('Build Node (GH Builder)', false)}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm install --no-audit --no-fund
      - run: npm run build
      - uses: actions/upload-artifact@v4
        with:
          name: build-output
          path: |
            dist/
            build/
          if-no-files-found: error
`;
      case 'own':
        return '# سيتم استخدام ملفات الـ workflow الموجودة داخل المشروع (.github/workflows)\n';
      default:
        return `${HEAD('Build (GH Builder)', false)}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build
        run: |
          echo "اكتب أوامر البناء هنا"
          mkdir -p output
      - uses: actions/upload-artifact@v4
        with:
          name: output
          path: output/
`;
    }
  }

  function cleanName(n) { return (String(n || 'MyApp').replace(/[\\/:*?"<>|]+/g, '').trim()) || 'MyApp'; }
  function cleanVersion(v) { return /^\d+\.\d+\.\d+$/.test(v || '') ? v : '1.0.0'; }

  // ملفات الغلاف لتحويل موقع HTML إلى برنامج ويندوز (Electron)
  function htmlWrapperFiles(o) {
    const appName = cleanName(o.appName);
    const version = cleanVersion(o.version);
    const build = {
      appId: 'com.ghbuilder.' + asciiSlug(appName, 'app').replace(/-/g, ''),
      productName: appName,
      files: ['main.js', 'site/**/*'],
      win: { target: ['nsis', 'portable'] },
      nsis: {
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        artifactName: '${productName}-Setup-${version}.${ext}'
      },
      portable: { artifactName: '${productName}-Portable-${version}.${ext}' }
    };
    if (o.icon) build.win.icon = 'site/' + o.icon;
    const pkg = {
      name: asciiSlug(appName, 'html-app'),
      productName: appName,
      version,
      description: appName,
      author: o.author || appName,
      main: 'main.js',
      devDependencies: { electron: '^33.2.1', 'electron-builder': '^25.1.8' },
      build
    };
    const main = `const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
if (!app.requestSingleInstanceLock()) app.quit();
let win;
function createWindow() {
  win = new BrowserWindow({
    width: ${parseInt(o.width) || 1200}, height: ${parseInt(o.height) || 800},
    title: ${JSON.stringify(appName)},
    autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  ${o.maximized ? 'win.maximize();' : ''}
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  win.loadFile(path.join(__dirname, 'site', ${JSON.stringify(o.htmlEntry || 'index.html')}));
}
app.whenReady().then(createWindow);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
`;
    return { 'package.json': JSON.stringify(pkg, null, 2) + '\n', 'main.js': main };
  }

  // مفتاح توقيع ثابت: يسمح بتحديث التطبيق فوق النسخة القديمة دون حذفها
  const KEYSTORE_B64 = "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";
  const MAIN_ACTIVITY = "package __PACKAGE__;\n\nimport android.app.Activity;\nimport android.content.ActivityNotFoundException;\nimport android.content.ClipData;\nimport android.content.Intent;\nimport android.graphics.Color;\nimport android.net.Uri;\nimport android.os.Build;\nimport android.os.Bundle;\nimport android.view.View;\nimport android.view.Window;\nimport android.webkit.ValueCallback;\nimport android.webkit.WebChromeClient;\nimport android.webkit.WebResourceRequest;\nimport android.webkit.WebSettings;\nimport android.webkit.WebView;\nimport android.webkit.WebViewClient;\n\npublic class MainActivity extends Activity {\n    private static final int FILE_REQUEST = 1001;\n    private WebView web;\n    private ValueCallback<Uri[]> fileCallback;\n\n    @Override\n    protected void onCreate(Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        requestWindowFeature(Window.FEATURE_NO_TITLE);\n        web = new WebView(this);\n        web.setBackgroundColor(Color.parseColor(\"__BG__\"));\n        setContentView(web);\n\n        WebSettings s = web.getSettings();\n        s.setJavaScriptEnabled(true);\n        s.setDomStorageEnabled(true);\n        s.setDatabaseEnabled(true);\n        s.setAllowFileAccess(true);\n        s.setAllowContentAccess(true);\n        s.setAllowFileAccessFromFileURLs(true);\n        s.setAllowUniversalAccessFromFileURLs(true);\n        s.setMediaPlaybackRequiresUserGesture(false);\n        s.setLoadWithOverviewMode(true);\n        s.setUseWideViewPort(true);\n        s.setBuiltInZoomControls(false);\n\n        web.setWebViewClient(new WebViewClient() {\n            @Override\n            public boolean shouldOverrideUrlLoading(WebView view, String url) {\n                return handleUrl(url);\n            }\n\n            @Override\n            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {\n                return handleUrl(request.getUrl().toString());\n            }\n        });\n\n        web.setWebChromeClient(new WebChromeClient() {\n            @Override\n            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {\n                if (fileCallback != null) fileCallback.onReceiveValue(null);\n                fileCallback = callback;\n                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);\n                intent.addCategory(Intent.CATEGORY_OPENABLE);\n                intent.setType(\"*/*\");\n                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {\n                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);\n                }\n                try {\n                    startActivityForResult(Intent.createChooser(intent, \"اختر ملفًا\"), FILE_REQUEST);\n                } catch (ActivityNotFoundException e) {\n                    fileCallback = null;\n                    return false;\n                }\n                return true;\n            }\n        });\n\n        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> openExternal(url));\n\n        if (savedInstanceState != null) web.restoreState(savedInstanceState);\n        else web.loadUrl(\"file:///android_asset/site/__ENTRY__\");\n    }\n\n    private boolean handleUrl(String url) {\n        if (url == null) return false;\n        if (url.startsWith(\"file://\") || url.startsWith(\"about:\") || url.startsWith(\"data:\") || url.startsWith(\"blob:\")\n                || url.startsWith(\"javascript:\")) {\n            return false;\n        }\n        openExternal(url);\n        return true;\n    }\n\n    private void openExternal(String url) {\n        try {\n            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));\n            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);\n            startActivity(i);\n        } catch (Exception ignored) {\n        }\n    }\n\n    @Override\n    protected void onActivityResult(int requestCode, int resultCode, Intent data) {\n        if (requestCode != FILE_REQUEST || fileCallback == null) {\n            super.onActivityResult(requestCode, resultCode, data);\n            return;\n        }\n        Uri[] result = null;\n        if (resultCode == RESULT_OK && data != null) {\n            ClipData clip = data.getClipData();\n            if (clip != null && clip.getItemCount() > 0) {\n                result = new Uri[clip.getItemCount()];\n                for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();\n            } else if (data.getData() != null) {\n                result = new Uri[]{data.getData()};\n            }\n        }\n        fileCallback.onReceiveValue(result);\n        fileCallback = null;\n    }\n\n    @Override\n    protected void onSaveInstanceState(Bundle outState) {\n        super.onSaveInstanceState(outState);\n        web.saveState(outState);\n    }\n\n    @Override\n    public void onBackPressed() {\n        if (web.canGoBack()) web.goBack();\n        else super.onBackPressed();\n    }\n}\n";

  function xmlEscape(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, "\\'"); }

  // ملفات مشروع أندرويد يعرض الموقع داخل WebView
  // القيمة إما نص، أو { b64 } لملف ثنائي، أو { copyOf } لنسخ ملف من المشروع
  function apkWrapperFiles(o) {
    const appName = cleanName(o.appName);
    const version = cleanVersion(o.version);
    const slug = asciiSlug(o.packageName || appName, 'app').replace(/-/g, '');
    const pkg = 'com.ghbuilder.' + (/^[a-z]/.test(slug) ? slug : 'a' + slug);
    const bg = /^#[0-9a-fA-F]{6}$/.test(o.bgColor || '') ? o.bgColor : '#ffffff';
    const hasIcon = o.icon && /\.png$/i.test(o.icon);
    const files = {
      'settings.gradle': `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "${asciiSlug(appName, 'app')}"
include ':app'
`,
      'build.gradle': `plugins {
    id 'com.android.application' version '8.5.2' apply false
}
`,
      'gradle.properties': 'org.gradle.jvmargs=-Xmx2048m\nandroid.nonTransitiveRClass=true\n',
      '.gitignore': 'build/\n.gradle/\nlocal.properties\n*.iml\n',
      'app/build.gradle': `plugins {
    id 'com.android.application'
}

android {
    namespace '${pkg}'
    compileSdk 34

    defaultConfig {
        applicationId '${pkg}'
        minSdk 21
        targetSdk 34
        versionCode Integer.parseInt(System.getenv('GITHUB_RUN_NUMBER') ?: '1')
        versionName '${version}'
    }

    signingConfigs {
        ghb {
            storeFile file('ghbuilder.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }

    buildTypes {
        release {
            minifyEnabled false
            signingConfig signingConfigs.ghb
        }
        debug {
            signingConfig signingConfigs.ghb
        }
    }

    compileOptions {
        sourceCompatibility JavaVersion.VERSION_1_8
        targetCompatibility JavaVersion.VERSION_1_8
    }
}
`,
      'app/src/main/AndroidManifest.xml': `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <application
        android:label="${xmlEscape(appName)}"
        android:icon="${hasIcon ? '@mipmap/ic_launcher' : '@android:drawable/sym_def_app_icon'}"
        android:allowBackup="true"
        android:usesCleartextTraffic="true"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|keyboardHidden|screenLayout|uiMode"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
      ['app/src/main/java/' + pkg.replace(/\./g, '/') + '/MainActivity.java']: MAIN_ACTIVITY
        .replace(/__PACKAGE__/g, pkg)
        .replace(/__BG__/g, bg)
        .replace(/__ENTRY__/g, String(o.htmlEntry || 'index.html').replace(/["\\]/g, '')),
      'app/ghbuilder.keystore': { b64: KEYSTORE_B64 }
    };
    if (hasIcon) files['app/src/main/res/mipmap/ic_launcher.png'] = { copyOf: SITE_PREFIX['html-apk'] + o.icon };
    return files;
  }

  function wrapperFiles(type, o) {
    if (type === 'html') return htmlWrapperFiles(o);
    if (type === 'html-apk') return apkWrapperFiles(o);
    return {};
  }

  const api = { TYPES, SITE_PREFIX, asciiSlug, detectList, workflow, htmlWrapperFiles, apkWrapperFiles, wrapperFiles };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GHB = api;
})(typeof window !== 'undefined' ? window : this);
