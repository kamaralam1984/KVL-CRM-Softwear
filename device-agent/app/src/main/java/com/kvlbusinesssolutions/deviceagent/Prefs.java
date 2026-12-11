package com.kvlbusinesssolutions.deviceagent;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.HashSet;
import java.util.Set;

/** Thin wrapper over SharedPreferences for the agent's small persistent state. */
public final class Prefs {
    private final SharedPreferences sp;

    public Prefs(Context ctx) {
        sp = ctx.getApplicationContext().getSharedPreferences(Config.PREFS, Context.MODE_PRIVATE);
    }

    public String token() { return sp.getString(Config.KEY_TOKEN, null); }
    public boolean enrolled() { return token() != null; }
    public String deviceName() { return sp.getString(Config.KEY_NAME, "this phone"); }

    public void saveEnrolment(String token, String deviceId, String name) {
        sp.edit().putString(Config.KEY_TOKEN, token).putString(Config.KEY_DEVICE_ID, deviceId)
            .putString(Config.KEY_NAME, name == null ? "this phone" : name).apply();
    }

    /** Called after a confirmed release — the token is dead server-side, so forget everything. */
    public void clearEnrolment() {
        sp.edit().remove(Config.KEY_TOKEN).remove(Config.KEY_DEVICE_ID).remove(Config.KEY_NAME)
            .remove(Config.KEY_LAST_CALL_TS).remove(Config.KEY_UPLOADED_RECS).apply();
    }

    public long lastCallTs() { return sp.getLong(Config.KEY_LAST_CALL_TS, 0L); }
    public void setLastCallTs(long ts) { sp.edit().putLong(Config.KEY_LAST_CALL_TS, ts).apply(); }

    public Set<String> uploadedRecordings() {
        return new HashSet<>(sp.getStringSet(Config.KEY_UPLOADED_RECS, new HashSet<>()));
    }
    public void markRecordingUploaded(String key) {
        Set<String> s = uploadedRecordings();
        s.add(key);
        // Keep the set bounded so it never grows without limit on a long-lived phone.
        while (s.size() > 500) s.remove(s.iterator().next());
        sp.edit().putStringSet(Config.KEY_UPLOADED_RECS, s).apply();
    }
}
