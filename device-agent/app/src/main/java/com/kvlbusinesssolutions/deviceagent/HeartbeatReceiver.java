package com.kvlbusinesssolutions.deviceagent;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

/**
 * Wakes the agent for its next heartbeat. A Handler delay alone stalls once the screen is off: its clock
 * (uptimeMillis) stops while the CPU sleeps, so a locked phone stopped syncing for hours and showed "offline".
 * An allow-while-idle alarm fires even in Doze (Android caps it to roughly once per ~9 min there), wakes the CPU and
 * pokes the running service — or restarts it if Android killed it.
 */
public class HeartbeatReceiver extends BroadcastReceiver {
    private static final String TAG = "MaxnessAgent";
    static final String ACTION = "com.kvlbusinesssolutions.deviceagent.HEARTBEAT";

    /** Arms (or re-arms) the single heartbeat alarm, delayMs from now. */
    public static void schedule(Context ctx, long delayMs) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(ctx.getApplicationContext(), HeartbeatReceiver.class).setAction(ACTION);
        PendingIntent pi = PendingIntent.getBroadcast(ctx.getApplicationContext(), 0, i,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        long at = SystemClock.elapsedRealtime() + delayMs;
        try {
            boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
            if (exact) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi);
            else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi);
        } catch (Exception e) {
            Log.w(TAG, "heartbeat schedule failed: " + e);
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!new Prefs(context).enrolled()) return;
        if (AgentService.poke()) return; // service alive: run a sync now on its own thread
        try {
            AgentService.start(context);  // killed: an exact / allow-while-idle alarm may start a foreground service
        } catch (Exception e) {
            Log.w(TAG, "agent restart from alarm failed: " + e);
            schedule(context, Config.SYNC_INTERVAL_MS); // keep trying
        }
    }
}
