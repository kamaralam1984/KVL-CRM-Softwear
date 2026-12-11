package com.kvlbusinesssolutions.deviceagent;

import android.app.admin.DeviceAdminReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

/** Device Admin / Device Owner receiver — its presence lets the agent be provisioned as Device Owner. */
public class AdminReceiver extends DeviceAdminReceiver {
    public static ComponentName component(Context ctx) {
        return new ComponentName(ctx.getApplicationContext(), AdminReceiver.class);
    }

    @Override
    public void onEnabled(Context context, Intent intent) {
        // As soon as admin is active, make sure the agent is running.
        AgentService.start(context);
    }
}
