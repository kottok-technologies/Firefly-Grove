package com.fireflygrove.game

import android.view.View
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.kid.core.DeclareField
import com.kid.core.JurisdictionCode
import com.kid.core.KIDDeclare
import com.kid.core.PermissionName
import com.kid.core.ui.*
import java.util.function.Supplier

/** Native root. The WebView (and its background networking) exists only in the pass slot. */
class KidGate(private val activity: ComponentActivity) {
    private val publishableKey = activity.getString(R.string.kid_publishable_key)
    private val baseUrl = activity.getString(R.string.kid_base_url)
    private val live = publishableKey.startsWith("kgp_live_")
    private val prefs = activity.getSharedPreferences(
        if (live) "firefly_kid_live" else "firefly_kid",
        0,
    )
    private var claimRevision by mutableIntStateOf(0)
    private val claims = KidClaims(activity, prefs, live) {
        activity.runOnUiThread { claimRevision++; notifyPermissions() }
    }
    private var introduced by mutableStateOf(
        prefs.getBoolean("introduced", false) || prefs.contains("sessionId") || prefs.contains("challengeId")
    )
    private var settings by mutableStateOf(false)
    private var leaderboardSetup by mutableStateOf(false)
    private var reset by mutableIntStateOf(0)
    private var refresh by mutableIntStateOf(0)
    private var passed by mutableStateOf(false)
    private var permissions = emptyMap<PermissionName, Boolean>()
    private var web: WebView? = null

