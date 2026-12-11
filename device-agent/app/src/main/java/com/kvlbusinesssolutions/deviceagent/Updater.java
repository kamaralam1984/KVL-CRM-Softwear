package com.kvlbusinesssolutions.deviceagent;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Silent self-update. The sync response may carry agent = { code, url }. When the server's versionCode is newer than
 * the installed one, the agent downloads that APK and installs it through PackageInstaller. Because the agent is the
 * Device Owner, the install runs with no prompt and no user action — so new features reach every phone automatically,
 * never needing a re-install. (Updates must be signed with the SAME key as the installed build.)
 */
public final class Updater {
    private static final String TAG = "MaxnessAgent";
    private static final long MAX_APK = 80L * 1024 * 1024;
    private static volatile long lastTriedCode = 0;   // avoid re-downloading the same version repeatedly

    private final Context ctx;
    public Updater(Context ctx) { this.ctx = ctx.getApplicationContext(); }

    private long currentCode() {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) { return 0; }
    }

    /** Called from the sync loop with the server's advertised version. No-op unless it's genuinely newer. */
    public void maybeUpdate(long serverCode, String url) {
        if (serverCode <= 0 || url == null || url.isEmpty()) return;
        if (!url.startsWith("https://")) return;              // only fetch over TLS
        if (serverCode <= currentCode() || serverCode == lastTriedCode) return;
        lastTriedCode = serverCode;
        try {
            byte[] apk = download(url);
            if (apk == null || apk.length == 0) return;
            install(apk);
        } catch (Exception e) { Log.w(TAG, "self-update failed: " + e); }
    }

    private byte[] download(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setRequestProperty("User-Agent", "MaxnessDeviceAgent/" + Config.AGENT_VERSION);
        try {
            if (c.getResponseCode() != 200) return null;
            int len = c.getContentLength();
            if (len > MAX_APK) return null;
            try (InputStream in = c.getInputStream()) {
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream(Math.max(len, 1 << 16));
                byte[] buf = new byte[1 << 15]; int n; long total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n; if (total > MAX_APK) return null;
                    bos.write(buf, 0, n);
                }
                return bos.toByteArray();
            }
        } finally { c.disconnect(); }
    }

    private void install(byte[] apk) throws Exception {
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        int sessionId = pi.createSession(params);
        try (PackageInstaller.Session session = pi.openSession(sessionId)) {
            try (OutputStream out = session.openWrite("agent.apk", 0, apk.length)) {
                out.write(apk);
                session.fsync(out);
            }
            Intent intent = new Intent(ctx, UpdateResultReceiver.class);
            PendingIntent sender = PendingIntent.getBroadcast(ctx, sessionId, intent,
                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            session.commit(sender.getIntentSender());
            Log.i(TAG, "self-update committed (session " + sessionId + ")");
        }
    }
}
