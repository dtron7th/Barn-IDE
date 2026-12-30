package com.sozinx.barnide;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/* A small web server for the open project, so Go Live can show it in Chrome.
   It listens on 127.0.0.1 only: nothing outside this device can reach it. Files are kept in memory
   (the page sends them, see LiveServerPlugin). Pages get a short script that reloads them after a save. */
class LiveServer {
    private static final String LIVE = "/__barn_live";
    private static final String SCRIPT = "<script>(function(){var v,s=new EventSource('" + LIVE + "');s.onmessage=function(e){if(v!==undefined&&v!==e.data)location.reload();v=e.data}})()</script>";
    private static final int MAX_CLIENTS = 64;

    private final Map<String, byte[]> files = new ConcurrentHashMap<>();
    private final Map<Socket, Boolean> open = new ConcurrentHashMap<>();
    private final Object bell = new Object();
    private long version = System.currentTimeMillis();
    private volatile ServerSocket server;

    /* starts on the wanted port, or the next free one; returns the port */
    synchronized int start(int want) throws IOException {
        if (server != null) return server.getLocalPort();
        IOException last = null;
        for (int i = 0; i < 12; i++) {
            ServerSocket s = new ServerSocket();
            try {
                s.setReuseAddress(true);
                s.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), i == 11 || want <= 0 ? 0 : want + i), 50);
                server = s;
                thread(() -> accept(s));
                return s.getLocalPort();
            } catch (IOException | IllegalArgumentException e) {
                last = e instanceof IOException ? (IOException) e : new IOException(e);
                try { s.close(); } catch (IOException ignored) { }
            }
        }
        throw last;
    }

    synchronized void stop() {
        ServerSocket s = server;
        server = null;
        if (s != null) { try { s.close(); } catch (IOException ignored) { } }
        for (Socket c : open.keySet()) { try { c.close(); } catch (IOException ignored) { } }
        synchronized (bell) { bell.notifyAll(); }
        files.clear();
    }

    boolean running() { return server != null; }
    int port() { ServerSocket s = server; return s == null ? 0 : s.getLocalPort(); }
    void clear() { files.clear(); }
    void put(String path, byte[] data) { files.put(path, data); }
    void remove(String path) { files.remove(path); }
    void reload() { synchronized (bell) { version++; bell.notifyAll(); } }

    private static void thread(Runnable r) { Thread t = new Thread(r, "barn-live"); t.setDaemon(true); t.start(); }

    private void accept(ServerSocket s) {
        while (server == s) {
            try {
                Socket c = s.accept();
                if (open.size() >= MAX_CLIENTS) { c.close(); continue; }
                open.put(c, true);
                thread(() -> {
                    try (Socket k = c) { k.setSoTimeout(15000); answer(k); }
                    catch (Throwable ignored) { /* the browser went away */ }
                    finally { open.remove(c); }
                });
            } catch (IOException e) { if (server != s) return; }
        }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != -1 && c != '\n'; ) { if (c != '\r') b.write(c); if (b.size() > 16384) throw new IOException("too long"); }
        return b.toString("ISO-8859-1");
    }

    private void answer(Socket k) throws IOException, InterruptedException {
        InputStream in = new BufferedInputStream(k.getInputStream());
        OutputStream out = k.getOutputStream();
        String[] req = line(in).split(" ");
        if (req.length < 2) return;
        Map<String, String> head = new HashMap<>();
        for (String l; !(l = line(in)).isEmpty() && head.size() < 100; ) { int i = l.indexOf(':'); if (i > 0) head.put(l.substring(0, i).trim().toLowerCase(Locale.ROOT), l.substring(i + 1).trim()); }
        // a website can't point its own name at this server and read the project
        String host = head.getOrDefault("host", "").replaceAll(":\\d+$", "");
        if (!host.equals("127.0.0.1") && !host.equals("localhost")) { send(out, 403, "text/plain", "Forbidden".getBytes(StandardCharsets.UTF_8), true, ""); return; }
        boolean body = !req[0].equals("HEAD");
        if (body && !req[0].equals("GET")) { send(out, 405, "text/plain", "Only GET works here".getBytes(StandardCharsets.UTF_8), true, ""); return; }
        String raw = req[1], query = "";
        int q = raw.indexOf('?');
        if (q >= 0) { query = raw.substring(q); raw = raw.substring(0, q); }
        if (raw.equals(LIVE)) { live(k, out); return; }
        String p;
        try { p = URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8").replaceFirst("^/+", ""); }
        catch (IllegalArgumentException e) { send(out, 400, "text/plain", new byte[0], body, ""); return; }

        byte[] d = files.get(p);
        if (d == null && (p.isEmpty() || p.endsWith("/"))) {
            if ((d = files.get(p + "index.html")) != null) p += "index.html";
            else if ((d = files.get(p + "index.htm")) != null) p += "index.htm";
        } else if (d == null && (files.containsKey(p + "/index.html") || files.containsKey(p + "/index.htm"))) {
            send(out, 302, "text/plain", new byte[0], body, "Location: /" + raw.replaceFirst("^/+", "") + "/" + query + "\r\n");
            return;
        }
        if (d == null) {
            String page = "<!DOCTYPE html><meta charset=utf-8><title>Not found</title><body style=\"font:16px sans-serif;padding:40px\"><h2>Not found</h2><p>" + esc(p) + " is not in this project.</p>" + SCRIPT;
            send(out, 404, "text/html; charset=utf-8", page.getBytes(StandardCharsets.UTF_8), body, "");
            return;
        }
        String type = type(p);
        if (type.startsWith("text/html")) { send(out, 200, type, withScript(d), body, ""); return; }
        // part of a file: video and audio players ask for this
        String r = head.get("range");
        if (r != null && r.matches("bytes=\\d*-\\d*") && r.length() > 7 && d.length > 0) {
            String[] ab = r.substring(6).split("-", -1);
            try {
                long a = ab[0].isEmpty() ? Math.max(0, d.length - Long.parseLong(ab[1])) : Long.parseLong(ab[0]);
                long b = ab[0].isEmpty() || ab[1].isEmpty() ? d.length - 1 : Math.min(d.length - 1, Long.parseLong(ab[1]));
                if (a > b) { send(out, 416, type, new byte[0], body, "Content-Range: bytes */" + d.length + "\r\n"); return; }
                send(out, 206, type, java.util.Arrays.copyOfRange(d, (int) a, (int) b + 1), body, "Accept-Ranges: bytes\r\nContent-Range: bytes " + a + "-" + b + "/" + d.length + "\r\n");
                return;
            } catch (NumberFormatException ignored) { /* send all of it */ }
        }
        send(out, 200, type, d, body, "Accept-Ranges: bytes\r\n");
    }

    /* keeps one line open to each page and tells it when something was saved */
    private void live(Socket k, OutputStream out) throws IOException, InterruptedException {
        out.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nretry: 1000\n\n".getBytes(StandardCharsets.UTF_8));
        long sent = -1;
        while (server != null && !k.isClosed()) {
            long v;
            synchronized (bell) { if (version == sent) bell.wait(10000); v = version; }
            out.write((v == sent ? ":\n\n" : "data: " + v + "\n\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
            sent = v;
        }
    }

    private static byte[] withScript(byte[] d) {
        String s = new String(d, StandardCharsets.ISO_8859_1); // keeps every byte as it is
        int i = s.toLowerCase(Locale.ROOT).lastIndexOf("</body>");
        return (i < 0 ? s + SCRIPT : s.substring(0, i) + SCRIPT + s.substring(i)).getBytes(StandardCharsets.ISO_8859_1);
    }

    private static void send(OutputStream out, int code, String type, byte[] d, boolean body, String extra) throws IOException {
        String word = code == 200 ? "OK" : code == 206 ? "Partial Content" : code == 302 ? "Found" : code == 404 ? "Not Found" : "Error";
        out.write(("HTTP/1.1 " + code + " " + word + "\r\nContent-Type: " + type + "\r\nContent-Length: " + d.length + "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n" + extra + "\r\n").getBytes(StandardCharsets.UTF_8));
        if (body) out.write(d);
        out.flush();
    }

    private static String esc(String s) { return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"); }

    private static String type(String p) {
        switch (p.substring(p.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)) {
            case "html": case "htm": return "text/html; charset=utf-8";
            case "css": return "text/css; charset=utf-8";
            case "js": case "mjs": case "cjs": return "text/javascript; charset=utf-8";
            case "json": case "map": case "webmanifest": return "application/json; charset=utf-8";
            case "svg": return "image/svg+xml";
            case "xml": return "application/xml; charset=utf-8";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "gif": return "image/gif";
            case "webp": return "image/webp";
            case "avif": return "image/avif";
            case "bmp": return "image/bmp";
            case "ico": return "image/x-icon";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "otf": return "font/otf";
            case "mp3": return "audio/mpeg";
            case "wav": return "audio/wav";
            case "ogg": return "audio/ogg";
            case "m4a": return "audio/mp4";
            case "mp4": return "video/mp4";
            case "webm": return "video/webm";
            case "pdf": return "application/pdf";
            case "wasm": return "application/wasm";
            case "gltf": return "model/gltf+json";
            case "glb": return "model/gltf-binary";
            case "txt": case "md": case "csv": case "ts": case "py": case "scss": return "text/plain; charset=utf-8";
            default: return "application/octet-stream";
        }
    }
}
