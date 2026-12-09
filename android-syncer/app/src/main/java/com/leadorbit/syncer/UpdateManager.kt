package com.leadorbit.syncer

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.app.ProgressDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.pm.PackageInstaller
import android.os.Build
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * In-app self-update: checks /api/app/version on the CRM server, and when a
 * newer versionCode is published shows an "Update available" dialog that
 * downloads the APK and hands it to the system installer — one tap per phone,
 * no more passing APK files around.
 */
object UpdateManager {

    private const val VERSION_URL = "https://crm.mangalamagro.in/api/app/version"

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    /** The open "update required" dialog (only one at a time). */
    private var dialog: AlertDialog? = null
    @Volatile private var lastApkUrl: String = ""
    @Volatile private var downloading = false
    private var autoStarted = false
    const val ACTION_RESULT = "com.leadorbit.syncer.UPDATE_RESULT"

    fun checkForUpdate(activity: Activity) {
        if (dialog?.isShowing == true) return
        Thread {
            try {
                val request = Request.Builder().url(VERSION_URL).build()
                client.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val body = resp.body?.string() ?: return@use
                    val json = JSONObject(body)
                    val remoteCode = json.optLong("version_code", 0)
                    val remoteName = json.optString("version_name", "")
                    val apkUrl = json.optString("apk_url", "")
                    val notes = json.optString("notes", "")
                    if (apkUrl.isEmpty()) return@use

                    lastApkUrl = apkUrl
                    val myCode = currentVersionCode(activity)
                    if (remoteCode > myCode) {
                        Handler(Looper.getMainLooper()).post {
                            if (!activity.isFinishing && !activity.isDestroyed) {
                                showUpdateDialog(activity, remoteName, notes, apkUrl)
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("UpdateManager", "update check failed: ${e.message}")
            }
        }.start()
    }

    /** Install the published APK now (the web page's "Download update" button). */
    fun installLatest(activity: Activity) {
        val url = lastApkUrl.ifEmpty { "https://crm.mangalamagro.in/api/uploads/app/leadorbit-latest.apk" }
        downloadAndInstall(activity, url)
    }

    fun currentVersionCode(activity: Activity): Long {
        return try {
            val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
            if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode
            else @Suppress("DEPRECATION") info.versionCode.toLong()
        } catch (e: Exception) {
            0L
        }
    }

    private fun showUpdateDialog(activity: Activity, versionName: String, notes: String, apkUrl: String) {
        val message = buildString {
            append("LeadOrbit $versionName is ready to install.")
            if (notes.isNotEmpty()) append("\n\nWhat's new:\n$notes")
        }
        // Using the newest version is mandatory: no "Later", can't be dismissed.
        // The button starts the download but keeps the dialog up; it closes only
        // when the new version is installed (the app restarts on the new APK).
        if (dialog?.isShowing == true) return
        val d = AlertDialog.Builder(activity)
            .setTitle("Update required")
            .setMessage("$message\n\nThis version can no longer be used. Install the update to continue.")
            .setCancelable(false)
            .setPositiveButton("Install now", null)
            .create()
        d.setCanceledOnTouchOutside(false)
        d.setOnShowListener {
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { downloadAndInstall(activity, apkUrl) }
        }
        dialog = d
        d.show()
        // start on its own - nobody has to tap anything (the button is only a retry)
        if (!autoStarted) { autoStarted = true; downloadAndInstall(activity, apkUrl) }
    }

    private fun downloadAndInstall(activity: Activity, apkUrl: String) {
        if (downloading) return
        downloading = true
        @Suppress("DEPRECATION")
        val progress = ProgressDialog(activity).apply {
            setMessage("Downloading update…")
            setCancelable(false)
            show()
        }
        Thread {
            var error: String? = null
            var apkFile: File? = null
            try {
                val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
                // Clean old downloads
                dir.listFiles()?.forEach { it.delete() }
                val out = File(dir, "leadorbit-update.apk")
                val request = Request.Builder().url(apkUrl).build()
                client.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) throw Exception("HTTP ${resp.code}")
                    resp.body?.byteStream()?.use { input ->
                        out.outputStream().use { output -> input.copyTo(output) }
                    } ?: throw Exception("empty body")
                }
                apkFile = out
            } catch (e: Exception) {
                error = e.message
            }
            Handler(Looper.getMainLooper()).post {
                downloading = false
                try { progress.dismiss() } catch (e: Exception) { }
                if (apkFile != null) {
                    installSilently(activity, apkFile)
                } else {
                    AlertDialog.Builder(activity)
                        .setTitle("Download failed")
                        .setMessage("Could not download the update ($error). Check the internet connection and try again.")
                        .setPositiveButton("OK", null)
                        .show()
                }
            }
        }.start()
    }

    /**
     * Install through PackageInstaller. On Android 12+ an app may update ITSELF with no
     * prompt once it is the app that installed the current version - so from the 2nd
     * update on, updates go in by themselves. The first time (or on phones that don't
     * allow it) Android asks once; UpdateResultReceiver shows that screen.
     */
    private fun installSilently(activity: Activity, apkFile: File) {
        try {
            val installer = activity.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(activity.packageName)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val id = installer.createSession(params)
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, apkFile.length()).use { out ->
                    apkFile.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                val i = Intent(activity, UpdateResultReceiver::class.java).setAction(ACTION_RESULT)
                    .putExtra("apk_path", apkFile.absolutePath)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                session.commit(PendingIntent.getBroadcast(activity, id, i, flags).intentSender)
            }
            android.widget.Toast.makeText(activity, "Installing the update…", android.widget.Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            android.util.Log.w("UpdateManager", "session install failed, using the installer screen: ${e.message}")
            launchInstaller(activity, apkFile)
        }
    }

    /** Old way: the system's install screen (fallback). */
    fun launchInstaller(activity: Context, apkFile: File) {
        try {
            val uri: Uri = FileProvider.getUriForFile(
                activity, activity.packageName + ".fileprovider", apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
        } catch (e: Exception) {
            android.util.Log.e("UpdateManager", "installer launch failed: ${e.message}")
            android.widget.Toast.makeText(
                activity,
                "Could not open installer: ${e.message}",
                android.widget.Toast.LENGTH_LONG
            ).show()
        }
    }
}

/** PackageInstaller results + "the app was just updated" (restart the background service and reopen). */
class UpdateResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (context.getSharedPreferences("CRM_PREFS", Context.MODE_PRIVATE).getString("auth_token", null) != null) {
                try {
                    val svc = Intent(context, NotificationSyncService::class.java).setAction(NotificationSyncService.ACTION_START)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(svc) else context.startService(svc)
                } catch (e: Exception) { }
            }
            // reopen the app on the new version (allowed: the app may draw over other apps)
            try {
                context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) { }
            return
        }
        if (intent.action != UpdateManager.ACTION_RESULT) return
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try { context.startActivity(confirm) } catch (e: Exception) { }
            }
            PackageInstaller.STATUS_SUCCESS -> { }
            else -> {
                android.util.Log.w("UpdateManager", "install failed $status: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                val path = intent.getStringExtra("apk_path") ?: return
                val f = File(path)
                if (f.exists()) UpdateManager.launchInstaller(context, f)
            }
        }
    }
}
