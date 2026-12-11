package com.kvlbusinesssolutions.deviceagent;

import android.content.Context;
import android.os.Environment;
import android.util.Log;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Uploads the phone's OWN call-recording files. Android 10+ blocks apps from recording calls themselves, so we read
 * the files the phone's built-in recorder writes. Each brand uses its own folder, so we scan the known ones.
 * Needs All-files access (MANAGE_EXTERNAL_STORAGE) on Android 11+ to read these; without it this quietly does nothing.
 */
public final class RecordingUploader {
    private static final String TAG = "MaxnessAgent";
    private static final long MAX_BYTES = 15L * 1024 * 1024;
    private static final int MAX_PER_SYNC = 3; // keep each sync light on data

    // Relative to the shared storage root — covers Samsung, Xiaomi/MIUI-HyperOS, Realme/Oppo/OnePlus (ColorOS),
    // Vivo and common generic recorders. Motorola stock has no call recorder, so nothing appears there (expected).
    private static final String[] DIRS = {
        "Call", "Recordings/Call", "Recordings/Call Recordings", "Sounds/CallRecord",
        "MIUI/sound_recorder/call_rec", "MIUI/sound_recorder/call",
        "Music/Recordings/Call Recordings", "Record/Call", "PhoneRecord", "CallRecordings",
    };
    private static final String[] AUDIO_EXT = { ".mp3", ".m4a", ".amr", ".wav", ".aac", ".ogg", ".3gp" };

    private final Context ctx;
    private final Prefs prefs;

    public RecordingUploader(Context ctx, Prefs prefs) { this.ctx = ctx.getApplicationContext(); this.prefs = prefs; }

    private boolean canRead() {
        if (android.os.Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return ctx.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** Scan the recorder folders and upload any new recordings (up to MAX_PER_SYNC). */
    public void run(String token) {
        if (token == null || !canRead()) return;
        File root = Environment.getExternalStorageDirectory();
        if (root == null) return;
        Set<String> done = prefs.uploadedRecordings();
        List<File> candidates = new ArrayList<>();
        for (String d : DIRS) collect(new File(root, d), candidates, done);
        // Oldest first so history fills in order; cap per run.
        candidates.sort((a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        int sent = 0;
        for (File f : candidates) {
            if (sent >= MAX_PER_SYNC) break;
            String key = key(f);
            if (done.contains(key)) continue;
            if (upload(token, f, key)) { prefs.markRecordingUploaded(key); sent++; }
        }
    }

    private void collect(File dir, List<File> out, Set<String> done) {
        if (dir == null || !dir.isDirectory()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) { collect(f, out, done); continue; }
            if (f.length() == 0 || f.length() > MAX_BYTES) continue;
            if (!isAudio(f.getName())) continue;
            if (done.contains(key(f))) continue;
            out.add(f);
        }
    }

    private boolean isAudio(String name) {
        String n = name.toLowerCase();
        for (String e : AUDIO_EXT) if (n.endsWith(e)) return true;
        return false;
    }

    private String key(File f) { return f.getName() + ":" + f.length() + ":" + f.lastModified(); }

    private boolean upload(String token, File f, String key) {
        try {
            byte[] data = readFile(f);
            if (data == null) return false;
            java.util.Map<String, String> fields = new java.util.HashMap<>();
            fields.put("kind", "recording");
            fields.put("at", String.valueOf(f.lastModified()));
            fields.put("key", key);
            fields.put("filename", f.getName());
            ApiClient.Resp r = ApiClient.postFile("/api/devices/upload", token, fields, "file", f.getName(), mime(f.getName()), data);
            return r.ok() || r.code == 409; // 409 = already stored
        } catch (Exception e) { Log.w(TAG, "recording upload failed: " + e); return false; }
    }

    private byte[] readFile(File f) {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        } catch (Exception e) { return null; }
    }

    private String mime(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".m4a") || n.endsWith(".aac")) return "audio/mp4";
        if (n.endsWith(".amr")) return "audio/amr";
        if (n.endsWith(".wav")) return "audio/wav";
        if (n.endsWith(".ogg")) return "audio/ogg";
        if (n.endsWith(".3gp")) return "audio/3gpp";
        return "application/octet-stream";
    }
}
