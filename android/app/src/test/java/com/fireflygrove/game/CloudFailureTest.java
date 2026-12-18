package com.fireflygrove.game;

import org.junit.Test;
import static org.junit.Assert.*;

public class CloudFailureTest {
    @Test public void forwardingKeepsTheOriginalStageAndGoogleCode() {
        CloudFailure original = CloudFailure.status(CloudFailure.Step.PROFILE, 26508);
        CloudFailure forwarded = CloudFailure.from(CloudFailure.Step.SIGN_IN, new RuntimeException(original));
        assertSame(original, forwarded);
        assertTrue(forwarded.userMessage().contains("load your Play Games profile"));
        assertTrue(forwarded.userMessage().contains("Google Play code 26508"));
        assertTrue(forwarded.userMessage().contains("configuration needs attention"));
    }
    @Test public void connectionConfigurationAndAccessFailuresGiveDifferentNextSteps() {
        assertTrue(CloudFailure.status(CloudFailure.Step.SIGN_IN, 7).userMessage().contains("internet connection"));
        assertTrue(CloudFailure.status(CloudFailure.Step.SIGN_IN, 10).userMessage().contains("configuration needs attention"));
        assertTrue(CloudFailure.status(CloudFailure.Step.SIGN_IN, 4).userMessage().contains("Sign in to Play Games"));
        assertTrue(CloudFailure.status(CloudFailure.Step.SIGN_IN, 16).userMessage().contains("cancelled"));
        assertTrue(CloudFailure.status(CloudFailure.Step.OPEN, 26507).userMessage().contains("testing release"));
        assertTrue(CloudFailure.status(CloudFailure.Step.OPEN, 26703).userMessage().contains("account permissions"));
    }
    @Test public void missingSavedGamesIsNotReportedAsAnInternetProblem() {
        CloudFailure failure = CloudFailure.from(CloudFailure.Step.OPEN,
            new IllegalStateException("Cannot use snapshots without enabling the 'Saved Game' feature in the Play console"));
        assertTrue(failure.userMessage().contains("Saved Games must be enabled"));
        assertFalse(failure.userMessage().contains("internet connection"));
    }
    @Test public void unknownFailuresExposeOnlySafeStageAndCode() {
        CloudFailure failure = CloudFailure.from(CloudFailure.Step.READ, new IllegalArgumentException("private save payload"));
        assertTrue(failure.userMessage().contains("read your cloud save"));
        assertTrue(failure.userMessage().contains("Your device save is safe"));
        assertFalse(failure.userMessage().contains("private save payload"));
        assertFalse(failure.userMessage().contains("IllegalArgumentException"));
        assertTrue(CloudFailure.status(CloudFailure.Step.WRITE, 99999).userMessage().contains("Google Play code 99999"));
    }
}
