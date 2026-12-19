package com.sozinx.barnide;

import android.os.Bundle;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Barn IDE's own Android features: Save dialogs and folder import (see BarnFilesPlugin)
        registerPlugin(BarnFilesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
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
}
