package com.sozinx.barnide;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Save dialogs (Export ZIP, Download) and Import Folder for Barn IDE.
 * Used from www/js/android.js as Capacitor.registerPlugin('BarnFiles').
 */
@CapacitorPlugin(name = "BarnFiles")
public class BarnFilesPlugin extends Plugin {

    private static final long MAX_FILE = 8L * 1024 * 1024;
    private byte[] pendingData;

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "file");
        String mime = call.getString("mime", "application/octet-stream");
        String data = call.getString("data", "");
        try {
            pendingData = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Bad file data");
            return;
        }
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            r.put("saved", false);
            r.put("cancelled", true);
            pendingData = null;
            call.resolve(r);
            return;
        }
        try (OutputStream os = getContext().getContentResolver().openOutputStream(result.getData().getData())) {
            os.write(pendingData);
            r.put("saved", true);
        } catch (Exception e) {
            r.put("saved", false);
        }
        pendingData = null;
        call.resolve(r);
    }

    /** The installed version, for the update window (backup for the App plugin's getInfo). */
    @PluginMethod
    public void appInfo(PluginCall call) {
        try {
            android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("version", pi.versionName);
            r.put("build", String.valueOf(android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No version info", e);
        }
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderResult");
    }

    @ActivityCallback
    private void folderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject r = new JSObject();
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        final Uri tree = result.getData().getData();
        new Thread(() -> readTree(call, tree)).start();
    }

    /** Walks the chosen folder and sends each file to the page as base64 ("folderFile" events). */
    private void readTree(PluginCall call, Uri tree) {
        try {
            String rootId = DocumentsContract.getTreeDocumentId(tree);
            String rootName = "Imported";
            Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, rootId);
            try (Cursor c0 = getContext().getContentResolver().query(root, new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
                if (c0 != null && c0.moveToFirst()) rootName = c0.getString(0);
            }
            List<String[]> files = new ArrayList<>();
            List<String[]> stack = new ArrayList<>();
            stack.add(new String[] { rootId, "" });
            while (!stack.isEmpty() && files.size() < 5000) {
                String[] cur = stack.remove(stack.size() - 1);
                Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, cur[0]);
                try (Cursor c = getContext().getContentResolver().query(kids, new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE }, null, null, null)) {
                    if (c == null) continue;
                    while (c.moveToNext()) {
                        String id = c.getString(0), name = c.getString(1), mt = c.getString(2);
                        long size = c.isNull(3) ? 0 : c.getLong(3);
                        String rel = cur[1].isEmpty() ? name : cur[1] + "/" + name;
                        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mt)) {
                            if (!name.equals(".git") && !name.equals("node_modules")) stack.add(new String[] { id, rel });
                        } else if (size <= MAX_FILE) {
                            files.add(new String[] { rel, id });
                        }
                    }
                }
            }
            int n = 0;
            for (String[] f : files) {
                n++;
                byte[] bytes = readAll(DocumentsContract.buildDocumentUriUsingTree(tree, f[1]));
                if (bytes == null) continue;
                JSObject e = new JSObject();
                e.put("path", f[0]);
                e.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
                e.put("n", n);
                e.put("total", files.size());
                notifyListeners("folderFile", e);
            }
            JSObject r = new JSObject();
            r.put("name", rootName);
            r.put("count", files.size());
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Couldn't read that folder" : e.getMessage());
        }
    }

    private byte[] readAll(Uri u) {
        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int r;
            while ((r = in.read(buf)) > 0) bo.write(buf, 0, r);
            return bo.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }
}
