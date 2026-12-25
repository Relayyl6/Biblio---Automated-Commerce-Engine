const {
  withAndroidManifest,
  withMainApplication,
  withDangerousMod,
  withEntitlementsPlist,
} = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Expo Config Plugin: Native Overlay Bubble & Home Screen Widgets
 *  - Android:
 *      - SYSTEM_ALERT_WINDOW, FOREGROUND_SERVICE, FOREGROUND_SERVICE_SPECIAL_USE, POST_NOTIFICATIONS
 *      - BibloOverlayService.kt (Display-over-other-apps draggable sprite + quick-draft menu)
 *      - BibloOverlayModule.kt & BibloOverlayPackage.kt (RN NativeModules bridge)
 *      - BibloStatusWidgetProvider.kt + XML layouts (Home-screen live widget)
 *  - iOS:
 *      - App Group entitlement (`group.com.yemuel.biblio`) for Share Extension & WidgetKit widgets
 */

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function getPackageName(config) {
  return (config.android && config.android.package) || 'com.yemuel.biblio';
}

function withBibloAndroidManifest(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }

    const requiredPerms = [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
      'android.permission.POST_NOTIFICATIONS',
    ];

    for (const perm of requiredPerms) {
      const exists = manifest['uses-permission'].some(
        (p) => p.$ && p.$['android:name'] === perm,
      );
      if (!exists) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    const app = manifest.application && manifest.application[0];
    if (app) {
      if (!app.$) app.$ = {};
      app.$['android:usesCleartextTraffic'] = 'true';
      if (!app.service) app.service = [];
      if (!app.receiver) app.receiver = [];
      if (!app.activity) app.activity = [];

      const serviceExists = app.service.some(
        (s) => s.$ && s.$['android:name'] === '.BibloOverlayService',
      );
      if (!serviceExists) {
        app.service.push({
          $: {
            'android:name': '.BibloOverlayService',
            'android:enabled': 'true',
            'android:exported': 'false',
            'android:foregroundServiceType': 'specialUse|mediaProjection',
          },
          property: [
            {
              $: {
                'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
                'android:value': 'biblo_floating_assistant',
              },
            },
          ],
        });
      }

      const captureActivityExists = app.activity.some(
        (a) => a.$ && a.$['android:name'] === '.BibloScreenCaptureActivity',
      );
      if (!captureActivityExists) {
        app.activity.push({
          $: {
            'android:name': '.BibloScreenCaptureActivity',
            'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
            'android:exported': 'false',
            'android:excludeFromRecents': 'true',
            'android:taskAffinity': '',
            'android:launchMode': 'singleInstance',
            'android:noHistory': 'true',
            'android:finishOnTaskLaunch': 'true',
          },
        });
      }

      const receiverExists = app.receiver.some(
        (r) => r.$ && r.$['android:name'] === '.BibloStatusWidgetProvider',
      );
      if (!receiverExists) {
        app.receiver.push({
          $: {
            'android:name': '.BibloStatusWidgetProvider',
            'android:exported': 'true',
            'android:label': 'Biblio Live Summary',
          },
          'intent-filter': [
            {
              action: [
                {
                  $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' },
                },
              ],
            },
          ],
          'meta-data': [
            {
              $: {
                'android:name': 'android.appwidget.provider',
                'android:resource': '@xml/biblo_widget_info',
              },
            },
          ],
        });
      }
    }

    return modConfig;
  });
}

function withBibloMainApplicationPackage(config) {
  return withMainApplication(config, (modConfig) => {
    let src = modConfig.modResults.contents;
    if (!src.includes('BibloOverlayPackage')) {
      if (src.includes('PackageList(this).packages.apply {')) {
        src = src.replace(
          'PackageList(this).packages.apply {',
          'PackageList(this).packages.apply {\n              add(BibloOverlayPackage())',
        );
      } else if (src.includes('val packages: List<ReactPackage> = PackageList(this).packages')) {
        src = src.replace(
          'val packages: List<ReactPackage> = PackageList(this).packages',
          'val packages = PackageList(this).packages.toMutableList().apply { add(BibloOverlayPackage()) }',
        );
      } else if (src.includes('return packages;')) {
        src = src.replace(
          'return packages;',
          'packages.add(new BibloOverlayPackage());\n      return packages;',
        );
      }
    }
    modConfig.modResults.contents = src;
    return modConfig;
  });
}

