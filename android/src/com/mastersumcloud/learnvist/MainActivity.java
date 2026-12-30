package com.mastersumcloud.learnvist;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * LearnVist Android 壳：把项目根目录的 5 个静态文件（assets/www/）用 WebView 离线加载。
 *
 * - 用 https://appassets.androidplatform.net/ 这个固定安全来源承接本地资源，
 *   使 localStorage（账号、进度、自定义词库）像在浏览器里一样按 origin 持久化；
 * - 提供 window.GuessNative.speak/stop，用系统 TextToSpeech 朗读（WebView 没有 Web Speech API）；
 * - 支持自定义词库上传所需的文件选择器；
 * - 硬件返回键：先关弹窗 / 退出学习页回首页，再按才退出应用。
 */
public class MainActivity extends Activity {
    private static final String TAG = "LearnVist";
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final String ASSET_PREFIX = "www/";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int BG_COLOR = Color.parseColor("#F4EFE5");
    private static final int INK_COLOR = Color.parseColor("#1C2521");

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private TtsBridge ttsBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG_COLOR);
        getWindow().setNavigationBarColor(INK_COLOR);

        webView = new WebView(this);
        webView.setBackgroundColor(BG_COLOR);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG_COLOR);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        if (Build.VERSION.SDK_INT >= 29) {
            s.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            s.setAlgorithmicDarkeningAllowed(false);
        }

        // 仅 debug 构建（aapt2 link --debug-mode）开放 WebView 远程调试，便于用 adb + DevTools 做端到端验证
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        ttsBridge = new TtsBridge();
        webView.addJavascriptInterface(ttsBridge, "GuessNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return request == null ? null : intercept(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request != null && handleUrl(request.getUrl());
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = null;
                try {
                    intent = params.createIntent();
                } catch (Exception ignored) {
                }
                if (intent == null) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择词库 CSV 文件"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                if (msg != null) {
                    Log.d(TAG, msg.message() + " @" + msg.sourceId() + ":" + msg.lineNumber());
                }
                return true;
            }
        });

        webView.loadUrl(START_URL);
    }

    /** 把 https://appassets.androidplatform.net/... 映射到 APK 内的 assets/www/... */
    private WebResourceResponse intercept(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost())) {
            return null;
        }
        String path = uri.getPath();
        if (path == null || path.isEmpty() || "/".equals(path)) {
            path = "/index.html";
        } else if (path.endsWith("/")) {
            path = path + "index.html";
        }
        while (path.startsWith("/")) {
            path = path.substring(1);
        }
        if (path.contains("..")) {
            return notFound();
        }
        try {
            InputStream in = getAssets().open(ASSET_PREFIX + path);
            String mime = mimeOf(path);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            boolean text = mime.startsWith("text/")
                    || "application/javascript".equals(mime)
                    || "application/json".equals(mime);
            return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK", headers, in);
        } catch (IOException e) {
            Log.w(TAG, "asset not found: " + ASSET_PREFIX + path);
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    /** 站内导航留在 WebView，站外链接交给系统浏览器 */
    private boolean handleUrl(Uri uri) {
        if (uri == null) return false;
        if ("https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception e) {
            Log.w(TAG, "no activity for " + uri);
        }
        return true;
    }

    /**
     * 硬件返回键：弹窗打开 → 关闭弹窗；学习页 → 回首页；完成页 → 回首页；首页 → 退出应用。
     * 页面是单页应用，没有浏览历史，因此直接用页面里的按钮与 Esc 快捷键。
     */
    private static final String BACK_SCRIPT =
            "(function(){"
                    + "var ids=['authModal','vocabModal','bankModal'];"
                    + "for(var i=0;i<ids.length;i++){var m=document.getElementById(ids[i]);if(m&&!m.hidden){"
                    + "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return 'handled';}}"
                    + "var v=document.querySelector('.view.active');"
                    + "if(v&&v.id==='view-study'){var b=document.getElementById('btnExit');if(b&&!b.disabled){b.click();return 'handled';}}"
                    + "if(v&&v.id==='view-done'){var h=document.getElementById('btnDoneHome');if(h){h.click();return 'handled';}}"
                    + "return 'exit';"
                    + "})()";

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(BACK_SCRIPT, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (value == null || !value.contains("handled")) {
                    finish();
                }
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) {
                super.onActivityResult(requestCode, resultCode, data);
                return;
            }
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (ttsBridge != null) {
            ttsBridge.shutdown();
            ttsBridge = null;
        }
        if (webView != null) {
            webView.setWebChromeClient(null);
            webView.removeJavascriptInterface("GuessNative");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** 原生层朗读完成/出错后回调网页里的 window.__guessNativeSpeechDone(id) */
    private void notifySpeechDone(final String utteranceId) {
        if (utteranceId == null) return;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                String js = "window.__guessNativeSpeechDone && window.__guessNativeSpeechDone("
                        + JSONObject.quote(utteranceId) + ")";
                webView.evaluateJavascript(js, null);
            }
        });
    }

    /**
     * 暴露给网页的语音桥（window.GuessNative）。
     * app.js 的 speak() 检测到它后，用系统 TextToSpeech 朗读单词与例句，读完再自动进入下一词。
     */
    private class TtsBridge {
        private final TextToSpeech tts;
        private volatile boolean ready = false;
        private volatile boolean failed = false;
        private volatile boolean released = false;

        TtsBridge() {
            tts = new TextToSpeech(MainActivity.this, new TextToSpeech.OnInitListener() {
                @Override
                public void onInit(int status) {
                    if (status != TextToSpeech.SUCCESS) {
                        failed = true;
                        Log.w(TAG, "TTS init failed: " + status);
                        return;
                    }
                    int r = tts.setLanguage(Locale.US);
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        r = tts.setLanguage(Locale.ENGLISH);
                    }
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        failed = true;
                        Log.w(TAG, "TTS has no English voice");
                        return;
                    }
                    tts.setSpeechRate(0.95f);
                    tts.setPitch(1.0f);
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override
                        public void onStart(String utteranceId) {
                        }

                        @Override
                        public void onDone(String utteranceId) {
                            notifySpeechDone(utteranceId);
                        }

                        @Override
                        public void onError(String utteranceId) {
                            notifySpeechDone(utteranceId);
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
                            notifySpeechDone(utteranceId);
                        }

                        @Override
                        public void onStop(String utteranceId, boolean interrupted) {
                            // 用户跳过/切词时由 JS 主动停止，不需要回调
                        }
                    });
                    ready = true;
                }
            });
        }

        @JavascriptInterface
        public void speak(final String text, final String id) {
            if (text == null || id == null) return;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (released || !ready || failed) {
                        notifySpeechDone(id);
                        return;
                    }
                    int r;
                    try {
                        r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
                    } catch (Exception e) {
                        r = TextToSpeech.ERROR;
                    }
                    if (r != TextToSpeech.SUCCESS) {
                        notifySpeechDone(id);
                    }
                }
            });
        }

        @JavascriptInterface
        public void stop() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (tts != null) {
                        try {
                            tts.stop();
                        } catch (Exception ignored) {
                        }
                    }
                }
            });
        }

        void shutdown() {
            released = true;
            if (tts != null) {
                try {
                    tts.stop();
                    tts.shutdown();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
