package com.kvlbusinesssolutions.deviceagent;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The agent's only screen. Before enrolment: enter the 8-digit code to connect the phone. After enrolment: a plain
 * status page that states the phone is a monitored company device and shows which permissions still need granting.
 * Nothing here is hidden or disguised — the person using the phone can see exactly what the agent is.
 */
public class EnrollActivity extends Activity {
    private EditText code;
    private Button connect;
    private TextView status, subtitle;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.activity_enroll);
        code = findViewById(R.id.code);
        connect = findViewById(R.id.connect);
        status = findViewById(R.id.status);
        subtitle = findViewById(R.id.subtitle);
        connect.setOnClickListener(v -> onConnect());
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (new Prefs(this).enrolled()) showEnrolled();
    }

    private void showEnrolled() {
        subtitle.setText("This phone is connected and monitored by your company (Maxness).");
        code.setVisibility(View.GONE);
        connect.setText("Grant required permissions");
        connect.setOnClickListener(v -> requestPermissions());
        status.setText(permissionSummary());
        AgentService.start(this);
    }

    private void onConnect() {
        String c = code.getText().toString().trim();
        if (!c.matches("\\d{8}")) { status.setText("Enter the 8-digit code from your admin."); return; }
        connect.setEnabled(false);
        status.setText("Connecting…");
        new Thread(() -> {
            JSONObject payload = new JSONObject();
            try {
                payload.put("code", c);
                payload.put("model", Build.MANUFACTURER + " " + Build.MODEL);
                payload.put("android", Build.VERSION.RELEASE);
                payload.put("agentVersion", Config.AGENT_VERSION);
            } catch (Exception ignore) {}
            ApiClient.Resp r = ApiClient.postJson("/api/devices/enroll", payload, null);
            ui.post(() -> {
                connect.setEnabled(true);
                if (r.ok() && r.body != null && r.body.optString("token", "").length() > 0) {
                    new Prefs(this).saveEnrolment(r.body.optString("token"), r.body.optString("deviceId"), r.body.optString("name"));
                    AgentService.start(this);
                    requestPermissions();
                    showEnrolled();
                } else {
                    status.setText(r.code == 401 ? "That code is wrong or expired. Ask your admin for a new one."
                        : "Couldn't connect. Check the internet and try again.");
                }
            });
        }).start();
    }

    private String permissionSummary() {
        List<String> missing = new ArrayList<>();
        if (!has(Manifest.permission.READ_CALL_LOG)) missing.add("Call log");
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) missing.add("Location");
        if (Build.VERSION.SDK_INT >= 29 && !has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) missing.add("Background location");
        if (!NotifListener.isConnected()) missing.add("Notification access");
        if (Build.VERSION.SDK_INT >= 30 && !android.os.Environment.isExternalStorageManager()) missing.add("All-files (for call recordings)");
        if (!batteryExempt()) missing.add("Battery: unrestricted (else it goes offline when the screen is off)");
        if (missing.isEmpty()) return "All set. Monitoring is active.";
        return "Still needed: " + TextUtils.join(", ", missing) + ".\nTap the button to grant them.";
    }

    private boolean batteryExempt() {
        android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
    }

    private boolean has(String p) { return checkSelfPermission(p) == android.content.pm.PackageManager.PERMISSION_GRANTED; }

    /** Walks the user through the runtime grants. On a Device-Owner phone most are pre-granted by provisioning. */
    private void requestPermissions() {
        List<String> ask = new ArrayList<>();
        for (String p : new String[]{
            Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_CONTACTS,
            Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.POST_NOTIFICATIONS,
            Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE,
        }) {
            if (p != null && !has(p)) ask.add(p);
        }
        if (!ask.isEmpty()) { requestPermissions(ask.toArray(new String[0]), 1); return; }
        if (Build.VERSION.SDK_INT >= 29 && !has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
            requestPermissions(new String[]{ Manifest.permission.ACCESS_BACKGROUND_LOCATION }, 2); return;
        }
        if (!NotifListener.isConnected()) {
            startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); return;
        }
        if (Build.VERSION.SDK_INT >= 30 && !android.os.Environment.isExternalStorageManager()) {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
            return;
        }
        if (!batteryExempt()) {
            try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
            return;
        }
        status.setText("All set. Monitoring is active.");
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        requestPermissions();            // chain to the next needed grant
        status.setText(permissionSummary());
    }
}
