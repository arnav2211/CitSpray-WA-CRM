package com.leadorbit.syncer

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.telephony.TelephonyManager
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Caller ID for the phone's normal (SIM) calls - the same idea as WhatsApp calls:
 * when a call rings, or the executive dials out, a card over the call screen says who the
 * number is in the CRM (name, owner, last order) with "Open chat" - or "Not in CRM" with
 * "Create lead". The CRM is told the call is live, so the PC/laptop shows "Open chat" too.
 */
object CallerId {
    private const val TAG = "CallerId"
    private const val BASE = "https://crm.mangalamagro.in"
    private const val NOTIF_CHANNEL = "caller_id"
    private const val NOTIF_ID = 7301

    private val http = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS).build()
    private val main = Handler(Looper.getMainLooper())
    private var card: View? = null

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("CRM_PREFS", Context.MODE_PRIVATE)

    /** From CallReceiver: every PHONE_STATE broadcast (Android sends some twice, with and
     *  without the number). */
    fun onPhoneState(ctx: Context, state: String?, number: String?) {
        val p = prefs(ctx)
        val token = p.getString("auth_token", null) ?: return
        val last = p.getString("cid_state", TelephonyManager.EXTRA_STATE_IDLE)
        val num = number?.takeIf { it.isNotBlank() }
        when (state) {
            TelephonyManager.EXTRA_STATE_RINGING -> {
                if (num == null || (last == TelephonyManager.EXTRA_STATE_RINGING && p.getString("cid_number", null) == num)) return
                p.edit().putString("cid_state", state).putString("cid_number", num).putString("cid_dir", "incoming").apply()
                report(ctx, token, num, "ringing", "incoming", show = true)
            }
            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                if (last == TelephonyManager.EXTRA_STATE_RINGING) {
                    // answered: the card stays, the CRM starts the timer
                    p.edit().putString("cid_state", state).apply()
                    val n = p.getString("cid_number", null) ?: return
                    report(ctx, token, n, "offhook", "incoming", show = false)
                } else {
                    // dialled from this phone - act once the broadcast carries the number
                    if (num == null || (last == TelephonyManager.EXTRA_STATE_OFFHOOK && p.getString("cid_number", null) == num)) return
                    p.edit().putString("cid_state", state).putString("cid_number", num).putString("cid_dir", "outgoing").apply()
                    report(ctx, token, num, "offhook", "outgoing", show = true)
                }
            }
            TelephonyManager.EXTRA_STATE_IDLE -> {
                if (last == TelephonyManager.EXTRA_STATE_IDLE) return
                p.edit().putString("cid_state", state).remove("cid_number").apply()
                main.post { hide(ctx) }
                Thread { post(token, "/api/calls/live", JSONObject().put("phone", "").put("state", "idle")) }.start()
            }
        }
    }

    private fun report(ctx: Context, token: String, number: String, state: String, dir: String, show: Boolean) {
        val app = ctx.applicationContext
        Thread {
            val body = JSONObject().put("phone", number).put("state", state).put("direction", dir)
            val res = post(token, "/api/calls/live", body)
            if (!show) return@Thread
            var c = res?.optJSONObject("card")
            if (c == null) {
                // offline: the phone's own copy of my leads still gives a name
                try {
                    LeadLookup.loadMap(app)
                    LeadLookup.lookup(number)?.let {
                        c = JSONObject().put("known", true).put("name", it.name).put("lead_id", it.id)
                            .put("can_open", true).put("status", it.status ?: "")
                    }
                } catch (e: Exception) { }
            }
            val card = c ?: JSONObject().put("known", false)
            card.put("phone", card.optString("phone").ifEmpty { number })
            main.post { show(app, card, dir) }
        }.start()
    }

    private fun post(token: String, path: String, json: JSONObject): JSONObject? = try {
        val req = Request.Builder().url(BASE + path)
            .addHeader("Authorization", "Bearer $token")
            .post(json.toString().toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { r -> if (r.isSuccessful) JSONObject(r.body?.string() ?: "{}") else null }
    } catch (e: Exception) { Log.w(TAG, "$path failed: ${e.message}"); null }

    // ---------------- the card ----------------
    private fun dp(ctx: Context, v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), ctx.resources.displayMetrics).toInt()

    private fun openInApp(ctx: Context, path: String) {
        val i = Intent(ctx, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("nav_path", path)
        }
        try { ctx.startActivity(i) } catch (e: Exception) { Log.w(TAG, "open app: ${e.message}") }
    }

    private fun show(ctx: Context, c: JSONObject, dir: String) {
        hide(ctx)
        val known = c.optBoolean("known")
        val phone = c.optString("phone")
        val leadId = c.optString("lead_id")
        val canOpen = known && c.optBoolean("can_open") && leadId.isNotEmpty()
        val title = if (known) c.optString("name").ifEmpty { phone } else "Not in CRM"
        val sub = buildList {
            add((if (dir == "outgoing") "Calling " else "Call from ") + phone)
            c.optString("owner").takeIf { it.isNotEmpty() }?.let { add(if (canOpen) "Lead: $it" else "$it's lead") }
        }.joinToString(" · ")
        val extra = listOf(c.optString("last_order").takeIf { it.isNotEmpty() }?.let { "Last order $it" },
            c.optString("requirement").takeIf { it.isNotEmpty() }).filterNotNull().joinToString("\n")

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
            notify(ctx, title, sub, canOpen, leadId)
            return
        }
        val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val box = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(ctx, 16), dp(ctx, 12), dp(ctx, 12), dp(ctx, 12))
            background = GradientDrawable().apply { setColor(Color.parseColor("#F2111B21")); cornerRadius = dp(ctx, 16).toFloat() }
            elevation = dp(ctx, 8).toFloat()
        }
        box.addView(TextView(ctx).apply {
            text = "LeadOrbit"; setTextColor(Color.parseColor("#25D366")); textSize = 11f; typeface = Typeface.DEFAULT_BOLD
        })
        box.addView(TextView(ctx).apply {
            text = title; setTextColor(Color.WHITE); textSize = 19f; typeface = Typeface.DEFAULT_BOLD; maxLines = 2
        })
        box.addView(TextView(ctx).apply { text = sub; setTextColor(Color.parseColor("#C8D1D9")); textSize = 13f })
        if (extra.isNotEmpty()) box.addView(TextView(ctx).apply {
            text = extra; setTextColor(Color.parseColor("#9FB0BE")); textSize = 12f; maxLines = 3
            setPadding(0, dp(ctx, 4), 0, 0)
        })
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(ctx, 8), 0, 0); gravity = Gravity.END }
        fun btn(label: String, bg: String, onClick: () -> Unit) = Button(ctx).apply {
            text = label; setTextColor(Color.WHITE); textSize = 13f; isAllCaps = false
            background = GradientDrawable().apply { setColor(Color.parseColor(bg)); cornerRadius = dp(ctx, 20).toFloat() }
            setPadding(dp(ctx, 14), 0, dp(ctx, 14), 0)
            minHeight = dp(ctx, 38); minimumHeight = dp(ctx, 38)
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(ctx, 38)).apply { marginStart = dp(ctx, 8) }
        }
        if (canOpen) row.addView(btn("Open chat", "#00A884") { openInApp(ctx, "/chat?lead=$leadId") })
        if (!known) row.addView(btn("Create lead", "#002FA7") {
            val token = prefs(ctx).getString("auth_token", null) ?: return@btn
            Thread {
                val r = post(token, "/api/calls/live/create-lead", JSONObject().put("phone", phone))
                val id = r?.optString("lead_id").orEmpty()
                main.post { if (id.isNotEmpty()) { hide(ctx); openInApp(ctx, "/chat?lead=$id") } }
            }.start()
        })
        row.addView(btn("✕", "#3B4A54") { hide(ctx) })
        box.addView(row)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                   else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP
            x = 0; y = dp(ctx, 90)
            horizontalMargin = 0.03f
        }
        dragToMove(box, wm, lp)
        try { wm.addView(box, lp); card = box } catch (e: Exception) {
            Log.w(TAG, "overlay failed: ${e.message}"); notify(ctx, title, sub, canOpen, leadId)
        }
    }

    /** Drag the card up / down so it never covers the answer button. */
    @SuppressLint("ClickableViewAccessibility")
    private fun dragToMove(v: View, wm: WindowManager, lp: WindowManager.LayoutParams) {
        var startY = 0f; var origY = 0
        v.setOnTouchListener { _, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> { startY = e.rawY; origY = lp.y; false }
                MotionEvent.ACTION_MOVE -> {
                    lp.y = (origY + (e.rawY - startY)).toInt().coerceAtLeast(0)
                    try { wm.updateViewLayout(v, lp) } catch (ex: Exception) { }
                    true
                }
                else -> false
            }
        }
    }

    fun hide(ctx: Context) {
        card?.let { v ->
            try { (ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(v) } catch (e: Exception) { }
        }
        card = null
        try { (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID) } catch (e: Exception) { }
    }

    /** No "display over other apps" permission: a heads-up notification instead. */
    private fun notify(ctx: Context, title: String, sub: String, canOpen: Boolean, leadId: String) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(NOTIF_CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(NOTIF_CHANNEL, "Caller ID", NotificationManager.IMPORTANCE_HIGH))
        }
        val b = NotificationCompat.Builder(ctx, NOTIF_CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title).setContentText(sub)
            .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_CALL)
            .setAutoCancel(true)
        if (canOpen) {
            val i = Intent(ctx, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("nav_path", "/chat?lead=$leadId")
            }
            val pi = PendingIntent.getActivity(ctx, NOTIF_ID, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            b.setContentIntent(pi).addAction(0, "Open chat", pi)
        }
        try { nm.notify(NOTIF_ID, b.build()) } catch (e: Exception) { }
    }
}
