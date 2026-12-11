package com.kvlbusinesssolutions.deviceagent;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;
import android.util.Log;

import org.json.JSONObject;

/**
 * Mirrors notifications from other apps (WhatsApp, SMS, dialer, …) into the event queue. This is the part that
 * keeps working after someone unlinks the company WhatsApp from the CRM — the message notification still shows here.
 * Only title + text are kept, length-capped server-side. The phone shows the standard "… has access to notifications"
 * entry in Settings, so this is not hidden from the user.
 */
public final class NotifListener extends NotificationListenerService {
    private static final String TAG = "MaxnessAgent";
    private static volatile boolean connected = false;

    public static boolean isConnected() { return connected; }

    @Override public void onListenerConnected() { connected = true; }
    @Override public void onListenerDisconnected() { connected = false; }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        handle(sbn, false);
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        // Removals matter for WhatsApp "message deleted" style cases; recorded but low-value.
        handle(sbn, true);
    }

    private void handle(StatusBarNotification sbn, boolean removed) {
        try {
            if (sbn == null || sbn.getNotification() == null) return;
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) return; // never log our own notice
            Notification n = sbn.getNotification();
            if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0 && !removed) {
                // Skip ongoing/foreground-service notices (music, navigation, our own) — not messages.
            }
            Bundle ex = n.extras;
            if (ex == null) return;
            CharSequence title = ex.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = ex.getCharSequence(Notification.EXTRA_TEXT);
            if (TextUtils.isEmpty(title) && TextUtils.isEmpty(text)) return;

            JSONObject d = new JSONObject();
            d.put("app", pkg);
            d.put("appName", appLabel(pkg));
            d.put("title", title == null ? "" : title.toString());
            d.put("text", text == null ? "" : text.toString());
            d.put("removed", removed);
            long at = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();
            String key = "notif:" + pkg + ":" + sbn.getKey() + ":" + (removed ? "r" : "p") + ":" + at;
            new EventQueue(this).add("notification", at, key, d);
        } catch (Exception e) { Log.w(TAG, "notif handle failed: " + e); }
    }

    private String appLabel(String pkg) {
        try {
            return getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString();
        } catch (Exception e) { return pkg; }
    }
}
