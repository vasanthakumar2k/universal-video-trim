package com.universalvideotrim

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

internal object MediaHelpers {
  const val DIR_NAME = "UniversalVideoTrim"

  fun outputDir(context: Context): File =
    File(context.cacheDir, DIR_NAME).apply { if (!exists()) mkdirs() }

  fun thumbsDir(context: Context): File =
    File(outputDir(context), ".thumbs").apply { if (!exists()) mkdirs() }

  /** Hidden folder for temporary merges (not returned by listFiles). */
  fun workDir(context: Context): File =
    File(outputDir(context), ".work").apply { if (!exists()) mkdirs() }

  private fun remoteDir(context: Context): File =
    File(outputDir(context), ".remote").apply { if (!exists()) mkdirs() }

  private fun sha1(text: String): String =
    MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

  /**
   * Downloads a remote video into the cache once (keyed by URL) and returns the local file.
   * Follows redirects (including http -> https). Writes to a .part file first so a failed
   * download never leaves a broken cache entry.
   */
  fun download(context: Context, url: String, onProgress: (Double) -> Unit): File {
    val ext = Uri.parse(url).lastPathSegment
      ?.substringAfterLast('.', "")
      ?.lowercase()
      ?.takeIf { it.length in 2..4 && it.all(Char::isLetterOrDigit) }
      ?: "mp4"
    val target = File(remoteDir(context), "${sha1(url)}.$ext")
    if (target.exists() && target.length() > 0) {
      onProgress(1.0)
      return target
    }
    var current = URL(url)
    var connection: HttpURLConnection
    var redirects = 0
    while (true) {
      connection = (current.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = true
        connectTimeout = 20_000
        readTimeout = 60_000
        setRequestProperty("User-Agent", "universal-video-trim")
      }
      val code = connection.responseCode
      if (code in 300..399 && redirects < 5) {
        val location = connection.getHeaderField("Location") ?: break
        connection.disconnect()
        current = URL(current, location)
        redirects++
        continue
      }
      if (code !in 200..299) {
        connection.disconnect()
        throw IllegalStateException("HTTP $code for $url")
      }
      break
    }
    val total = connection.contentLengthLong
    val part = File(target.path + ".part")
    try {
      connection.inputStream.use { input ->
        FileOutputStream(part).use { out ->
          val buffer = ByteArray(64 * 1024)
          var received = 0L
          var lastReport = 0L
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            out.write(buffer, 0, read)
            received += read
            val now = System.currentTimeMillis()
            if (total > 0 && now - lastReport > 150) {
              lastReport = now
              onProgress((received.toDouble() / total).coerceIn(0.0, 1.0))
            }
          }
        }
      }
      if (!part.renameTo(target)) throw IllegalStateException("Could not store download")
    } finally {
      connection.disconnect()
      part.delete()
    }
    onProgress(1.0)
    return target
  }

  fun toUri(value: String): Uri =
    if (value.startsWith("/")) Uri.fromFile(File(value)) else Uri.parse(value)

  fun isRemote(uri: Uri) = uri.scheme == "http" || uri.scheme == "https"

  fun retriever(context: Context, uri: Uri): MediaMetadataRetriever {
    val r = MediaMetadataRetriever()
    try {
      when {
        uri.scheme == "file" -> r.setDataSource(uri.path)
        isRemote(uri) -> r.setDataSource(uri.toString(), HashMap())
        else -> r.setDataSource(context, uri)
      }
    } catch (e: Exception) {
      r.release()
      throw e
    }
    return r
  }

  fun fileSize(context: Context, uri: Uri): Long {
    return try {
      when (uri.scheme) {
        "file" -> File(uri.path ?: return 0).length()
        "content" -> {
          context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst() && !c.isNull(0)) return c.getLong(0)
          }
          context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: 0
        }
        else -> 0
      }
    } catch (_: Exception) {
      0
    }
  }

  fun displayName(context: Context, uri: Uri): String? {
    if (uri.scheme == "file") return File(uri.path ?: return null).name
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun frameRate(context: Context, uri: Uri): Double {
    val extractor = MediaExtractor()
    return try {
      when {
        uri.scheme == "file" -> extractor.setDataSource(uri.path!!)
        isRemote(uri) -> extractor.setDataSource(uri.toString(), HashMap())
        else -> extractor.setDataSource(context, uri, null)
      }
      for (i in 0 until extractor.trackCount) {
        val format = extractor.getTrackFormat(i)
        val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
        if (mime.startsWith("video/") && format.containsKey(MediaFormat.KEY_FRAME_RATE)) {
          return try {
            format.getInteger(MediaFormat.KEY_FRAME_RATE).toDouble()
          } catch (_: ClassCastException) {
            format.getFloat(MediaFormat.KEY_FRAME_RATE).toDouble()
          }
        }
      }
      0.0
    } catch (_: Exception) {
      0.0
    } finally {
      extractor.release()
    }
  }

  data class Info(
    val uri: String,
    val durationSec: Double,
    val width: Int,
    val height: Int,
    val rotation: Int,
    val frameRate: Double,
    val bitrate: Long,
    val size: Long,
    val mimeType: String?,
    val hasAudio: Boolean,
    val hasVideo: Boolean,
  ) {
    fun toMap(): Map<String, Any?> = mapOf(
      "uri" to uri,
      "duration" to durationSec,
      "width" to width,
      "height" to height,
      "rotation" to rotation,
      "frameRate" to frameRate,
      "bitrate" to bitrate,
      "size" to size,
      "mimeType" to mimeType,
      "hasAudio" to hasAudio,
    )
  }

  fun info(context: Context, value: String): Info {
    val uri = toUri(value)
    val r = retriever(context, uri)
    try {
      fun meta(key: Int) = r.extractMetadata(key)
      val durationMs = meta(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
      val rawW = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      val rawH = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      val rotation = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      val swap = rotation == 90 || rotation == 270
      val size = fileSize(context, uri)
      var bitrate = meta(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull() ?: 0L
      if (bitrate <= 0 && size > 0 && durationMs > 0) bitrate = size * 8 * 1000 / durationMs
      var fps = frameRate(context, uri)
      if (fps <= 0 && Build.VERSION.SDK_INT >= 28 && durationMs > 0) {
        val frames = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toDoubleOrNull() ?: 0.0
        if (frames > 0) fps = frames * 1000.0 / durationMs
      }
      return Info(
        uri = value,
        durationSec = durationMs / 1000.0,
        width = if (swap) rawH else rawW,
        height = if (swap) rawW else rawH,
        rotation = rotation,
        frameRate = fps,
        bitrate = bitrate,
        size = size,
        mimeType = meta(MediaMetadataRetriever.METADATA_KEY_MIMETYPE)
          ?: if (uri.scheme == "content") context.contentResolver.getType(uri) else null,
        hasAudio = meta(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes",
        hasVideo = meta(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes",
      )
    } finally {
      r.release()
    }
  }

  fun thumbnails(context: Context, value: String, times: List<Double>, width: Int, quality: Double): List<Map<String, Any?>> {
    val uri = toUri(value)
    val r = retriever(context, uri)
    val dir = thumbsDir(context)
    val stamp = System.currentTimeMillis()
    val jpegQuality = (quality * 100).toInt().coerceIn(5, 100)
    try {
      val rawW = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: width
      val rawH = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: width
      val rotation = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      val swap = rotation == 90 || rotation == 270
      val dispW = if (swap) rawH else rawW
      val dispH = if (swap) rawW else rawH
      val scale = minOf(1.0, width.toDouble() / maxOf(1, dispW))
      val outW = maxOf(1, (dispW * scale).toInt())
      val outH = maxOf(1, (dispH * scale).toInt())

      return times.mapIndexedNotNull { index, t ->
        val us = (t * 1_000_000).toLong()
        val bitmap: Bitmap? = try {
          if (Build.VERSION.SDK_INT >= 27) {
            // dst size is pre-rotation
            val (sw, sh) = if (swap) outH to outW else outW to outH
            r.getScaledFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, sw, sh)
          } else {
            r.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let {
              Bitmap.createScaledBitmap(it, outW, outH, true)
            }
          }
        } catch (_: Exception) {
          null
        }
        bitmap?.let {
          val file = File(dir, "thumb_${stamp}_$index.jpg")
          FileOutputStream(file).use { out -> it.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out) }
          val result = mapOf(
            "uri" to Uri.fromFile(file).toString(),
            "time" to t,
            "width" to it.width,
            "height" to it.height,
          )
          it.recycle()
          result
        }
      }
    } finally {
      r.release()
    }
  }

  fun openInput(context: Context, uri: Uri): InputStream =
    when (uri.scheme) {
      "file" -> File(uri.path!!).inputStream()
      else -> context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("Cannot open $uri")
    }

  /** Copies a video into the public gallery. Returns the gallery content:// URI. */
  fun saveToGallery(context: Context, value: String, album: String?): String {
    val uri = toUri(value)
    val name = (displayName(context, uri) ?: "trim_${System.currentTimeMillis()}.mp4")
    val folder = album?.takeIf { it.isNotBlank() } ?: "Trimmed"
    val resolver = context.contentResolver

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val values = ContentValues().apply {
        put(MediaStore.Video.Media.DISPLAY_NAME, name)
        put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
        put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/$folder")
        put(MediaStore.Video.Media.IS_PENDING, 1)
      }
      val collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      val item = resolver.insert(collection, values) ?: throw IllegalStateException("MediaStore insert failed")
      try {
        resolver.openOutputStream(item)?.use { out -> openInput(context, uri).use { it.copyTo(out) } }
          ?: throw IllegalStateException("Cannot write to gallery")
        values.clear()
        values.put(MediaStore.Video.Media.IS_PENDING, 0)
        resolver.update(item, values, null, null)
      } catch (e: Exception) {
        resolver.delete(item, null, null)
        throw e
      }
      return item.toString()
    }

    @Suppress("DEPRECATION")
    val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), folder)
    if (!dir.exists()) dir.mkdirs()
    val target = File(dir, name)
    openInput(context, uri).use { input -> FileOutputStream(target).use { input.copyTo(it) } }
    MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("video/mp4"), null)
    return Uri.fromFile(target).toString()
  }
}
