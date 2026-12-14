package com.leadorbit.syncer

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.VolumeProvider
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Incoming WhatsApp call ringing on this phone - works with the app closed, because
 * NotificationSyncService (a foreground service) receives the ring over its WebSocket.
 *  - an incoming-call notification (heads-up, Answer / Decline) on every phone
 *  - a full-screen ringing screen over the lock screen (full-screen intent) and,
 *    when "Display over other apps" is allowed, over whatever app is open
 *  - the phone's ringtone + vibration, like a normal call; stops after 60 s
 *
 * Like a normal phone:
 *  - BUSY: while the phone is on any call (SIM call, WhatsApp / other app call, or our own
 *    WhatsApp call) the new call only shows a silent notification; when that call ends and
 *    the WhatsApp call is still waiting, it starts ringing properly.
 *  - SILENCE: the volume keys or the power button stop the ringtone + vibration (the call
 *    keeps showing, Answer still works).
 *  - Answered / declined elsewhere: besides the server's "clear" push, the phone checks the
 *    server every 2 s while ringing, so it stops within ~2 s even if a push is late.
 */
object WaCallNotifier {
    private const val TAG = "WaCallNotifier"
    const val CHANNEL_CALL = "leadorbit_wa_call_channel"
    const val CHANNEL_INFO = "leadorbit_wa_info_channel"
    const val ACTION_CLEAR_BROADCAST = "com.leadorbit.syncer.WA_CALL_CLEARED"
    private const val RING_TIMEOUT_MS = 60_000L
    private const val POLL_MS = 2_000L
    private const val BUSY_CHECK_MS = 1_000L
    private const val BASE = "https://crm.mangalamagro.in"

    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private val ringing = mutableMapOf<String, JSONObject>()
    private val ringStartedAt = mutableMapOf<String, Long>()
    private val waitingForFree = mutableSetOf<String>()   // arrived while busy: silent until the other call ends
    private val silenced = mutableSetOf<String>()         // silenced with a volume / power key
    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val http by lazy {
        OkHttpClient.Builder().connectTimeout(5, TimeUnit.SECONDS).readTimeout(5, TimeUnit.SECONDS).build()
    }
    private var appCtx: Context? = null

    // silence-by-key listeners (only while the ringtone plays)
    private var screenOffReceiver: BroadcastReceiver? = null
    private var volumeObserver: ContentObserver? = null
    private var volumeSnapshot: List<Int> = emptyList()
    private var keySession: MediaSession? = null

    fun notifId(callId: String) = ("wacall:$callId").hashCode()

