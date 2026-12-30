package com.sozinx.barnide;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;

/* Go Live: serves the open project on this device (LiveServer) and opens it in Chrome.
   LiveService keeps it on while you use other apps. Used by www/js/live-server.js. */
@CapacitorPlugin(name = "LiveServer", permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class LiveServerPlugin extends Plugin {

    private final LiveServer server = LiveService.SERVER;
    private final Runnable stopped = () -> notifyListeners("stopped", new JSObject());

    @Override
    public void load() { LiveService.onStopped = stopped; }

    /* ask: Go Live was tapped, so ask once to show the "Live Server is on" notification. It works without it too. */
    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && Boolean.TRUE.equals(call.getBoolean("ask", false))) {
            PermissionState p = getPermissionState("notifications");
            if (p != PermissionState.GRANTED && p != PermissionState.DENIED) { requestPermissionForAlias("notifications", call, "asked"); return; }
        }
        begin(call);
    }

    @PermissionCallback
    private void asked(PluginCall call) { begin(call); }

    private void begin(PluginCall call) {
        try {
            server.clear();
            int port = server.start(call.getInt("port", 5500));
            LiveService.start(getContext(), port);
            JSObject o = new JSObject();
            o.put("port", port);
            call.resolve(o);
        } catch (Throwable t) { call.reject(t.getMessage() != null ? t.getMessage() : t.toString()); }
    }

    @PluginMethod
    public void put(PluginCall call) {
        String path = call.getString("path"), text = call.getString("text"), b64 = call.getString("b64");
        if (path == null) { call.reject("No path"); return; }
        try {
            server.put(path, b64 != null ? Base64.decode(b64, Base64.DEFAULT) : (text == null ? "" : text).getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Throwable t) { call.reject("Could not read " + path); }
    }

    @PluginMethod
    public void remove(PluginCall call) { String p = call.getString("path"); if (p != null) server.remove(p); call.resolve(); }

    @PluginMethod
    public void reload(PluginCall call) { server.reload(); call.resolve(); }

    @PluginMethod
    public void stop(PluginCall call) { LiveService.stop(getContext()); call.resolve(); }

    /* the port of a server that is still on from before the app's window was closed, or 0 */
    @PluginMethod
    public void status(PluginCall call) { JSObject o = new JSObject(); o.put("port", server.port()); call.resolve(o); }

    /* opens a page of the running server; beside = next to Barn IDE (split screen) where Android allows it */
    @PluginMethod
    public void open(PluginCall call) {
        if (!server.running()) { call.reject("The server is not running"); return; }
        Uri url = Uri.parse("http://127.0.0.1:" + server.port() + "/" + call.getString("path", ""));
        boolean beside = Boolean.TRUE.equals(call.getBoolean("beside", true));
        getActivity().runOnUiThread(() -> {
            for (String app : new String[] {"com.android.chrome", null}) { // no Chrome: the tablet's own browser
                Intent i = new Intent(Intent.ACTION_VIEW, url);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | (beside ? Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT : 0));
                if (app != null) i.setPackage(app);
                try { getActivity().startActivity(i); call.resolve(); return; }
                catch (ActivityNotFoundException ignored) { /* try the next one */ }
                catch (Throwable t) { call.reject(t.getMessage() != null ? t.getMessage() : t.toString()); return; }
            }
            call.reject("No web browser found on this device");
        });
    }

    @Override
    protected void handleOnDestroy() { if (LiveService.onStopped == stopped) LiveService.onStopped = null; } // the server stays on
}