function withBibloAndroidNativeSources(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkg = getPackageName(config);
      const pkgPath = pkg.replace(/\./g, '/');
      const projectRoot = modConfig.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, 'app', 'src', 'main', 'java', pkgPath);
      const resDir = path.join(projectRoot, 'app', 'src', 'main', 'res');

      ensureDir(javaDir);
      ensureDir(path.join(resDir, 'layout'));
      ensureDir(path.join(resDir, 'drawable'));
      ensureDir(path.join(resDir, 'xml'));

      // 1. BibloOverlayPackage.kt
      fs.writeFileSync(
        path.join(javaDir, 'BibloOverlayPackage.kt'),
        `package ${pkg}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class BibloOverlayPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(BibloOverlayModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`,
      );

      // 2. BibloOverlayModule.kt
      fs.writeFileSync(
        path.join(javaDir, 'BibloOverlayModule.kt'),
        `package ${pkg}

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class BibloOverlayModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "BibloOverlayModule"

  @ReactMethod
  fun hasOverlayPermission(promise: Promise) {
    try {
      val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Settings.canDrawOverlays(reactContext)
      } else {
        true
      }
      promise.resolve(granted)
    } catch (e: Exception) {
      promise.reject("OVERLAY_PERM_ERR", e)
    }
  }

  @ReactMethod
  fun requestOverlayPermission(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
        val intent = Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:" + reactContext.packageName)
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.startActivity(intent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OVERLAY_REQ_ERR", e)
    }
  }

  @ReactMethod
  fun isOverlayRunning(promise: Promise) {
    promise.resolve(BibloOverlayService.isRunning)
  }

  @ReactMethod
  fun startOverlayService(unansweredCount: Int, statusLabel: String?, promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
        promise.resolve(false)
        return
      }
      val intent = Intent(reactContext, BibloOverlayService::class.java).apply {
        putExtra(BibloOverlayService.EXTRA_UNANSWERED_COUNT, unansweredCount)
        putExtra(BibloOverlayService.EXTRA_STATUS_LABEL, statusLabel ?: "Biblio Live")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.startForegroundService(intent)
      } else {
        reactContext.startService(intent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OVERLAY_START_ERR", e)
    }
  }

  @ReactMethod
  fun stopOverlayService(promise: Promise) {
    try {
      val intent = Intent(reactContext, BibloOverlayService::class.java)
      reactContext.stopService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OVERLAY_STOP_ERR", e)
    }
  }

  @ReactMethod
  fun syncOverlayContext(apiUrl: String?, merchantId: String?, authToken: String?, promise: Promise) {
    try {
      val prefs = reactContext.getSharedPreferences(
        BibloOverlayService.OVERLAY_PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .putString(BibloOverlayService.KEY_API_URL, (apiUrl ?: "").trim().trimEnd('/'))
        .putString(BibloOverlayService.KEY_MERCHANT_ID, (merchantId ?: "").trim())
        .putString(BibloOverlayService.KEY_AUTH_TOKEN, (authToken ?: "").trim())
        .apply()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OVERLAY_SYNC_ERR", e)
    }
  }

  @ReactMethod
  fun syncOutsideAppAppearance(configJson: String?, promise: Promise) {
    try {
      val cleanJson = configJson ?: "{}"
      reactContext.getSharedPreferences(BibloOverlayService.OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(BibloOverlayService.KEY_OUTSIDE_APP_CONFIG, cleanJson)
        .apply()
      reactContext.getSharedPreferences(BibloStatusWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(BibloStatusWidgetProvider.KEY_CONFIG_JSON, cleanJson)
        .apply()

      if (BibloOverlayService.isRunning) {
        val refreshIntent = Intent(reactContext, BibloOverlayService::class.java).apply {
          action = BibloOverlayService.ACTION_REFRESH_CONFIG
        }
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.startForegroundService(refreshIntent)
          } else {
            reactContext.startService(refreshIntent)
          }
        } catch (_: Exception) {}
      }

      broadcastWidgetRefresh()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OUTSIDE_APP_CFG_ERR", e)
    }
  }

  @ReactMethod
  fun pinHomeWidget(promise: Promise) {
    try {
      val result = Arguments.createMap()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val appWidgetManager = AppWidgetManager.getInstance(reactContext)
        val supported = appWidgetManager.isRequestPinAppWidgetSupported
        result.putBoolean("supported", supported)
        if (supported) {
          val provider = ComponentName(reactContext, BibloStatusWidgetProvider::class.java)
          val requested = appWidgetManager.requestPinAppWidget(provider, null, null)
          result.putBoolean("requested", requested)
        } else {
          result.putBoolean("requested", false)
        }
      } else {
        result.putBoolean("supported", false)
        result.putBoolean("requested", false)
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("PIN_WIDGET_ERR", e)
    }
  }

  private fun broadcastWidgetRefresh() {
    val appWidgetManager = AppWidgetManager.getInstance(reactContext)
    val componentName = ComponentName(reactContext, BibloStatusWidgetProvider::class.java)
    val appWidgetIds = appWidgetManager.getAppWidgetIds(componentName)
    if (appWidgetIds.isNotEmpty()) {
      val updateIntent = Intent(reactContext, BibloStatusWidgetProvider::class.java).apply {
        action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
        putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, appWidgetIds)
      }
      reactContext.sendBroadcast(updateIntent)
    }
  }

  @ReactMethod
  fun syncWidgetSnapshot(
    unansweredCount: Int,
    lowStockCount: Int,
    todayOrdersCount: Int,
    todayRevenueNgn: Int,
    storeName: String?,
    channelHealthy: Boolean,
    promise: Promise
  ) {
    try {
      val prefs = reactContext.getSharedPreferences(
        BibloStatusWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .putInt(BibloStatusWidgetProvider.KEY_UNANSWERED, unansweredCount)
        .putInt(BibloStatusWidgetProvider.KEY_LOW_STOCK, lowStockCount)
        .putInt(BibloStatusWidgetProvider.KEY_ORDERS, todayOrdersCount)
        .putInt(BibloStatusWidgetProvider.KEY_REVENUE, todayRevenueNgn)
        .putString(BibloStatusWidgetProvider.KEY_STORE_NAME, storeName ?: "Biblio")
        .putBoolean(BibloStatusWidgetProvider.KEY_CHANNEL_HEALTHY, channelHealthy)
        .putLong(BibloStatusWidgetProvider.KEY_UPDATED_AT, System.currentTimeMillis())
        .apply()

      broadcastWidgetRefresh()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("WIDGET_SNAPSHOT_ERR", e)
    }
  }

  @ReactMethod
  fun syncWidgetSummary(
    unansweredCount: Int,
    lowStockCount: Int,
    channelHealthy: Boolean,
    promise: Promise
  ) {
    try {
      val prefs = reactContext.getSharedPreferences(
        BibloStatusWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .putInt(BibloStatusWidgetProvider.KEY_UNANSWERED, unansweredCount)
        .putInt(BibloStatusWidgetProvider.KEY_LOW_STOCK, lowStockCount)
        .putBoolean(BibloStatusWidgetProvider.KEY_CHANNEL_HEALTHY, channelHealthy)
        .putLong(BibloStatusWidgetProvider.KEY_UPDATED_AT, System.currentTimeMillis())
        .apply()

      broadcastWidgetRefresh()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("WIDGET_SYNC_ERR", e)
    }
  }
}
`,
      );

      // 3. BibloOverlayService.kt
      fs.writeFileSync(
        path.join(javaDir, 'BibloOverlayService.kt'),
        `package ${pkg}

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.Base64
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs

class BibloOverlayService : Service() {

  companion object {
    const val CHANNEL_ID = "biblo_overlay_channel"
    const val NOTIFICATION_ID = 4401
    const val EXTRA_UNANSWERED_COUNT = "unanswered_count"
    const val EXTRA_STATUS_LABEL = "status_label"
    const val ACTION_CAPTURE_ONCE = "com.yemuel.biblio.ACTION_CAPTURE_ONCE"
    const val ACTION_REFRESH_CONFIG = "com.yemuel.biblio.ACTION_REFRESH_CONFIG"
    const val EXTRA_RESULT_CODE = "capture_result_code"
    const val EXTRA_RESULT_DATA = "capture_result_data"
    const val OVERLAY_PREFS_NAME = "biblo_overlay_prefs"
    const val KEY_API_URL = "api_url"
    const val KEY_MERCHANT_ID = "merchant_id"
    const val KEY_AUTH_TOKEN = "auth_token"
    const val KEY_OUTSIDE_APP_CONFIG = "outside_app_config_json"

    @Volatile
    var isRunning: Boolean = false
  }

  private var windowManager: WindowManager? = null
  private var rootContainer: LinearLayout? = null
  private var quickMenuCard: LinearLayout? = null
  private var orbContainer: View? = null
  private var orbPillView: LinearLayout? = null
  private var orbGlyphView: TextView? = null
  private var orbBadgeView: TextView? = null
  private var headerSparkView: TextView? = null
  private var askScreenChipView: TextView? = null
  private var draftCopyChipView: TextView? = null
  private var inputRowView: LinearLayout? = null
  private var sendBtnView: TextView? = null
  private var promptInput: EditText? = null
  private var subtitleView: TextView? = null
  private var resultsScroll: ScrollView? = null
  private var resultsContainer: LinearLayout? = null
  private var layoutParams: WindowManager.LayoutParams? = null
  private var orbX: Int = 0
  private var orbY: Int = 0
  private var unansweredCount: Int = 0
  private var statusLabel: String = "Biblio"
  private var dockSidePref: String = "right"
  private var accentPrimaryHex: String = "#4B7BF5"
  private var accentSolidHex: String = "#1B55E2"
  private var showBadgePref: Boolean = true
  private var menuExpanded: Boolean = false
  private var imeBottomInsetPx: Int = 0
  private var globalLayoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null
  private val mainHandler = Handler(Looper.getMainLooper())

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    isRunning = true
    createNotificationChannel()
    val notification = buildForegroundNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
      attachOverlayView()
    } else {
      stopSelf()
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent != null) {
      if (intent.action == ACTION_CAPTURE_ONCE) {
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        @Suppress("DEPRECATION")
        val data = intent.getParcelableExtra<Intent>(EXTRA_RESULT_DATA)
        if (resultCode == Activity.RESULT_OK && data != null) {
          // Wait for Android's MediaProjection consent dialog to disappear completely back to the external app
          mainHandler.postDelayed({
            performSingleFrameScreenCapture(resultCode, data)
          }, 420L)
        }
        return START_STICKY
      }
      if (intent.action == ACTION_REFRESH_CONFIG) {
        applyConfiguredAppearance(repositionOrb = true)
        return START_STICKY
      }
      unansweredCount = intent.getIntExtra(EXTRA_UNANSWERED_COUNT, unansweredCount)
      statusLabel = intent.getStringExtra(EXTRA_STATUS_LABEL) ?: statusLabel
      refreshOverlayLabels()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    try {
      globalLayoutListener?.let { rootContainer?.viewTreeObserver?.removeOnGlobalLayoutListener(it) }
    } catch (_: Exception) {}
    globalLayoutListener = null
    try {
      if (rootContainer != null) {
        windowManager?.removeView(rootContainer)
      }
    } catch (_: Exception) {
    }
    rootContainer = null
    super.onDestroy()
  }

  private fun safeScreenSize(): Pair<Int, Int> {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        val bounds = windowManager?.currentWindowMetrics?.bounds
        if (bounds != null && bounds.width() > 0 && bounds.height() > 0) {
          return bounds.width() to bounds.height()
        }
      } catch (_: Exception) {}
    }
    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    windowManager?.defaultDisplay?.getRealMetrics(metrics)
    val w = if (metrics.widthPixels > 0) metrics.widthPixels else 1080
    val h = if (metrics.heightPixels > 0) metrics.heightPixels else 2200
    return w to h
  }

  private fun clampOrbToBounds(screenW: Int, screenH: Int) {
    val maxX = (screenW - dp(58)).coerceAtLeast(dp(10))
    val maxY = (screenH - dp(96)).coerceAtLeast(dp(80))
    orbX = orbX.coerceIn(dp(8), maxX)
    orbY = orbY.coerceIn(dp(44), maxY)
  }

  private fun updateKeyboardPositioning(measuredImePx: Int) {
    if (!menuExpanded) return
    val container = rootContainer ?: return
    val lp = layoutParams ?: return
    val (_, screenH) = safeScreenSize()
    // Single source of truth: SOFT_INPUT_ADJUST_NOTHING is active while expanded,
    // so lp.y moves the bottom-anchored card cleanly above the IME exactly ONCE (never double-offset to top!).
    val maxSafeBottom = (screenH - dp(260)).coerceAtLeast(dp(18))
    val targetBottom = if (measuredImePx > dp(80)) {
      (measuredImePx + dp(8)).coerceAtMost(maxSafeBottom)
    } else {
      dp(18)
    }
    if (lp.y != targetBottom) {
      lp.y = targetBottom
      try {
        windowManager?.updateViewLayout(container, lp)
      } catch (_: Exception) {}
    }
    // Keep results scrollable within the remaining space above keyboard so header/composer never clip off screen
    val maxResultsH = ((screenH - targetBottom - dp(215)).coerceIn(dp(96), dp(250)))
    val currentH = resultsScroll?.layoutParams?.height ?: 0
    if (resultsScroll?.visibility == View.VISIBLE && currentH > maxResultsH) {
      (resultsScroll?.layoutParams as? LinearLayout.LayoutParams)?.height = maxResultsH
      resultsScroll?.requestLayout()
    }
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics
    ).toInt()

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Biblio Floating Sprite",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Keeps the floating Biblio assistant orb available over WhatsApp and other apps."
        setShowBadge(false)
      }
      val mgr = getSystemService(NotificationManager::class.java)
      mgr?.createNotificationChannel(channel)
    }
  }

  private fun buildForegroundNotification(): Notification {
    val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("acemerchant://biblio-assistant")).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, flags)

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }

    return builder
      .setContentTitle("Biblio Assistant overlay ready")
      .setContentText("Tap the floating sparkle icon over any app to ask Biblio")
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentIntent(pendingIntent)
      .setOngoing(true)
      .build()
  }

  private fun attachOverlayView() {
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

    val (initScreenW, initScreenH) = safeScreenSize()
    orbX = if (dockSidePref == "left") dp(12) else initScreenW - dp(60)
    orbY = (initScreenH * 0.34f).toInt()
    clampOrbToBounds(initScreenW, initScreenH)

    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      type,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
      PixelFormat.TRANSLUCENT
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = orbX
      y = orbY
    }
    layoutParams = params

    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }

    // Gemini-Style Floating Bottom Dock (Clean frosted obsidian + cobalt glow, strictly bounded to viewport)
    val cardBg = GradientDrawable().apply {
      setColor(Color.parseColor("#F5111622"))
      cornerRadius = dp(26).toFloat()
      setStroke(dp(1), Color.parseColor("#734B7BF5"))
    }
    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = cardBg
      setPadding(dp(14), dp(12), dp(14), dp(12))
      elevation = dp(16).toFloat()
      visibility = View.GONE
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        setMargins(dp(10), 0, dp(10), 0)
      }
    }

    // Minimal Header Row: ✦ Ask Biblio + clean concise subtitle + compact Open App / Collapse controls
    val headerRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, 0, 0, dp(8))
    }

    val headerSparkBg = GradientDrawable().apply {
      setColor(Color.parseColor("#2E4B7BF5"))
      shape = GradientDrawable.OVAL
    }
    val headerSpark = TextView(this).apply {
      text = "✦"
      setTextColor(Color.parseColor("#4B7BF5"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      gravity = Gravity.CENTER
      background = headerSparkBg
      layoutParams = LinearLayout.LayoutParams(dp(28), dp(28)).apply {
        marginEnd = dp(9)
      }
    }
    headerSparkView = headerSpark
    headerRow.addView(headerSpark)

    val titleCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }
    titleCol.addView(TextView(this).apply {
      text = "Ask Biblio"
      setTextColor(Color.parseColor("#F4F5F7"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setTypeface(null, Typeface.BOLD)
    })
    val sub = TextView(this).apply {
      text = "Ready over WhatsApp & chats"
      setTextColor(Color.parseColor("#8A93A4"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      maxLines = 1
    }
    subtitleView = sub
    titleCol.addView(sub)
    headerRow.addView(titleCol)

    val expandChip = buildChipButton("↗", "#1C2230", "#6A9DFF") {
      openBibloRoute("acemerchant://biblio-assistant")
      toggleMenu(false)
    }
    (expandChip.layoutParams as? LinearLayout.LayoutParams)?.marginEnd = dp(6)
    headerRow.addView(expandChip)

    val closeChip = buildChipButton("✕", "#1C2230", "#B5BAC4") {
      toggleMenu(false)
    }
    headerRow.addView(closeChip)
    card.addView(headerRow)

    // Inline Scrollable AI Results & Tappable Replies Container
    val resBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    resultsContainer = resBox
    val scroll = ScrollView(this).apply {
      visibility = View.GONE
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        bottomMargin = dp(8)
      }
      addView(resBox)
    }
    resultsScroll = scroll
    card.addView(scroll)

    // Streamlined Gemini Quick Actions (2 clear buttons, zero clutter)
    val chipsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, 0, 0, dp(8))
    }
    val askScreenChip = buildChipButton("✦ Read this screen", "#1B55E2", "#FFFFFF") {
      toggleMenu(false)
      mainHandler.postDelayed({
        val intent = Intent(this, BibloScreenCaptureActivity::class.java).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
      }, 220L)
    }
    (askScreenChip.layoutParams as? LinearLayout.LayoutParams)?.marginEnd = dp(8)
    askScreenChipView = askScreenChip
    chipsRow.addView(askScreenChip)

    val draftCopyChip = buildChipButton("📋 Paste clipboard", "#1C2230", "#E2E8F0") {
      draftCopiedClipboardMessage()
    }
    draftCopyChipView = draftCopyChip
    chipsRow.addView(draftCopyChip)
    card.addView(chipsRow)

    // Gemini-Style Bottom Pill Composer
    val inputPillBg = GradientDrawable().apply {
      setColor(Color.parseColor("#1C2230"))
      cornerRadius = dp(24).toFloat()
      setStroke(dp(1), Color.parseColor("#2AFFFFFF"))
    }
    val inputRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = inputPillBg
      minimumHeight = dp(46)
      setPadding(dp(14), dp(5), dp(6), dp(5))
    }
    inputRowView = inputRow

    val edit = EditText(this).apply {
      hint = "Ask Biblio or paste message..."
      setHintTextColor(Color.parseColor("#7C828E"))
      setTextColor(Color.parseColor("#F4F5F7"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      background = null
      maxLines = 3
      imeOptions = EditorInfo.IME_ACTION_SEND
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
      setOnEditorActionListener { _, actionId, _ ->
        if (actionId == EditorInfo.IME_ACTION_SEND) {
          submitInlinePrompt()
          true
        } else {
          false
        }
      }
      setOnFocusChangeListener { _, hasFocus ->
        if (hasFocus && menuExpanded) {
          mainHandler.postDelayed({
            val rect = Rect()
            rootContainer?.getWindowVisibleDisplayFrame(rect)
            val (_, sh) = safeScreenSize()
            val inferredIme = (sh - rect.bottom).coerceAtLeast(0)
            if (inferredIme > dp(80)) {
              imeBottomInsetPx = inferredIme
              updateKeyboardPositioning(imeBottomInsetPx)
            }
          }, 260L)
        }
      }
    }
    promptInput = edit
    inputRow.addView(edit)

    val sendBg = GradientDrawable().apply {
      setColor(Color.parseColor("#1B55E2"))
      shape = GradientDrawable.OVAL
    }
    val sendBtn = TextView(this).apply {
      text = "↑"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
      setTypeface(null, Typeface.BOLD)
      gravity = Gravity.CENTER
      background = sendBg
      layoutParams = LinearLayout.LayoutParams(dp(36), dp(36))
      setOnClickListener { submitInlinePrompt() }
    }
    sendBtnView = sendBtn
    inputRow.addView(sendBtn)
    card.addView(inputRow)

    quickMenuCard = card
    container.addView(card)

    // Minimal Frosted Floating Launcher Handle + optional unanswered badge
    val orbWrapper = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(dp(54), dp(54))
    }
    val orbBg = GradientDrawable().apply {
      setColor(Color.parseColor("#EB15171C"))
      shape = GradientDrawable.OVAL
      setStroke(dp(2).coerceAtLeast(3), Color.parseColor(accentPrimaryHex))
    }
    val orbRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      background = orbBg
      layoutParams = FrameLayout.LayoutParams(dp(46), dp(46), Gravity.CENTER)
      elevation = dp(10).toFloat()
    }
    orbPillView = orbRow
    val orbGlyph = TextView(this).apply {
      text = "✦"
      setTextColor(Color.parseColor(accentPrimaryHex))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
      gravity = Gravity.CENTER
    }
    orbGlyphView = orbGlyph
    orbRow.addView(orbGlyph)
    orbWrapper.addView(orbRow)

    val badgeBg = GradientDrawable().apply {
      setColor(Color.parseColor(accentPrimaryHex))
      shape = GradientDrawable.OVAL
    }
    val badge = TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 9f)
      setTypeface(null, Typeface.BOLD)
      gravity = Gravity.CENTER
      background = badgeBg
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(dp(18), dp(18), Gravity.TOP or Gravity.END)
    }
    orbBadgeView = badge
    orbWrapper.addView(badge)

    var initialX = 0
    var initialY = 0
    var initialTouchX = 0f
    var initialTouchY = 0f
    var moved = false

    orbWrapper.setOnTouchListener { _, event ->
      val lp = layoutParams ?: return@setOnTouchListener false
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          initialX = lp.x
          initialY = lp.y
          initialTouchX = event.rawX
          initialTouchY = event.rawY
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - initialTouchX).toInt()
          val dy = (event.rawY - initialTouchY).toInt()
          if (abs(dx) > 10 || abs(dy) > 10) {
            moved = true
          }
          orbX = initialX + dx
          orbY = initialY + dy
          val (screenW, screenH) = safeScreenSize()
          clampOrbToBounds(screenW, screenH)
          lp.x = orbX
          lp.y = orbY
          windowManager?.updateViewLayout(container, lp)
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
            toggleMenu(!menuExpanded)
          } else if (dockSidePref != "free") {
            val (screenW, screenH) = safeScreenSize()
            val snapRight = if (dockSidePref == "left") false else if (dockSidePref == "right") true else (orbX + dp(24) > screenW / 2)
            orbX = if (snapRight) screenW - dp(60) else dp(12)
            clampOrbToBounds(screenW, screenH)
            lp.x = orbX
            lp.y = orbY
            try {
              windowManager?.updateViewLayout(container, lp)
            } catch (_: Exception) {}
          }
          true
        }
        else -> false
      }
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      container.setOnApplyWindowInsetsListener { v, insets ->
        val imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom
        val navBottom = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
        val effectiveBottom = if (imeBottom > 0) imeBottom else navBottom
        if (menuExpanded && effectiveBottom != imeBottomInsetPx) {
          imeBottomInsetPx = effectiveBottom
          mainHandler.post { updateKeyboardPositioning(imeBottomInsetPx) }
        }
        v.onApplyWindowInsets(insets)
      }
    }
    val gl = ViewTreeObserver.OnGlobalLayoutListener {
      if (!menuExpanded) return@OnGlobalLayoutListener
      val rect = Rect()
      container.getWindowVisibleDisplayFrame(rect)
      val (_, sh) = safeScreenSize()
      val visibleGap = (sh - rect.bottom).coerceAtLeast(0)
      if (visibleGap > dp(100)) {
        imeBottomInsetPx = visibleGap
        updateKeyboardPositioning(imeBottomInsetPx)
      } else if (visibleGap <= dp(40) && imeBottomInsetPx > dp(100)) {
        imeBottomInsetPx = 0
        updateKeyboardPositioning(0)
      }
    }
    globalLayoutListener = gl
    container.viewTreeObserver.addOnGlobalLayoutListener(gl)

    orbContainer = orbWrapper
    container.addView(orbWrapper)
    rootContainer = container
    windowManager?.addView(container, params)
    applyConfiguredAppearance(repositionOrb = true)
  }

  private fun buildChipButton(
    label: String,
    bgHex: String,
    textHex: String,
    onClick: () -> Unit
  ): TextView {
    val bg = GradientDrawable().apply {
      setColor(Color.parseColor(bgHex))
      cornerRadius = dp(99).toFloat()
      setStroke(1, Color.parseColor("#24FFFFFF"))
    }
    return TextView(this).apply {
      text = label
      setTextColor(Color.parseColor(textHex))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(null, Typeface.BOLD)
      background = bg
      setPadding(dp(12), dp(7), dp(12), dp(7))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      )
      setOnClickListener { onClick() }
    }
  }

  private fun submitInlinePrompt() {
    val text = promptInput?.text?.toString()?.trim().orEmpty()
    if (text.isEmpty()) return
    promptInput?.setText("")
    try {
      val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.hideSoftInputFromWindow(promptInput?.windowToken, 0)
    } catch (_: Exception) {}
    analyzeAndShowDrafts(text, null)
  }

  private fun draftCopiedClipboardMessage() {
    var copiedText = ""
    try {
      val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
      val clip = cm?.primaryClip
      if (clip != null && clip.itemCount > 0) {
        copiedText = clip.getItemAt(0).coerceToText(this)?.toString()?.trim() ?: ""
      }
    } catch (_: Exception) {}

    if (copiedText.isEmpty()) {
      showOverlayMessage("Clipboard empty", "Copy a customer message in WhatsApp or type below, then tap Send.")
      return
    }
    analyzeAndShowDrafts(copiedText.take(2500), null)
  }

  private fun showOverlayMessage(
    status: String,
    detail: String,
    retryPrompt: String? = null,
    retryImageBase64: String? = null
  ) {
    mainHandler.post {
      if (!menuExpanded) toggleMenu(true)
      subtitleView?.text = status
      resultsContainer?.removeAllViews()
      resultsContainer?.addView(TextView(this).apply {
        text = detail
        setTextColor(Color.parseColor("#CBD5E1"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        setPadding(dp(4), dp(4), dp(4), dp(6))
      })
      if (!retryPrompt.isNullOrEmpty() || !retryImageBase64.isNullOrEmpty()) {
        val actionRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          setPadding(dp(4), dp(2), dp(4), dp(4))
        }
        val retryBtn = buildChipButton("Retry now", accentSolidHex, "#FFFFFF") {
          analyzeAndShowDrafts(retryPrompt ?: "Analyze screen", retryImageBase64)
        }
        (retryBtn.layoutParams as? LinearLayout.LayoutParams)?.marginEnd = dp(8)
        actionRow.addView(retryBtn)
        actionRow.addView(buildChipButton("Check Server URL ↗", "#1C2230", "#6A9DFF") {
          openBibloRoute("acemerchant://settings/developer")
          toggleMenu(false)
        })
        resultsContainer?.addView(actionRow)
      }
      resultsScroll?.visibility = View.VISIBLE
      (resultsScroll?.layoutParams as? LinearLayout.LayoutParams)?.height = LinearLayout.LayoutParams.WRAP_CONTENT
      resultsScroll?.requestLayout()
    }
  }

  private fun analyzeAndShowDrafts(pastedMessage: String, imageBase64: String?) {
    val prefs = getSharedPreferences(OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
    val apiUrl = (prefs.getString(KEY_API_URL, "") ?: "").trim().trimEnd('/')
    val merchantId = (prefs.getString(KEY_MERCHANT_ID, "") ?: "").trim()
    val authToken = (prefs.getString(KEY_AUTH_TOKEN, "") ?: "").trim()

    if (apiUrl.isEmpty() || merchantId.isEmpty()) {
      showOverlayMessage(
        "Server URL not synced",
        "Open Biblio once and confirm your Server URL in Settings → Developer so Ask Biblio can reach your store.",
        pastedMessage,
        imageBase64
      )
      return
    }

    mainHandler.post {
      if (!menuExpanded) toggleMenu(true)
      subtitleView?.text = if (imageBase64 != null) "Reading screen & store margins..." else "Drafting floor-safe replies..."
      resultsContainer?.removeAllViews()
      resultsContainer?.addView(TextView(this).apply {
        text = "✦ Thinking..."
        setTextColor(Color.parseColor("#6A9DFF"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        setTypeface(null, Typeface.BOLD)
        setPadding(dp(4), dp(8), dp(4), dp(8))
      })
      resultsScroll?.visibility = View.VISIBLE
    }

    Thread {
      var conn: HttpURLConnection? = null
      try {
        val url = URL("$apiUrl/merchants/$merchantId/assistant/screen-draft")
        conn = (url.openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          connectTimeout = 20000
          readTimeout = 45000
          doOutput = true
          setRequestProperty("Accept", "application/json")
          setRequestProperty("Content-Type", "application/json")
          setRequestProperty("ngrok-skip-browser-warning", "true")
          if (authToken.isNotEmpty()) {
            setRequestProperty("Authorization", "Bearer $authToken")
          }
        }

        val payload = JSONObject().apply {
          put("pastedMessage", pastedMessage)
          put("activeScreen", "External App Overlay")
          if (!imageBase64.isNullOrEmpty()) {
            put("imageBase64", imageBase64)
          }
        }

        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
          writer.write(payload.toString())
          writer.flush()
        }

        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val bodyStr = if (stream != null) {
          BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
        } else {
          ""
        }

        if (code !in 200..299) {
          val hostHint = try { URL(apiUrl).host } catch (_: Exception) { apiUrl }
          showOverlayMessage(
            "Server error (HTTP $code)",
            "Target: $hostHint. Confirm tunnel URL in Biblio Settings → Developer, then tap Retry.",
            pastedMessage,
            imageBase64
          )
          return@Thread
        }

        val json = JSONObject(bodyStr)
        val summary = json.optString("summary", "Tap any reply below to copy for WhatsApp")
        val draftsArr = json.optJSONArray("drafts")

        mainHandler.post {
          if (!menuExpanded) toggleMenu(true)
          subtitleView?.text = summary
          resultsContainer?.removeAllViews()

          if (draftsArr == null || draftsArr.length() == 0) {
            showOverlayMessage("No drafts returned", "Try asking a specific question below.")
            return@post
          }

          for (i in 0 until draftsArr.length()) {
            val item = draftsArr.optJSONObject(i) ?: continue
            val tone = item.optString("tone", "reply").uppercase()
            val replyText = item.optString("reply", "").trim()
            if (replyText.isEmpty()) continue

            val cardBg = GradientDrawable().apply {
              setColor(Color.parseColor("#1C1F26"))
              cornerRadius = dp(16).toFloat()
              setStroke(1, Color.parseColor("#4D4B7BF5"))
            }
            val draftCard = LinearLayout(this).apply {
              orientation = LinearLayout.VERTICAL
              background = cardBg
              setPadding(dp(12), dp(10), dp(12), dp(10))
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
              ).apply {
                bottomMargin = dp(8)
              }
            }

            val topRow = LinearLayout(this).apply {
              orientation = LinearLayout.HORIZONTAL
              gravity = Gravity.CENTER_VERTICAL
              setPadding(0, 0, 0, dp(4))
            }
            topRow.addView(TextView(this).apply {
              text = tone
              setTextColor(Color.parseColor("#6A9DFF"))
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
              setTypeface(null, Typeface.BOLD)
              layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            val copyBadge = TextView(this).apply {
              text = "Tap to copy"
              setTextColor(Color.parseColor("#9CA3AF"))
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
              setTypeface(null, Typeface.BOLD)
            }
            topRow.addView(copyBadge)
            draftCard.addView(topRow)

            draftCard.addView(TextView(this).apply {
              text = replyText
              setTextColor(Color.parseColor("#F4F5F7"))
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            })

            draftCard.setOnClickListener {
              try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("Biblio Reply", replyText))
                copyBadge.text = "✓ Copied"
                copyBadge.setTextColor(Color.parseColor("#3DC58A"))
                subtitleView?.text = "✓ Copied! Paste in WhatsApp & send"
                Toast.makeText(this, "Reply copied — paste in chat", Toast.LENGTH_SHORT).show()
              } catch (_: Exception) {}
            }

            resultsContainer?.addView(draftCard)
          }

          val (screenW, screenH) = safeScreenSize()
          val maxScrollPx = ((screenH - (if (imeBottomInsetPx > dp(80)) imeBottomInsetPx else dp(18)) - dp(215)).coerceIn(dp(110), dp(240)))
          resultsScroll?.measure(
            View.MeasureSpec.makeMeasureSpec((screenW - dp(56)).coerceAtLeast(dp(220)), View.MeasureSpec.AT_MOST),
            View.MeasureSpec.UNSPECIFIED
          )
          val measuredH = resultsScroll?.measuredHeight ?: maxScrollPx
          (resultsScroll?.layoutParams as? LinearLayout.LayoutParams)?.height =
            if (measuredH > maxScrollPx) maxScrollPx else LinearLayout.LayoutParams.WRAP_CONTENT
          resultsScroll?.visibility = View.VISIBLE
          resultsScroll?.requestLayout()
        }
      } catch (e: Exception) {
        val hostHint = try { URL(apiUrl).host } catch (_: Exception) { apiUrl }
        val errDetail = e.localizedMessage ?: "network error"
        showOverlayMessage(
          "Offline / Unreachable",
          "Target: $hostHint ($errDetail).",
          pastedMessage,
          imageBase64
        )
      } finally {
        try { conn?.disconnect() } catch (_: Exception) {}
      }
    }.start()
  }

  private fun toggleMenu(show: Boolean) {
    menuExpanded = show
    quickMenuCard?.visibility = if (show) View.VISIBLE else View.GONE
    orbContainer?.visibility = if (show) View.GONE else View.VISIBLE
    val container = rootContainer
    val lp = layoutParams
    if (container != null && lp != null) {
      if (show) {
        lp.width = WindowManager.LayoutParams.MATCH_PARENT
        lp.gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        lp.x = 0
        lp.y = dp(18)
        lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
        // Use ADJUST_NOTHING so Android does NOT resize/pan the overlay window on top of our manual lp.y offset
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING or WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
      } else {
        imeBottomInsetPx = 0
        try {
          val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
          imm?.hideSoftInputFromWindow(container.windowToken, 0)
        } catch (_: Exception) {}
        val (screenW, screenH) = safeScreenSize()
        clampOrbToBounds(screenW, screenH)
        lp.width = WindowManager.LayoutParams.WRAP_CONTENT
        lp.gravity = Gravity.TOP or Gravity.START
        lp.x = orbX
        lp.y = orbY
        lp.flags = lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
      }
      try {
        windowManager?.updateViewLayout(container, lp)
      } catch (_: Exception) {}
    }
  }

  private fun applyConfiguredAppearance(repositionOrb: Boolean = false) {
    try {
      val prefs = getSharedPreferences(OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
      val cfg = JSONObject(prefs.getString(KEY_OUTSIDE_APP_CONFIG, "{}") ?: "{}")
      dockSidePref = cfg.optString("dockSide", "right")
      showBadgePref = cfg.optBoolean("showBadge", true)
      when (cfg.optString("overlayAccent", "cobalt")) {
        "obsidian" -> {
          accentPrimaryHex = "#94A3B8"
          accentSolidHex = "#334155"
        }
        "emerald" -> {
          accentPrimaryHex = "#10B981"
          accentSolidHex = "#059669"
        }
        else -> {
          accentPrimaryHex = "#4B7BF5"
          accentSolidHex = "#1B55E2"
        }
      }

      val actionsArr: JSONArray? = cfg.optJSONArray("quickActions")
      if (actionsArr != null && actionsArr.length() > 0) {
        val enabled = mutableSetOf<String>()
        for (i in 0 until actionsArr.length()) enabled.add(actionsArr.optString(i))
        askScreenChipView?.visibility = if (enabled.contains("capture")) View.VISIBLE else View.GONE
        draftCopyChipView?.visibility = if (enabled.contains("clipboard")) View.VISIBLE else View.GONE
        inputRowView?.visibility = if (enabled.contains("chat")) View.VISIBLE else View.GONE
      }

      orbPillView?.background = GradientDrawable().apply {
        setColor(Color.parseColor("#EB15171C"))
        shape = GradientDrawable.OVAL
        setStroke(dp(2).coerceAtLeast(3), Color.parseColor(accentPrimaryHex))
      }
      orbGlyphView?.setTextColor(Color.parseColor(accentPrimaryHex))
      orbBadgeView?.background = GradientDrawable().apply {
        setColor(Color.parseColor(accentPrimaryHex))
        shape = GradientDrawable.OVAL
      }
      headerSparkView?.setTextColor(Color.parseColor(accentPrimaryHex))
      sendBtnView?.background = GradientDrawable().apply {
        setColor(Color.parseColor(accentSolidHex))
        shape = GradientDrawable.OVAL
      }
      askScreenChipView?.background = GradientDrawable().apply {
        setColor(Color.parseColor(accentSolidHex))
        cornerRadius = dp(99).toFloat()
        setStroke(1, Color.parseColor("#24FFFFFF"))
      }

      if (repositionOrb && !menuExpanded) {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager?.defaultDisplay?.getMetrics(metrics)
        val screenW = if (metrics.widthPixels > 0) metrics.widthPixels else 1080
        if (dockSidePref == "left") orbX = dp(14)
        else if (dockSidePref == "right") orbX = screenW - dp(62)
        val container = rootContainer
        val lp = layoutParams
        if (container != null && lp != null) {
          lp.x = orbX
          try { windowManager?.updateViewLayout(container, lp) } catch (_: Exception) {}
        }
      }
    } catch (_: Exception) {}
    refreshOverlayLabels()
  }

  private fun refreshOverlayLabels() {
    mainHandler.post {
      val badge = orbBadgeView ?: return@post
      if (showBadgePref && unansweredCount > 0) {
        badge.text = if (unansweredCount > 99) "99" else unansweredCount.toString()
        badge.visibility = View.VISIBLE
      } else {
        badge.visibility = View.GONE
      }
    }
  }

  private fun openBibloRoute(deepLink: String) {
    try {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(deepLink)).apply {
        setPackage(packageName)
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        )
      }
      startActivity(intent)
    } catch (_: Exception) {
    }
  }

  /**
   * Part 5B: On-demand MediaProjection single-frame capture.
   * Captures ONE frame only after OS consent, saves to app-private cacheDir, tears down
   * VirtualDisplay + MediaProjection immediately, and opens preview modal with delete-on-exit.
   */
  private fun performSingleFrameScreenCapture(resultCode: Int, data: Intent) {
    val notification = buildForegroundNotification()
    mainHandler.post { orbContainer?.visibility = View.INVISIBLE }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
      }
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val projection: MediaProjection = mgr.getMediaProjection(resultCode, data) ?: return
      val metrics = DisplayMetrics()
      @Suppress("DEPRECATION")
      windowManager?.defaultDisplay?.getRealMetrics(metrics)
      val width = if (metrics.widthPixels > 0) metrics.widthPixels else 720
      val height = if (metrics.heightPixels > 0) metrics.heightPixels else 1280
      val density = if (metrics.densityDpi > 0) metrics.densityDpi else DisplayMetrics.DENSITY_DEFAULT

      val imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
      var virtualDisplay: VirtualDisplay? = null
      val handler = Handler(Looper.getMainLooper())
      var captured = false

      val cleanup = {
        try { virtualDisplay?.release() } catch (_: Exception) {}
        try { imageReader.close() } catch (_: Exception) {}
        try { projection.stop() } catch (_: Exception) {}
        mainHandler.post { if (!menuExpanded) orbContainer?.visibility = View.VISIBLE }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          try {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
          } catch (_: Exception) {}
        }
      }

      imageReader.setOnImageAvailableListener({ reader ->
        if (captured) return@setOnImageAvailableListener
        val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
        captured = true
        try {
          val planes = image.planes
          val buffer = planes[0].buffer
          val pixelStride = planes[0].pixelStride
          val rowStride = planes[0].rowStride
          val rowPadding = rowStride - pixelStride * width
          val rawBmp = Bitmap.createBitmap(
            width + rowPadding / pixelStride,
            height,
            Bitmap.Config.ARGB_8888
          )
          rawBmp.copyPixelsFromBuffer(buffer)
          val croppedBmp = Bitmap.createBitmap(rawBmp, 0, 0, width, height)
          if (croppedBmp != rawBmp) rawBmp.recycle()

          // Downscale to <=1080px & compress ephemerally in RAM (zero screenshot saved to disk!)
          val scale = if (width > 1080) 1080f / width.toFloat() else 1f
          val targetW = (width * scale).toInt().coerceAtLeast(1)
          val targetH = (height * scale).toInt().coerceAtLeast(1)
          val scaledBmp = if (scale < 1f) Bitmap.createScaledBitmap(croppedBmp, targetW, targetH, true) else croppedBmp
          if (scaledBmp != croppedBmp) croppedBmp.recycle()

          val baos = ByteArrayOutputStream()
          scaledBmp.compress(Bitmap.CompressFormat.JPEG, 78, baos)
          scaledBmp.recycle()
          val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)

          analyzeAndShowDrafts(
            "Read the customer message visible on this external app screen and draft 2-3 floor-safe replies I can copy into the chat.",
            b64
          )
        } catch (_: Exception) {
        } finally {
          try { image.close() } catch (_: Exception) {}
          cleanup()
        }
      }, handler)

      virtualDisplay = projection.createVirtualDisplay(
        "BibloSingleFrameCapture",
        width,
        height,
        density,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        imageReader.surface,
        null,
        handler
      )

      handler.postDelayed({
        if (!captured) cleanup()
      }, 4000L)
    } catch (_: Exception) {
    }
  }
}
`,
      );

      // 3b. BibloScreenCaptureActivity.kt
      fs.writeFileSync(
        path.join(javaDir, 'BibloScreenCaptureActivity.kt'),
        `package ${pkg}

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle

class BibloScreenCaptureActivity : Activity() {
  companion object {
    private const val REQ_CAPTURE = 7102
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
    val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    @Suppress("DEPRECATION")
    startActivityForResult(mgr.createScreenCaptureIntent(), REQ_CAPTURE)
  }

  @Suppress("DEPRECATION")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == REQ_CAPTURE && resultCode == RESULT_OK && data != null) {
      val svcIntent = Intent(this, BibloOverlayService::class.java).apply {
        action = BibloOverlayService.ACTION_CAPTURE_ONCE
        putExtra(BibloOverlayService.EXTRA_RESULT_CODE, resultCode)
        putExtra(BibloOverlayService.EXTRA_RESULT_DATA, data)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        startForegroundService(svcIntent)
      } else {
        startService(svcIntent)
      }
    }
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }
}
`,
      );

      // 4. BibloStatusWidgetProvider.kt
      fs.writeFileSync(
        path.join(javaDir, 'BibloStatusWidgetProvider.kt'),
        `package ${pkg}

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale

class BibloStatusWidgetProvider : AppWidgetProvider() {

  companion object {
    const val PREFS_NAME = "biblo_widget_prefs"
    const val KEY_UNANSWERED = "unanswered_count"
    const val KEY_LOW_STOCK = "low_stock_count"
    const val KEY_ORDERS = "today_orders_count"
    const val KEY_REVENUE = "today_revenue_ngn"
    const val KEY_STORE_NAME = "store_name"
    const val KEY_CHANNEL_HEALTHY = "channel_healthy"
    const val KEY_UPDATED_AT = "updated_at"
    const val KEY_CONFIG_JSON = "outside_app_config_json"
  }

  private fun formatRevenueCompact(amount: Int): String {
    if (amount >= 1_000_000) {
      return String.format(Locale.US, "₦%.1fM", amount / 1_000_000.0).replace(".0M", "M")
    }
    if (amount >= 100_000) {
      return String.format(Locale.US, "₦%dk", amount / 1000)
    }
    val nf = NumberFormat.getIntegerInstance(Locale.US)
    return "₦" + nf.format(amount)
  }

  private fun resolveMetric(
    key: String,
    unanswered: Int,
    lowStock: Int,
    orders: Int,
    revenue: Int
  ): Pair<String, String> {
    return when (key) {
      "revenue" -> formatRevenueCompact(revenue) to "Revenue"
      "orders" -> orders.toString() to "Orders"
      "low_stock" -> lowStock.toString() to "Low Stock"
      else -> unanswered.toString() to "Unanswered"
    }
  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val unanswered = prefs.getInt(KEY_UNANSWERED, 0)
    val lowStock = prefs.getInt(KEY_LOW_STOCK, 0)
    val orders = prefs.getInt(KEY_ORDERS, 0)
    val revenue = prefs.getInt(KEY_REVENUE, 0)
    val storeName = prefs.getString(KEY_STORE_NAME, "Biblio") ?: "Biblio"
    val channelHealthy = prefs.getBoolean(KEY_CHANNEL_HEALTHY, false)

    val cfg = try {
      JSONObject(prefs.getString(KEY_CONFIG_JSON, "{}") ?: "{}")
    } catch (_: Exception) {
      JSONObject()
    }

    val widgetTheme = cfg.optString("widgetTheme", "cobalt")
    val widgetTitle = cfg.optString("widgetTitle", "").ifBlank { "BIBLIO LIVE" }
    val tapAction = cfg.optString("widgetTapAction", "assistant")
    val metricsArr: JSONArray? = cfg.optJSONArray("widgetMetrics")
    val selectedMetrics = mutableListOf<String>()
    if (metricsArr != null && metricsArr.length() > 0) {
      for (i in 0 until metricsArr.length().coerceAtMost(3)) {
        selectedMetrics.add(metricsArr.optString(i))
      }
    } else {
      selectedMetrics.addAll(listOf("unanswered", "revenue", "low_stock"))
    }

    val bgRes = when (widgetTheme) {
      "light" -> R.drawable.biblo_widget_bg_light
      "dark" -> R.drawable.biblo_widget_bg_dark
      else -> R.drawable.biblo_widget_bg_cobalt
    }
    val valColor = Color.parseColor(if (widgetTheme == "light") "#0F172A" else "#FFFFFF")
    val subColor = Color.parseColor(if (widgetTheme == "light") "#64748B" else "#94A3B8")
    val accentColor = Color.parseColor(
      when (widgetTheme) {
        "light" -> "#2563EB"
        "dark" -> "#60A5FA"
        else -> "#4B7BF5"
      }
    )

    val routeUri = when (tapAction) {
      "inbox" -> "acemerchant://(tabs)/inbox"
      "crm" -> "acemerchant://crm"
      else -> "acemerchant://biblio-assistant"
    }

    for (widgetId in appWidgetIds) {
      val views = RemoteViews(context.packageName, R.layout.biblo_widget)
      views.setInt(R.id.biblo_widget_root, "setBackgroundResource", bgRes)
      views.setTextViewText(R.id.biblo_widget_title, widgetTitle)
      views.setTextColor(R.id.biblo_widget_title, accentColor)
      views.setTextViewText(
        R.id.biblo_widget_channel_status,
        if (channelHealthy) "$storeName · Live" else "$storeName · Standby"
      )
      views.setTextColor(
        R.id.biblo_widget_channel_status,
        Color.parseColor(if (channelHealthy) "#10B981" else "#F59E0B")
      )

      val slots = listOf(
        Triple(R.id.biblo_widget_slot1, R.id.biblo_widget_unanswered, R.id.biblo_widget_label1),
        Triple(R.id.biblo_widget_slot2, R.id.biblo_widget_low_stock, R.id.biblo_widget_label2),
        Triple(R.id.biblo_widget_slot3, R.id.biblo_widget_metric3, R.id.biblo_widget_label3)
      )

      for (idx in slots.indices) {
        val (containerId, valId, labelId) = slots[idx]
        if (idx < selectedMetrics.size) {
          val (vText, lText) = resolveMetric(selectedMetrics[idx], unanswered, lowStock, orders, revenue)
          views.setViewVisibility(containerId, View.VISIBLE)
          views.setTextViewText(valId, vText)
          views.setTextColor(valId, valColor)
          views.setTextViewText(labelId, lText)
          views.setTextColor(labelId, subColor)
        } else {
          views.setViewVisibility(containerId, View.GONE)
        }
      }

      val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse(routeUri)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      } else {
        PendingIntent.FLAG_UPDATE_CURRENT
      }
      val pendingIntent = PendingIntent.getActivity(context, widgetId, openIntent, flags)
      views.setOnClickPendingIntent(R.id.biblo_widget_root, pendingIntent)

      appWidgetManager.updateAppWidget(widgetId, views)
    }
  }
}
`,
      );

      // 5. res/drawable/biblo_widget_bg*.xml
      fs.writeFileSync(
        path.join(resDir, 'drawable', 'biblo_widget_bg.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#0B1220" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#3B82F6" />
</shape>
`,
      );
      fs.writeFileSync(
        path.join(resDir, 'drawable', 'biblo_widget_bg_cobalt.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#0B1220" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#3B82F6" />
</shape>
`,
      );
      fs.writeFileSync(
        path.join(resDir, 'drawable', 'biblo_widget_bg_dark.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#09090B" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#27272A" />
</shape>
`,
      );
      fs.writeFileSync(
        path.join(resDir, 'drawable', 'biblo_widget_bg_light.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#FFFFFF" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#CBD5E1" />
</shape>
`,
      );

      // 6. res/layout/biblo_widget.xml
      fs.writeFileSync(
        path.join(resDir, 'layout', 'biblo_widget.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:id="@+id/biblo_widget_root"
  android:layout_width="match_parent"
  android:layout_height="match_parent"
  android:orientation="vertical"
  android:padding="12dp"
  android:background="@drawable/biblo_widget_bg_cobalt">

  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="horizontal"
    android:gravity="center_vertical">

    <TextView
      android:id="@+id/biblo_widget_title"
      android:layout_width="0dp"
      android:layout_height="wrap_content"
      android:layout_weight="1"
      android:text="BIBLIO LIVE"
      android:textColor="#4B7BF5"
      android:textSize="11sp"
      android:textStyle="bold"
      android:maxLines="1"
      android:ellipsize="end"
      android:paddingEnd="6dp" />

    <TextView
      android:id="@+id/biblo_widget_channel_status"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:text="Syncing..."
      android:textColor="#10B981"
      android:textSize="10.5sp"
      android:textStyle="bold"
      android:maxLines="1"
      android:ellipsize="end" />
  </LinearLayout>

  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="0dp"
    android:layout_weight="1"
    android:baselineAligned="false"
    android:orientation="horizontal"
    android:gravity="center_vertical"
    android:paddingTop="6dp">

    <LinearLayout
      android:id="@+id/biblo_widget_slot1"
      android:layout_width="0dp"
      android:layout_height="wrap_content"
      android:layout_weight="1"
      android:paddingEnd="4dp"
      android:orientation="vertical">

      <TextView
        android:id="@+id/biblo_widget_unanswered"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="0"
        android:textColor="#FFFFFF"
        android:textSize="17sp"
        android:textStyle="bold"
        android:singleLine="true"
        android:ellipsize="end" />

      <TextView
        android:id="@+id/biblo_widget_label1"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="Unanswered"
        android:textColor="#94A3B8"
        android:textSize="10sp"
        android:singleLine="true"
        android:ellipsize="end" />
    </LinearLayout>

    <LinearLayout
      android:id="@+id/biblo_widget_slot2"
      android:layout_width="0dp"
      android:layout_height="wrap_content"
      android:layout_weight="1"
      android:paddingEnd="4dp"
      android:orientation="vertical">

      <TextView
        android:id="@+id/biblo_widget_low_stock"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="0"
        android:textColor="#FFFFFF"
        android:textSize="17sp"
        android:textStyle="bold"
        android:singleLine="true"
        android:ellipsize="end" />

      <TextView
        android:id="@+id/biblo_widget_label2"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="Low Stock"
        android:textColor="#94A3B8"
        android:textSize="10sp"
        android:singleLine="true"
        android:ellipsize="end" />
    </LinearLayout>

    <LinearLayout
      android:id="@+id/biblo_widget_slot3"
      android:layout_width="0dp"
      android:layout_height="wrap_content"
      android:layout_weight="1"
      android:orientation="vertical">

      <TextView
        android:id="@+id/biblo_widget_metric3"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="0"
        android:textColor="#FFFFFF"
        android:textSize="17sp"
        android:textStyle="bold"
        android:singleLine="true"
        android:ellipsize="end" />

      <TextView
        android:id="@+id/biblo_widget_label3"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="Orders"
        android:textColor="#94A3B8"
        android:textSize="10sp"
        android:singleLine="true"
        android:ellipsize="end" />
    </LinearLayout>
  </LinearLayout>
</LinearLayout>
`,
      );

      // 7. res/xml/biblo_widget_info.xml
      fs.writeFileSync(
        path.join(resDir, 'xml', 'biblo_widget_info.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
  android:minWidth="250dp"
  android:minHeight="110dp"
  android:targetCellWidth="4"
  android:targetCellHeight="2"
  android:updatePeriodMillis="1800000"
  android:initialLayout="@layout/biblo_widget"
  android:resizeMode="horizontal|vertical"
  android:widgetCategory="home_screen" />
`,
      );

      return modConfig;
    },
  ]);
}

