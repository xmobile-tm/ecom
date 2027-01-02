package com.xmobile.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.xmobile.app.files.XFileSharePackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here.
          add(XFileSharePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    loadReactNative(this)
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        "xmobile_notifications",
        "XMobile Notifications",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "XMobile app notifications"
        enableVibration(true)
        setShowBadge(true)
      }

      val quietChannel = NotificationChannel(
        "xmobile_quiet",
        "XMobile quiet updates",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Silent updates, such as a chat another admin already answered"
        enableVibration(false)
        setSound(null, null)
        setShowBadge(false)
      }

      val notificationManager = getSystemService(NotificationManager::class.java)
      notificationManager?.createNotificationChannel(channel)
      notificationManager?.createNotificationChannel(quietChannel)
    }
  }
}
