package io.github.kwy404.hivedesk;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import com.getcapacitor.JSObject;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The phone's notifications, for "Show my notifications on the computer". Android hands them to this service
 * only after the person turned on notification access for HiveDesk in the phone settings. Nothing is kept on
 * disk: the last notifications are held in memory so an answer typed on the computer can be sent through the
 * notification's own reply action, and each one goes to the web app (HiveNativePlugin event "phoneAlert"),
 * which sends it to the paired computer only while the person allowed it there.
 * Skipped: HiveDesk's own notifications, ongoing ones (music, navigation, downloads) and group summaries.
 */
public class HiveAlertListener extends NotificationListenerService {
    static volatile HiveAlertListener running = null;
    static volatile boolean forward = false;
    private static final int KEEP = 60;
    private static final Map<String, StatusBarNotification> recent = new LinkedHashMap<String, StatusBarNotification>(KEEP, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, StatusBarNotification> e) { return size() > KEEP; }
    };

    @Override
    public void onListenerConnected() { running = this; }

    @Override
    public void onListenerDisconnected() { if (running == this) running = null; }

    private boolean skip(StatusBarNotification sbn) {
        if (sbn == null) return true;
        if (getPackageName().equals(sbn.getPackageName())) return true;
        Notification n = sbn.getNotification();
        if (n == null) return true;
        if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0) return true;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return true;
        return false;
    }

    private String appName(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return String.valueOf(pm.getApplicationLabel(ai));
        } catch (Exception e) {
            return pkg;
        }
    }

    private static Notification.Action replyAction(Notification n) {
        if (n.actions == null) return null;
        for (Notification.Action a : n.actions) {
            RemoteInput[] ri = a.getRemoteInputs();
            if (ri != null && ri.length > 0 && a.actionIntent != null) return a;
        }
        return null;
    }

    private static String cut(CharSequence s, int max) {
        if (s == null) return "";
        String v = s.toString();
        return v.length() > max ? v.substring(0, max) : v;
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (!forward || skip(sbn)) return;
        Notification n = sbn.getNotification();
        Bundle ex = n.extras;
        CharSequence title = ex != null ? ex.getCharSequence(Notification.EXTRA_TITLE) : null;
        CharSequence text = ex != null ? ex.getCharSequence(Notification.EXTRA_BIG_TEXT) : null;
        if (text == null && ex != null) text = ex.getCharSequence(Notification.EXTRA_TEXT);
        synchronized (recent) { recent.put(sbn.getKey(), sbn); }
        JSObject o = new JSObject();
        o.put("kind", "post");
        o.put("key", cut(sbn.getKey(), 200));
        o.put("pkg", cut(sbn.getPackageName(), 120));
        o.put("app", cut(appName(sbn.getPackageName()), 60));
        o.put("title", cut(title, 160));
        o.put("text", cut(text, 2000));
        o.put("at", sbn.getPostTime());
        o.put("canReply", replyAction(n) != null);
        HiveNativePlugin.alert(o);
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        if (sbn == null) return;
        boolean known;
        synchronized (recent) { known = recent.remove(sbn.getKey()) != null; }
        if (!forward || !known) return;
        JSObject o = new JSObject();
        o.put("kind", "remove");
        o.put("key", cut(sbn.getKey(), 200));
        HiveNativePlugin.alert(o);
    }

    /** Sends a text through the notification's reply action. False when it has none or it is gone. */
    static boolean reply(String key, String text) {
        HiveAlertListener self = running;
        StatusBarNotification sbn;
        synchronized (recent) { sbn = recent.get(key); }
        if (self == null || sbn == null) return false;
        Notification.Action a = replyAction(sbn.getNotification());
        if (a == null) return false;
        Intent fill = new Intent();
        Bundle results = new Bundle();
        for (RemoteInput ri : a.getRemoteInputs()) results.putCharSequence(ri.getResultKey(), text);
        RemoteInput.addResultsToIntent(a.getRemoteInputs(), fill, results);
        try {
            a.actionIntent.send(self, 0, fill);
            return true;
        } catch (PendingIntent.CanceledException e) {
            return false;
        }
    }

    /** Clears the notification on the phone too (Dismiss on the computer). */
    static boolean dismiss(String key) {
        HiveAlertListener self = running;
        if (self == null) return false;
        try {
            self.cancelNotification(key);
            synchronized (recent) { recent.remove(key); }
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
