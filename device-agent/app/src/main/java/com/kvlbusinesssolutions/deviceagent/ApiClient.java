package com.kvlbusinesssolutions.deviceagent;

import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.DataOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Dependency-free HTTPS client for /api/devices/* (HttpURLConnection — no OkHttp, keeps the APK tiny). */
public final class ApiClient {
    private static final String TAG = "MaxnessAgent";

    public static class Resp {
        public final int code;
        public final JSONObject body;
        Resp(int code, JSONObject body) { this.code = code; this.body = body; }
        public boolean ok() { return code >= 200 && code < 300; }
    }

    /** POST JSON. `token` null = unauthenticated (enrol). */
    public static Resp postJson(String path, JSONObject payload, String token) {
        HttpURLConnection c = null;
        try {
            c = open(path, token);
            c.setRequestProperty("Content-Type", "application/json");
            c.setDoOutput(true);
            byte[] out = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = c.getOutputStream()) { os.write(out); }
            return read(c);
        } catch (Exception e) {
            Log.w(TAG, "postJson " + path + " failed: " + e);
            return new Resp(-1, null);
        } finally { if (c != null) c.disconnect(); }
    }

    /** Multipart upload of one file (call recording or screen frame). */
    public static Resp postFile(String path, String token, java.util.Map<String, String> fields, String fileField,
                                String filename, String mime, byte[] data) {
        String boundary = "----maxness" + UUID.randomUUID().toString().replace("-", "");
        String crlf = "\r\n";
        HttpURLConnection c = null;
        try {
            c = open(path, token);
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            c.setDoOutput(true);
            try (DataOutputStream os = new DataOutputStream(c.getOutputStream())) {
                for (java.util.Map.Entry<String, String> f : fields.entrySet()) {
                    os.writeBytes("--" + boundary + crlf);
                    os.writeBytes("Content-Disposition: form-data; name=\"" + f.getKey() + "\"" + crlf + crlf);
                    os.write(f.getValue().getBytes(StandardCharsets.UTF_8));
                    os.writeBytes(crlf);
                }
                os.writeBytes("--" + boundary + crlf);
                os.writeBytes("Content-Disposition: form-data; name=\"" + fileField + "\"; filename=\"" + filename + "\"" + crlf);
                os.writeBytes("Content-Type: " + mime + crlf + crlf);
                os.write(data);
                os.writeBytes(crlf);
                os.writeBytes("--" + boundary + "--" + crlf);
            }
            return read(c);
        } catch (Exception e) {
            Log.w(TAG, "postFile " + path + " failed: " + e);
            return new Resp(-1, null);
        } finally { if (c != null) c.disconnect(); }
    }

    private static HttpURLConnection open(String path, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(Config.BASE_URL + path).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(20000);
        c.setReadTimeout(40000);
        c.setRequestProperty("Accept", "application/json");
        // Generic client name — never send device/user identity in the User-Agent.
        c.setRequestProperty("User-Agent", "MaxnessDeviceAgent/" + Config.AGENT_VERSION);
        if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static Resp read(HttpURLConnection c) throws Exception {
        int code = c.getResponseCode();
        InputStream is = (code >= 200 && code < 400) ? c.getInputStream() : c.getErrorStream();
        StringBuilder sb = new StringBuilder();
        if (is != null) {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
        }
        JSONObject body = null;
        try { if (sb.length() > 0) body = new JSONObject(sb.toString()); } catch (Exception ignore) {}
        return new Resp(code, body);
    }
}
