package app.netlify.quasar_chats.twa;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public class FcmMessagingService extends FirebaseMessagingService {
    private static final String REPLY_ACTION = "app.netlify.quasar_chats.twa.REPLY";
    private static final String REPLY_KEY = "quasar_reply";
    private static final String CALL_ACTION = "app.netlify.quasar_chats.twa.CALL_ACTION";

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationHelper.createChannel(this);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        getSharedPreferences("quasar_native", MODE_PRIVATE)
                .edit()
                .putString("fcm_token", token)
                .apply();
        Intent intent = new Intent(this, LauncherActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.setData(Uri.parse(getString(R.string.launchUrl)));
        startActivity(intent);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();
        if (data.isEmpty()) return;
        if ("call".equals(data.get("kind"))) {
            showCallNotification(data);
            return;
        }

        String senderName = value(data, "senderName", "QUASAR");
        String roomName = value(data, "roomName", "");
        String body = value(data, "body", "New message");
        String roomCode = value(data, "roomCode", "");
        String url = value(data, "url", "/");
        String tag = value(data, "tag", "quasar");
        String replyToken = value(data, "replyToken", "");
        String messageId = value(data, "messageId", "");
        boolean mention = "true".equals(data.get("mention"));

        NotificationHelper.createChannel(this);
        Person sender = new Person.Builder().setName(senderName).build();
        Person self = new Person.Builder().setName("You").build();
        NotificationCompat.MessagingStyle style =
                new NotificationCompat.MessagingStyle(self)
                        .addMessage(body, System.currentTimeMillis(), sender);
        if (!roomName.isEmpty()) style.setConversationTitle(roomName);

        NotificationCompat.Builder builder =
                new NotificationCompat.Builder(this, NotificationHelper.CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_notification_icon)
                        .setContentTitle(senderName)
                        .setContentText(body)
                        .setStyle(style)
                        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                        .setPriority(mention
                                ? NotificationCompat.PRIORITY_MAX
                                : NotificationCompat.PRIORITY_HIGH)
                        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                        .setAutoCancel(true)
                        .setOnlyAlertOnce(true)
                        .setShowWhen(true)
                        .setWhen(System.currentTimeMillis())
                        .setGroup(tag);
        if (!roomName.isEmpty()) builder.setSubText(roomName);

        Intent openIntent = new Intent(this, LauncherActivity.class);
        openIntent.setData(Uri.parse(absoluteUrl(url)));
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int notificationId = tag.hashCode();
        PendingIntent openPendingIntent = PendingIntent.getActivity(
                this,
                notificationId,
                openIntent,
                pendingFlags(PendingIntent.FLAG_UPDATE_CURRENT));
        builder.setContentIntent(openPendingIntent);

        if (!roomCode.isEmpty() && !replyToken.isEmpty()) {
            Intent replyIntent = new Intent(this, NotificationReplyReceiver.class);
            replyIntent.setAction(REPLY_ACTION);
            replyIntent.putExtra("replyToken", replyToken);
            replyIntent.putExtra("roomCode", roomCode);
            replyIntent.putExtra("messageId", messageId);
            replyIntent.putExtra("notificationTag", tag);
            PendingIntent replyPendingIntent = PendingIntent.getBroadcast(
                    this,
                    notificationId,
                    replyIntent,
                    pendingFlags(PendingIntent.FLAG_UPDATE_CURRENT));
            RemoteInput remoteInput = new RemoteInput.Builder(REPLY_KEY)
                    .setLabel("Reply")
                    .build();
            NotificationCompat.Action replyAction =
                    new NotificationCompat.Action.Builder(
                            R.drawable.ic_notification_icon,
                            "Reply",
                            replyPendingIntent)
                            .addRemoteInput(remoteInput)
                            .setAllowGeneratedReplies(true)
                            .build();
            builder.addAction(replyAction);
        }

        Notification notification = builder.build();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(notificationId, notification);
    }

    private void showCallNotification(Map<String, String> data) {
        String senderName = value(data, "callerName", "Someone");
        String callerId = value(data, "callerId", "");
        String callId = value(data, "callId", "");
        String callToken = value(data, "callToken", "");
        String tag = value(data, "tag", "quasar-call-" + callId);
        String avatar = value(data, "callerAvatar", "");
        boolean video = "true".equals(data.get("video"));
        if (callId.isEmpty() || callerId.isEmpty() || callToken.isEmpty()) return;

        NotificationHelper.createChannel(this);
        int notificationId = tag.hashCode();
        Intent openIntent = callIntent(data, "open");
        openIntent.putExtra("quasar_call_notification_id", notificationId);
        PendingIntent openPendingIntent = PendingIntent.getActivity(
                this,
                notificationId,
                openIntent,
                pendingFlags(PendingIntent.FLAG_UPDATE_CURRENT));

        Intent answerIntent = callIntent(data, "answer");
        answerIntent.putExtra("quasar_call_notification_id", notificationId);
        PendingIntent answerPendingIntent = PendingIntent.getActivity(
                this,
                notificationId + 2,
                answerIntent,
                pendingFlags(PendingIntent.FLAG_UPDATE_CURRENT));

        Intent declineIntent = new Intent(this, CallActionReceiver.class);
        declineIntent.setAction(CALL_ACTION);
        declineIntent.putExtra("callToken", callToken);
        declineIntent.putExtra("callId", callId);
        declineIntent.putExtra("callerId", callerId);
        declineIntent.putExtra("notificationTag", tag);
        declineIntent.putExtra("action", "decline");
        PendingIntent declinePendingIntent = PendingIntent.getBroadcast(
                this,
                notificationId + 1,
                declineIntent,
                pendingFlags(PendingIntent.FLAG_UPDATE_CURRENT));

        NotificationCompat.Builder builder =
                new NotificationCompat.Builder(this, NotificationHelper.CALL_CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_notification_icon)
                        .setContentTitle(senderName + " is calling")
                        .setContentText(video ? "QUASAR video call" : "QUASAR voice call")
                        .setStyle(new NotificationCompat.BigTextStyle()
                                .bigText(senderName + " is calling you on QUASAR"))
                        .setCategory(NotificationCompat.CATEGORY_CALL)
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                        .setOngoing(true)
                        .setAutoCancel(false)
                        .setShowWhen(true)
                        .setWhen(System.currentTimeMillis())
                        .setVibrate(new long[] { 400, 200, 400, 200, 400 })
                        .setFullScreenIntent(openPendingIntent, true)
                        .setContentIntent(openPendingIntent)
                        .addAction(R.drawable.ic_notification_icon, "Answer", answerPendingIntent)
                        .addAction(R.drawable.ic_notification_icon, "Decline", declinePendingIntent);

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(notificationId, builder.build());
    }

    private Intent callIntent(Map<String, String> data, String action) {
        String nativeToken = value(data, "nativeCallToken", "");
        Intent intent;
        if (!nativeToken.isEmpty()) {
            intent = new Intent(this, NativeCallActivity.class);
            intent.putExtra("nativeCallToken", nativeToken);
            intent.putExtra("callToken", value(data, "callToken", ""));
            intent.putExtra("callId", value(data, "callId", ""));
            intent.putExtra("callerId", value(data, "callerId", ""));
            intent.putExtra("callerName", value(data, "callerName", "Someone"));
            intent.putExtra("callerAvatar", value(data, "callerAvatar", ""));
            intent.putExtra("video", "true".equals(data.get("video")));
            intent.putExtra("action", action);
        } else {
            intent = new Intent(this, LauncherActivity.class);
            intent.setData(callUri(
                    "open".equals(action) ? "open" : "accept",
                    value(data, "callId", ""),
                    value(data, "callerId", ""),
                    value(data, "callerName", "Someone"),
                    value(data, "callerAvatar", ""),
                    value(data, "callToken", ""),
                    "true".equals(data.get("video"))));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return intent;
    }

    private static int pendingFlags(int baseFlags) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return baseFlags | PendingIntent.FLAG_MUTABLE;
        }
        return baseFlags;
    }

    private static String value(Map<String, String> data, String key, String fallback) {
        String value = data.get(key);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private Uri callUri(
            String action,
            String callId,
            String callerId,
            String callerName,
            String callerAvatar,
            String callToken,
            boolean video) {
        return Uri.parse(getString(R.string.apiBaseUrl)).buildUpon()
                .appendQueryParameter("_callAction", action)
                .appendQueryParameter("_callId", callId)
                .appendQueryParameter("_callCallerId", callerId)
                .appendQueryParameter("_callName", callerName)
                .appendQueryParameter("_callAvatar", callerAvatar)
                .appendQueryParameter("_callToken", callToken)
                .appendQueryParameter("_callVideo", String.valueOf(video))
                .fragment("call/" + callId)
                .build();
    }

    private String absoluteUrl(String url) {
        if (url.startsWith("http://") || url.startsWith("https://")) return url;
        return getString(R.string.apiBaseUrl) + (url.startsWith("/") ? url : "/" + url);
    }
}
