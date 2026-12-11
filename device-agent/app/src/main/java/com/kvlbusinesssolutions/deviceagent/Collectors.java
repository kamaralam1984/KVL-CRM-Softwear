package com.kvlbusinesssolutions.deviceagent;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.location.Location;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.CallLog;
import android.telephony.TelephonyManager;
import android.util.Log;

import org.json.JSONObject;

/** Reads the phone's current state and recent calls into events (no I/O to the server here). */
public final class Collectors {
    private static final String TAG = "MaxnessAgent";

    private final Context ctx;
    private final Prefs prefs;
    private final EventQueue queue;

    public Collectors(Context ctx, Prefs prefs, EventQueue queue) {
        this.ctx = ctx.getApplicationContext(); this.prefs = prefs; this.queue = queue;
    }

    private boolean granted(String perm) {
        return ctx.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; // minSdk 26, so always available
    }

    /** The whole-device snapshot sent on every sync. */
    public JSONObject deviceState() {
        JSONObject s = new JSONObject();
        try {
            BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
            if (bm != null) {
                int lvl = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                if (lvl >= 0) s.put("battery", lvl);
                s.put("charging", bm.isCharging());
            }
            s.put("network", networkType());
            TelephonyManager tm = (TelephonyManager) ctx.getSystemService(Context.TELEPHONY_SERVICE);
            if (tm != null) {
                String op = tm.getSimOperatorName();
                if (op != null && !op.isEmpty()) s.put("simOperator", op);
                try { s.put("simCount", tm.getActiveModemCount()); } catch (Throwable ignore) {}
            }
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            boolean owner = dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName());
            s.put("deviceOwner", owner);
            s.put("kiosk", KioskState.isLocked());

            JSONObject perms = new JSONObject();
            perms.put("notifications", NotifListener.isConnected());
            perms.put("location", granted(Manifest.permission.ACCESS_FINE_LOCATION));
            perms.put("backgroundLocation", Build.VERSION.SDK_INT < 29 || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
            perms.put("callLog", granted(Manifest.permission.READ_CALL_LOG));
            perms.put("contacts", granted(Manifest.permission.READ_CONTACTS));
            perms.put("media", Build.VERSION.SDK_INT >= 33 ? granted(Manifest.permission.READ_MEDIA_AUDIO)
                : granted(Manifest.permission.READ_EXTERNAL_STORAGE));
            s.put("perms", perms);
        } catch (Exception e) { Log.w(TAG, "deviceState failed: " + e); }
        return s;
    }

    private String networkType() {
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return "";
            NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
            if (nc == null) return "offline";
            if (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
            if (nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "mobile";
            return "other";
        } catch (Exception e) { return ""; }
    }

    /** New call-log rows since the last sync → call events. Returns the newest timestamp seen. */
    public void collectCalls() {
        if (!granted(Manifest.permission.READ_CALL_LOG)) return;
        long since = prefs.lastCallTs();
        long newest = since;
        String[] cols = { CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DURATION, CallLog.Calls.DATE };
        try (Cursor c = ctx.getContentResolver().query(CallLog.Calls.CONTENT_URI, cols,
                CallLog.Calls.DATE + " > ?", new String[]{ String.valueOf(since) }, CallLog.Calls.DATE + " ASC")) {
            if (c == null) return;
            while (c.moveToNext()) {
                long date = c.getLong(4);
                JSONObject d = new JSONObject();
                d.put("number", c.getString(0));
                d.put("name", c.getString(1));
                d.put("type", callType(c.getInt(2)));
                d.put("durationSec", c.getLong(3));
                queue.add("call", date, "call:" + date, d);
                if (date > newest) newest = date;
            }
        } catch (Exception e) { Log.w(TAG, "collectCalls failed: " + e); }
        if (newest > since) prefs.setLastCallTs(newest);
    }

    private String callType(int t) {
        switch (t) {
            case CallLog.Calls.INCOMING_TYPE: return "incoming";
            case CallLog.Calls.OUTGOING_TYPE: return "outgoing";
            case CallLog.Calls.MISSED_TYPE: return "missed";
            case CallLog.Calls.REJECTED_TYPE: return "rejected";
            case CallLog.Calls.BLOCKED_TYPE: return "blocked";
            default: return "other";
        }
    }

    /** Best-effort last known location → one location event. */
    public void collectLocation() {
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) return;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return;
            Location best = null;
            for (String p : lm.getProviders(true)) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
            if (best == null) return;
            JSONObject d = new JSONObject();
            d.put("lat", best.getLatitude());
            d.put("lng", best.getLongitude());
            d.put("accuracy", best.getAccuracy());
            d.put("provider", best.getProvider());
            // One per ~10-min bucket so we don't flood with near-identical fixes.
            long bucket = best.getTime() / (10 * 60 * 1000L);
            queue.add("location", best.getTime(), "loc:" + bucket, d);
        } catch (SecurityException se) {
            // permission revoked between the check and the call
        } catch (Exception e) { Log.w(TAG, "collectLocation failed: " + e); }
    }

    /** A health heartbeat event (battery/network), one per ~30-min bucket. */
    public void collectHealth(JSONObject state) {
        try {
            JSONObject d = new JSONObject();
            d.put("battery", state.opt("battery"));
            d.put("charging", state.optBoolean("charging"));
            d.put("network", state.optString("network"));
            long bucket = System.currentTimeMillis() / (30 * 60 * 1000L);
            queue.add("health", System.currentTimeMillis(), "health:" + bucket, d);
        } catch (Exception ignore) {}
    }
}
