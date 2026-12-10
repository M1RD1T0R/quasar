package app.netlify.quasar_chats.twa;

import android.content.Context;
import android.media.AudioManager;
import android.media.projection.MediaProjection;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.Camera2Enumerator;
import org.webrtc.CameraVideoCapturer;
import org.webrtc.DataChannel;
import org.webrtc.DefaultVideoDecoderFactory;
import org.webrtc.DefaultVideoEncoderFactory;
import org.webrtc.EglBase;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.MediaStreamTrack;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpSender;
import org.webrtc.RtpTransceiver;
import org.webrtc.ScreenCapturerAndroid;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.SurfaceTextureHelper;
import org.webrtc.VideoCapturer;
import org.webrtc.VideoSource;
import org.webrtc.VideoTrack;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * Native Android WebRTC call engine. The server only relays small signalling
 * messages; audio/video stays peer-to-peer like the web app.
 */
public final class NativeCallEngine implements PeerConnection.Observer {
    public interface Listener {
        void onState(String state);
        void onRemoteVideo(VideoTrack track);
        void onCallEnded(String reason);
        void onError(String message);
    }

    public static final class CallInfo {
        public final String apiBaseUrl;
        public final String nativeToken;
        public final String actionToken;
        public final String callId;
        public final String selfId;
        public final String peerId;
        public final String peerName;
        public final String peerAvatar;
        public final boolean caller;
        public final boolean video;

        public CallInfo(
                String apiBaseUrl,
                String nativeToken,
                String actionToken,
                String callId,
                String selfId,
                String peerId,
                String peerName,
                String peerAvatar,
                boolean caller,
                boolean video) {
            this.apiBaseUrl = apiBaseUrl;
            this.nativeToken = nativeToken;
            this.actionToken = actionToken;
            this.callId = callId;
            this.selfId = selfId;
            this.peerId = peerId;
            this.peerName = peerName;
            this.peerAvatar = peerAvatar;
            this.caller = caller;
            this.video = video;
        }
    }

    private final Context context;
    private final Listener listener;
    private final CallInfo info;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final OkHttpClient http = new OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build();
    private final List<IceCandidate> pendingRemoteIce = new ArrayList<>();

    private EglBase eglBase;
    private PeerConnectionFactory factory;
    private PeerConnection peer;
    private WebSocket socket;
    private boolean socketOpen;
    private final List<JSONObject> pendingSends = new ArrayList<>();
    private AudioSource audioSource;
    private AudioTrack localAudio;
    private VideoSource videoSource;
    private VideoTrack localVideo;
    private VideoSource screenSource;
    private VideoTrack screenTrack;
    private RtpSender screenSender;
    private VideoTrack remoteVideo;
    private VideoCapturer capturer;
    private ScreenCapturerAndroid screenCapturer;
    private SurfaceTextureHelper captureHelper;
    private SurfaceTextureHelper screenCaptureHelper;
    private SessionDescription pendingOffer;
    private boolean accepted;
    private boolean connected;
    private boolean ended;
    private boolean muted;
    private boolean deafened;
    private boolean sharing;
    private boolean offerInFlight;
    private long startedAt;
    private final Runnable timeout = () -> {
        if (!accepted && !ended) {
            sendAction("decline", "missed");
            stop("no-answer");
        }
    };

