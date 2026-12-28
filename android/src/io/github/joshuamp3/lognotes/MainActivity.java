package io.github.joshuamp3.lognotes;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Opens the live Log Notes site, so testers get each site update without a new app. */
public class MainActivity extends Activity {
    static final String HOST = "joshuamp3.github.io", PATH = "/Log-Notes/";
    static final String HOME = "https://" + HOST + PATH;
    private static final int PICK_FILE = 1;

    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private View offline;
    private String bridge;
    private boolean failed;
    private ValueCallback<Uri[]> picking;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getPreferences(MODE_PRIVATE);
        bridge = readAsset("bridge.js");
        root = new FrameLayout(this);
        setContentView(root);
        offline = offlineView();
        // The color from last time, so a dark log doesn't open with a light flash.
        showBarColor(prefs.getInt("bar", getColor(R.color.desk)));
        openWeb(HOME);
    }

    private void openWeb(String url) {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "LogNotesApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());
        root.removeAllViews();
        root.addView(web, full());
        root.addView(offline, full());
        offline.setVisibility(View.GONE);
        web.loadUrl(url);
    }

    static boolean isSite(Uri u) {
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost())
                && u.getPath() != null && (u.getPath() + "/").startsWith(PATH);
    }

    /** Opens a link over the app, in a browser tab where the browser has them. */
    private void openOutside(Uri u) {
        Intent i = new Intent(Intent.ACTION_VIEW, u);
        if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
            Bundle tab = new Bundle();
            tab.putBinder("android.support.customtabs.extra.SESSION", null);
            i.putExtras(tab);
        } else if (!"mailto".equals(u.getScheme())) {
            return;
        }
        start(i);
    }

    private void start(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            say("No app on this phone can open that.");
        }
    }

    private void say(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    @Override
    public void onBackPressed() {
        if (offline.getVisibility() != View.VISIBLE && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_FILE || picking == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) {
                files = new Uri[many.getItemCount()];
                for (int n = 0; n < files.length; n++) files[n] = many.getItemAt(n).getUri();
            } else if (data.getData() != null) {
                files = new Uri[] {data.getData()};
            }
        }
        picking.onReceiveValue(files);
        picking = null;
    }

    private class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (isSite(r.getUrl())) return false;
            openOutside(r.getUrl());
            return true;
        }

        @Override
        public void onPageStarted(WebView v, String url, Bitmap icon) {
            failed = false;
        }

        @Override
        public void onPageCommitVisible(WebView v, String url) {
            addBridge(v);
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            addBridge(v);
            if (!failed) offline.setVisibility(View.GONE);
        }

        private void addBridge(WebView v) {
            if (!failed) v.evaluateJavascript(bridge, null);
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            failed = true;
            offline.setVisibility(View.VISIBLE);
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            v.destroy();
            openWeb(HOME);
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        /** Links that ask for a new tab, such as the terms on the sign-up page, open over the app and leave the page as it is. */
        @Override
        public boolean onCreateWindow(WebView v, boolean dialog, boolean tapped, Message result) {
            if (!tapped) return false;
            final WebView catcher = new WebView(MainActivity.this);
            catcher.setWebViewClient(new WebViewClient() {
                private boolean done;

                private void open(Uri u) {
                    if (done) return;
                    done = true;
                    openOutside(u);
                    catcher.post(new Runnable() {
                        @Override
                        public void run() {
                            catcher.destroy();
                        }
                    });
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                    open(r.getUrl());
                    return true;
                }

                @Override
                public void onPageStarted(WebView w, String url, Bitmap icon) {
                    if ("about:blank".equals(url)) return;
                    w.stopLoading();
                    open(Uri.parse(url));
                }
            });
            ((WebView.WebViewTransport) result.obj).setWebView(catcher);
            result.sendToTarget();
            return true;
        }

        /** Every file type is offered, because phones often label a CSV or a backup wrongly. The site checks what's inside. */
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picking != null) picking.onReceiveValue(null);
            picking = cb;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(i, PICK_FILE);
            } catch (ActivityNotFoundException e) {
                picking = null;
                say("No app on this phone can pick files.");
                return false;
            }
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView v, String url, String text, final JsResult r) {
            new AlertDialog.Builder(MainActivity.this).setMessage(text)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface d, int which) {
                            r.confirm();
                        }
                    })
                    .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface d, int which) {
                            r.cancel();
                        }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface d) {
                            r.cancel();
                        }
                    })
                    .show();
            return true;
        }
    }

    /** What bridge.js can call. These run off the main thread. */
    public class Bridge {
        @JavascriptInterface
        public void save(String name, String type, String data) {
            tell(store(name, type, data) != null ? "Saved in your Downloads folder." : "The file couldn’t be saved.");
        }

        @JavascriptInterface
        public void saveFailed() {
            tell("The file couldn’t be saved.");
        }

        @JavascriptInterface
        public void shareFile(String name, String type, String data) {
            final Uri file = store(name, type, data);
            if (file == null) {
                saveFailed();
                return;
            }
            Intent i = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, file)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(ClipData.newRawUri(name, file));
            share(i);
        }

        @JavascriptInterface
        public void shareText(String text) {
            share(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text));
        }

        @JavascriptInterface
        public void copy(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Log Notes", text));
                }
            });
        }

        @JavascriptInterface
        public void barColor(final String color) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        int c = Color.parseColor(color);
                        prefs.edit().putInt("bar", c).apply();
                        showBarColor(c);
                    } catch (IllegalArgumentException e) {
                        // Not a color Android can read, so the bar stays as it is.
                    }
                }
            });
        }

        private void share(final Intent i) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    start(Intent.createChooser(i, null));
                }
            });
        }

        private void tell(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    say(text);
                }
            });
        }

        private Uri store(String name, String type, String data) {
            return Downloads.save(getContentResolver(), name, type, Base64.decode(data, Base64.DEFAULT));
        }
    }

    private void showBarColor(int c) {
        root.setBackgroundColor(c);
        getWindow().setStatusBarColor(c);
        getWindow().setNavigationBarColor(c);
        boolean light = Color.luminance(c) > 0.4f;
        getWindow().getDecorView().setSystemUiVisibility(light
                ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
    }

    private View offlineView() {
        float dp = getResources().getDisplayMetrics().density;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding((int) (32 * dp), 0, (int) (32 * dp), 0);
        box.setBackgroundColor(getColor(R.color.desk));
        box.setClickable(true);
        TextView text = new TextView(this);
        text.setText("Log Notes needs the internet, and this phone can’t reach it right now.");
        text.setTextSize(18);
        text.setTextColor(0xFF091726);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, 0, 0, (int) (20 * dp));
        Button again = new Button(this);
        again.setText("Try again");
        again.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                web.reload();
            }
        });
        box.addView(text);
        box.addView(again, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return box;
    }

    private static FrameLayout.LayoutParams full() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[8192];
            for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
