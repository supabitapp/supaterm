package com.supaterm.media

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class BackgroundDownloadJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    val name = running[params.jobId] ?: return false
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW),
    )
    val openApp = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val notification = Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_download_done)
      .setContentTitle(name)
      .setProgress(0, 0, true)
      .setContentIntent(openApp)
      .build()
    setNotification(
      params,
      NOTIFICATION_ID_BASE + params.jobId,
      notification,
      JOB_END_NOTIFICATION_POLICY_REMOVE,
    )
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    running.remove(params.jobId)
    return false
  }

  companion object {
    private const val CHANNEL = "supaterm_downloads"

    private const val NOTIFICATION_ID_BASE = 0x7D10_0000
    private val nextId = AtomicInteger(1)
    private val running = ConcurrentHashMap<Int, String>()

    fun begin(context: Context, name: String): Int {
      val id = nextId.getAndIncrement()
      running[id] = name
      val result = runCatching {
        val network = NetworkRequest.Builder()
          .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
          .build()
        val job = JobInfo.Builder(id, ComponentName(context, BackgroundDownloadJob::class.java))
          .setUserInitiated(true)
          .setRequiredNetwork(network)
          .build()
        scheduler(context).schedule(job)
      }
      if (result.getOrNull() == JobScheduler.RESULT_SUCCESS) return id
      Log.w(
        "BackgroundDownloadJob",
        "Could not keep the network for a download",
        result.exceptionOrNull(),
      )
      running.remove(id)
      return 0
    }

    fun end(context: Context, id: Int) {
      running.remove(id)
      runCatching { scheduler(context).cancel(id) }
    }

    private fun scheduler(context: Context) =
      context.getSystemService(JobScheduler::class.java).forNamespace("background-downloads")
  }
}

fun beginBackgroundDownload(context: Context, name: String): Int =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
    BackgroundDownloadJob.begin(context, name)
  } else {
    0
  }

fun endBackgroundDownload(context: Context, id: Int) {
  if (id != 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
    BackgroundDownloadJob.end(context, id)
  }
}
