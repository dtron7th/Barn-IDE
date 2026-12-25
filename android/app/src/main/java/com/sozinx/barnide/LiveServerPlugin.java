package com.sozinx.barnide;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;

/* Go Live: serves the open project on this device (LiveServer) and opens it in Chrome.
   Used by www/js/live-server.js. */
@CapacitorPlugin(name = "LiveServer")
public class LiveServerPlugin extends Plugin {

    private final LiveServer server = new LiveServer();
    private int port = 0;

    @PluginMethod
    public void start(PluginCall call) {
        try {
            server.clear();
            port = server.start(call.getInt("port", 5500));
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
    public void stop(PluginCall call) { server.stop(); call.resolve(); }

    /* opens a page of the running server; beside = next to Barn IDE (split screen) where Android allows it */
    @PluginMethod
    public void open(PluginCall call) {
        if (!server.running()) { call.reject("The server is not running"); return; }
        Uri url = Uri.parse("http://127.0.0.1:" + port + "/" + call.getString("path", ""));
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
    protected void handleOnDestroy() { server.stop(); }
}
