package com.kvlbusinesssolutions.deviceagent;

/** Build-wide constants for the Maxness Device Agent. */
public final class Config {
    private Config() {}

    /** The CRM that serves /api/devices/* (same origin as the Maxness web app). */
    public static final String BASE_URL = "https://maxness.kvlbusinesssolutions.com";

    public static final String PREFS = "maxness_agent";
    public static final String KEY_TOKEN = "device_token";
    public static final String KEY_DEVICE_ID = "device_id";
    public static final String KEY_NAME = "device_name";
    public static final String KEY_LAST_CALL_TS = "last_call_ts";   // newest call-log row already sent
    public static final String KEY_UPLOADED_RECS = "uploaded_recs"; // set of recording file keys already uploaded

    /** Heartbeat interval. WorkManager can't go below 15 min, so the foreground service runs its own loop. */
    public static final long SYNC_INTERVAL_MS = 2 * 60 * 1000L;

    public static final int NOTIF_ID = 4201;
    public static final String NOTIF_CHANNEL = "maxness_agent";

    public static final String AGENT_VERSION = "1.1";
}
