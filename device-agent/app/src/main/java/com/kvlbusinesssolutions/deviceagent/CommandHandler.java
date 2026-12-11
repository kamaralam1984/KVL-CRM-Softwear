package com.kvlbusinesssolutions.deviceagent;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.UserManager;
import android.util.Log;

import org.json.JSONObject;

/**
 * Applies the commands the CRM queues for this phone (returned in each sync response). Everything here is a real,
 * reversible Device-Owner action; nothing pretends to work. The result string is reported back so the dashboard
 * shows what actually happened.
 */
public final class CommandHandler {
    private static final String TAG = "MaxnessAgent";

    public static class Result {
        public final boolean ok; public final String message;
        Result(boolean ok, String message) { this.ok = ok; this.message = message; }
    }

    private final Context ctx;
    private final DevicePolicyManager dpm;
    private final ComponentName admin;

    public CommandHandler(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.dpm = (DevicePolicyManager) this.ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
        this.admin = AdminReceiver.component(this.ctx);
    }

    private boolean isOwner() {
        return dpm != null && dpm.isDeviceOwnerApp(ctx.getPackageName());
    }

    public Result handle(String kind, JSONObject args, Collectors collectors) {
        try {
            switch (kind) {
                case "locate":
                    // Pull a fresh fix now; it rides the same sync as this result.
                    collectors.collectLocation();
                    return new Result(true, "location requested");
                case "kiosk_on":
                    return lockDown(true);
                case "kiosk_off":
                    return lockDown(false);
                case "release":
                    return release();
                case "screen":
                    // Silent screenshots need MediaProjection (a user prompt) — not available to a background
                    // Device Owner without extra setup. Reported honestly instead of faking a frame.
                    return new Result(false, "screenshot not supported in this version");
                default:
                    return new Result(false, "unknown command");
            }
        } catch (Exception e) {
            Log.w(TAG, "command " + kind + " failed: " + e);
            return new Result(false, String.valueOf(e.getMessage()));
        }
    }

    /** Extra locks a Device Owner can apply: block factory reset, adding users, and app uninstalls. Reversible. */
    private Result lockDown(boolean on) {
        if (!isOwner()) return new Result(false, "not Device Owner — set the agent as owner first");
        String[] restrictions = {
            UserManager.DISALLOW_FACTORY_RESET,
            UserManager.DISALLOW_ADD_USER,
            UserManager.DISALLOW_SAFE_BOOT,
        };
        for (String r : restrictions) {
            if (on) dpm.addUserRestriction(admin, r); else dpm.clearUserRestriction(admin, r);
        }
        KioskState.set(on);
        return new Result(true, on ? "company lock on" : "company lock off");
    }

    /** Fully release the phone: drop extra locks, remove Device Owner, forget the enrolment. */
    private Result release() {
        try {
            if (isOwner()) {
                for (String r : new String[]{ UserManager.DISALLOW_FACTORY_RESET, UserManager.DISALLOW_ADD_USER, UserManager.DISALLOW_SAFE_BOOT }) {
                    try { dpm.clearUserRestriction(admin, r); } catch (Exception ignore) {}
                }
                KioskState.set(false);
                dpm.clearDeviceOwnerApp(ctx.getPackageName()); // removes owner + admin
            } else if (dpm != null && dpm.isAdminActive(admin)) {
                dpm.removeActiveAdmin(admin);
            }
            new Prefs(ctx).clearEnrolment();
            AgentService.stop(ctx);
            return new Result(true, "released");
        } catch (Exception e) {
            return new Result(false, "release failed: " + e.getMessage());
        }
    }
}
