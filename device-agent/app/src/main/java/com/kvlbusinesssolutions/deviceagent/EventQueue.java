package com.kvlbusinesssolutions.deviceagent;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;
import java.util.Scanner;

/**
 * Durable queue of events waiting to reach the CRM. One JSON object per line in an internal file, so events
 * collected while offline survive a reboot and are sent on the next successful sync. Capped so it can't grow forever.
 */
public final class EventQueue {
    private static final String TAG = "MaxnessAgent";
    private static final int MAX = 2000;
    private static final Object LOCK = new Object();
    private final File file;

    public EventQueue(Context ctx) {
        file = new File(ctx.getApplicationContext().getFilesDir(), "events.jsonl");
    }

    /** Append one event: { kind, at (ms), key, data }. */
    public void add(String kind, long atMs, String key, JSONObject data) {
        try {
            JSONObject o = new JSONObject();
            o.put("kind", kind);
            o.put("at", atMs);
            o.put("key", key);
            o.put("data", data == null ? new JSONObject() : data);
            synchronized (LOCK) {
                trimIfNeeded();
                try (FileWriter w = new FileWriter(file, true)) { w.write(o.toString()); w.write("\n"); }
            }
        } catch (Exception e) { Log.w(TAG, "queue add failed: " + e); }
    }

    /** Up to `limit` queued events as a JSON array (does not remove them). */
    public JSONArray peek(int limit) {
        JSONArray arr = new JSONArray();
        synchronized (LOCK) {
            if (!file.exists()) return arr;
            try (Scanner sc = new Scanner(file)) {
                while (sc.hasNextLine() && arr.length() < limit) {
                    String line = sc.nextLine().trim();
                    if (line.isEmpty()) continue;
                    try { arr.put(new JSONObject(line)); } catch (Exception ignore) {}
                }
            } catch (Exception e) { Log.w(TAG, "queue peek failed: " + e); }
        }
        return arr;
    }

    /** Drop the first `count` lines once the server has accepted them. */
    public void drop(int count) {
        if (count <= 0) return;
        synchronized (LOCK) {
            List<String> keep = new ArrayList<>();
            try (Scanner sc = new Scanner(file)) {
                int i = 0;
                while (sc.hasNextLine()) {
                    String line = sc.nextLine();
                    if (i++ >= count && !line.trim().isEmpty()) keep.add(line);
                }
            } catch (Exception e) { Log.w(TAG, "queue drop read failed: " + e); return; }
            try (FileWriter w = new FileWriter(file, false)) {
                for (String l : keep) { w.write(l); w.write("\n"); }
            } catch (Exception e) { Log.w(TAG, "queue drop write failed: " + e); }
        }
    }

    private void trimIfNeeded() {
        if (!file.exists() || file.length() < 2_000_000) return;
        // Oldest-first: keep the newest MAX lines.
        List<String> all = new ArrayList<>();
        try (Scanner sc = new Scanner(file)) {
            while (sc.hasNextLine()) { String l = sc.nextLine(); if (!l.trim().isEmpty()) all.add(l); }
        } catch (Exception ignore) { return; }
        List<String> keep = all.size() > MAX ? all.subList(all.size() - MAX, all.size()) : all;
        try (FileWriter w = new FileWriter(file, false)) {
            for (String l : keep) { w.write(l); w.write("\n"); }
        } catch (Exception ignore) {}
    }
}
