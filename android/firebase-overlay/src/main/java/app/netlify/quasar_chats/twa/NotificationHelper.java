package app.netlify.quasar_chats.twa;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;

final class NotificationHelper {
    static final String CHANNEL_ID = "quasar_messages";
    static final String CALL_CHANNEL_ID = "quasar_calls";

    private NotificationHelper() {}

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "QUASAR messages",
                NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Messages and direct replies from QUASAR");
        channel.enableVibration(true);
        channel.setShowBadge(true);
        manager.createNotificationChannel(channel);

        NotificationChannel callChannel = new NotificationChannel(
                CALL_CHANNEL_ID,
                "QUASAR calls",
                NotificationManager.IMPORTANCE_HIGH);
        callChannel.setDescription("Incoming QUASAR voice calls");
        callChannel.enableVibration(true);
        manager.createNotificationChannel(callChannel);
    }

    static void cancel(Context context, int notificationId) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(notificationId);
    }
}
