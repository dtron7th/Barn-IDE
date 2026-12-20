package com.sozinx.barnide;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/* One update file instead of a new one every time.
   The updater used to hand the GitHub APK link to the browser, and the browser saved every update as a new
   file: NAME.apk, NAME (1).apk, NAME (2).apk ... This plugin downloads the APK with Android's own download
   manager into Downloads under one fixed name (BarnIDE-update.apk). Before each new download it deletes the last one,
   so that single file always holds the newest version. */
@CapacitorPlugin(name = "ApkUpdate")
public class ApkUpdatePlugin extends Plugin {

    private static final String PREFS = "apk_update";

    private DownloadManager dm() { return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE); }
    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String name = call.getString("fileName", "BarnIDE-update.apk");
        String title = call.getString("title", name);
        if (url == null || url.isEmpty()) { call.reject("No download address"); return; }
        try {
            // remove the last update file (the download manager deletes its file too)
            long old = prefs().getLong("id", -1);
            if (old != -1) { try { dm().remove(old); } catch (Throwable ignored) { } }
            try {
                File f = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), name);
                if (f.exists()) { f.delete(); }
            } catch (Throwable ignored) { }

            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.setTitle(title);
            r.setDescription("Tap to install the update");
            r.setMimeType("application/vnd.android.package-archive");
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            long id = dm().enqueue(r);
            prefs().edit().putLong("id", id).putString("name", name).apply();
            JSObject o = new JSObject();
            o.put("id", id);
            call.resolve(o);
        } catch (Throwable t) {
            call.reject(t.getMessage() != null ? t.getMessage() : t.toString());
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject o = new JSObject();
        long id = prefs().getLong("id", -1);
        o.put("state", "none");
        if (id == -1) { call.resolve(o); return; }
        Cursor c = null;
        try {
            c = dm().query(new DownloadManager.Query().setFilterById(id));
            if (c != null && c.moveToFirst()) {
                int st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                o.put("bytes", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)));
                o.put("total", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)));
                o.put("state", st == DownloadManager.STATUS_SUCCESSFUL ? "done" : st == DownloadManager.STATUS_FAILED ? "failed" : "running");
                if (st == DownloadManager.STATUS_FAILED) { o.put("reason", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))); }
            }
            call.resolve(o);
        } catch (Throwable t) {
            call.reject(t.getMessage() != null ? t.getMessage() : t.toString());
        } finally {
            if (c != null) { c.close(); }
        }
    }

    // opens the Downloads list, where the one update file sits; tapping it installs the update
    @PluginMethod
    public void openDownloads(PluginCall call) {
        try {
            Intent i = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Throwable t) {
            call.reject(t.getMessage() != null ? t.getMessage() : t.toString());
        }
    }
}
