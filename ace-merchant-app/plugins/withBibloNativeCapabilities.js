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
      delete app.$['android:usesCleartextTraffic'];
      app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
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

      // 1b. BibloSecurePrefs.kt (Android Keystore AES-256-GCM helper — zero extra Gradle deps)
      fs.writeFileSync(
        path.join(javaDir, 'BibloSecurePrefs.kt'),
        `package ${pkg}

import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object BibloSecurePrefs {
  private const val ANDROID_KEYSTORE = "AndroidKeyStore"
  private const val KEY_ALIAS = "biblo_overlay_auth_key_v1"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"
  private const val IV_SIZE_BYTES = 12
  private const val TAG_SIZE_BITS = 128
  private const val ENC_PREFIX = "enc:v1:"

  private fun getOrCreateKey(retryOnError: Boolean = true): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null)
    if (existing is SecretKey) {
      return existing
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      throw IllegalStateException("Android Keystore AES/GCM requires API 23+")
    }
    return try {
      val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
      val spec = KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
      keyGenerator.init(spec)
      keyGenerator.generateKey()
    } catch (e: Exception) {
      if (retryOnError) {
        try { keyStore.deleteEntry(KEY_ALIAS) } catch (_: Exception) {}
        getOrCreateKey(retryOnError = false)
      } else {
        throw e
      }
    }
  }

  fun encryptToken(plain: String): String {
    val key = getOrCreateKey()
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    val combined = ByteArray(iv.size + ciphertext.size)
    System.arraycopy(iv, 0, combined, 0, iv.size)
    System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)
    return ENC_PREFIX + Base64.encodeToString(combined, Base64.NO_WRAP)
  }

  fun decryptToken(stored: String): String {
    if (!stored.startsWith(ENC_PREFIX)) return stored
    val payload = Base64.decode(stored.removePrefix(ENC_PREFIX), Base64.NO_WRAP)
    if (payload.size <= IV_SIZE_BYTES) return ""
    val iv = payload.copyOfRange(0, IV_SIZE_BYTES)
    val ciphertext = payload.copyOfRange(IV_SIZE_BYTES, payload.size)
    val key = getOrCreateKey(retryOnError = false)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_SIZE_BITS, iv))
    return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
  }

  fun putAuthToken(prefs: SharedPreferences, prefKey: String, rawToken: String) {
    val clean = rawToken.trim()
    if (clean.isEmpty()) {
      prefs.edit().remove(prefKey).apply()
      return
    }
    val encrypted = encryptToken(clean)
    prefs.edit().putString(prefKey, encrypted).apply()
  }

  fun getAuthToken(prefs: SharedPreferences, prefKey: String): String {
    val stored = prefs.getString(prefKey, "") ?: ""
    if (stored.isEmpty()) return ""
    if (stored.startsWith(ENC_PREFIX)) {
      return try {
        decryptToken(stored).trim()
      } catch (_: Exception) {
        ""
      }
    }
    // Gracefully migrate legacy plaintext token to Keystore-encrypted storage on first read
    val legacy = stored.trim()
    if (legacy.isNotEmpty()) {
      try {
        putAuthToken(prefs, prefKey, legacy)
      } catch (_: Exception) {}
    }
    return legacy
  }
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
        .apply()
      BibloSecurePrefs.putAuthToken(
        prefs,
        BibloOverlayService.KEY_AUTH_TOKEN,
        authToken ?: ""
      )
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
  fun clearWidgetData(promise: Promise) {
    try {
      val prefs = reactContext.getSharedPreferences(
        BibloStatusWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit().clear().apply()
      broadcastWidgetRefresh()
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("WIDGET_CLEAR_ERR", e)
    }
  }

  @ReactMethod
  fun syncWidgetSnapshot(
    unansweredCount: Int,
    lowStockCount: Int,
    todayOrdersCount: Int,
    todayRevenueNgn: Double,
    storeName: String?,
    channelHealthy: Boolean,
    promise: Promise
  ) {
    try {
      val safeRevenue = if (todayRevenueNgn.isFinite()) todayRevenueNgn.toLong().coerceAtLeast(0L) else 0L
      val prefs = reactContext.getSharedPreferences(
        BibloStatusWidgetProvider.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      prefs.edit()
        .putInt(BibloStatusWidgetProvider.KEY_UNANSWERED, unansweredCount)
        .putInt(BibloStatusWidgetProvider.KEY_LOW_STOCK, lowStockCount)
        .putInt(BibloStatusWidgetProvider.KEY_ORDERS, todayOrdersCount)
        .putLong(BibloStatusWidgetProvider.KEY_REVENUE, safeRevenue)
        .putString(BibloStatusWidgetProvider.KEY_STORE_NAME, (storeName ?: "Biblio").trim())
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
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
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
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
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
    const val KEY_ORB_X = "orb_free_x"
    const val KEY_ORB_Y = "orb_free_y"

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
  private var expandChipView: TextView? = null
  private var chipsRowView: LinearLayout? = null
  private var askScreenChipView: TextView? = null
  private var draftCopyChipView: TextView? = null
  private var inputRowView: LinearLayout? = null
  private var sendBtnView: TextView? = null
  private var promptInput: EditText? = null
  private var subtitleView: TextView? = null
  private var resultsScroll: ScrollView? = null
  private var resultsContainer: LinearLayout? = null
  private var thinkingLabelView: TextView? = null
  private val activeDraftCards = mutableListOf<LinearLayout>()
  private val activeDraftToneViews = mutableListOf<TextView>()
  private var layoutParams: WindowManager.LayoutParams? = null
  private var orbX: Int = 0
  private var orbY: Int = 0
  private var unansweredCount: Int = 0
  private var statusLabel: String = "Biblio"
  private var dockSidePref: String = "right"
  private var accentPrimaryHex: String = "#4B7BF5"
  private var accentLightHex: String = "#6A9DFF"
  private var accentSolidHex: String = "#1B55E2"
  private var showBadgePref: Boolean = true
  private var captureEnabledPref: Boolean = true
  private var clipboardEnabledPref: Boolean = true
  private var chatEnabledPref: Boolean = true
  private var menuExpanded: Boolean = false
  private var imeBottomInsetPx: Int = 0
  private var navBarBottomInsetPx: Int = 0
  private var isImeVisible: Boolean = false
  private var globalLayoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null
  private val mainHandler = Handler(Looper.getMainLooper())
  private val captureExecutor = Executors.newSingleThreadExecutor()
  private val isDraftRequestInFlight = AtomicBoolean(false)
  private val pendingRunnables = mutableSetOf<Runnable>()
  private var activeCaptureCleanup: (() -> Unit)? = null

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
          postTrackedDelayed(420L) {
            performSingleFrameScreenCapture(resultCode, data)
          }
        } else {
          // Consent denied or cancelled — guarantee the orb is visible and explain cleanly
          activeCaptureCleanup?.invoke()
          mainHandler.post {
            if (!menuExpanded) orbContainer?.visibility = View.VISIBLE
            Toast.makeText(this, "Screen capture cancelled", Toast.LENGTH_SHORT).show()
          }
          showOverlayMessage(
            "Screen capture cancelled",
            "Screen capture permission was not granted. Tap Read this screen to try again.",
            null,
            null
          )
        }
        return START_STICKY
      }
      if (intent.action == ACTION_REFRESH_CONFIG) {
        applyConfiguredAppearance(repositionOrb = true)
        return START_STICKY
      }
      unansweredCount = intent.getIntExtra(EXTRA_UNANSWERED_COUNT, unansweredCount)
      statusLabel = (intent.getStringExtra(EXTRA_STATUS_LABEL) ?: statusLabel).trim().ifEmpty { "Biblio" }
      refreshOverlayLabels()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    clearPendingRunnables()
    try {
      activeCaptureCleanup?.invoke()
    } catch (_: Exception) {}
    activeCaptureCleanup = null
    try {
      captureExecutor.shutdownNow()
    } catch (_: Exception) {}
    try {
      globalLayoutListener?.let { rootContainer?.viewTreeObserver?.removeOnGlobalLayoutListener(it) }
    } catch (_: Exception) {}
    globalLayoutListener = null
    try {
      if (rootContainer != null) {
        windowManager?.removeView(rootContainer)
      }
    } catch (_: Exception) {}
    rootContainer = null
    super.onDestroy()
  }

  private fun postTrackedDelayed(delayMs: Long, block: () -> Unit): Runnable {
    lateinit var runnable: Runnable
    runnable = Runnable {
      synchronized(pendingRunnables) {
        pendingRunnables.remove(runnable)
      }
      if (isRunning) {
        block()
      }
    }
    synchronized(pendingRunnables) {
      pendingRunnables.add(runnable)
    }
    mainHandler.postDelayed(runnable, delayMs)
    return runnable
  }

  private fun cancelTrackedRunnable(runnable: Runnable?) {
    if (runnable == null) return
    synchronized(pendingRunnables) {
      pendingRunnables.remove(runnable)
    }
    mainHandler.removeCallbacks(runnable)
  }

  private fun clearPendingRunnables() {
    synchronized(pendingRunnables) {
      for (r in pendingRunnables) {
        mainHandler.removeCallbacks(r)
      }
      pendingRunnables.clear()
    }
    mainHandler.removeCallbacksAndMessages(null)
  }

  private fun colorWithAlpha(hex: String, alpha: Int): Int {
    val base = Color.parseColor(hex)
    return Color.argb(alpha, Color.red(base), Color.green(base), Color.blue(base))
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

  private fun getCurrentNavBarInsetPx(): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        val nav = windowManager?.currentWindowMetrics?.windowInsets
          ?.getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars())?.bottom ?: 0
        if (nav > 0) {
          navBarBottomInsetPx = nav
          return nav
        }
      } catch (_: Exception) {}
    }
    if (navBarBottomInsetPx > 0) return navBarBottomInsetPx
    val resId = resources.getIdentifier("navigation_bar_height", "dimen", "android")
    return if (resId > 0) resources.getDimensionPixelSize(resId) else 0
  }

  private fun clampOrbToBounds(screenW: Int, screenH: Int) {
    val maxX = (screenW - dp(58)).coerceAtLeast(dp(10))
    val maxY = (screenH - dp(96)).coerceAtLeast(dp(80))
    orbX = orbX.coerceIn(dp(8), maxX)
    orbY = orbY.coerceIn(dp(44), maxY)
  }

  private fun loadSavedFreeOrbPosition(screenW: Int, screenH: Int): Pair<Int, Int>? {
    val prefs = getSharedPreferences(OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
    if (!prefs.contains(KEY_ORB_X) || !prefs.contains(KEY_ORB_Y)) return null
    val savedX = prefs.getInt(KEY_ORB_X, orbX)
    val savedY = prefs.getInt(KEY_ORB_Y, orbY)
    val maxX = (screenW - dp(58)).coerceAtLeast(dp(10))
    val maxY = (screenH - dp(96)).coerceAtLeast(dp(80))
    return savedX.coerceIn(dp(8), maxX) to savedY.coerceIn(dp(44), maxY)
  }

  private fun saveFreeOrbPosition(x: Int, y: Int) {
    getSharedPreferences(OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putInt(KEY_ORB_X, x)
      .putInt(KEY_ORB_Y, y)
      .apply()
  }

  private fun currentTargetBottomPx(screenH: Int): Int {
    val maxSafeBottom = (screenH - dp(260)).coerceAtLeast(dp(18))
    return if (isImeVisible && imeBottomInsetPx > dp(80)) {
      (imeBottomInsetPx + dp(8)).coerceAtMost(maxSafeBottom)
    } else {
      val navInset = if (navBarBottomInsetPx > 0) navBarBottomInsetPx else getCurrentNavBarInsetPx()
      (navInset + dp(12)).coerceAtLeast(dp(18)).coerceAtMost(maxSafeBottom)
    }
  }

  private fun constrainResultsScrollHeight(targetBottomPx: Int? = null) {
    val scroll = resultsScroll ?: return
    if (scroll.visibility != View.VISIBLE) return
    val (screenW, screenH) = safeScreenSize()
    val effectiveBottom = targetBottomPx ?: currentTargetBottomPx(screenH)
    val maxScrollPx = (screenH - effectiveBottom - dp(215)).coerceIn(dp(96), dp(260))
    scroll.measure(
      View.MeasureSpec.makeMeasureSpec((screenW - dp(56)).coerceAtLeast(dp(220)), View.MeasureSpec.AT_MOST),
      View.MeasureSpec.UNSPECIFIED
    )
    val measuredH = scroll.measuredHeight
    val desiredH = if (measuredH > maxScrollPx) maxScrollPx else LinearLayout.LayoutParams.WRAP_CONTENT
    val params = scroll.layoutParams as? LinearLayout.LayoutParams
    if (params != null && params.height != desiredH) {
      params.height = desiredH
      scroll.layoutParams = params
      scroll.requestLayout()
    }
  }

  private fun updateKeyboardPositioning(bottomInsetPx: Int, imeOpen: Boolean) {
    if (!menuExpanded) return
    val container = rootContainer ?: return
    val lp = layoutParams ?: return
    val (_, screenH) = safeScreenSize()
    val maxSafeBottom = (screenH - dp(260)).coerceAtLeast(dp(18))
    val targetBottom = if (imeOpen) {
      (bottomInsetPx + dp(8)).coerceAtMost(maxSafeBottom)
    } else {
      (bottomInsetPx + dp(12)).coerceAtLeast(dp(18)).coerceAtMost(maxSafeBottom)
    }
    if (lp.y != targetBottom) {
      lp.y = targetBottom
      try {
        windowManager?.updateViewLayout(container, lp)
      } catch (_: Exception) {}
    }
    constrainResultsScrollHeight(targetBottom)
  }

  private fun buildIdleSubtitle(): String {
    if (!chatEnabledPref && !captureEnabledPref && !clipboardEnabledPref) {
      return "Enable quick actions in Biblio Settings"
    }
    if (!chatEnabledPref) {
      return if (statusLabel.isNotBlank() && statusLabel != "Biblio") {
        "$statusLabel · Tap a quick action above"
      } else {
        "Tap a quick action above"
      }
    }
    return if (statusLabel.isNotBlank() && statusLabel != "Biblio") {
      "$statusLabel · Ready over chats"
    } else {
      "Ready over WhatsApp & chats"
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
      setPackage(packageName)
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
    val savedFree = if (dockSidePref == "free") loadSavedFreeOrbPosition(initScreenW, initScreenH) else null
    if (savedFree != null) {
      orbX = savedFree.first
      orbY = savedFree.second
    } else {
      orbX = if (dockSidePref == "left") dp(12) else initScreenW - dp(60)
      orbY = (initScreenH * 0.34f).toInt()
    }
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

    val container = object : LinearLayout(this) {
      override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && menuExpanded) {
          if (event.action == KeyEvent.ACTION_UP) {
            toggleMenu(false)
          }
          return true
        }
        return super.dispatchKeyEvent(event)
      }
    }.apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      isFocusableInTouchMode = true
    }

    // Gemini-Style Floating Bottom Dock (Clean frosted obsidian + accent glow, strictly bounded to viewport)
    val cardBg = GradientDrawable().apply {
      setColor(Color.parseColor("#F5111622"))
      cornerRadius = dp(26).toFloat()
      setStroke(dp(1), colorWithAlpha(accentPrimaryHex, 0x73))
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
      setColor(colorWithAlpha(accentPrimaryHex, 0x2E))
      shape = GradientDrawable.OVAL
    }
    val headerSpark = TextView(this).apply {
      text = "✦"
      setTextColor(Color.parseColor(accentPrimaryHex))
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
      text = buildIdleSubtitle()
      setTextColor(Color.parseColor("#8A93A4"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      maxLines = 1
    }
    subtitleView = sub
    titleCol.addView(sub)
    headerRow.addView(titleCol)

    val expandChip = buildChipButton("↗", "#1C2230", accentLightHex) {
      openBibloRoute("acemerchant://biblio-assistant")
      toggleMenu(false)
    }
    (expandChip.layoutParams as? LinearLayout.LayoutParams)?.marginEnd = dp(6)
    expandChipView = expandChip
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

    // Streamlined Quick Actions (2 clear buttons, hidden cleanly when both are disabled)
    val chipsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, 0, 0, dp(8))
    }
    chipsRowView = chipsRow

    val askScreenChip = buildChipButton("✦ Read this screen", accentSolidHex, "#FFFFFF") {
      toggleMenu(false)
      postTrackedDelayed(220L) {
        val intent = Intent(this, BibloScreenCaptureActivity::class.java).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
      }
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

    // Bottom Pill Composer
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
      setHorizontallyScrolling(false)
      imeOptions = EditorInfo.IME_ACTION_SEND
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
      setOnEditorActionListener { _, actionId, event ->
        val isEnterSend = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
        if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_ACTION_DONE || isEnterSend) {
          submitInlinePrompt()
          true
        } else {
          false
        }
      }
    }
    promptInput = edit
    inputRow.addView(edit)

    val sendBg = GradientDrawable().apply {
      setColor(Color.parseColor(accentSolidHex))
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
      layoutParams = LinearLayout.LayoutParams(dp(56), dp(54))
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
      cornerRadius = dp(99).toFloat()
    }
    val badge = TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 9f)
      setTypeface(null, Typeface.BOLD)
      gravity = Gravity.CENTER
      minWidth = dp(18)
      setPadding(dp(4), 0, dp(4), 0)
      background = badgeBg
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.WRAP_CONTENT,
        dp(18),
        Gravity.TOP or Gravity.END
      )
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
          } else {
            val (screenW, screenH) = safeScreenSize()
            if (dockSidePref != "free") {
              val snapRight = if (dockSidePref == "left") false else if (dockSidePref == "right") true else (orbX + dp(24) > screenW / 2)
              orbX = if (snapRight) screenW - dp(60) else dp(12)
              clampOrbToBounds(screenW, screenH)
              lp.x = orbX
              lp.y = orbY
              try {
                windowManager?.updateViewLayout(container, lp)
              } catch (_: Exception) {}
            } else {
              clampOrbToBounds(screenW, screenH)
              saveFreeOrbPosition(orbX, orbY)
            }
          }
          true
        }
        else -> false
      }
    }

    // Single consolidated insets/layout handler (API 30+: WindowInsets; API < 30: GlobalLayoutListener)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      container.setOnApplyWindowInsetsListener { v, insets ->
        val imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom
        val navBottom = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
        val prevNav = navBarBottomInsetPx
        val prevIme = imeBottomInsetPx
        val wasIme = isImeVisible
        navBarBottomInsetPx = navBottom
        val nowImeOpen = imeBottom > dp(80)
        val effectiveBottom = if (nowImeOpen) imeBottom else navBottom
        val changed = nowImeOpen != wasIme ||
          (nowImeOpen && imeBottom != prevIme) ||
          (!nowImeOpen && navBottom != prevNav)
        isImeVisible = nowImeOpen
        imeBottomInsetPx = if (nowImeOpen) imeBottom else 0
        if (menuExpanded && changed) {
          mainHandler.post { updateKeyboardPositioning(effectiveBottom, nowImeOpen) }
        }
        v.onApplyWindowInsets(insets)
      }
    } else {
      val gl = ViewTreeObserver.OnGlobalLayoutListener {
        if (!menuExpanded) return@OnGlobalLayoutListener
        val rect = Rect()
        container.getWindowVisibleDisplayFrame(rect)
        val (_, sh) = safeScreenSize()
        val navInset = getCurrentNavBarInsetPx()
        val visibleGap = (sh - rect.bottom).coerceAtLeast(0)
        val nowImeOpen = visibleGap > (navInset + dp(80))
        if (nowImeOpen != isImeVisible || (nowImeOpen && visibleGap != imeBottomInsetPx)) {
          isImeVisible = nowImeOpen
          imeBottomInsetPx = if (nowImeOpen) visibleGap else 0
          updateKeyboardPositioning(if (nowImeOpen) visibleGap else navInset, nowImeOpen)
        }
      }
      globalLayoutListener = gl
      container.viewTreeObserver.addOnGlobalLayoutListener(gl)
    }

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
    if (isDraftRequestInFlight.get()) {
      Toast.makeText(this, "Drafting reply in progress...", Toast.LENGTH_SHORT).show()
      return
    }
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
    if (!menuExpanded) {
      toggleMenu(true)
    }
    rootContainer?.requestFocus()
    // Defer briefly after clearing FLAG_NOT_FOCUSABLE so Android 10+ grants window focus before reading primaryClip
    postTrackedDelayed(120L) {
      var copiedText = ""
      var hasAnyClip = false
      var blocked = false
      try {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        hasAnyClip = cm?.hasPrimaryClip() == true
        val clip = cm?.primaryClip
        if (clip != null && clip.itemCount > 0) {
          copiedText = clip.getItemAt(0).coerceToText(this)?.toString()?.trim() ?: ""
        } else if (hasAnyClip) {
          blocked = true
        }
      } catch (_: SecurityException) {
        blocked = true
      } catch (_: Exception) {}

      if (blocked) {
        showOverlayMessage(
          "Clipboard access blocked",
          "Android blocked background clipboard read. Tap the message box below and paste manually, then tap Send."
        )
        return@postTrackedDelayed
      }
      if (copiedText.isEmpty()) {
        if (hasAnyClip) {
          showOverlayMessage(
            "No text in clipboard",
            "The latest clipboard item is not text. Copy a customer message or type below, then tap Send."
          )
        } else {
          showOverlayMessage(
            "Clipboard empty",
            "Copy a customer message in WhatsApp or type below, then tap Send."
          )
        }
        return@postTrackedDelayed
      }
      analyzeAndShowDrafts(copiedText.take(2500), null)
    }
  }

  private fun showOverlayMessage(
    status: String,
    detail: String,
    retryPrompt: String? = null,
    retryImageBase64: String? = null,
    showOpenSettings: Boolean = true,
    openRoute: String = "acemerchant://settings",
    openLabel: String = "Check Server URL ↗"
  ) {
    mainHandler.post {
      if (!menuExpanded) toggleMenu(true)
      subtitleView?.text = status
      resultsContainer?.removeAllViews()
      activeDraftCards.clear()
      activeDraftToneViews.clear()
      thinkingLabelView = null
      resultsContainer?.addView(TextView(this).apply {
        text = detail
        setTextColor(Color.parseColor("#CBD5E1"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        setPadding(dp(4), dp(4), dp(4), dp(6))
      })
      val hasRetry = !retryPrompt.isNullOrEmpty() || !retryImageBase64.isNullOrEmpty()
      val showSecondaryOpen = hasRetry || !showOpenSettings
      if (hasRetry || !showOpenSettings) {
        val actionRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          setPadding(dp(4), dp(2), dp(4), dp(4))
        }
        if (hasRetry) {
          val retryBtn = buildChipButton("Retry now", accentSolidHex, "#FFFFFF") {
            analyzeAndShowDrafts(retryPrompt ?: "Analyze screen", retryImageBase64)
          }
          (retryBtn.layoutParams as? LinearLayout.LayoutParams)?.marginEnd = dp(8)
          actionRow.addView(retryBtn)
        }
        if (showSecondaryOpen) {
          actionRow.addView(buildChipButton(openLabel, "#1C2230", accentLightHex) {
            openBibloRoute(openRoute)
            toggleMenu(false)
          })
        }
        resultsContainer?.addView(actionRow)
      }
      resultsScroll?.visibility = View.VISIBLE
      constrainResultsScrollHeight()
    }
  }

  private fun addNoticeBanner(text: String, bgHex: String, borderColor: Int, textHex: String) {
    val bannerBg = GradientDrawable().apply {
      setColor(Color.parseColor(bgHex))
      cornerRadius = dp(12).toFloat()
      setStroke(1, borderColor)
    }
    val banner = TextView(this).apply {
      this.text = text
      setTextColor(Color.parseColor(textHex))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      background = bannerBg
      setPadding(dp(10), dp(7), dp(10), dp(7))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        bottomMargin = dp(8)
      }
    }
    resultsContainer?.addView(banner)
  }

  private fun analyzeAndShowDrafts(pastedMessage: String, imageBase64: String?) {
    if (!isDraftRequestInFlight.compareAndSet(false, true)) {
      mainHandler.post {
        Toast.makeText(this, "Drafting reply in progress...", Toast.LENGTH_SHORT).show()
      }
      return
    }

    val prefs = getSharedPreferences(OVERLAY_PREFS_NAME, Context.MODE_PRIVATE)
    val apiUrl = (prefs.getString(KEY_API_URL, "") ?: "").trim().trimEnd('/')
    val merchantId = (prefs.getString(KEY_MERCHANT_ID, "") ?: "").trim()
    val authToken = BibloSecurePrefs.getAuthToken(prefs, KEY_AUTH_TOKEN)

    if (apiUrl.isEmpty() || merchantId.isEmpty()) {
      isDraftRequestInFlight.set(false)
      showOverlayMessage(
        "Server URL not synced",
        "Open Biblio once and confirm your Server URL in Settings so Ask Biblio can reach your store.",
        pastedMessage,
        imageBase64
      )
      return
    }

    mainHandler.post {
      if (!menuExpanded) toggleMenu(true)
      sendBtnView?.isEnabled = false
      sendBtnView?.alpha = 0.5f
      subtitleView?.text = if (imageBase64 != null) "Reading screen & store margins..." else "Drafting floor-safe replies..."
      resultsContainer?.removeAllViews()
      activeDraftCards.clear()
      activeDraftToneViews.clear()
      val thinkingView = TextView(this).apply {
        text = "✦ Thinking..."
        setTextColor(Color.parseColor(accentLightHex))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        setTypeface(null, Typeface.BOLD)
        setPadding(dp(4), dp(8), dp(4), dp(8))
      }
      thinkingLabelView = thinkingView
      resultsContainer?.addView(thinkingView)
      resultsScroll?.visibility = View.VISIBLE
      constrainResultsScrollHeight()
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

        if (code == 401) {
          showOverlayMessage(
            "Session expired — reopen Biblio to refresh",
            "Your sign-in session has expired. Open Biblio to refresh your token, then try again.",
            null,
            null,
            showOpenSettings = false,
            openRoute = "acemerchant://",
            openLabel = "Open Biblio ↗"
          )
          return@Thread
        }

        if (code !in 200..299) {
          val hostHint = try { URL(apiUrl).host } catch (_: Exception) { apiUrl }
          showOverlayMessage(
            "Server error (HTTP $code)",
            "Target: $hostHint. Confirm Server URL in Biblio Settings, then tap Retry.",
            pastedMessage,
            imageBase64
          )
          return@Thread
        }

        val json = JSONObject(bodyStr)
        val summary = json.optString("summary", "Tap any reply below to copy for WhatsApp")
        val degraded = json.optBoolean("degraded", false)
        val missingDataWarning = json.optString("missingDataWarning", "").trim()
        val draftsArr = json.optJSONArray("drafts")

        mainHandler.post {
          if (!menuExpanded) toggleMenu(true)
          subtitleView?.text = summary
          resultsContainer?.removeAllViews()
          activeDraftCards.clear()
          activeDraftToneViews.clear()
          thinkingLabelView = null

          if (degraded) {
            addNoticeBanner(
              "⚠ Fallback mode — live AI unavailable, showing safe template replies.",
              "#2A2112",
              Color.parseColor("#66F59E0B"),
              "#FCD34D"
            )
          }
          if (missingDataWarning.isNotEmpty()) {
            addNoticeBanner(
              "ℹ $missingDataWarning",
              "#1E2433",
              colorWithAlpha(accentPrimaryHex, 0x55),
              "#CBD5E1"
            )
          }

          if (draftsArr == null || draftsArr.length() == 0) {
            if (degraded || missingDataWarning.isNotEmpty()) {
              subtitleView?.text = "No drafts returned"
              resultsContainer?.addView(TextView(this).apply {
                text = "Try asking a specific question below."
                setTextColor(Color.parseColor("#CBD5E1"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(4), dp(2), dp(4), dp(6))
              })
              resultsScroll?.visibility = View.VISIBLE
              constrainResultsScrollHeight()
            } else {
              showOverlayMessage("No drafts returned", "Try asking a specific question below.")
            }
            return@post
          }

          for (i in 0 until draftsArr.length()) {
            val item = draftsArr.optJSONObject(i) ?: continue
            val tone = item.optString("tone", "reply").uppercase()
            val replyText = item.optString("reply", "").trim()
            if (replyText.isEmpty()) continue

            val draftCardBg = GradientDrawable().apply {
              setColor(Color.parseColor("#1C1F26"))
              cornerRadius = dp(16).toFloat()
              setStroke(1, colorWithAlpha(accentPrimaryHex, 0x4D))
            }
            val draftCard = LinearLayout(this).apply {
              orientation = LinearLayout.VERTICAL
              background = draftCardBg
              setPadding(dp(12), dp(10), dp(12), dp(10))
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
              ).apply {
                bottomMargin = dp(8)
              }
            }
            activeDraftCards.add(draftCard)

            val topRow = LinearLayout(this).apply {
              orientation = LinearLayout.HORIZONTAL
              gravity = Gravity.CENTER_VERTICAL
              setPadding(0, 0, 0, dp(4))
            }
            val toneLabel = TextView(this).apply {
              text = tone
              setTextColor(Color.parseColor(accentLightHex))
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
              setTypeface(null, Typeface.BOLD)
              layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            activeDraftToneViews.add(toneLabel)
            topRow.addView(toneLabel)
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

          resultsScroll?.visibility = View.VISIBLE
          constrainResultsScrollHeight()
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
        isDraftRequestInFlight.set(false)
        mainHandler.post {
          sendBtnView?.isEnabled = true
          sendBtnView?.alpha = 1f
        }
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
        val (_, screenH) = safeScreenSize()
        isImeVisible = false
        imeBottomInsetPx = 0
        lp.width = WindowManager.LayoutParams.MATCH_PARENT
        lp.gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        lp.x = 0
        lp.y = currentTargetBottomPx(screenH)
        lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
        // Use ADJUST_NOTHING so Android does NOT resize/pan the overlay window on top of our manual lp.y offset
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING or WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
        container.requestFocus()
        if (resultsScroll?.visibility != View.VISIBLE) {
          subtitleView?.text = buildIdleSubtitle()
        }
      } else {
        isImeVisible = false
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
      if (show) {
        constrainResultsScrollHeight(lp.y)
      }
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
          accentLightHex = "#CBD5E1"
          accentSolidHex = "#334155"
        }
        "emerald" -> {
          accentPrimaryHex = "#10B981"
          accentLightHex = "#34D399"
          accentSolidHex = "#059669"
        }
        else -> {
          accentPrimaryHex = "#4B7BF5"
          accentLightHex = "#6A9DFF"
          accentSolidHex = "#1B55E2"
        }
      }

      val actionsArr: JSONArray? = cfg.optJSONArray("quickActions")
      if (actionsArr != null && actionsArr.length() > 0) {
        val enabled = mutableSetOf<String>()
        for (i in 0 until actionsArr.length()) enabled.add(actionsArr.optString(i))
        captureEnabledPref = enabled.contains("capture")
        clipboardEnabledPref = enabled.contains("clipboard")
        chatEnabledPref = enabled.contains("chat")
      } else {
        captureEnabledPref = true
        clipboardEnabledPref = true
        chatEnabledPref = true
      }

      askScreenChipView?.visibility = if (captureEnabledPref) View.VISIBLE else View.GONE
      draftCopyChipView?.visibility = if (clipboardEnabledPref) View.VISIBLE else View.GONE
      chipsRowView?.visibility = if (captureEnabledPref || clipboardEnabledPref) View.VISIBLE else View.GONE
      inputRowView?.visibility = if (chatEnabledPref) View.VISIBLE else View.GONE

      quickMenuCard?.background = GradientDrawable().apply {
        setColor(Color.parseColor("#F5111622"))
        cornerRadius = dp(26).toFloat()
        setStroke(dp(1), colorWithAlpha(accentPrimaryHex, 0x73))
      }
      headerSparkView?.background = GradientDrawable().apply {
        setColor(colorWithAlpha(accentPrimaryHex, 0x2E))
        shape = GradientDrawable.OVAL
      }
      headerSparkView?.setTextColor(Color.parseColor(accentPrimaryHex))
      expandChipView?.setTextColor(Color.parseColor(accentLightHex))
      thinkingLabelView?.setTextColor(Color.parseColor(accentLightHex))
      for (dc in activeDraftCards) {
        dc.background = GradientDrawable().apply {
          setColor(Color.parseColor("#1C1F26"))
          cornerRadius = dp(16).toFloat()
          setStroke(1, colorWithAlpha(accentPrimaryHex, 0x4D))
        }
      }
      for (tv in activeDraftToneViews) {
        tv.setTextColor(Color.parseColor(accentLightHex))
      }

      orbPillView?.background = GradientDrawable().apply {
        setColor(Color.parseColor("#EB15171C"))
        shape = GradientDrawable.OVAL
        setStroke(dp(2).coerceAtLeast(3), Color.parseColor(accentPrimaryHex))
      }
      orbGlyphView?.setTextColor(Color.parseColor(accentPrimaryHex))
      orbBadgeView?.background = GradientDrawable().apply {
        setColor(Color.parseColor(accentPrimaryHex))
        cornerRadius = dp(99).toFloat()
      }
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
        val (screenW, screenH) = safeScreenSize()
        if (dockSidePref == "left") {
          orbX = dp(14)
        } else if (dockSidePref == "right") {
          orbX = screenW - dp(62)
        } else if (dockSidePref == "free") {
          val savedFree = loadSavedFreeOrbPosition(screenW, screenH)
          if (savedFree != null) {
            orbX = savedFree.first
            orbY = savedFree.second
          }
        }
        clampOrbToBounds(screenW, screenH)
        val container = rootContainer
        val lp = layoutParams
        if (container != null && lp != null) {
          lp.x = orbX
          lp.y = orbY
          try { windowManager?.updateViewLayout(container, lp) } catch (_: Exception) {}
        }
      }
    } catch (_: Exception) {}
    refreshOverlayLabels()
  }

  private fun refreshOverlayLabels() {
    mainHandler.post {
      if (resultsScroll?.visibility != View.VISIBLE) {
        subtitleView?.text = buildIdleSubtitle()
      }
      val badge = orbBadgeView ?: return@post
      if (showBadgePref && unansweredCount > 0) {
        badge.text = if (unansweredCount > 99) "99+" else unansweredCount.toString()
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
   * On-demand MediaProjection single-frame capture.
   * Captures ONE frame only after OS consent, processes ephemerally in RAM off the main thread,
   * tears down VirtualDisplay + MediaProjection cleanly on every path, and restores the orb.
   */
  private fun performSingleFrameScreenCapture(resultCode: Int, data: Intent) {
    val notification = buildForegroundNotification()
    val cleanedUp = AtomicBoolean(false)
    val captured = AtomicBoolean(false)
    val imageLock = Any()
    var projection: MediaProjection? = null
    var projectionCallback: MediaProjection.Callback? = null
    var imageReader: ImageReader? = null
    var virtualDisplay: VirtualDisplay? = null
    var timeoutRunnable: Runnable? = null

    val cleanupCapture: () -> Unit = {
      if (cleanedUp.compareAndSet(false, true)) {
        cancelTrackedRunnable(timeoutRunnable)
        timeoutRunnable = null
        try { virtualDisplay?.release() } catch (_: Exception) {}
        virtualDisplay = null
        synchronized(imageLock) {
          try { imageReader?.close() } catch (_: Exception) {}
          imageReader = null
        }
        val cb = projectionCallback
        if (cb != null) {
          try { projection?.unregisterCallback(cb) } catch (_: Exception) {}
          projectionCallback = null
        }
        try { projection?.stop() } catch (_: Exception) {}
        projection = null
        activeCaptureCleanup = null
        if (isRunning && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          try {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
          } catch (_: Exception) {}
        }
        mainHandler.post {
          if (!menuExpanded) orbContainer?.visibility = View.VISIBLE
        }
      }
    }

    activeCaptureCleanup = cleanupCapture
    mainHandler.post { orbContainer?.visibility = View.INVISIBLE }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
      }
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val proj = mgr.getMediaProjection(resultCode, data)
      if (proj == null) {
        cleanupCapture()
        mainHandler.post {
          Toast.makeText(this, "Screen capture unavailable — try again", Toast.LENGTH_SHORT).show()
        }
        showOverlayMessage(
          "Screen capture failed",
          "Android could not start screen capture. Tap Read this screen to try again.",
          null,
          null
        )
        return
      }
      projection = proj

      // API 34+ requires registering MediaProjection.Callback BEFORE createVirtualDisplay()
      val callback = object : MediaProjection.Callback() {
        override fun onStop() {
          cleanupCapture()
        }
      }
      projectionCallback = callback
      proj.registerCallback(callback, mainHandler)

      val (rawW, rawH) = safeScreenSize()
      val width = if (rawW > 0) rawW else 720
      val height = if (rawH > 0) rawH else 1280
      val density = if (resources.displayMetrics.densityDpi > 0) resources.displayMetrics.densityDpi else DisplayMetrics.DENSITY_DEFAULT

      val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
      imageReader = reader

      reader.setOnImageAvailableListener({ r ->
        if (cleanedUp.get()) return@setOnImageAvailableListener
        val image = try { r.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
        if (!captured.compareAndSet(false, true)) {
          try { image.close() } catch (_: Exception) {}
          return@setOnImageAvailableListener
        }
        captureExecutor.execute {
          var rawBmp: Bitmap? = null
          var croppedBmp: Bitmap? = null
          var scaledBmp: Bitmap? = null
          try {
            val copied = synchronized(imageLock) {
              if (cleanedUp.get()) {
                try { image.close() } catch (_: Exception) {}
                false
              } else {
                try {
                  val planes = image.planes
                  val buffer = planes[0].buffer
                  val pixelStride = planes[0].pixelStride
                  val rowStride = planes[0].rowStride
                  val rowPadding = rowStride - pixelStride * width
                  val bmp = Bitmap.createBitmap(
                    width + rowPadding / pixelStride,
                    height,
                    Bitmap.Config.ARGB_8888
                  )
                  bmp.copyPixelsFromBuffer(buffer)
                  rawBmp = bmp
                  true
                } finally {
                  try { image.close() } catch (_: Exception) {}
                }
              }
            }
            if (!copied || rawBmp == null) return@execute

            val src = rawBmp!!
            croppedBmp = Bitmap.createBitmap(src, 0, 0, width, height)
            if (croppedBmp != src) {
              src.recycle()
              rawBmp = null
            }

            // Downscale to <=1080px & compress ephemerally in RAM (zero screenshot saved to disk!)
            val scale = if (width > 1080) 1080f / width.toFloat() else 1f
            val targetW = (width * scale).toInt().coerceAtLeast(1)
            val targetH = (height * scale).toInt().coerceAtLeast(1)
            val crop = croppedBmp!!
            scaledBmp = if (scale < 1f) Bitmap.createScaledBitmap(crop, targetW, targetH, true) else crop
            if (scaledBmp != crop) {
              crop.recycle()
              croppedBmp = null
            }

            val baos = ByteArrayOutputStream()
            scaledBmp!!.compress(Bitmap.CompressFormat.JPEG, 78, baos)
            scaledBmp!!.recycle()
            scaledBmp = null
            val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)

            cleanupCapture()
            analyzeAndShowDrafts(
              "Read the customer message visible on this external app screen and draft 2-3 floor-safe replies I can copy into the chat.",
              b64
            )
          } catch (e: Exception) {
            val msg = e.localizedMessage ?: "error"
            cleanupCapture()
            showOverlayMessage(
              "Screen capture failed",
              "Could not process the captured screen ($msg). Tap Read this screen to try again.",
              null,
              null
            )
          } finally {
            try { rawBmp?.recycle() } catch (_: Exception) {}
            try { croppedBmp?.recycle() } catch (_: Exception) {}
            try { scaledBmp?.recycle() } catch (_: Exception) {}
            cleanupCapture()
          }
        }
      }, mainHandler)

      virtualDisplay = proj.createVirtualDisplay(
        "BibloSingleFrameCapture",
        width,
        height,
        density,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        reader.surface,
        null,
        mainHandler
      )

      timeoutRunnable = postTrackedDelayed(4000L) {
        if (!captured.get()) {
          cleanupCapture()
          showOverlayMessage(
            "Screen capture timed out",
            "No screen frame was received from Android. Tap Read this screen to try again.",
            null,
            null
          )
        }
      }
    } catch (e: Exception) {
      val msg = e.localizedMessage ?: "error"
      cleanupCapture()
      mainHandler.post {
        Toast.makeText(this, "Screen capture failed", Toast.LENGTH_SHORT).show()
      }
      showOverlayMessage(
        "Screen capture failed",
        "Android stopped screen capture ($msg). Tap Read this screen to try again.",
        null,
        null
      )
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
    try {
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      @Suppress("DEPRECATION")
      startActivityForResult(mgr.createScreenCaptureIntent(), REQ_CAPTURE)
    } catch (_: Exception) {
      notifyOverlayCaptureResult(RESULT_CANCELED, null)
      finish()
      @Suppress("DEPRECATION")
      overridePendingTransition(0, 0)
    }
  }

  private fun notifyOverlayCaptureResult(resultCode: Int, data: Intent?) {
    if (!BibloOverlayService.isRunning) return
    val svcIntent = Intent(this, BibloOverlayService::class.java).apply {
      action = BibloOverlayService.ACTION_CAPTURE_ONCE
      putExtra(BibloOverlayService.EXTRA_RESULT_CODE, resultCode)
      if (data != null) {
        putExtra(BibloOverlayService.EXTRA_RESULT_DATA, data)
      }
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        startForegroundService(svcIntent)
      } else {
        startService(svcIntent)
      }
    } catch (_: Exception) {}
  }

  @Suppress("DEPRECATION")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == REQ_CAPTURE) {
      notifyOverlayCaptureResult(resultCode, data)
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
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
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

  private fun formatRevenueCompact(amount: Long): String {
    if (amount >= 1_000_000_000L) {
      return String.format(Locale.US, "₦%.1fB", amount / 1_000_000_000.0).replace(".0B", "B")
    }
    if (amount >= 1_000_000L) {
      return String.format(Locale.US, "₦%.1fM", amount / 1_000_000.0).replace(".0M", "M")
    }
    if (amount >= 100_000L) {
      return String.format(Locale.US, "₦%dk", amount / 1000L)
    }
    val nf = NumberFormat.getIntegerInstance(Locale.US)
    return "₦" + nf.format(amount)
  }

  private fun formatUpdatedHint(updatedAtMs: Long): String {
    if (updatedAtMs <= 0L) return ""
    val nowCal = Calendar.getInstance()
    val updatedCal = Calendar.getInstance().apply { timeInMillis = updatedAtMs }
    val sameDay = nowCal.get(Calendar.YEAR) == updatedCal.get(Calendar.YEAR) &&
      nowCal.get(Calendar.DAY_OF_YEAR) == updatedCal.get(Calendar.DAY_OF_YEAR)
    val fmt = if (sameDay) {
      SimpleDateFormat("HH:mm", Locale.US)
    } else {
      SimpleDateFormat("MMM d", Locale.US)
    }
    return "Updated " + fmt.format(Date(updatedAtMs))
  }

  private fun resolveMetric(
    key: String,
    unanswered: Int,
    lowStock: Int,
    orders: Int,
    revenue: Long,
    isSignedOut: Boolean
  ): Pair<String, String> {
    return when (key) {
      "revenue" -> (if (isSignedOut) "—" else formatRevenueCompact(revenue)) to "Revenue"
      "orders" -> (if (isSignedOut) "0" else orders.toString()) to "Orders"
      "low_stock" -> (if (isSignedOut) "0" else lowStock.toString()) to "Low Stock"
      else -> (if (isSignedOut) "0" else unanswered.toString()) to "Unanswered"
    }
  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val storeName = (prefs.getString(KEY_STORE_NAME, "") ?: "").trim()
    val isSignedOut = storeName.isEmpty()
    val unanswered = if (isSignedOut) 0 else prefs.getInt(KEY_UNANSWERED, 0)
    val lowStock = if (isSignedOut) 0 else prefs.getInt(KEY_LOW_STOCK, 0)
    val orders = if (isSignedOut) 0 else prefs.getInt(KEY_ORDERS, 0)
    val revenue: Long = if (isSignedOut) {
      0L
    } else {
      try {
        prefs.getLong(KEY_REVENUE, 0L)
      } catch (_: ClassCastException) {
        prefs.getInt(KEY_REVENUE, 0).toLong()
      }
    }
    val channelHealthy = if (isSignedOut) false else prefs.getBoolean(KEY_CHANNEL_HEALTHY, false)
    val updatedAtMs = if (isSignedOut) 0L else prefs.getLong(KEY_UPDATED_AT, 0L)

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

    val routeUri = if (isSignedOut) {
      "acemerchant://"
    } else {
      when (tapAction) {
        "inbox" -> "acemerchant://inbox"
        "crm" -> "acemerchant://crm"
        else -> "acemerchant://biblio-assistant"
      }
    }
    val updatedHint = formatUpdatedHint(updatedAtMs)

    for (widgetId in appWidgetIds) {
      val views = RemoteViews(context.packageName, R.layout.biblo_widget)
      views.setInt(R.id.biblo_widget_root, "setBackgroundResource", bgRes)
      views.setTextViewText(R.id.biblo_widget_title, widgetTitle)
      views.setTextColor(R.id.biblo_widget_title, accentColor)
      if (isSignedOut) {
        views.setTextViewText(R.id.biblo_widget_channel_status, "Open Biblio to connect")
        views.setTextColor(R.id.biblo_widget_channel_status, subColor)
      } else {
        views.setTextViewText(
          R.id.biblo_widget_channel_status,
          if (channelHealthy) "$storeName · Live" else "$storeName · Standby"
        )
        views.setTextColor(
          R.id.biblo_widget_channel_status,
          Color.parseColor(if (channelHealthy) "#10B981" else "#F59E0B")
        )
      }

      if (updatedHint.isNotEmpty() && !isSignedOut) {
        views.setViewVisibility(R.id.biblo_widget_updated_at, View.VISIBLE)
        views.setTextViewText(R.id.biblo_widget_updated_at, updatedHint)
        views.setTextColor(R.id.biblo_widget_updated_at, subColor)
      } else {
        views.setViewVisibility(R.id.biblo_widget_updated_at, View.GONE)
      }

      val slots = listOf(
        Triple(R.id.biblo_widget_slot1, R.id.biblo_widget_unanswered, R.id.biblo_widget_label1),
        Triple(R.id.biblo_widget_slot2, R.id.biblo_widget_low_stock, R.id.biblo_widget_label2),
        Triple(R.id.biblo_widget_slot3, R.id.biblo_widget_metric3, R.id.biblo_widget_label3)
      )

      for (idx in slots.indices) {
        val (containerId, valId, labelId) = slots[idx]
        if (idx < selectedMetrics.size) {
          val (vText, lText) = resolveMetric(selectedMetrics[idx], unanswered, lowStock, orders, revenue, isSignedOut)
          views.setViewVisibility(containerId, View.VISIBLE)
          views.setTextViewText(valId, vText)
          views.setTextColor(valId, if (isSignedOut) subColor else valColor)
          views.setTextViewText(labelId, lText)
          views.setTextColor(labelId, subColor)
        } else {
          views.setViewVisibility(containerId, View.GONE)
        }
      }

      val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse(routeUri)).apply {
        setPackage(context.packageName)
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

  <TextView
    android:id="@+id/biblo_widget_updated_at"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:text=""
    android:textColor="#94A3B8"
    android:textSize="9.5sp"
    android:gravity="end"
    android:maxLines="1"
    android:visibility="gone" />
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

      // 8. res/xml/network_security_config.xml (HTTPS enforced for public domains; scoped cleartext for dev/local hosts)
      const extraLanHosts = (process.env.BIBLIO_DEV_LAN_HOSTS || '')
        .split(',')
        .map((h) => h.trim())
        .filter((h) => /^[a-zA-Z0-9.-]+$/.test(h));
      const extraHostLines = extraLanHosts
        .map((host) => `    <domain includeSubdomains="false">${host}</domain>`)
        .join('\n');
      fs.writeFileSync(
        path.join(resDir, 'xml', 'network_security_config.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">10.0.2.2</domain>
    <domain includeSubdomains="false">10.0.3.2</domain>
    <domain includeSubdomains="true">local</domain>${extraHostLines ? `\n${extraHostLines}` : ''}
  </domain-config>
</network-security-config>
`,
      );

      // Debug-only override so local Metro/LAN DHCP servers work without weakening release/production builds
      const debugXmlDir = path.join(projectRoot, 'app', 'src', 'debug', 'res', 'xml');
      ensureDir(debugXmlDir);
      fs.writeFileSync(
        path.join(debugXmlDir, 'network_security_config.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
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

  if (process.env.ENABLE_EXPERIMENTAL_IOS_EXTENSIONS !== 'true') {
    return config;
  }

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
