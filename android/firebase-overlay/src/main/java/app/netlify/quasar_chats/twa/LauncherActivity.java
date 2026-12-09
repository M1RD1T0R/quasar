package app.netlify.quasar_chats.twa;

import android.Manifest;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 4101;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        cancelCallNotification(getIntent());
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.O) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    NOTIFICATION_PERMISSION_REQUEST);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        cancelCallNotification(intent);
    }

    private void cancelCallNotification(Intent intent) {
        int callNotificationId = intent == null
                ? 0
                : intent.getIntExtra("quasar_call_notification_id", 0);
        if (callNotificationId != 0) NotificationHelper.cancel(this, callNotificationId);
    }

    @Override
    protected Uri getLaunchingUrl() {
        Uri uri = super.getLaunchingUrl();
        if (uri == null) return null;
        if (uri.getQueryParameter("_notifyToken") != null) return uri;
        String token = getSharedPreferences("quasar_native", MODE_PRIVATE)
                .getString("fcm_token", "");
        if (token.isEmpty()) return uri;
        return uri.buildUpon()
                .appendQueryParameter("_notifyToken", token)
                .appendQueryParameter("_nativeCalls", "1")
                .build();
    }
}
