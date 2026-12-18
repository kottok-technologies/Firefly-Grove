package com.fireflygrove.game;

import android.app.Application;

public final class FireflyApplication extends Application {
    private boolean playGamesInitialized;

    @Override public void onCreate() {
        super.onCreate();
        // Register Play Games' lifecycle callbacks before the first Activity
        // resumes. Initializing during a later cloud read delays Google's
        // welcome until another Activity (for example an ad) resumes.
        // Only returning players who opted into cloud linking sign in here.
        // Guests still initialize on explicit access after the age gate passes.
        if (getSharedPreferences("firefly_cloud", MODE_PRIVATE).getBoolean("enabled", false)) {
            initializePlayGames();
        }
    }
    void initializePlayGames() {
        if (playGamesInitialized || !isPlayGamesConfigured()) return;
        com.google.android.gms.games.PlayGamesSdk.initialize(this);
        playGamesInitialized = true;
    }
    boolean isPlayGamesConfigured() {
        return getString(R.string.game_services_project_id).matches("[1-9][0-9]{5,19}");
    }
}
