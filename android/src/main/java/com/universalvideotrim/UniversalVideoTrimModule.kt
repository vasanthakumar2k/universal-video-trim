package com.universalvideotrim

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

private const val PICK_REQUEST_CODE = 0x5654 // "VT"
private const val PERMISSION_REQUEST_CODE = 0x5655

private data class TrimOptions(
  val id: String,
  val startTime: Double,
  val endTime: Double,
  val quality: String,
  val removeAudio: Boolean,
  val saveToGallery: Boolean,
  val albumName: String?,
  val fileName: String?,
)

private data class MergeItem(val uri: String, val startTime: Double, val endTime: Double)

private data class MergeOptions(
  val id: String,
  val quality: String,
  val removeAudio: Boolean,
  val saveToGallery: Boolean,
  val albumName: String?,
  val fileName: String?,
  val temp: Boolean,
)

private fun ReadableMap.str(key: String): String? = if (hasKey(key) && !isNull(key)) getString(key) else null
private fun ReadableMap.dbl(key: String, fallback: Double): Double = if (hasKey(key) && !isNull(key)) getDouble(key) else fallback
private fun ReadableMap.bool(key: String, fallback: Boolean): Boolean = if (hasKey(key) && !isNull(key)) getBoolean(key) else fallback

/** Converts Kotlin maps / lists into React Native bridge values. */
internal fun toWritableMap(map: Map<String, Any?>): WritableMap {
  val out = Arguments.createMap()
  for ((k, v) in map) {
    when (v) {
      null -> out.putNull(k)
      is Boolean -> out.putBoolean(k, v)
      is Int -> out.putInt(k, v)
      is Long -> out.putDouble(k, v.toDouble())
      is Float -> out.putDouble(k, v.toDouble())
      is Double -> out.putDouble(k, v)
      is String -> out.putString(k, v)
      is Map<*, *> -> @Suppress("UNCHECKED_CAST") out.putMap(k, toWritableMap(v as Map<String, Any?>))
      is List<*> -> out.putArray(k, toWritableArray(v))
      else -> out.putString(k, v.toString())
    }
  }
  return out
}

