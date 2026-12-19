package com.fireflygrove.game

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.security.SecureRandom
import java.util.concurrent.Executors

/** Durable, private outbox. No birth date, email, secret key, or claim token enters logs/cloud saves. */
internal class KidClaims(context: Context, private val prefs: SharedPreferences, private val live: Boolean, private val onChange: () -> Unit) {
    private val io = Executors.newSingleThreadExecutor()
    private val recoveryLock = Any()
    private var recovering = false
    private class VerificationResponseException(message: String) : Exception(message)
    private val origin: String? = context.assets.open("leaderboard-config.js").bufferedReader().use { it.readText() }
        .let(WebSecurityPolicy::consentApiOrigin)
    @Volatile private var ready = false
    @Volatile var message = "Online permission verification is pending."
        private set
    @Volatile private var token: String = prefs.getString("authorization", null) ?: ByteArray(32).also {
        SecureRandom().nextBytes(it)
    }.joinToString("") { "%02x".format(it) }.also {
        check(prefs.edit().putString("authorization", it).commit())
    }

    private fun credential(): String = if (live) "live.$token" else token

    fun proof(): String = if (ready) credential() else ""
    fun submit(claim: String) {
        if (claim.isBlank() || claim.length > 6000) return
        check(prefs.edit().putString("claimToken", claim).putLong("claimTime", System.currentTimeMillis()).commit())
        retry()
    }
    fun sessionAvailable() { retry() }
    @Volatile private var epoch = 0
    fun retry() {
        if (io.isShutdown) return
        val requestEpoch = epoch
        val bearer = credential()
        io.execute {
            if (requestEpoch != epoch) return@execute
            try {
                val claim = prefs.getString("claimToken", null)
                if (claim != null) {
                    if (System.currentTimeMillis() - prefs.getLong("claimTime", 0) > 600000) {
                        message = "Online verification expired. Start the age check again."
                        ready = false
                        return@execute
                    }
                    post("claim", JSONObject().put("claimToken", claim), bearer)
                    if (requestEpoch != epoch) return@execute
                    prefs.edit().remove("claimToken").remove("claimTime").commit()
                }
                val result = post("session", JSONObject(), bearer)
                if (requestEpoch != epoch) return@execute
                ready = result.optBoolean("accepted", false)
                message = if (ready) "Online permissions verified." else "Waiting for online permission verification."
            } catch (_: Exception) {
                if (requestEpoch != epoch) return@execute
                ready = false
                message = "Online verification is unavailable. Your local game is safe; try again later."
            } finally { if (requestEpoch == epoch) onChange() }
        }
    }
    fun recover(profileId: String, profileToken: String, callback: (Boolean, String) -> Unit) {
        if (!profileId.matches(Regex("[a-zA-Z0-9-]{1,64}")) || !profileToken.matches(Regex("[a-f0-9]{64}"))) {
            callback(false, "The saved player profile is invalid.")
            return
        }
        val requestEpoch: Int
        val recoveryToken: String
        synchronized(recoveryLock) {
            if (recovering || io.isShutdown) {
                callback(false, "Verification recovery is already running or the app has closed.")
                return
            }
            recovering = true
            requestEpoch = epoch
            recoveryToken = (if (prefs.getString("recoveryPlayer", null) == profileId) {
                prefs.getString("recoveryAuthorization", null)
            } else if (prefs.getString("verificationProfileId", null) == profileId) token else null)
                ?: ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
            if (!prefs.edit().putString("recoveryPlayer", profileId).putString("recoveryAuthorization", recoveryToken)
                .putBoolean("recoverySuppressed", false).commit()) {
                recovering = false
                callback(false, "Verification could not be saved on this device. Please retry.")
                return
            }
        }
        val recover = Runnable {
            try {
                val bearer = if (live) "live.$recoveryToken" else recoveryToken
                val result = post("recover", JSONObject(), bearer, profileToken)
                check(result.optBoolean("restored") && result.optString("profileId") == profileId)
                val sessionId = result.optString("sessionId")
                check(sessionId.matches(Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")))
                synchronized(recoveryLock) {
                    check(requestEpoch == epoch && !io.isShutdown)
                    check(prefs.edit().putString("authorization", recoveryToken).putString("sessionId", sessionId)
                        .putString("verificationProfileId", profileId)
                        .putBoolean("introduced", true).putBoolean("recoverySuppressed", false)
                        .remove("challengeId").remove("settingsChallengeId").remove("claimToken").remove("claimTime")
                        .remove("recoveryAuthorization").remove("recoveryPlayer").commit())
                    epoch++
                    token = recoveryToken
                    ready = true
                    message = "Your saved verification has been restored."
                }
                callback(true, message)
            } catch (error: Exception) {
                callback(false, if (error is VerificationResponseException) error.message!! else "Verification could not be restored. Your game save is safe; please retry.")
            } finally { synchronized(recoveryLock) { recovering = false } }
        }
        try { io.execute(recover) } catch (_: java.util.concurrent.RejectedExecutionException) {
            synchronized(recoveryLock) { recovering = false }
            callback(false, "The app has closed. Please retry after opening it.")
        }
    }
    private fun post(path: String, body: JSONObject, bearer: String, profileToken: String? = null): JSONObject {
        val base = origin ?: throw IllegalStateException("Backend not configured")
        val connection = URI(base + "/api/v1/consent/" + path).toURL().openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10000
            connection.readTimeout = 10000
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("X-Firefly-Consent", bearer)
            if (profileToken != null) connection.setRequestProperty("Authorization", "Bearer $profileToken")
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            if (connection.responseCode !in 200..299) {
                val error = connection.errorStream?.use {
                    val buffer = ByteArray(4096)
                    val count = it.read(buffer)
                    if (count < 0) "" else String(buffer, 0, count, Charsets.UTF_8)
                }
                val detail = try { JSONObject(error ?: "{}").optString("error") } catch (_: Exception) { "" }
                throw VerificationResponseException(detail.ifBlank { "Verification is unavailable. Please try again later." })
            }
            val text = connection.inputStream.use { stream ->
                val buffer = ByteArray(16385)
                var count = 0
                while (count < buffer.size) {
                    val n = stream.read(buffer, count, buffer.size - count)
                    if (n < 0) break
                    count += n
                }
                buffer.copyOf(count)
            }
            check(text.size <= 16384)
            return JSONObject(String(text, Charsets.UTF_8))
        } finally { connection.disconnect() }
    }
    fun reset() = synchronized(recoveryLock) {
        epoch++
        ready = false
        token = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
        prefs.edit().putString("authorization", token).putBoolean("recoverySuppressed", true)
            .remove("claimToken").remove("claimTime").remove("recoveryAuthorization").remove("recoveryPlayer").remove("verificationProfileId").commit()
    }
    fun destroy() { epoch++; ready = false; io.shutdownNow() }
}
