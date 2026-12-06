package app.netlify.quasar_chats.twa;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.RemoteInput;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class NotificationReplyReceiver extends BroadcastReceiver {
    private static final String REPLY_KEY = "quasar_reply";

    @Override
    public void onReceive(Context context, Intent intent) {
        Bundle input = RemoteInput.getResultsFromIntent(intent);
        CharSequence value = input == null ? null : input.getCharSequence(REPLY_KEY);
        String reply = value == null ? "" : value.toString().trim();
        if (reply.isEmpty()) return;

        String replyToken = intent.getStringExtra("replyToken");
        String roomCode = intent.getStringExtra("roomCode");
        String messageId = intent.getStringExtra("messageId");
        String notificationTag = intent.getStringExtra("notificationTag");
        if (replyToken == null || roomCode == null) return;

        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                URL endpoint = new URL(context.getString(R.string.apiBaseUrl) + "/api/push/native-reply");
                HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setDoOutput(true);
                String json = "{\"token\":\"" + jsonEscape(replyToken)
                        + "\",\"roomCode\":\"" + jsonEscape(roomCode)
                        + "\",\"messageId\":\"" + jsonEscape(messageId == null ? "" : messageId)
                        + "\",\"body\":\"" + jsonEscape(reply) + "\"}";
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(json.getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                if (status >= 200 && status < 300 && notificationTag != null) {
                    NotificationManager manager =
                            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                    if (manager != null) manager.cancel(notificationTag.hashCode());
                }
                connection.disconnect();
            } catch (Exception ignored) {
                // Keep the notification open if the network is unavailable.
            } finally {
                result.finish();
            }
        }, "quasar-notification-reply").start();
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
