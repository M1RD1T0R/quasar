package app.netlify.quasar_chats.twa;

public class Application extends android.app.Application {
    @Override
    public void onCreate() {
        super.onCreate();
        NotificationHelper.createChannel(this);
    }
}