    fun install(factory: Supplier<View>) {
        activity.setContent {
            MaterialTheme(colorScheme = lightColorScheme(
                primary = Color(0xff355b45), onPrimary = Color(0xfffffdf3),
                secondary = Color(0xff70865b), background = Color(0xfff7f8f2),
                surface = Color(0xfff7f8f2), onSurface = Color(0xff294d3e),
            )) {
                if (!introduced) Welcome() else key(reset) {
                    KIDCoreProvider(
                        publishableKey = publishableKey,
                        baseUrl = baseUrl,
                        declare = KIDDeclare(
                            permissions = listOf(
                                KIDDeclare.Permission(PermissionName.LEADERBOARD_AND_RANKINGS),
                                KIDDeclare.Permission(PermissionName.PUBLIC_PROFILE),
                                KIDDeclare.Permission(PermissionName.CUSTOM_USERNAME),
                            ),
                            privacyPolicyUrl = DeclareField.Set("https://www.kottok-technologies.com/games/fireflygrove/privacy-policy.html"),
                            termsOfServiceUrl = DeclareField.Set("https://www.kottok-technologies.com/games/fireflygrove/terms-of-service.html"),
                            iconUrl = DeclareField.Set("file:///android_asset/assets/game-icon.png"),
                            supportEmail = "kottok.technologies@gmail.com",
                        ),
                    ) {
                        KIDSessionProvider(
                            jurisdiction = JurisdictionCode.AUTO,
                            sessionId = prefs.getString("sessionId", null),
                            challengeId = prefs.getString("challengeId", null),
                            onChallenge = { prefs.edit().putString("challengeId", it).commit() },
                            onSession = {
                                prefs.edit().putString("sessionId", it).remove("challengeId").commit()
                                // The backend resolves its OWN claimed challenge, never this client ID.
                                claims.sessionAvailable()
                            },
                            onClaim = { claims.submit(it) },
                        ) {
                            val session = useKIDSession()
                            DisposableEffect(Unit) {
                                val observer = LifecycleEventObserver { _, event ->
                                    if (event == Lifecycle.Event.ON_RESUME) {
                                        refresh++
                                        claims.retry()
                                    }
                                }
                                activity.lifecycle.addObserver(observer)
                                onDispose {
                                    activity.lifecycle.removeObserver(observer)
                                    passed = false
                                    permissions = emptyMap()
                                }
                            }
                            LaunchedEffect(refresh) {
                                try { session.refresh() } catch (_: Exception) {
                                    passed = false
                                    permissions = emptyMap()
                                }
                            }
                            Box(Modifier.fillMaxSize().background(Color(0xfff7f8f2))) {
                              Column(Modifier.fillMaxSize()) {
                                if (!passed) {
                                    Column(Modifier.safeDrawingPadding().padding(horizontal = 28.dp, vertical = 20.dp)) {
                                        Text("STEP 1 OF 3 · YOUR AGE", style = MaterialTheme.typography.labelMedium)
                                        Text("A grove that fits you", style = MaterialTheme.typography.headlineSmall)
                                        Spacer(Modifier.height(8.dp))
                                        Text("Your age helps k-ID choose privacy settings for you. It is not shown on your player profile.")
                                    }
                                }
                                Box(Modifier.weight(1f)) {
                                KIDAgeGate(
                                    modifier = Modifier.fillMaxSize().statusBarsPadding().imePadding()
                                        .padding(24.dp).verticalScroll(rememberScrollState()),
                                    pass = {
                                        SideEffect {
                                            val next = session.permissions.toMap()
                                            val changed = !passed || permissions != next
                                            passed = true
                                            permissions = next
                                            if (changed) notifyPermissions()
                                        }
                                        DisposableEffect(Unit) {
                                            onDispose { passed = false; permissions = emptyMap(); notifyPermissions() }
                                        }
                                        AndroidView(factory = { factory.get() }, modifier = Modifier.fillMaxSize())
                                        if (settings) {
                                            BackHandler { finishSettings() }
                                            Column(Modifier.fillMaxSize().background(Color(0xfff7f8f2))
                                                .safeDrawingPadding().padding(20.dp).verticalScroll(rememberScrollState())) {
                                                Text(if (leaderboardSetup) "Join the leaderboards" else "Privacy & permissions", style = MaterialTheme.typography.headlineSmall)
                                                if (leaderboardSetup) {
                                                    Spacer(Modifier.height(12.dp))
                                                    Text("Turn on Leaderboards and rankings and Public profile below. k-ID handles verification and any grownup approval; it may ask for an email or another method for your age and location.")
                                                    Text("You can return to the puzzles at any time and finish this later.")
                                                    Spacer(Modifier.height(16.dp))
                                                }
                                                KIDSettingsProvider(
                                                    sessionId = session.sessionId ?: prefs.getString("sessionId", "")!!,
                                                    challengeId = prefs.getString("settingsChallengeId", null),
                                                    onChallenge = { prefs.edit().putString("settingsChallengeId", it).commit() },
                                                ) {
                                                    val currentSettings = useKIDPermissionSettings()
                                                    val proofReady = remember(claimRevision) { claims.proof().isNotEmpty() }
                                                    val ready = currentSettings.isLoaded &&
                                                        currentSettings.permissions.any { it.permissionName == PermissionName.LEADERBOARD_AND_RANKINGS && it.enabled } &&
                                                        currentSettings.permissions.any { it.permissionName == PermissionName.PUBLIC_PROFILE && it.enabled } &&
                                                        proofReady
                                                    KIDSettings()
                                                    if (!leaderboardSetup) {
                                                        Text("Online leaderboards require both Leaderboards and rankings and Public profile.")
                                                        KIDPermission(PermissionName.LEADERBOARD_AND_RANKINGS, fallback = { Text("Leaderboards and rankings is off.") }) { Text("Leaderboards and rankings is on.") }
                                                        KIDPermission(PermissionName.PUBLIC_PROFILE, fallback = { Text("Public profile is off.") }) { Text("Public profile is on.") }
                                                        KIDPermission(PermissionName.CUSTOM_USERNAME, fallback = { Text("Custom usernames are off.") }) { Text("Custom usernames are enabled.") }
                                                        Text(claims.message)
                                                        TextButton(onClick = {
                                                            prefs.edit().remove("sessionId").remove("challengeId").remove("settingsChallengeId").commit()
                                                            claims.reset()
                                                            finishSettings()
                                                            reset++
                                                        }) { Text("Start a new age check") }
                                                    } else {
                                                        Spacer(Modifier.height(16.dp))
                                                        Text(if (ready) claims.message else "Finish the permissions above to join. You can return to setup and play while approval is pending.")
                                                    }
                                                    Button(onClick = { finishSettings() }, modifier = Modifier.fillMaxWidth()) {
                                                        Text(if (leaderboardSetup) { if (ready) "Play now" else "Return to setup" } else "Back to game")
                                                    }
                                                }
                                            }
                                        }
                                    },
                                    pending = { GateMessage("Waiting for your grownup", "Check the email sent by k-ID. Return here after approval.", false) },
                                    prohibited = { GateMessage("Unable to continue", "k-ID says this game is unavailable for this player.", false) },
                                    fail = { GateMessage("Request not approved", "The request was declined or expired. You can try again.", true) },
                                    error = { GateMessage("Could not connect", "Check your connection and try again. Your saved game is safe.", true) },
                                )
                                }
                              }
                            }
                        }
                    }
                }
            }
        }
    }

