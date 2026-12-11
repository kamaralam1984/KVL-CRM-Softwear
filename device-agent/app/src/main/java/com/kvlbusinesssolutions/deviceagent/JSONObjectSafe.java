package com.kvlbusinesssolutions.deviceagent;

import android.content.Context;

import org.json.JSONObject;

/** Small helpers for building alert events without boilerplate try/catch at the call sites. */
public final class JSONObjectSafe {
    private JSONObjectSafe() {}

    /** Queue an "alert" event (boot, shutdown, sim_changed, notification_access_lost, owner_lost, …). */
    public static void alert(Context ctx, String type, String detail) {
        try {
            JSONObject d = new JSONObject();
            d.put("type", type);
            d.put("detail", detail == null ? "" : detail);
            long now = System.currentTimeMillis();
            // Bucket per hour so a flapping condition doesn't spam identical alerts.
            String key = "alert:" + type + ":" + (now / (60 * 60 * 1000L));
            new EventQueue(ctx).add("alert", now, key, d);
        } catch (Exception ignore) {}
    }
}
