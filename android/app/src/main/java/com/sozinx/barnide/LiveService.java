package com.sozinx.barnide;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/* Keeps the live server on after you leave Barn IDE. Android pauses or closes apps that aren't on the
   screen, except ones with a service like this, which shows a notification while it runs.
   The notification has a Stop button. Started and stopped by LiveServerPlugin. */
public class LiveService extends Service {
    private static final String CHANNEL = "live-server", STOP = "com.sozinx.barnide.STOP_LIVE", PORT = "port";
    private static final int ID = 5500;

    /* one server for the whole app, so it outlives the app's window */
    static final LiveServer SERVER = new LiveServer();
    /* tells the page that the server was turned off from the notification */
    static volatile Runnable onStopped;

    /* The app is on the screen when Go Live is tapped, so a plain start is allowed */
    static void start(Context c, int port) {
        try { c.startService(new Intent(c, LiveService.class).putExtra(PORT, port)); }
        catch (RuntimeException e) { Log.w("BarnIDE", "The live server only runs while Barn IDE is open", e); }
    }

    static void stop(Context c) {
        SERVER.stop();
        c.stopService(new Intent(c, LiveService.class));
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        if (i == null || STOP.equals(i.getAction()) || !SERVER.running()) {
            boolean was = SERVER.running();
            SERVER.stop();
            stopSelf();
            Runnable r = onStopped;
            if (was && r != null) r.run();
            return START_NOT_STICKY;
        }
        try {
            ServiceCompat.startForeground(this, ID, notice(i.getIntExtra(PORT, 0)), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } catch (RuntimeException e) { Log.w("BarnIDE", "The live server only runs while Barn IDE is open", e); }
        return START_NOT_STICKY;
    }

    private Notification notice(int port) {
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Live Server", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shown while Go Live is on");
        ch.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(ch);
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, LiveService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_live)
            .setContentTitle("Live Server is on")
            .setContentText("http://127.0.0.1:" + port)
            .setContentIntent(open)
            .addAction(0, "Stop", stop)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    @Override
    public void onDestroy() { SERVER.stop(); super.onDestroy(); }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
