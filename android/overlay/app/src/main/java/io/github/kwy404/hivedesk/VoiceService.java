package io.github.kwy404.hivedesk;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps a spoken conversation going with the screen off or locked: a foreground service of type microphone
 * with an ongoing notification ("HiveDesk is listening") that opens the app or ends the conversation, and a
 * partial wake lock so the phone keeps answering. The texts come from the web app (its language).
 */
public class VoiceService extends Service {
    static final String ACTION_START = "io.github.kwy404.hivedesk.VOICE_START";
    static final String ACTION_END = "io.github.kwy404.hivedesk.VOICE_END";
    private static final String CHANNEL = "voice";
    private static final int ID = 4711;

    interface EndListener {
        void onEnd();
    }

    private static volatile EndListener endListener = null;
    private PowerManager.WakeLock wake = null;

    static void setEndListener(EndListener l) {
        endListener = l;
    }

    static void start(Context ctx, String title, String text, String endLabel) {
        Intent i = new Intent(ctx, VoiceService.class).setAction(ACTION_START)
            .putExtra("title", title).putExtra("text", text).putExtra("end", endLabel);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, VoiceService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_END.equals(intent.getAction())) {
            EndListener l = endListener;
            if (l != null) l.onEnd();
            stopSelf();
            return START_NOT_STICKY;
        }
        String title = intent != null ? intent.getStringExtra("title") : null;
        String text = intent != null ? intent.getStringExtra("text") : null;
        String end = intent != null ? intent.getStringExtra("end") : null;
        Notification n = build(title == null ? "HiveDesk" : title, text == null ? "" : text, end == null ? "End" : end);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(ID, n);
        } catch (Exception e) {
            // Android refused (the app was not in the foreground): the conversation works while the screen is on.
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HiveDesk:voice");
                wake.setReferenceCounted(false);
                wake.acquire(60L * 60 * 1000);
            }
        }
        return START_NOT_STICKY;
    }

    private Notification build(String title, String text, String endLabel) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        int imm = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, open, imm | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent endPi = PendingIntent.getService(this, 1, new Intent(this, VoiceService.class).setAction(ACTION_END), imm | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(openPi)
            .setCategory(Notification.CATEGORY_CALL)
            .addAction(new Notification.Action.Builder(null, endLabel, endPi).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        wake = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
