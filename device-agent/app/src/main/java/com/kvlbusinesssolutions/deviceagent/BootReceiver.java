package com.kvlbusinesssolutions.deviceagent;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Restarts the agent after a reboot and records a "boot" alert so the admin sees the phone was switched on. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!new Prefs(context).enrolled()) return;
        String action = intent == null ? "" : String.valueOf(intent.getAction());
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action)) {
            try {
                JSONObjectSafe.alert(context, "boot", "");
            } catch (Exception ignore) {}
            AgentService.start(context);
        }
    }
}