    fun ensureChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL_CALL, "WhatsApp calls", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Incoming WhatsApp calls to the company number"
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setSound(null, null)          // the ringtone is played by the app (loops like a real call)
            enableVibration(false)
        })
        nm.createNotificationChannel(NotificationChannel(CHANNEL_INFO, "WhatsApp call approvals", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Requests to make a WhatsApp call, approvals and customers allowing calls"
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        })
    }

    fun isRinging(callId: String) = synchronized(ringing) { ringing.containsKey(callId) }

    fun callInfo(callId: String): JSONObject? = synchronized(ringing) { ringing[callId] }

    /** Is this phone on a call right now (SIM, WhatsApp / any VoIP app, or our own WhatsApp call)? */
    fun isBusy(ctx: Context): Boolean {
        if (OngoingCallService.active) return true
        try {
            val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            when (am.mode) {
                AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION, AudioManager.MODE_RINGTONE -> return true
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && am.mode == AudioManager.MODE_CALL_SCREENING) return true
        } catch (e: Exception) { }
        try {
            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED) {
                val tm = ctx.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
                @Suppress("DEPRECATION")
                if (tm.callState != TelephonyManager.CALL_STATE_IDLE) return true
            }
        } catch (e: Exception) { }
        return false
    }

    fun ring(ctx: Context, call: JSONObject) {
        val callId = call.optString("id")
        if (callId.isEmpty()) return
        synchronized(ringing) {
            if (ringing.containsKey(callId)) return
            ringing[callId] = call
            ringStartedAt[callId] = System.currentTimeMillis()
        }
        appCtx = ctx.applicationContext
        ensureChannels(ctx)
        val busy = isBusy(ctx)
        showNotification(ctx, callId, call, loud = !busy)
        if (busy) {
            Log.i(TAG, "on another call - showing $callId silently until it ends")
            synchronized(ringing) { waitingForFree.add(callId) }
            handler.removeCallbacks(busyCheck)
            handler.postDelayed(busyCheck, BUSY_CHECK_MS)
        } else {
            openRingScreen(ctx, callId, call)
            startRinging(ctx)
        }
        handler.removeCallbacks(poll)
        handler.postDelayed(poll, POLL_MS)
        handler.postDelayed({ clear(ctx, callId) }, RING_TIMEOUT_MS)
    }

    private fun names(call: JSONObject): Pair<String, String> {
        val name = call.optString("name").ifEmpty { call.optString("from") }.ifEmpty { "WhatsApp caller" }
        val company = if (call.optString("company") == "fragvansh") "Fragvansh" else "CitSpray"
        return name to company
    }

    /** loud = with the full-screen ringing screen; otherwise a quiet heads-up only (phone busy). */
    private fun showNotification(ctx: Context, callId: String, call: JSONObject, loud: Boolean) {
        val (name, company) = names(call)
        val fullScreen = PendingIntent.getActivity(ctx, notifId(callId),
            IncomingCallActivity.intent(ctx, callId, name, call.optString("from"), company),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val answer = PendingIntent.getActivity(ctx, notifId(callId) + 1, answerIntent(ctx, callId),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val decline = PendingIntent.getService(ctx, notifId(callId) + 2,
            Intent(ctx, NotificationSyncService::class.java).apply {
                action = NotificationSyncService.ACTION_WA_DECLINE
                putExtra("call_id", callId)
            }, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val text = if (loud) "WhatsApp call · $company" else "WhatsApp call · $company · rings when your current call ends"
        val started = synchronized(ringing) { ringStartedAt[callId] } ?: System.currentTimeMillis()
        val left = (RING_TIMEOUT_MS - (System.currentTimeMillis() - started)).coerceAtLeast(1_000L)

        val builder = NotificationCompat.Builder(ctx, CHANNEL_CALL)
            .setSmallIcon(R.drawable.ic_call_incoming)
            .setContentTitle(name)
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(left)
            .setContentIntent(fullScreen)
        if (loud) builder.setFullScreenIntent(fullScreen, true)
        try {
            val person = Person.Builder().setName(name).setImportant(true).build()
            builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer))
        } catch (e: Exception) {
            builder.addAction(R.drawable.ic_call_end, "Decline", decline)
            builder.addAction(R.drawable.ic_call_answer, "Answer", answer)
        }
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        try {
            nm.notify(notifId(callId), builder.build())
        } catch (e: Exception) {
            Log.e(TAG, "call-style notification failed, using a plain one", e)
            val plain = NotificationCompat.Builder(ctx, CHANNEL_CALL)
                .setSmallIcon(R.drawable.ic_call_incoming).setContentTitle(name).setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true).setTimeoutAfter(left).setContentIntent(fullScreen)
                .addAction(R.drawable.ic_call_end, "Decline", decline).addAction(R.drawable.ic_call_answer, "Answer", answer)
            if (loud) plain.setFullScreenIntent(fullScreen, true)
            nm.notify(notifId(callId), plain.build())
        }
    }

    private fun openRingScreen(ctx: Context, callId: String, call: JSONObject) {
        // Over other apps too (when allowed); the full-screen intent covers the lock screen
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx)) {
            val (name, company) = names(call)
            try {
                ctx.startActivity(IncomingCallActivity.intent(ctx, callId, name, call.optString("from"), company)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) {
                Log.w(TAG, "could not open the ringing screen: ${e.message}")
            }
        }
    }

    /** While a call waits for the phone to be free: once the other call ends, ring properly. */
    private val busyCheck = object : Runnable {
        override fun run() {
            val ctx = appCtx ?: return
            val waiting = synchronized(ringing) { waitingForFree.filter { ringing.containsKey(it) } }
            if (waiting.isEmpty()) { synchronized(ringing) { waitingForFree.clear() }; return }
            if (isBusy(ctx)) { handler.postDelayed(this, BUSY_CHECK_MS); return }
            synchronized(ringing) { waitingForFree.clear() }
            Log.i(TAG, "phone is free again - ringing ${waiting.size} waiting call(s)")
            for (id in waiting) {
                val call = callInfo(id) ?: continue
                showNotification(ctx, id, call, loud = true)
                openRingScreen(ctx, id, call)
            }
            startRinging(ctx)
        }
    }

    /** Ask the server which calls still ring for me; stop the ones answered / ended elsewhere. */
    private val poll: Runnable = object : Runnable {
        override fun run() {
            val ctx = appCtx ?: return
            if (synchronized(ringing) { ringing.isEmpty() }) return
            val mine = synchronized(ringing) { ringStartedAt.filter { System.currentTimeMillis() - it.value > 3_000L }.keys.toList() }
            val token = ctx.getSharedPreferences("CRM_PREFS", Context.MODE_PRIVATE).getString("auth_token", null)
            if (token == null || mine.isEmpty()) { handler.postDelayed(this, POLL_MS); return }
            val self: Runnable = this
            io.execute {
                var stillRinging: Set<String>? = null
                try {
                    val req = Request.Builder().url("$BASE/api/wa-calls/ringing").header("Authorization", "Bearer $token").build()
                    http.newCall(req).execute().use { r ->
                        if (r.isSuccessful) {
                            val arr = JSONArray(r.body?.string() ?: "[]")
                            stillRinging = (0 until arr.length()).map { arr.getJSONObject(it).optString("id") }.toSet()
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "ringing poll: ${e.message}")
                }
                handler.post {
                    stillRinging?.let { live -> mine.filter { it !in live }.forEach { clear(ctx, it) } }
                    if (synchronized(ringing) { ringing.isNotEmpty() }) {
                        handler.removeCallbacks(self)
                        handler.postDelayed(self, POLL_MS)
                    }
                }
            }
        }
    }

    /** Tell the server right away that this phone is answering, so the others stop ringing now
     *  (not seconds later when the call has connected). */
    fun claim(ctx: Context, callId: String) {
        val token = ctx.getSharedPreferences("CRM_PREFS", Context.MODE_PRIVATE).getString("auth_token", null) ?: return
        io.execute {
            try {
                val req = Request.Builder().url("$BASE/api/wa-calls/$callId/claim")
                    .post("{}".toRequestBody("application/json".toMediaTypeOrNull()))
                    .header("Authorization", "Bearer $token").build()
                http.newCall(req).execute().use { r -> Log.i(TAG, "claim $callId -> ${r.code}") }
            } catch (e: Exception) {
                Log.w(TAG, "claim failed: ${e.message}")
            }
        }
    }

    /** The call runs in its own window (CallActivity) so closing the app never ends it. */
    fun answerIntent(ctx: Context, callId: String): Intent =
        CallActivity.intent(ctx, "/wa-call/$callId?answer=1", callId)

    /** Volume key / power button: stop the ringtone + vibration, keep the call showing. */
    fun silence(reason: String) {
        synchronized(ringing) { silenced.addAll(ringing.keys) }
        if (player != null || vibrator != null) Log.i(TAG, "silenced ($reason)")
        stopRinging()
    }

    /** Stop ringing for this call on this phone (answered here / elsewhere, declined, ended). */
    fun clear(ctx: Context, callId: String) {
        val had = synchronized(ringing) {
            ringStartedAt.remove(callId); waitingForFree.remove(callId); silenced.remove(callId)
            ringing.remove(callId) != null
        }
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(notifId(callId))
        if (!shouldMakeNoise()) stopRinging()
        if (had) {
            ctx.sendBroadcast(Intent(ACTION_CLEAR_BROADCAST).setPackage(ctx.packageName).putExtra("call_id", callId))
        }
    }

    private fun shouldMakeNoise() = synchronized(ringing) { ringing.keys.any { it !in silenced && it !in waitingForFree } }

    private fun startRinging(ctx: Context) {
        if (!shouldMakeNoise()) return    // all silenced / waiting for the phone to be free
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (player == null && am.ringerMode == AudioManager.RINGER_MODE_NORMAL) {
            try {
                val uri = RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                player = MediaPlayer().apply {
                    setDataSource(ctx, uri)
                    setAudioAttributes(AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    isLooping = true
                    prepare()
                    start()
                }
            } catch (e: Exception) {
                Log.e(TAG, "ringtone failed", e)
                player = null
            }
        }
        if (vibrator == null && am.ringerMode != AudioManager.RINGER_MODE_SILENT) {
            try {
                val v = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
                    (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
                else @Suppress("DEPRECATION") (ctx.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)
                val pattern = longArrayOf(0, 1000, 1000)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) v.vibrate(VibrationEffect.createWaveform(pattern, 0))
                else @Suppress("DEPRECATION") v.vibrate(pattern, 0)
                vibrator = v
            } catch (e: Exception) {
                Log.e(TAG, "vibrate failed", e)
            }
        }
        if (player != null || vibrator != null) listenForSilenceKeys(ctx.applicationContext)
    }

    private fun stopRinging() {
        try { player?.stop(); player?.release() } catch (e: Exception) { }
        player = null
        try { vibrator?.cancel() } catch (e: Exception) { }
        vibrator = null
        appCtx?.let { stopListeningForSilenceKeys(it) }
    }

    private fun volumes(am: AudioManager): List<Int> = listOf(AudioManager.STREAM_RING, AudioManager.STREAM_MUSIC,
        AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM).map { try { am.getStreamVolume(it) } catch (e: Exception) { -1 } }

    /** Volume keys / power button silence the ringing, like a normal incoming call:
     *  - power button: the screen turns off
     *  - volume keys: a media session that takes the volume keys (works over other apps and the
     *    lock screen on most phones) + any ring / media volume change (phones that ignore the session)
     *  - the ringing screen itself also catches the volume keys (IncomingCallActivity). */
    private fun listenForSilenceKeys(ctx: Context) {
        if (screenOffReceiver == null) {
            val r = object : BroadcastReceiver() {
                override fun onReceive(c: Context, i: Intent) { silence("power button") }
            }
            try {
                ContextCompat.registerReceiver(ctx, r, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
                screenOffReceiver = r
            } catch (e: Exception) { }
        }
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (volumeObserver == null) {
            volumeSnapshot = volumes(am)
            val o = object : ContentObserver(handler) {
                override fun onChange(selfChange: Boolean) {
                    if (volumes(am) != volumeSnapshot) silence("volume changed")
                }
            }
            try {
                ctx.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, o)
                volumeObserver = o
            } catch (e: Exception) { }
        }
        if (keySession == null) {
            try {
                keySession = MediaSession(ctx, "LeadOrbitWaRing").apply {
                    setPlaybackToRemote(object : VolumeProvider(VOLUME_CONTROL_RELATIVE, 10, 5) {
                        override fun onAdjustVolume(direction: Int) { handler.post { silence("volume key") } }
                        override fun onSetVolumeTo(volume: Int) { handler.post { silence("volume key") } }
                    })
                    setPlaybackState(PlaybackState.Builder()
                        .setState(PlaybackState.STATE_PLAYING, 0, 1f).setActions(PlaybackState.ACTION_PLAY_PAUSE).build())
                    isActive = true
                }
            } catch (e: Exception) {
                Log.w(TAG, "volume-key session: ${e.message}")
                keySession = null
            }
        }
    }

    private fun stopListeningForSilenceKeys(ctx: Context) {
        screenOffReceiver?.let { try { ctx.unregisterReceiver(it) } catch (e: Exception) { } }
        screenOffReceiver = null
        volumeObserver?.let { try { ctx.contentResolver.unregisterContentObserver(it) } catch (e: Exception) { } }
        volumeObserver = null
        keySession?.let { try { it.isActive = false; it.release() } catch (e: Exception) { } }
        keySession = null
    }

    /** Simple tap-to-open notification (approvals, "customer allowed calls"). */
    fun info(ctx: Context, id: Int, title: String, text: String, navPath: String?, actions: List<Pair<String, PendingIntent>> = emptyList()) {
        ensureChannels(ctx)
        val open = PendingIntent.getActivity(ctx, id, Intent(ctx, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (navPath != null) putExtra("nav_path", navPath)
        }, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Builder(ctx, CHANNEL_INFO)
            .setSmallIcon(R.drawable.ic_call_outgoing)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(open)
        actions.forEach { (label, pi) -> b.addAction(R.drawable.ic_launcher, label, pi) }
        (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(id, b.build())
    }
}
