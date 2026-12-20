package com.sozinx.barnide;

import android.os.Bundle;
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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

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
}