function withBibloIosAppGroupAndWidgets(config) {
  config = withEntitlementsPlist(config, (modConfig) => {
    const groups = modConfig.modResults['com.apple.security.application-groups'] || [];
    const targetGroup = 'group.com.yemuel.biblio';
    if (!groups.includes(targetGroup)) {
      groups.push(targetGroup);
    }
    modConfig.modResults['com.apple.security.application-groups'] = groups;
    return modConfig;
  });

  return withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      const iosRoot = modConfig.modRequest.platformProjectRoot;
      const shareDir = path.join(iosRoot, 'BibloShareExtension');
      const widgetDir = path.join(iosRoot, 'BibloWidgetExtension');
      ensureDir(shareDir);
      ensureDir(widgetDir);

      fs.writeFileSync(
        path.join(shareDir, 'ShareViewController.swift'),
        `import UIKit
import Social
import UniformTypeIdentifiers

class ShareViewController: SLComposeServiceViewController {
  override func isContentValid() -> Bool { true }
  override func didSelectPost() {
    guard let item = extensionContext?.inputItems.first as? NSExtensionItem,
          let provider = item.attachments?.first else {
      extensionContext?.completeRequest(returningItems: nil)
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { data, _ in
        if let text = data as? String {
          let encoded = text.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
          if let url = URL(string: "acemerchant://biblio-assistant?draftText=\\(encoded)") {
            DispatchQueue.main.async { self.openUrl(url) }
          }
        }
        self.extensionContext?.completeRequest(returningItems: nil)
      }
    } else {
      extensionContext?.completeRequest(returningItems: nil)
    }
  }
  @objc private func openUrl(_ url: URL) {
    var responder: UIResponder? = self
    while responder != nil {
      if let app = responder as? UIApplication {
        app.open(url, options: [:], completionHandler: nil)
        break
      }
      responder = responder?.next
    }
  }
}
`,
      );

      fs.writeFileSync(
        path.join(widgetDir, 'BibloWidget.swift'),
        `import WidgetKit
import SwiftUI

struct BibloWidgetEntry: TimelineEntry {
  let date: Date
  let unansweredCount: Int
  let lowStockCount: Int
}

struct BibloWidgetView: View {
  var entry: BibloWidgetEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("BIBLIO LIVE").font(.caption2.bold()).foregroundColor(.orange)
      Text("\\(entry.unansweredCount) unanswered").font(.headline)
      Text("\\(entry.lowStockCount) low stock").font(.caption).foregroundColor(.secondary)
    }.padding()
  }
}
`,
      );
      return modConfig;
    },
  ]);
}

module.exports = function withBibloNativeCapabilities(config) {
  config = withBibloAndroidManifest(config);
  config = withBibloMainApplicationPackage(config);
  config = withBibloAndroidNativeSources(config);
  config = withBibloIosAppGroupAndWidgets(config);
  return config;
};
