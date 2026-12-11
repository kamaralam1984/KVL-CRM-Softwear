package com.kvlbusinesssolutions.deviceagent;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The always-on heartbeat. A foreground service (with a permanent, visible "company device — monitored" notice)
 * that every ~2 minutes gathers calls / location / health / queued notifications, syncs them to the CRM, and
 * applies any commands the admin queued. Being a foreground service keeps Android from killing it in the background.
 */
public final class AgentService extends Service {
    private static final String TAG = "MaxnessAgent";

    private HandlerThread thread;
    private Handler handler;
    private Prefs prefs;
    private EventQueue queue;
    private Collectors collectors;
    private RecordingUploader recordings;
    private CommandHandler commands;
    private Updater updater;
    private final List<JSONObject> pendingAcks = new ArrayList<>();
    private volatile boolean running = false;

    public static void start(Context ctx) {
        Intent i = new Intent(ctx.getApplicationContext(), AgentService.class);
        if (Build.VERSION.SDK_INT >= 26) ctx.getApplicationContext().startForegroundService(i);
        else ctx.getApplicationContext().startService(i);
    }

    public static void stop(Context ctx) {
        ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), AgentService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = new Prefs(this);
        queue = new EventQueue(this);
        collectors = new Collectors(this, prefs, queue);
        recordings = new RecordingUploader(this, prefs);
        commands = new CommandHandler(this);
        updater = new Updater(this);
        startForegroundNotice();
        thread = new HandlerThread("maxness-agent");
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!running) {
            running = true;
            handler.post(this::loop);
        }
        return START_STICKY; // Android restarts the service if it's killed
    }

    private void loop() {
        try {
            if (prefs.enrolled()) syncOnce();
        } catch (Exception e) {
            Log.w(TAG, "sync loop error: " + e);
        } finally {
            if (running) handler.postDelayed(this::loop, Config.SYNC_INTERVAL_MS);
        }
    }

    private void syncOnce() {
        String token = prefs.token();
        if (token == null) return;

        collectors.collectCalls();
        collectors.collectLocation();
        JSONObject state = collectors.deviceState();
        collectors.collectHealth(state);

        JSONArray events = queue.peek(400);
        try {
            JSONObject body = new JSONObject();
            body.put("state", state);
            body.put("events", events);
            body.put("agentVersion", Config.AGENT_VERSION);
            JSONArray acks = new JSONArray();
            synchronized (pendingAcks) { for (JSONObject a : pendingAcks) acks.put(a); }
            body.put("acks", acks);

            ApiClient.Resp r = ApiClient.postJson("/api/devices/sync", body, token);
            if (r.code == 401) {
                // Token no longer valid — the phone was released server-side. Forget everything and stop.
                prefs.clearEnrolment();
                running = false;
                stopSelf();
                return;
            }
            if (!r.ok() || r.body == null) return; // keep events queued; retry next round

            synchronized (pendingAcks) { pendingAcks.clear(); }
            queue.drop(events.length()); // the server deduped, so dropping sent lines is safe
            applyCommands(r.body.optJSONArray("commands"));

            // Silent self-update when the server advertises a newer agent build.
            JSONObject agent = r.body.optJSONObject("agent");
            if (agent != null) updater.maybeUpdate(agent.optLong("code", 0), agent.optString("url", null));
        } catch (Exception e) {
            Log.w(TAG, "syncOnce failed: " + e);
        }

        // Call recordings are heavier; upload after the light sync.
        try { recordings.run(token); } catch (Exception e) { Log.w(TAG, "recordings failed: " + e); }
    }

    private void applyCommands(JSONArray cmds) {
        if (cmds == null) return;
        for (int i = 0; i < cmds.length(); i++) {
            JSONObject c = cmds.optJSONObject(i);
            if (c == null) continue;
            String id = c.optString("id", "");
            String kind = c.optString("kind", "");
            CommandHandler.Result res = commands.handle(kind, c.optJSONObject("args"), collectors);
            try {
                JSONObject ack = new JSONObject();
                ack.put("id", id);
                ack.put("ok", res.ok);
                ack.put("result", res.message);
                synchronized (pendingAcks) { pendingAcks.add(ack); }
            } catch (Exception ignore) {}
            if ("release".equals(kind) && res.ok) {
                // The next sync carries this ack so the server marks it released; after that the token dies.
            }
        }
    }

    private void startForegroundNotice() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(Config.NOTIF_CHANNEL, "Company device", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("This is a company-owned, monitored device.");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, EnrollActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = (Build.VERSION.SDK_INT >= 26)
            ? new Notification.Builder(this, Config.NOTIF_CHANNEL) : new Notification.Builder(this);
        Notification n = b
            .setContentTitle("Company device — monitored")
            .setContentText("This phone is managed by your company (Maxness).")
            .setSmallIcon(R.drawable.ic_agent)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(Config.NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(Config.NOTIF_ID, n);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
