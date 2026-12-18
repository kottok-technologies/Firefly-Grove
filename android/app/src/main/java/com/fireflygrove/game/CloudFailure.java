package com.fireflygrove.game;

import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.games.GamesClientStatusCodes;

/** Keep the failing operation and Google's code, without exposing exception payloads. */
final class CloudFailure extends Exception {
    enum Step {
        SIGN_IN("sign in"), PROFILE("load your Play Games profile"), OPEN("open your cloud save"),
        READ("read your cloud save"), WRITE("save your progress"),
        RESOLVE("resolve the cloud save conflict"), CLOSE("finish the cloud save request");
        final String action;
        Step(String action) { this.action = action; }
    }
    final Step step;
    final Integer code;
    private final boolean savedGamesDisabled;

    private CloudFailure(Step step, Integer code, Throwable cause, boolean savedGamesDisabled) {
        super(cause);
        this.step = step;
        this.code = code;
        this.savedGamesDisabled = savedGamesDisabled;
    }
    static CloudFailure status(Step step, int code) { return new CloudFailure(step, code, null, false); }
    static CloudFailure from(Step step, Throwable cause) {
        // A continuation may forward an earlier operation's failure. Keep it.
        for (Throwable current = cause; current != null; current = current.getCause()) {
            if (current instanceof CloudFailure) return (CloudFailure) current;
            if (current instanceof ApiException) return new CloudFailure(step, ((ApiException) current).getStatusCode(), cause, false);
            if (current instanceof IllegalStateException && current.getMessage() != null &&
                current.getMessage().contains("Cannot use snapshots without enabling")) {
                return new CloudFailure(step, null, cause, true);
            }
        }
        return new CloudFailure(step, null, cause, false);
    }
    String userMessage() {
        String detail = "Please try again later.";
        if (savedGamesDisabled) detail = "Saved Games must be enabled for this game in Play Console.";
        else if (code != null) {
            switch (code) {
                case CommonStatusCodes.SIGN_IN_REQUIRED:
                    detail = "Sign in to Play Games, then link again in Settings."; break;
                case CommonStatusCodes.CANCELED:
                    detail = "Sign-in or the request was cancelled. You can retry in Settings."; break;
                case CommonStatusCodes.NETWORK_ERROR:
                case GamesClientStatusCodes.NETWORK_ERROR_NO_DATA:
                case GamesClientStatusCodes.NETWORK_ERROR_OPERATION_FAILED:
                    detail = "Check your internet connection, then retry."; break;
                case CommonStatusCodes.DEVELOPER_ERROR:
                case GamesClientStatusCodes.APP_MISCONFIGURED:
                case GamesClientStatusCodes.GAME_NOT_FOUND:
                    detail = "This build's Play Games configuration needs attention."; break;
                case GamesClientStatusCodes.LICENSE_CHECK_FAILED:
                    detail = "This Google account does not have access to the game's testing release."; break;
                case GamesClientStatusCodes.CONSENT_REQUIRED:
                    detail = "Complete the account permissions requested by Google Play Games, then retry."; break;
                default: break;
            }
        }
        return "Google Play could not " + step.action + ". " + detail +
            " (" + step.name().toLowerCase(java.util.Locale.ROOT) + (code == null ? "" : "; Google Play code " + code) +
            "). Your device save is safe.";
    }
}
