package app.netlify.quasar_chats.twa;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Bundle;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;
import org.webrtc.SurfaceViewRenderer;
import org.webrtc.VideoTrack;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Full-screen native QUASAR call screen. */
public final class NativeCallActivity extends Activity implements NativeCallEngine.Listener {
    private static final int PERMISSION_REQUEST = 4301;
    private static final int SCREEN_SHARE_REQUEST = 4302;

    private NativeCallEngine engine;
    private NativeCallEngine.CallInfo callInfo;
    private SurfaceViewRenderer remoteRenderer;
    private SurfaceViewRenderer localRenderer;
    private VideoTrack remoteVideo;
    private TextView nameView;
    private TextView statusView;
    private Button answerButton;
    private Button declineButton;
    private Button muteButton;
    private Button deafenButton;
    private Button videoButton;
    private Button shareButton;
    private Button hangupButton;
    private boolean started;
    private boolean renderersInitialized;
    private boolean accepted;
    private boolean autoAccept;
    private long connectedAt;
    private final Handler timerHandler = new Handler(Looper.getMainLooper());
    private final Runnable timerTick = new Runnable() {
        @Override public void run() {
            if (connectedAt <= 0) return;
            long seconds = Math.max(0, (System.currentTimeMillis() - connectedAt) / 1000);
            statusView.setText(String.format(java.util.Locale.US, "%02d:%02d", seconds / 60, seconds % 60));
            timerHandler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        buildUi();
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (engine != null) return;
        try {
            callInfo = readCallInfo(intent);
            autoAccept = "answer".equals(intent.getStringExtra("action"))
                    || (intent.getData() != null && "answer".equals(intent.getData().getQueryParameter("action")));
            nameView.setText(callInfo.peerName);
            statusView.setText(callInfo.caller ? "Calling…" : "Incoming QUASAR call…");
            answerButton.setVisibility(callInfo.caller ? View.GONE : View.VISIBLE);
            declineButton.setVisibility(callInfo.caller ? View.GONE : View.VISIBLE);
            hangupButton.setVisibility(View.VISIBLE);
            videoButton.setVisibility(callInfo.video ? View.VISIBLE : View.GONE);
            engine = new NativeCallEngine(this, this, callInfo);
            if (hasPermissions()) startEngine();
            else requestCallPermissions();
        } catch (Exception err) {
            Toast.makeText(this, "Could not open the call.", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private NativeCallEngine.CallInfo readCallInfo(Intent intent) throws Exception {
        Uri data = intent.getData();
        String token = intent.getStringExtra("nativeCallToken");
        String actionToken = intent.getStringExtra("callToken");
        String action = intent.getStringExtra("action");
        String callId = intent.getStringExtra("callId");
        String peerId = intent.getStringExtra("callerId");
        String peerName = intent.getStringExtra("callerName");
        String peerAvatar = intent.getStringExtra("callerAvatar");
        boolean video = intent.getBooleanExtra("video", false);
        if (data != null) {
            if (token == null) token = data.getQueryParameter("token");
            if (actionToken == null) actionToken = data.getQueryParameter("callToken");
            if (action == null) action = data.getQueryParameter("action");
            if (callId == null) callId = data.getQueryParameter("callId");
            if (peerId == null) peerId = data.getQueryParameter("peerId");
            if (peerName == null) peerName = data.getQueryParameter("peerName");
            if (peerAvatar == null) peerAvatar = data.getQueryParameter("peerAvatar");
            video = video || "true".equals(data.getQueryParameter("video"));
        }
        if (token == null || token.isEmpty()) throw new IllegalArgumentException("missing call token");
        JSONObject payload = decodeToken(token);
        String selfId = payload.optString("u");
        String tokenPeerId = payload.optString("p");
        String tokenCallId = payload.optString("c");
        if (peerId == null || peerId.isEmpty()) peerId = tokenPeerId;
        if (callId == null || callId.isEmpty()) callId = tokenCallId;
        if (selfId.isEmpty() || peerId == null || callId == null) throw new IllegalArgumentException("invalid call token");
        boolean caller = "start".equals(action) || "outgoing".equals(action);
        return new NativeCallEngine.CallInfo(
                getString(R.string.apiBaseUrl),
                token,
                actionToken,
                callId,
                selfId,
                String.valueOf(peerId),
                peerName == null || peerName.isEmpty() ? "QUASAR call" : peerName,
                peerAvatar == null ? "" : peerAvatar,
                caller,
                video);
    }

    private JSONObject decodeToken(String token) throws Exception {
        String encoded = token.split("\\.", 2)[0];
        byte[] decoded = Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP);
        return new JSONObject(new String(decoded, StandardCharsets.UTF_8));
    }

    private boolean hasPermissions() {
        List<String> needed = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (callInfo.video && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        return needed.isEmpty();
    }

    private void requestCallPermissions() {
        List<String> needed = new ArrayList<>();
        needed.add(Manifest.permission.RECORD_AUDIO);
        if (callInfo.video) needed.add(Manifest.permission.CAMERA);
        requestPermissions(needed.toArray(new String[0]), PERMISSION_REQUEST);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != PERMISSION_REQUEST) return;
        if (hasPermissions()) startEngine();
        else {
            Toast.makeText(this, "QUASAR needs the microphone to make calls.", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private void startEngine() {
        if (started || engine == null) return;
        started = true;
        engine.start(autoAccept);
        if (autoAccept && !callInfo.caller) accepted = true;
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(10, 10, 18));

        remoteRenderer = new SurfaceViewRenderer(this);
        remoteRenderer.setBackgroundColor(Color.rgb(10, 10, 18));
        remoteRenderer.setZOrderMediaOverlay(false);
        root.addView(remoteRenderer, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        localRenderer = new SurfaceViewRenderer(this);
        localRenderer.setZOrderMediaOverlay(true);
        localRenderer.setVisibility(View.GONE);
        FrameLayout.LayoutParams localParams = new FrameLayout.LayoutParams(dp(112), dp(160));
        localParams.gravity = Gravity.TOP | Gravity.END;
        localParams.setMargins(dp(16), dp(32), dp(16), dp(16));
        root.addView(localRenderer, localParams);

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setGravity(Gravity.CENTER_HORIZONTAL);
        top.setPadding(dp(24), dp(36), dp(24), dp(16));
        nameView = new TextView(this);
        nameView.setTextColor(Color.WHITE);
        nameView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
        nameView.setGravity(Gravity.CENTER);
        statusView = new TextView(this);
        statusView.setTextColor(Color.rgb(170, 170, 190));
        statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        statusView.setGravity(Gravity.CENTER);
        top.addView(nameView);
        top.addView(statusView);
        root.addView(top);

        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        controls.setGravity(Gravity.CENTER);
        controls.setPadding(dp(12), dp(12), dp(12), dp(28));
        FrameLayout.LayoutParams controlsParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT);
        controlsParams.gravity = Gravity.BOTTOM;
        root.addView(controls, controlsParams);

        answerButton = button("Answer", Color.rgb(38, 180, 100));
        declineButton = button("Decline", Color.rgb(210, 65, 75));
        muteButton = button("Mute", Color.rgb(55, 58, 75));
        deafenButton = button("Deafen", Color.rgb(55, 58, 75));
        videoButton = button("Camera", Color.rgb(55, 58, 75));
        shareButton = button("Share", Color.rgb(55, 58, 75));
        hangupButton = button("Hang up", Color.rgb(210, 65, 75));
        controls.addView(answerButton);
        controls.addView(declineButton);
        controls.addView(muteButton);
        controls.addView(deafenButton);
        controls.addView(videoButton);
        controls.addView(shareButton);
        controls.addView(hangupButton);

        answerButton.setOnClickListener(v -> {
            accepted = true;
            answerButton.setVisibility(View.GONE);
            declineButton.setVisibility(View.GONE);
            if (engine != null) engine.accept();
        });
        declineButton.setOnClickListener(v -> {
            if (engine != null) engine.hangUp();
            else finish();
        });
        muteButton.setOnClickListener(v -> {
            if (engine != null) engine.toggleMute();
        });
        deafenButton.setOnClickListener(v -> {
            if (engine != null) engine.toggleDeafen();
        });
        videoButton.setOnClickListener(v -> {
            if (engine != null) engine.setVideoEnabled(videoButton.getText().equals("Camera"));
            videoButton.setText(videoButton.getText().equals("Camera") ? "Camera off" : "Camera");
        });
        shareButton.setOnClickListener(v -> {
            if (engine != null && engine.isSharing()) {
                engine.stopScreenShare();
                shareButton.setText("Share");
                stopCallService();
            } else {
                MediaProjectionManager projection = (MediaProjectionManager)
                        getSystemService(MEDIA_PROJECTION_SERVICE);
                if (projection != null) {
                    startActivityForResult(projection.createScreenCaptureIntent(), SCREEN_SHARE_REQUEST);
                }
            }
        });
        hangupButton.setOnClickListener(v -> {
            if (engine != null) engine.hangUp();
            else finish();
        });

        muteButton.setVisibility(View.GONE);
        deafenButton.setVisibility(View.GONE);
        shareButton.setVisibility(View.GONE);
        hangupButton.setVisibility(View.GONE);
        setContentView(root);
    }

    private Button button(String label, int color) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextColor(Color.WHITE);
        button.setBackgroundColor(color);
        button.setAllCaps(false);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                0, dp(48), 1);
        params.setMargins(dp(4), 0, dp(4), 0);
        button.setLayoutParams(params);
        return button;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != SCREEN_SHARE_REQUEST || resultCode != RESULT_OK || data == null) return;
        startCallService();
        if (engine != null) {
            engine.startScreenShare(data, getResources().getDisplayMetrics().widthPixels,
                    getResources().getDisplayMetrics().heightPixels);
            shareButton.setText("Stop sharing");
        }
    }

    private void startCallService() {
        Intent service = new Intent(this, CallForegroundService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
        else startService(service);
    }

    private void stopCallService() {
        try { stopService(new Intent(this, CallForegroundService.class)); } catch (Throwable ignored) {}
    }

    private void ensureRenderers() {
        if (renderersInitialized || engine == null || engine.getEglContext() == null) return;
        try {
            remoteRenderer.init(engine.getEglContext(), null);
            localRenderer.init(engine.getEglContext(), null);
            localRenderer.setMirror(true);
            if (callInfo.video) localRenderer.setVisibility(View.VISIBLE);
            renderersInitialized = true;
        } catch (Throwable ignored) {
            // Surface lifecycle can race with the first callback.
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    @Override
    public void onState(String state) {
        runOnUiThread(() -> {
            if ("active".equals(state)) {
                ensureRenderers();
                connectedAt = System.currentTimeMillis();
                statusView.setText("00:00");
                timerHandler.removeCallbacks(timerTick);
                timerHandler.postDelayed(timerTick, 1000);
                answerButton.setVisibility(View.GONE);
                declineButton.setVisibility(View.GONE);
                muteButton.setVisibility(View.VISIBLE);
                deafenButton.setVisibility(View.VISIBLE);
                shareButton.setVisibility(View.VISIBLE);
                hangupButton.setVisibility(View.VISIBLE);
            } else if ("incoming".equals(state)) {
                statusView.setText("Incoming QUASAR call…");
                answerButton.setVisibility(callInfo.caller ? View.GONE : View.VISIBLE);
                declineButton.setVisibility(callInfo.caller ? View.GONE : View.VISIBLE);
            } else if ("connecting".equals(state)) {
                statusView.setText("Connecting…");
            } else if ("ringing".equals(state)) {
                statusView.setText("Ringing…");
            }
        });
    }

    @Override
    public void onRemoteVideo(VideoTrack track) {
        runOnUiThread(() -> {
            ensureRenderers();
            if (remoteVideo != null) {
                try { remoteVideo.removeSink(remoteRenderer); } catch (Throwable ignored) {}
            }
            remoteVideo = track;
            try { remoteVideo.addSink(remoteRenderer); } catch (Throwable ignored) {}
        });
    }

    @Override
    public void onCallEnded(String reason) {
        runOnUiThread(() -> {
            connectedAt = 0;
            timerHandler.removeCallbacks(timerTick);
            stopCallService();
            Toast.makeText(this, "Call ended.", Toast.LENGTH_SHORT).show();
            finish();
        });
    }

    @Override
    public void onError(String message) {
        runOnUiThread(() -> {
            statusView.setText(message);
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        });
    }

    @Override
    protected void onDestroy() {
        connectedAt = 0;
        timerHandler.removeCallbacks(timerTick);
        stopCallService();
        if (engine != null) engine.hangUp();
        if (remoteVideo != null) {
            try { remoteVideo.removeSink(remoteRenderer); } catch (Throwable ignored) {}
        }
        try { remoteRenderer.release(); } catch (Throwable ignored) {}
        try { localRenderer.release(); } catch (Throwable ignored) {}
        super.onDestroy();
    }
}
