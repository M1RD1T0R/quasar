package app.netlify.quasar_chats.twa;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class CallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String token = intent.getStringExtra("callToken");
        String callId = intent.getStringExtra("callId");
        String callerId = intent.getStringExtra("callerId");
        String notificationTag = intent.getStringExtra("notificationTag");
        String action = intent.getStringExtra("action");
        if (token == null || callId == null || callerId == null || action == null) return;

        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                URL endpoint = new URL(context.getString(R.string.apiBaseUrl) + "/api/push/call-action");
                HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setDoOutput(true);
                String json = "{\"token\":\"" + jsonEscape(token)
                        + "\",\"callId\":\"" + jsonEscape(callId)
                        + "\",\"callerId\":\"" + jsonEscape(callerId)
                        + "\",\"action\":\"" + jsonEscape(action) + "\"}";
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(json.getBytes(StandardCharsets.UTF_8));
                }
                connection.getResponseCode();
                connection.disconnect();
            } catch (Exception ignored) {
                // The notification still closes: the user chose Decline.
            } finally {
                if (notificationTag != null) {
                    NotificationHelper.cancel(context, notificationTag.hashCode());
                }
                result.finish();
            }
        }, "quasar-call-action").start();
    }

    private static String jsonEscape(String value) {
        return value
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
    }
}