internal fun toWritableArray(list: List<*>): WritableArray {
  val out = Arguments.createArray()
  for (v in list) {
    when (v) {
      null -> out.pushNull()
      is Boolean -> out.pushBoolean(v)
      is Int -> out.pushInt(v)
      is Long -> out.pushDouble(v.toDouble())
      is Float -> out.pushDouble(v.toDouble())
      is Double -> out.pushDouble(v)
      is String -> out.pushString(v)
      is Map<*, *> -> @Suppress("UNCHECKED_CAST") out.pushMap(toWritableMap(v as Map<String, Any?>))
      is List<*> -> out.pushArray(toWritableArray(v))
      else -> out.pushString(v.toString())
    }
  }
  return out
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
@ReactModule(name = NativeUniversalVideoTrimSpec.NAME)
class UniversalVideoTrimModule(reactContext: ReactApplicationContext) :
  NativeUniversalVideoTrimSpec(reactContext), ActivityEventListener {

  private val mainHandler = Handler(Looper.getMainLooper())
  private val io = Executors.newCachedThreadPool()
  private val transformers = ConcurrentHashMap<String, Transformer>()
  private val canceled = ConcurrentHashMap.newKeySet<String>()
  private var pickPromise: Promise? = null

  init {
    reactContext.addActivityEventListener(this)
  }

  private val ctx get() = reactApplicationContext

  private fun background(promise: Promise, code: String, block: () -> Unit) {
    io.execute {
      try {
        block()
      } catch (e: Exception) {
        promise.reject(code, e.message ?: e.toString(), e)
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // JS API
  // ---------------------------------------------------------------------------------------------

  override fun trim(uri: String, options: ReadableMap, promise: Promise) {
    val parsed = TrimOptions(
      id = options.str("id") ?: "",
      startTime = options.dbl("startTime", 0.0),
      endTime = options.dbl("endTime", 0.0),
      quality = options.str("quality") ?: "highest",
      removeAudio = options.bool("removeAudio", false),
      saveToGallery = options.bool("saveToGallery", false),
      albumName = options.str("albumName"),
      fileName = options.str("fileName"),
    )
    background(promise, "E_TRIM_FAILED") { startTrim(uri, parsed, promise) }
  }

  override fun merge(items: ReadableArray, options: ReadableMap, promise: Promise) {
    val list = (0 until items.size()).mapNotNull { i ->
      val m = items.getMap(i) ?: return@mapNotNull null
      MergeItem(m.str("uri") ?: "", m.dbl("startTime", 0.0), m.dbl("endTime", -1.0))
    }
    val parsed = MergeOptions(
      id = options.str("id") ?: "",
      quality = options.str("quality") ?: "highest",
      removeAudio = options.bool("removeAudio", false),
      saveToGallery = options.bool("saveToGallery", false),
      albumName = options.str("albumName"),
      fileName = options.str("fileName"),
      temp = options.bool("temp", false),
    )
    background(promise, "E_TRIM_FAILED") { startMerge(list, parsed, promise) }
  }

  override fun cancelTrim(id: String, promise: Promise) {
    canceled.add(id)
    val transformer = transformers.remove(id)
    if (transformer == null) {
      promise.resolve(false)
      return
    }
    mainHandler.post {
      transformer.cancel()
      promise.resolve(true)
    }
  }

  override fun download(url: String, id: String, promise: Promise) {
    background(promise, "E_DOWNLOAD") {
      try {
        val file = MediaHelpers.download(ctx, url) { progress ->
          emitOnDownloadProgress(toWritableMap(mapOf("id" to id, "progress" to progress)))
        }
        promise.resolve(Uri.fromFile(file).toString())
      } catch (e: Exception) {
        promise.reject("E_DOWNLOAD", "Could not download video: ${e.message}", e)
      }
    }
  }

  override fun getVideoInfo(uri: String, promise: Promise) {
    background(promise, "E_VIDEO_INFO") {
      try {
        val info = MediaHelpers.info(ctx, uri)
        if (!info.hasVideo && info.width == 0) throw IllegalStateException("No video track found")
        promise.resolve(toWritableMap(info.toMap()))
      } catch (e: Exception) {
        promise.reject("E_VIDEO_INFO", "Could not read video: ${e.message}", e)
      }
    }
  }

  override fun isValidVideo(uri: String, promise: Promise) {
    io.execute {
      val valid = try {
        val info = MediaHelpers.info(ctx, uri)
        info.hasVideo && info.durationSec > 0
      } catch (_: Exception) {
        false
      }
      promise.resolve(valid)
    }
  }

  override fun getThumbnails(uri: String, times: ReadableArray, width: Double, quality: Double, promise: Promise) {
    val list = (0 until times.size()).map { times.getDouble(it) }
    background(promise, "E_THUMBNAILS") {
      try {
        promise.resolve(toWritableArray(MediaHelpers.thumbnails(ctx, uri, list, width.toInt(), quality)))
      } catch (e: Exception) {
        promise.reject("E_THUMBNAILS", "Could not create thumbnails: ${e.message}", e)
      }
    }
  }

  override fun pickVideo(promise: Promise) {
    mainHandler.post {
      if (pickPromise != null) {
        promise.reject("E_PICKER_BUSY", "A video picker is already open", null)
        return@post
      }
      val activity = reactApplicationContext.currentActivity
      if (activity == null) {
        promise.reject("E_NO_ACTIVITY", "No current activity", null)
        return@post
      }
      val intent = if (Build.VERSION.SDK_INT >= 33) {
        Intent(MediaStore.ACTION_PICK_IMAGES).setType("video/*")
      } else {
        Intent(Intent.ACTION_GET_CONTENT).setType("video/*").addCategory(Intent.CATEGORY_OPENABLE)
      }
      pickPromise = promise
      try {
        activity.startActivityForResult(intent, PICK_REQUEST_CODE)
      } catch (e: Exception) {
        pickPromise = null
        promise.reject("E_PICKER", "Could not open the video picker: ${e.message}", e)
      }
    }
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != PICK_REQUEST_CODE) return
    val promise = pickPromise ?: return
    pickPromise = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve(null)
      return
    }
    background(promise, "E_PICKER") {
      val info = MediaHelpers.info(ctx, uri.toString())
      promise.resolve(
        toWritableMap(
          mapOf(
            "uri" to uri.toString(),
            "name" to MediaHelpers.displayName(ctx, uri),
            "size" to info.size,
            "duration" to info.durationSec,
            "width" to info.width,
            "height" to info.height,
            "mimeType" to info.mimeType,
          )
        )
      )
    }
  }

  override fun onNewIntent(intent: Intent) = Unit

  override fun saveToGallery(uri: String, albumName: String?, promise: Promise) {
    saveWithPermission(uri, albumName, promise)
  }

  override fun share(uri: String, title: String?, promise: Promise) {
    mainHandler.post {
      try {
        val activity = reactApplicationContext.currentActivity ?: throw IllegalStateException("No current activity")
        val parsed = MediaHelpers.toUri(uri)
        val shareUri = if (parsed.scheme == "file") {
          FileProvider.getUriForFile(ctx, "${ctx.packageName}.universalvideotrim.provider", File(parsed.path!!))
        } else {
          parsed
        }
        val send = Intent(Intent.ACTION_SEND).apply {
          type = "video/mp4"
          putExtra(Intent.EXTRA_STREAM, shareUri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(Intent.createChooser(send, title ?: "Share video"))
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("E_SHARE", "Could not share video: ${e.message}", e)
      }
    }
  }

  override fun listFiles(promise: Promise) {
    background(promise, "E_FILES") {
      val files = MediaHelpers.outputDir(ctx)
        .listFiles { f -> f.isFile && (f.name.endsWith(".mp4") || f.name.endsWith(".mov")) }
        .orEmpty()
        .sortedByDescending { it.lastModified() }
        .map {
          mapOf(
            "uri" to Uri.fromFile(it).toString(),
            "name" to it.name,
            "size" to it.length(),
            "createdAt" to it.lastModified(),
          )
        }
      promise.resolve(toWritableArray(files))
    }
  }

  override fun cleanFiles(promise: Promise) {
    background(promise, "E_FILES") {
      var count = 0
      MediaHelpers.outputDir(ctx).listFiles().orEmpty().forEach { f ->
        if (f.isFile && (f.name.endsWith(".mp4") || f.name.endsWith(".mov"))) {
          if (f.delete()) count++
        } else if (f.isDirectory) {
          f.deleteRecursively()
        }
      }
      promise.resolve(count.toDouble())
    }
  }

  override fun deleteFile(uri: String, promise: Promise) {
    background(promise, "E_FILES") {
      val path = MediaHelpers.toUri(uri).path
      if (path == null) {
        promise.resolve(false)
        return@background
      }
      val file = File(path)
      val root = MediaHelpers.outputDir(ctx).canonicalPath
      // Only files this library created may be deleted.
      promise.resolve(file.canonicalPath.startsWith(root) && file.exists() && file.delete())
    }
  }

  override fun invalidate() {
    reactApplicationContext.removeActivityEventListener(this)
    mainHandler.post {
      transformers.values.forEach { it.cancel() }
      transformers.clear()
    }
    io.shutdown()
    super.invalidate()
  }

  // ---------------------------------------------------------------------------------------------
  // Trimming (Media3 Transformer)
  // ---------------------------------------------------------------------------------------------

  private fun startTrim(uri: String, options: TrimOptions, promise: Promise) {
    if (options.endTime <= options.startTime || options.startTime < 0) {
      promise.reject("E_INVALID_RANGE", "Invalid trim range ${options.startTime} -> ${options.endTime}", null)
      return
    }
    val info = try {
      MediaHelpers.info(ctx, uri)
    } catch (e: Exception) {
      promise.reject("E_VIDEO_INFO", "Could not read video: ${e.message}", e)
      return
    }
    if (!info.hasVideo) {
      promise.reject("E_NO_VIDEO", "No video track found", null)
      return
    }

    val endTime = minOf(options.endTime, info.durationSec)
    val output = outputFile(options.fileName, "trim", temp = false)

    val mediaItem = MediaItem.Builder()
      .setUri(MediaHelpers.toUri(uri))
      .setClippingConfiguration(
        MediaItem.ClippingConfiguration.Builder()
          .setStartPositionUs((options.startTime * 1_000_000).toLong())
          .setEndPositionUs((endTime * 1_000_000).toLong())
          .build()
      )
      .build()

    val quality = options.quality
    // Smart-cut ("trim optimization"): only the GOP containing the start point is re-encoded,
    // everything after the next key frame is copied bit-for-bit. Frame-accurate and lossless
    // for the rest of the clip. Media3 falls back to a full high-bitrate transcode when it can't.
    val smartCut = quality == "highest" || quality == "passthrough"

    val effects = when (quality) {
      "high" -> Effects(listOf(), listOf(Presentation.createForShortSide(minOf(1080, shortSide(info)))))
      "medium" -> Effects(listOf(), listOf(Presentation.createForShortSide(minOf(720, shortSide(info)))))
      "low" -> Effects(listOf(), listOf(Presentation.createForShortSide(minOf(540, shortSide(info)))))
      else -> Effects.EMPTY
    }

    val edited = EditedMediaItem.Builder(mediaItem)
      .setRemoveAudio(options.removeAudio)
      .setEffects(effects)
      .build()

    val encoderSettings = VideoEncoderSettings.Builder().apply {
      bitrateFor(quality, info.bitrate)?.let { setBitrate(it) }
    }.build()

    runExport(options.id, output, promise, smartCut, encoderSettings, start = { it.start(edited, output.absolutePath) }) {
      val outInfo = runCatching { MediaHelpers.info(ctx, output.absolutePath) }.getOrNull()
      val galleryUri = if (options.saveToGallery) {
        runCatching { MediaHelpers.saveToGallery(ctx, output.absolutePath, options.albumName) }.getOrNull()
      } else {
        null
      }
      promise.resolve(
        toWritableMap(
          mapOf(
            "uri" to Uri.fromFile(output).toString(),
            "duration" to (outInfo?.durationSec ?: (endTime - options.startTime)),
            "size" to output.length(),
            "width" to (outInfo?.width ?: 0),
            "height" to (outInfo?.height ?: 0),
            "startTime" to options.startTime,
            "endTime" to endTime,
            "galleryUri" to galleryUri,
          )
        )
      )
    }
  }

  /** Runs a Transformer export on the main looper with progress events and cancellation. */
  private fun runExport(
    id: String,
    output: File,
    promise: Promise,
    smartCut: Boolean,
    encoderSettings: VideoEncoderSettings,
    start: (Transformer) -> Unit,
    onDone: () -> Unit,
  ) {
    mainHandler.post {
      if (canceled.remove(id)) {
        promise.reject("E_TRIM_CANCELED", "Trim canceled", null)
        return@post
      }
      val encoderFactory = DefaultEncoderFactory.Builder(ctx)
        .setRequestedVideoEncoderSettings(encoderSettings)
        .setEnableFallback(true)
        .build()

      val progressHolder = ProgressHolder()
      lateinit var progressRunnable: Runnable

      val transformer = Transformer.Builder(ctx)
        .setEncoderFactory(encoderFactory)
        .experimentalSetTrimOptimizationEnabled(smartCut)
        .addListener(object : Transformer.Listener {
          override fun onCompleted(composition: Composition, exportResult: ExportResult) {
            mainHandler.removeCallbacks(progressRunnable)
            transformers.remove(id)
            sendProgress(id, 1.0)
            io.execute {
              try {
                onDone()
              } catch (e: Exception) {
                promise.reject("E_TRIM_FAILED", "Export finished but the result could not be read: ${e.message}", e)
              }
            }
          }

          override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
            mainHandler.removeCallbacks(progressRunnable)
            transformers.remove(id)
            output.delete()
            promise.reject("E_TRIM_FAILED", "Export failed: ${exportException.message}", exportException)
          }
        })
        .build()

      progressRunnable = Runnable {
        if (!transformers.containsKey(id)) {
          // Canceled from JS
          output.delete()
          promise.reject("E_TRIM_CANCELED", "Trim canceled", null)
          return@Runnable
        }
        val state = transformer.getProgress(progressHolder)
        if (state == Transformer.PROGRESS_STATE_AVAILABLE) {
          sendProgress(id, progressHolder.progress / 100.0)
        }
        if (state != Transformer.PROGRESS_STATE_NOT_STARTED) {
          mainHandler.postDelayed(progressRunnable, 200)
        }
      }

      transformers[id] = transformer
      try {
        start(transformer)
        sendProgress(id, 0.0)
        mainHandler.postDelayed(progressRunnable, 200)
      } catch (e: Exception) {
        transformers.remove(id)
        promise.reject("E_TRIM_FAILED", "Could not start export: ${e.message}", e)
      }
    }
  }

  private fun outputFile(fileName: String?, defaultPrefix: String, temp: Boolean): File {
    val dir = if (temp) MediaHelpers.workDir(ctx) else MediaHelpers.outputDir(ctx)
    val baseName = (fileName?.takeIf { it.isNotBlank() } ?: "${defaultPrefix}_${System.currentTimeMillis()}")
      .replace(Regex("[\\\\/:*?\"<>|]"), "_")
      .removeSuffix(".mp4")
    val file = File(dir, "$baseName.mp4")
    return if (file.exists()) File(dir, "${baseName}_${System.currentTimeMillis()}.mp4") else file
  }

  private fun bitrateFor(quality: String, source: Long): Int? {
    if (source <= 0) return null
    val factor = when (quality) {
      "highest", "passthrough" -> 1.2
      "high" -> 0.9
      "medium" -> 0.55
      else -> 0.35
    }
    return (source * factor).toLong().coerceIn(500_000L, 120_000_000L).toInt()
  }

  // ---------------------------------------------------------------------------------------------
  // Merging (Media3 Composition: one sequence, clips played back to back)
  // ---------------------------------------------------------------------------------------------

  private fun startMerge(items: List<MergeItem>, options: MergeOptions, promise: Promise) {
    if (items.isEmpty()) {
      promise.reject("E_INVALID_ARGS", "mergeVideos needs at least one source", null)
      return
    }
    val infos = try {
      items.map { MediaHelpers.info(ctx, it.uri) }
    } catch (e: Exception) {
      promise.reject("E_VIDEO_INFO", "Could not read a clip: ${e.message}", e)
      return
    }
    infos.forEachIndexed { i, info ->
      if (!info.hasVideo) {
        promise.reject("E_NO_VIDEO", "Clip #${i + 1} has no video track", null)
        return
      }
    }

    var totalDuration = 0.0
    val edited = items.mapIndexed { i, item ->
      val info = infos[i]
      val start = item.startTime.coerceIn(0.0, info.durationSec)
      val end = if (item.endTime > 0) minOf(item.endTime, info.durationSec) else info.durationSec
      if (end <= start) {
        promise.reject("E_INVALID_RANGE", "Clip #${i + 1}: empty range $start -> $end", null)
        return
      }
      totalDuration += end - start
      val mediaItem = MediaItem.Builder()
        .setUri(MediaHelpers.toUri(item.uri))
        .setClippingConfiguration(
          MediaItem.ClippingConfiguration.Builder()
            .setStartPositionUs((start * 1_000_000).toLong())
            .setEndPositionUs((end * 1_000_000).toLong())
            .build()
        )
        .build()
      EditedMediaItem.Builder(mediaItem).setRemoveAudio(options.removeAudio).build()
    }

    // Output frame = first clip's display size (capped by quality); other clips are fitted inside.
    val first = infos.first()
    val cap = when (options.quality) {
      "high" -> 1080
      "medium" -> 720
      "low" -> 540
      else -> Int.MAX_VALUE
    }
    val scale = minOf(1.0, cap.toDouble() / maxOf(1, minOf(first.width, first.height)))
    val outW = maxOf(2, ((first.width * scale) / 2).toInt() * 2)
    val outH = maxOf(2, ((first.height * scale) / 2).toInt() * 2)

    val hasAudio = !options.removeAudio && infos.any { it.hasAudio }
    val sequence = EditedMediaItemSequence.Builder(edited)
      .apply { if (hasAudio) experimentalSetForceAudioTrack(true) }
      .build()
    val composition = Composition.Builder(sequence)
      .setEffects(
        Effects(listOf(), listOf(Presentation.createForWidthAndHeight(outW, outH, Presentation.LAYOUT_SCALE_TO_FIT)))
      )
      .build()

    val encoderSettings = VideoEncoderSettings.Builder().apply {
      bitrateFor(options.quality, infos.maxOf { it.bitrate })?.let { setBitrate(it) }
    }.build()
    val output = outputFile(options.fileName, "merge", options.temp)

    runExport(options.id, output, promise, smartCut = false, encoderSettings = encoderSettings, start = {
      it.start(composition, output.absolutePath)
    }) {
      val outInfo = runCatching { MediaHelpers.info(ctx, output.absolutePath) }.getOrNull()
      val galleryUri = if (options.saveToGallery) {
        runCatching { MediaHelpers.saveToGallery(ctx, output.absolutePath, options.albumName) }.getOrNull()
      } else {
        null
      }
      promise.resolve(
        toWritableMap(
          mapOf(
            "uri" to Uri.fromFile(output).toString(),
            "duration" to (outInfo?.durationSec ?: totalDuration),
            "size" to output.length(),
            "width" to (outInfo?.width ?: outW),
            "height" to (outInfo?.height ?: outH),
            "clips" to items.size,
            "galleryUri" to galleryUri,
          )
        )
      )
    }
  }

  private fun shortSide(info: MediaHelpers.Info): Int =
    minOf(info.width, info.height).takeIf { it > 0 } ?: 1080

  private fun sendProgress(id: String, progress: Double) {
    emitOnTrimProgress(toWritableMap(mapOf("id" to id, "progress" to progress.coerceIn(0.0, 1.0))))
  }

  // ---------------------------------------------------------------------------------------------
  // Gallery
  // ---------------------------------------------------------------------------------------------

  private fun saveWithPermission(uri: String, albumName: String?, promise: Promise) {
    val save = {
      io.execute {
        try {
          promise.resolve(MediaHelpers.saveToGallery(ctx, uri, albumName))
        } catch (e: Exception) {
          promise.reject("E_SAVE", "Could not save to gallery: ${e.message}", e)
        }
      }
    }
    val permission = Manifest.permission.WRITE_EXTERNAL_STORAGE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ||
      ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED
    ) {
      save()
      return
    }
    val activity = reactApplicationContext.currentActivity as? PermissionAwareActivity
    if (activity == null) {
      save()
      return
    }
    mainHandler.post {
      activity.requestPermissions(arrayOf(permission), PERMISSION_REQUEST_CODE, PermissionListener { code, _, results ->
        if (code != PERMISSION_REQUEST_CODE) return@PermissionListener false
        if (results.isNotEmpty() && results[0] == PackageManager.PERMISSION_GRANTED) {
          save()
        } else {
          promise.reject(
            "E_PERMISSION",
            "Storage permission is required to save to the gallery on Android 9 and below. " +
              "Declare android.permission.WRITE_EXTERNAL_STORAGE (maxSdkVersion 28) in your AndroidManifest.",
            null
          )
        }
        true
      })
    }
  }
}
