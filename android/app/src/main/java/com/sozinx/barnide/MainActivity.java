package com.sozinx.barnide;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.KeyEvent;
import android.view.InputDevice;
import android.util.Log;
import android.os.SystemClock;
import android.view.View;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private String lastInsets = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Barn IDE's own Android features: Save dialogs and folder import (see BarnFilesPlugin)
        registerPlugin(BarnFilesPlugin.class);
        // one update file in Downloads instead of a new copy every update (see ApkUpdatePlugin)
        registerPlugin(ApkUpdatePlugin.class);
        // the start window over the home screen (see StartWindowPlugin)
        registerPlugin(StartWindowPlugin.class);
        // Go Live in Chrome (see LiveServerPlugin)
        registerPlugin(LiveServerPlugin.class);
        super.onCreate(savedInstanceState);
        // Capacitor switched to its own theme above, and repaints the window with that theme's background a moment later
        setTheme(R.style.AppTheme_StartWindow);
        EdgeToEdge.enable(this);
        paint(Color.TRANSPARENT);
        // if the page never shows its start window, don't leave an invisible app over the home screen
        giveUp.postDelayed(this::startWindowDone, 15000);

        WebView wv = bridge.getWebView();
        // Android's system font size would otherwise blow up every bit of text in the app
        // (and make the code editor's lines overlap). Barn IDE has its own Settings > UI Scale for that.
        wv.getSettings().setTextZoom(100);
        wv.getSettings().setSupportZoom(false);

        // Tell the page how much of it sits under the status bar, navigation bar or taskbar,
        // so the title bar and status bar aren't covered.
        wv.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> pushInsets());
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                lastInsets = "";
                pushInsets();
            }
        });
        wv.post(this::pushInsets);

        // The live preview runs on a service worker. Its requests skip the normal page loader,
        // so hand them to Capacitor's local server too, or the preview can't start.
        try {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    return bridge != null && bridge.getLocalServer() != null ? bridge.getLocalServer().shouldInterceptRequest(request) : null;
                }
            });
        } catch (Throwable ignored) {
            // without it the preview falls back to its blob mode
        }
    }

    // ================= start window (see StartWindowPlugin) =================
    private final Handler giveUp = new Handler(Looper.getMainLooper());
    private boolean floating = true;

    private void paint(int color) {
        getWindow().setBackgroundDrawable(new ColorDrawable(color));
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().setBackgroundColor(color);
    }

    void startWindowReady() { giveUp.removeCallbacksAndMessages(null); }

    void startWindowDone() { // the editor opens: a normal, solid app from here on
        giveUp.removeCallbacksAndMessages(null);
        if (!floating || isFinishing()) return;
        floating = false;
        setTheme(R.style.AppTheme_NoActionBar);
        paint(Color.parseColor("#181818"));
        if (Build.VERSION.SDK_INT >= 30) setTranslucent(false); // the home screen behind can rest now
    }

    @Override
    public void onDestroy() {
        giveUp.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public void onResume() {
        super.onResume();
        lastInsets = "";
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().post(this::pushInsets);
    }

    private void pushInsets() {
        try {
            WebView wv = bridge == null ? null : bridge.getWebView();
            if (wv == null) return;
            WindowInsetsCompat wi = ViewCompat.getRootWindowInsets(wv);
            if (wi == null) return;
            Insets in = wi.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            View root = wv.getRootView();
            int[] at = new int[2];
            wv.getLocationInWindow(at);
            int w = wv.getWidth(), h = wv.getHeight(), rw = root.getWidth(), rh = root.getHeight();
            if (w == 0 || h == 0) return;
            // only the part of each bar that actually covers the web view (none if Android already made room for it)
            int top = Math.max(0, in.top - at[1]);
            int left = Math.max(0, in.left - at[0]);
            int bottom = Math.max(0, (at[1] + h) - (rh - in.bottom));
            int right = Math.max(0, (at[0] + w) - (rw - in.right));
            float d = getResources().getDisplayMetrics().density;
            String js = String.format(Locale.US,
                "(function(s){s.setProperty('--barn-it','%.1fpx');s.setProperty('--barn-ir','%.1fpx');s.setProperty('--barn-ib','%.1fpx');s.setProperty('--barn-il','%.1fpx');})(document.documentElement.style)",
                top / d, right / d, bottom / d, left / d);
            if (js.equals(lastInsets)) return;
            lastInsets = js;
            wv.evaluateJavascript(js, null);
        } catch (Throwable ignored) {
            // the page keeps using the browser's own safe areas
        }
    }

    // ================= mouse middle button (wheel click) =================
    // Pressing the wheel on a mouse is used for navigation (pan / orbit). Android can also turn a wheel click
    // that the page did not "use up" into a system key (Back or Menu), which closed or hid the app, and a
    // bad input event must never take the whole app down. So: remember when the middle button is pressed,
    // swallow the system keys Android makes from it, and catch anything that goes wrong while handing
    // mouse events to the page.
    private long middleAt = 0;
    private boolean middleDown = false;

    private void noteMiddle(MotionEvent e) {
        if (e == null) return;
        try {
            boolean pressed = (e.getButtonState() & MotionEvent.BUTTON_TERTIARY) != 0;
            if (android.os.Build.VERSION.SDK_INT >= 23 && e.getActionButton() == MotionEvent.BUTTON_TERTIARY) pressed = true;
            if (pressed) middleAt = SystemClock.uptimeMillis();
            int a = e.getActionMasked();
            if (pressed && (a == MotionEvent.ACTION_DOWN || a == MotionEvent.ACTION_BUTTON_PRESS || a == MotionEvent.ACTION_MOVE)) middleDown = true;
            if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL
                || (a == MotionEvent.ACTION_BUTTON_RELEASE && (e.getButtonState() & MotionEvent.BUTTON_TERTIARY) == 0)) {
                if (middleDown) middleAt = SystemClock.uptimeMillis();
                middleDown = false;
            }
        } catch (Throwable ignored) { }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        noteMiddle(e);
        try {
            return super.dispatchTouchEvent(e);
        } catch (Throwable t) {
            Log.w("MiddleMouse", "touch/mouse event failed", t);
            return true;
        }
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) {
        noteMiddle(e);
        try {
            return super.dispatchGenericMotionEvent(e);
        } catch (Throwable t) {
            Log.w("MiddleMouse", "mouse event failed", t);
            return true;
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        // Esc key: give it to the page (close a menu, cancel a command...) and stop there. Android otherwise
        // turns an Esc the page didn't use into Back, and Back hides the app.
        if (k == KeyEvent.KEYCODE_ESCAPE) {
            try { super.dispatchKeyEvent(e); } catch (Throwable ignored) { }
            return true;
        }
        // a Back that Android made up from another key (Esc on some keyboards) is not a real Back press
        if (k == KeyEvent.KEYCODE_BACK && (e.getFlags() & KeyEvent.FLAG_FALLBACK) != 0) return true;
        if (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_MENU || k == KeyEvent.KEYCODE_APP_SWITCH) {
            boolean fromMouse = (e.getSource() & InputDevice.SOURCE_MOUSE) == InputDevice.SOURCE_MOUSE;
            boolean byWheel = middleDown || SystemClock.uptimeMillis() - middleAt < 600;
            // a wheel click is navigation, not Back / Menu (a real Back key or gesture still works)
            if (byWheel || (fromMouse && k != KeyEvent.KEYCODE_BACK)) return true;
        }
        return super.dispatchKeyEvent(e);
    }
}