    public NativeCallEngine(Context context, Listener listener, CallInfo info) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        this.info = info;
    }

    public EglBase.Context getEglContext() {
        return eglBase == null ? null : eglBase.getEglBaseContext();
    }

    public boolean isVideo() {
        return info.video;
    }

    public boolean isSharing() {
        return sharing;
    }

    public void start(boolean autoAccept) {
        if (ended) return;
        accepted = autoAccept && !info.caller;
        state(info.caller ? "ringing" : accepted ? "connecting" : "incoming");
        new Thread(() -> {
            try {
                initializeFactory();
                connectSocket();
                if (info.caller) {
                    main.postDelayed(timeout, 45_000);
                } else if (accepted) {
                    main.post(() -> accept());
                }
            } catch (Exception err) {
                fail(err);
            }
        }, "quasar-native-call-start").start();
    }

    public void accept() {
        if (ended || info.caller || (accepted && peer != null)) return;
        accepted = true;
        state("connecting");
        main.removeCallbacks(timeout);
        new Thread(() -> {
            try {
                ensurePeer();
                sendAction("accept", null);
                if (pendingOffer != null) {
                    SessionDescription offer = pendingOffer;
                    pendingOffer = null;
                    applyRemoteDescription(offer, true);
                }
            } catch (Exception err) {
                fail(err);
            }
        }, "quasar-native-call-accept").start();
    }

    public void toggleMute() {
        muted = !muted;
        if (localAudio != null) localAudio.setEnabled(!muted);
        sendState();
    }

    public void toggleDeafen() {
        deafened = !deafened;
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            try {
                audio.setStreamMute(AudioManager.STREAM_VOICE_CALL, deafened);
                audio.setStreamMute(AudioManager.STREAM_MUSIC, deafened);
            } catch (Throwable ignored) {
                // Older Android versions expose a different audio API.
            }
        }
        sendState();
    }

    public void startScreenShare(Intent projectionData, int width, int height) {
        if (ended || peer == null || sharing || projectionData == null) return;
        try {
            screenCapturer = new ScreenCapturerAndroid(projectionData, new MediaProjection.Callback() {
                @Override public void onStop() {
                    main.post(() -> stopScreenShare());
                }
            });
            screenCaptureHelper = SurfaceTextureHelper.create(
                    "quasar-screen", eglBase.getEglBaseContext());
            screenSource = factory.createVideoSource(true);
            screenCapturer.initialize(screenCaptureHelper, context, screenSource.getCapturerObserver());
            screenCapturer.startCapture(Math.max(320, width), Math.max(240, height), 30);
            screenTrack = factory.createVideoTrack("quasar-screen", screenSource);
            screenSender = peer.addTrack(screenTrack, Collections.singletonList("quasar-screen"));
            sharing = true;
            sendState();
        } catch (Exception err) {
            stopScreenShare();
            fail(err);
        }
    }

    public void stopScreenShare() {
        if (!sharing) return;
        sharing = false;
        try { if (screenSender != null && peer != null) peer.removeTrack(screenSender); } catch (Throwable ignored) {}
        try { if (screenCapturer != null) screenCapturer.stopCapture(); } catch (Throwable ignored) {}
        try { if (screenCapturer != null) screenCapturer.dispose(); } catch (Throwable ignored) {}
        try { if (screenCaptureHelper != null) screenCaptureHelper.dispose(); } catch (Throwable ignored) {}
        try { if (screenTrack != null) screenTrack.dispose(); } catch (Throwable ignored) {}
        try { if (screenSource != null) screenSource.dispose(); } catch (Throwable ignored) {}
        screenCapturer = null;
        screenCaptureHelper = null;
        screenTrack = null;
        screenSource = null;
        screenSender = null;
        sendState();
    }

    public void toggleVideo() {
        if (localVideo == null) return;
        localVideo.setEnabled(!localVideo.enabled());
        sendState();
    }

    public void setVideoEnabled(boolean enabled) {
        if (localVideo != null) localVideo.setEnabled(enabled);
        sendState();
    }

    public void hangUp() {
        if (ended) return;
        sendAction("end", "hangup");
        stop("ended");
    }

    private void initializeFactory() {
        if (factory != null) return;
        eglBase = EglBase.create();
        PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(context)
                        .setEnableInternalTracer(false)
                        .createInitializationOptions());
        factory = PeerConnectionFactory.builder()
                .setVideoEncoderFactory(new DefaultVideoEncoderFactory(
                        eglBase.getEglBaseContext(), true, true))
                .setVideoDecoderFactory(new DefaultVideoDecoderFactory(
                        eglBase.getEglBaseContext()))
                .createPeerConnectionFactory();
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            try {
                audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
                audio.setSpeakerphoneOn(true);
            } catch (Throwable ignored) {
                // The call still works with the device's default route.
            }
        }
    }

    private void connectSocket() throws Exception {
        String base = info.apiBaseUrl.replaceFirst("^http", "ws");
        String separator = base.contains("?") ? "&" : "?";
        String wsUrl = base + separator + "native_call_token="
                + java.net.URLEncoder.encode(info.nativeToken, "UTF-8");
        Request request = new Request.Builder().url(wsUrl).build();
        socket = http.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                socket = webSocket;
                socketOpen = true;
                List<JSONObject> queued = new ArrayList<>(pendingSends);
                pendingSends.clear();
                for (JSONObject message : queued) send(message);
                if (info.caller) {
                    sendAction("invite", null);
                    main.postDelayed(timeout, 45_000);
                }
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                try {
                    handleSignal(new JSONObject(text));
                } catch (Exception err) {
                    fail(err);
                }
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                if (!ended) fail(t);
            }
        });
    }

    private void ensurePeer() {
        if (peer != null) return;
        List<PeerConnection.IceServer> iceServers = loadIceServers();
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(iceServers);
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        config.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
        config.rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE;
        config.iceCandidatePoolSize = 8;
        config.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY;
        peer = factory.createPeerConnection(config, this);

        MediaConstraints audioConstraints = new MediaConstraints();
        audioConstraints.mandatory.add(new MediaConstraints.KeyValuePair("googEchoCancellation", "true"));
        audioConstraints.mandatory.add(new MediaConstraints.KeyValuePair("googAutoGainControl", "true"));
        audioConstraints.mandatory.add(new MediaConstraints.KeyValuePair("googNoiseSuppression", "true"));
        audioSource = factory.createAudioSource(audioConstraints);
        localAudio = factory.createAudioTrack("quasar-audio", audioSource);
        localAudio.setEnabled(!muted);
        peer.addTrack(localAudio, Collections.singletonList("quasar-stream"));

        if (info.video) startCamera();
    }

    private void startCamera() {
        try {
            Camera2Enumerator cameras = new Camera2Enumerator(context);
            String selected = null;
            for (String name : cameras.getDeviceNames()) {
                if (cameras.isFrontFacing(name)) {
                    selected = name;
                    break;
                }
                if (selected == null) selected = name;
            }
            if (selected == null) return;
            capturer = cameras.createCapturer(selected, new CameraVideoCapturer.CameraEventsHandler() {
                @Override public void onCameraError(String error) { fail(new Exception(error)); }
                @Override public void onCameraDisconnected() { }
                @Override public void onCameraFreezed(String error) { }
                @Override public void onCameraOpening(String name) { }
                @Override public void onFirstFrameAvailable() { }
                @Override public void onCameraClosed() { }
            });
            captureHelper = SurfaceTextureHelper.create("quasar-camera", eglBase.getEglBaseContext());
            videoSource = factory.createVideoSource(capturer.isScreencast());
            capturer.initialize(captureHelper, context, videoSource.getCapturerObserver());
            capturer.startCapture(640, 480, 30);
            localVideo = factory.createVideoTrack("quasar-video", videoSource);
            localVideo.setEnabled(true);
            peer.addTrack(localVideo, Collections.singletonList("quasar-stream"));
        } catch (Exception err) {
            fail(err);
        }
    }

    private List<PeerConnection.IceServer> loadIceServers() {
        List<PeerConnection.IceServer> fallback = new ArrayList<>();
        fallback.add(PeerConnection.IceServer.builder(
                "stun:stun.l.google.com:19302").createIceServer());
        fallback.add(PeerConnection.IceServer.builder(
                "stun:stun1.l.google.com:19302").createIceServer());
        HttpURLConnection connection = null;
        try {
            URL url = new URL(info.apiBaseUrl + "/api/calls/config");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestProperty("X-QUASAR-NATIVE-CALL-TOKEN", info.nativeToken);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            if (connection.getResponseCode() != 200) return fallback;
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
            }
            JSONArray configured = new JSONObject(body.toString()).optJSONArray("iceServers");
            if (configured == null || configured.length() == 0) return fallback;
            List<PeerConnection.IceServer> servers = new ArrayList<>();
            for (int i = 0; i < configured.length(); i++) {
                JSONObject item = configured.getJSONObject(i);
                JSONArray urls = item.optJSONArray("urls");
                String first = urls != null && urls.length() > 0
                        ? urls.getString(0) : item.optString("urls", "");
                if (first.isEmpty()) continue;
                PeerConnection.IceServer.Builder builder =
                        PeerConnection.IceServer.builder(first);
                String username = item.optString("username", "");
                String credential = item.optString("credential", "");
                if (!username.isEmpty()) builder.setUsername(username);
                if (!credential.isEmpty()) builder.setPassword(credential);
                servers.add(builder.createIceServer());
            }
            return servers.isEmpty() ? fallback : servers;
        } catch (Exception ignored) {
            return fallback;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void createOffer() {
        if (peer == null || offerInFlight || ended) return;
        offerInFlight = true;
        MediaConstraints constraints = new MediaConstraints();
        peer.createOffer(new SimpleSdpObserver() {
            @Override public void onCreateSuccess(SessionDescription description) {
                setLocalAndSend(description);
            }

            @Override public void onCreateFailure(String error) {
                offerInFlight = false;
                fail(new Exception(error));
            }
        }, constraints);
    }

    private void setLocalAndSend(SessionDescription description) {
        peer.setLocalDescription(new SimpleSdpObserver() {
            @Override public void onSetSuccess() {
                offerInFlight = false;
                sendSdp(peer.getLocalDescription());
            }

            @Override public void onSetFailure(String error) {
                offerInFlight = false;
                fail(new Exception(error));
            }
        }, description);
    }

    private void applyRemoteDescription(SessionDescription description, boolean answer) {
        if (peer == null) return;
        peer.setRemoteDescription(new SimpleSdpObserver() {
            @Override public void onSetSuccess() {
                flushIce();
                if (answer) {
                    peer.createAnswer(new SimpleSdpObserver() {
                        @Override public void onCreateSuccess(SessionDescription answerDescription) {
                            setLocalAndSend(answerDescription);
                        }

                        @Override public void onCreateFailure(String error) {
                            fail(new Exception(error));
                        }
                    }, new MediaConstraints());
                }
            }

            @Override public void onSetFailure(String error) {
                fail(new Exception(error));
            }
        }, description);
    }

    private void handleSignal(JSONObject message) throws Exception {
        String action = message.optString("action", "");
        if ("invited".equals(action)) {
            ensurePeer();
            createOffer();
            return;
        }
        if ("accept".equals(action)) {
            state("connecting");
            return;
        }
        if ("decline".equals(action) || "end".equals(action)) {
            stop("decline".equals(action) ? "declined" : "ended");
            return;
        }
        if (!"signal".equals(action) || !info.callId.equals(message.optString("callId", ""))) return;
        JSONObject sdp = message.optJSONObject("sdp");
        if (sdp != null) {
            SessionDescription description = new SessionDescription(
                    SessionDescription.Type.fromCanonicalForm(sdp.optString("type")),
                    sdp.optString("sdp"));
            if (!accepted && !info.caller) {
                pendingOffer = description;
                state("incoming");
            } else {
                ensurePeer();
                applyRemoteDescription(description, !info.caller);
            }
            return;
        }
        JSONObject candidate = message.optJSONObject("candidate");
        if (candidate != null) {
            IceCandidate ice = new IceCandidate(
                    candidate.optString("sdpMid", "0"),
                    candidate.optInt("sdpMLineIndex", 0),
                    candidate.optString("candidate", ""));
            if (peer != null && peer.getRemoteDescription() != null) peer.addIceCandidate(ice);
            else pendingRemoteIce.add(ice);
        }
    }

    private void flushIce() {
        if (peer == null) return;
        for (IceCandidate candidate : pendingRemoteIce) peer.addIceCandidate(candidate);
        pendingRemoteIce.clear();
    }

    private void sendAction(String action, String reason) {
        try {
            JSONObject message = new JSONObject()
                    .put("type", "call")
                    .put("action", action)
                    .put("callId", info.callId)
                    .put("to", info.peerId);
            if (reason != null) message.put("reason", reason);
            if (socket != null) {
                send(message);
            } else if (info.actionToken != null && ("decline".equals(action) || "missed".equals(action))) {
                postFallbackAction(action, reason);
            }
        } catch (Exception ignored) {
            // The UI can still close even if the socket is already gone.
        }
    }

    private void postFallbackAction(String action, String reason) {
        try {
            JSONObject body = new JSONObject()
                    .put("token", info.actionToken)
                    .put("callId", info.callId)
                    .put("callerId", info.peerId)
                    .put("action", action)
                    .put("reason", reason == null ? "" : reason);
            Request request = new Request.Builder()
                    .url(info.apiBaseUrl + "/api/push/call-action")
                    .post(RequestBody.create(
                            body.toString(), MediaType.parse("application/json; charset=utf-8")))
                    .build();
            http.newCall(request).enqueue(new okhttp3.Callback() {
                @Override public void onResponse(okhttp3.Call call, Response response) {
                    try { response.close(); } catch (Throwable ignored) {}
                }

                @Override public void onFailure(okhttp3.Call call, java.io.IOException error) { }
            });
        } catch (Exception ignored) {
        }
    }

    private void sendState() {
        try {
            send(new JSONObject()
                    .put("type", "call")
                    .put("action", "state")
                    .put("callId", info.callId)
                    .put("to", info.peerId)
                    .put("muted", muted)
                    .put("sharing", sharing));
        } catch (Exception ignored) {
        }
    }

    private void sendSdp(SessionDescription description) {
        try {
            send(new JSONObject()
                    .put("type", "call")
                    .put("action", "signal")
                    .put("callId", info.callId)
                    .put("to", info.peerId)
                    .put("sdp", new JSONObject()
                            .put("type", description.type.canonicalForm())
                            .put("sdp", description.description)));
        } catch (Exception ignored) {
        }
    }

    private void send(JSONObject message) {
        if (socket != null && socketOpen) {
            if (!socket.send(message.toString())) pendingSends.add(message);
        } else {
            pendingSends.add(message);
        }
    }

    private void state(String value) {
        main.post(() -> {
            if (!ended && listener != null) listener.onState(value);
        });
    }

    private void fail(Throwable error) {
        String message = error == null || error.getMessage() == null
                ? "Could not connect the call." : error.getMessage();
        main.post(() -> {
            if (!ended && listener != null) listener.onError(message);
        });
    }

    private void stop(String reason) {
        if (ended) return;
        ended = true;
        main.removeCallbacks(timeout);
        try { if (socket != null) socket.close(1000, "call ended"); } catch (Throwable ignored) {}
        try { if (screenCapturer != null) screenCapturer.stopCapture(); } catch (Throwable ignored) {}
        try { if (screenCapturer != null) screenCapturer.dispose(); } catch (Throwable ignored) {}
        try { if (screenCaptureHelper != null) screenCaptureHelper.dispose(); } catch (Throwable ignored) {}
        try { if (screenTrack != null) screenTrack.dispose(); } catch (Throwable ignored) {}
        try { if (screenSource != null) screenSource.dispose(); } catch (Throwable ignored) {}
        try { if (capturer != null) capturer.stopCapture(); } catch (Throwable ignored) {}
        try { if (capturer != null) capturer.dispose(); } catch (Throwable ignored) {}
        try { if (captureHelper != null) captureHelper.dispose(); } catch (Throwable ignored) {}
        try { if (localVideo != null) localVideo.dispose(); } catch (Throwable ignored) {}
        try { if (videoSource != null) videoSource.dispose(); } catch (Throwable ignored) {}
        try { if (localAudio != null) localAudio.dispose(); } catch (Throwable ignored) {}
        try { if (audioSource != null) audioSource.dispose(); } catch (Throwable ignored) {}
        try { if (peer != null) peer.close(); } catch (Throwable ignored) {}
        try { if (peer != null) peer.dispose(); } catch (Throwable ignored) {}
        try { if (factory != null) factory.dispose(); } catch (Throwable ignored) {}
        try { if (eglBase != null) eglBase.release(); } catch (Throwable ignored) {}
        peer = null;
        screenCapturer = null;
        screenCaptureHelper = null;
        screenTrack = null;
        screenSource = null;
        screenSender = null;
        sharing = false;
        factory = null;
        eglBase = null;
        socket = null;
        pendingRemoteIce.clear();
        main.post(() -> {
            if (listener != null) listener.onCallEnded(reason);
        });
    }

    @Override public void onSignalingChange(PeerConnection.SignalingState state) { }
    @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {
        if (state == PeerConnection.IceConnectionState.CONNECTED
                || state == PeerConnection.IceConnectionState.COMPLETED) {
            connected = true;
            startedAt = System.currentTimeMillis();
            state("active");
        } else if (state == PeerConnection.IceConnectionState.FAILED) {
            fail(new Exception("Could not connect the call."));
        }
    }
    @Override public void onConnectionChange(PeerConnection.PeerConnectionState state) {
        if (state == PeerConnection.PeerConnectionState.CONNECTED) {
            connected = true;
            startedAt = System.currentTimeMillis();
            state("active");
        } else if (state == PeerConnection.PeerConnectionState.FAILED) {
            fail(new Exception("Could not connect the call."));
        }
    }
    @Override public void onIceConnectionReceivingChange(boolean receiving) { }
    @Override public void onIceGatheringChange(PeerConnection.IceGatheringState state) { }
    @Override public void onIceCandidate(IceCandidate candidate) {
        try {
            send(new JSONObject()
                    .put("type", "call")
                    .put("action", "signal")
                    .put("callId", info.callId)
                    .put("to", info.peerId)
                    .put("candidate", new JSONObject()
                            .put("candidate", candidate.sdp)
                            .put("sdpMid", candidate.sdpMid)
                            .put("sdpMLineIndex", candidate.sdpMLineIndex)));
        } catch (Exception ignored) {
        }
    }
    @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) { }
    @Override public void onAddStream(MediaStream stream) {
        for (AudioTrack track : stream.audioTracks) {
            track.setEnabled(true);
        }
        for (VideoTrack track : stream.videoTracks) {
            remoteVideo = track;
            main.post(() -> {
                if (listener != null) listener.onRemoteVideo(track);
            });
        }
    }
    @Override public void onRemoveStream(MediaStream stream) { }
    @Override public void onDataChannel(DataChannel channel) { }
    @Override public void onRenegotiationNeeded() {
        if (info.caller && peer != null && !offerInFlight
                && peer.signalingState() == PeerConnection.SignalingState.STABLE) {
            createOffer();
        }
    }
    @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {
        MediaStreamTrack track = receiver.track();
        if (track instanceof AudioTrack) {
            track.setEnabled(true);
        } else if (track instanceof VideoTrack) {
            remoteVideo = (VideoTrack) track;
            main.post(() -> {
                if (listener != null) listener.onRemoteVideo(remoteVideo);
            });
        }
    }
    @Override public void onTrack(RtpTransceiver transceiver) {
        MediaStreamTrack track = transceiver.getReceiver().track();
        if (track instanceof AudioTrack) {
            track.setEnabled(true);
        } else if (track instanceof VideoTrack) {
            remoteVideo = (VideoTrack) track;
            main.post(() -> {
                if (listener != null) listener.onRemoteVideo(remoteVideo);
            });
        }
    }

    private abstract static class SimpleSdpObserver implements SdpObserver {
        @Override public void onSetSuccess() { }
        @Override public void onSetFailure(String error) { }
        @Override public void onCreateSuccess(SessionDescription description) { }
        @Override public void onCreateFailure(String error) { }
    }
}