    @Composable private fun Welcome() {
      CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.fillMaxSize().background(Color(0xfff7f8f2)).safeDrawingPadding()
            .padding(28.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.Center) {
            Image(painterResource(R.drawable.ic_firefly), contentDescription = null, modifier = Modifier.size(72.dp))
            Spacer(Modifier.height(24.dp))
            Text("Welcome to Firefly Grove", style = MaterialTheme.typography.headlineLarge, fontFamily = FontFamily.Serif)
            Spacer(Modifier.height(12.dp))
            Text("A little logic. A little light. A few quick steps, then your first puzzle.")
            Spacer(Modifier.height(28.dp))
            Text("1. Your age", style = MaterialTheme.typography.titleMedium)
            Text("Our privacy partner k-ID uses this to choose settings for you. A grownup may need to help.")
            Spacer(Modifier.height(18.dp))
            Text("2. Your nickname", style = MaterialTheme.typography.titleMedium)
            Text("Keep a friendly generated name or choose your own when your settings allow it.")
            Spacer(Modifier.height(18.dp))
            Text("3. Leaderboards, if you like", style = MaterialTheme.typography.titleMedium)
            Text("Choose whether to join online rankings. k-ID handles any extra verification. You can set this up later.")
            Spacer(Modifier.height(28.dp))
            Button(onClick = {
                prefs.edit().putBoolean("introduced", true).commit()
                introduced = true
            }, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text("Let's get started") }
        }
      }
    }

    @Composable private fun GateMessage(title: String, detail: String, retry: Boolean) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(28.dp), verticalArrangement = Arrangement.Center) {
            Text(title, style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(16.dp))
            Text(detail)
            Button(onClick = { refresh++ }) { Text("Check again") }
            if (retry) TextButton(onClick = {
                prefs.edit().remove("sessionId").remove("challengeId").remove("settingsChallengeId").commit()
                claims.reset()
                reset++
            }) { Text("Start again") }
        }
    }

    fun attach(view: WebView) {
        web = view
        KidBridge.install(view, this)
    }
    fun openSettings(forLeaderboards: Boolean = false) {
        leaderboardSetup = forLeaderboards
        web?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        settings = true
    }
    private fun finishSettings() {
        settings = false
        web?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        refresh++
        notifyPermissions()
    }
    fun isPassed(): Boolean = passed
    fun allowed(name: String): Boolean = passed && permissions[PermissionName(name)] == true
    fun proof(): String = if (passed) claims.proof() else ""
    fun claimMessage(): String = claims.message
    fun environment(): String = if (live) "live" else "test"
    fun recoverySuppressed(): Boolean = prefs.getBoolean("recoverySuppressed", false)
    fun recover(profileId: String, token: String, callback: (Boolean, String) -> Unit) {
        claims.recover(profileId, token) { restored, detail ->
            activity.runOnUiThread {
                if (restored) {
                    settings = false
                    web?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
                    passed = false
                    permissions = emptyMap()
                    introduced = true
                    claimRevision++
                    reset++
                    notifyPermissions()
                }
                callback(restored, detail)
            }
        }
    }
    private fun notifyPermissions() {
        web?.evaluateJavascript("document.dispatchEvent(new Event('firefly-permissions'))", null)
    }
    fun close(): Boolean {
        if (!settings) return false
        finishSettings()
        return true
    }
    fun destroy() { claims.destroy(); web = null; passed = false }
}
