package com.universalvideotrim

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.TextureView
import android.widget.FrameLayout
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event

internal class PlayerEvent(surfaceId: Int, viewId: Int, private val name: String, private val data: WritableMap) :
  Event<PlayerEvent>(surfaceId, viewId) {
  override fun getEventName() = name
  override fun getEventData() = data
}

/** Minimal ExoPlayer view: TextureView + contain/cover layout, frame-exact seeking. */
@SuppressLint("ViewConstructor")
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class TrimPlayerView(private val reactContext: ThemedReactContext) : FrameLayout(reactContext), LifecycleEventListener {
  private val texture = TextureView(reactContext)
  private val handler = Handler(Looper.getMainLooper())
  private var player: ExoPlayer? = null
  private var source: String? = null
  private var resizeMode = "contain"
  private var muted = false
  private var progressIntervalMs = 50L
  private var videoW = 0
  private var videoH = 0
  private var loadedSent = false
  private var wasPlayingBeforePause = false

  private val progressTick = object : Runnable {
    override fun run() {
      val p = player ?: return
      sendProgress(p.currentPosition)
      if (p.isPlaying) handler.postDelayed(this, progressIntervalMs)
    }
  }

  private val listener = object : Player.Listener {
    override fun onIsPlayingChanged(isPlaying: Boolean) {
      dispatch("topPlayingChange", Arguments.createMap().apply { putBoolean("playing", isPlaying) })
      handler.removeCallbacks(progressTick)
      if (isPlaying) handler.post(progressTick) else player?.let { sendProgress(it.currentPosition) }
    }

    override fun onPlaybackStateChanged(state: Int) {
      val p = player ?: return
      if (state == Player.STATE_READY) maybeSendLoad(p)
      if (state == Player.STATE_ENDED) {
        dispatch("topEnd", Arguments.createMap().apply { putDouble("currentTime", p.currentPosition / 1000.0) })
      }
    }

    override fun onVideoSizeChanged(videoSize: VideoSize) {
      if (videoSize.width == 0 || videoSize.height == 0) return
      val rotated = videoSize.unappliedRotationDegrees == 90 || videoSize.unappliedRotationDegrees == 270
      val w = (videoSize.width * videoSize.pixelWidthHeightRatio).toInt()
      val h = videoSize.height
      videoW = if (rotated) h else w
      videoH = if (rotated) w else h
      layoutTexture()
      player?.let { maybeSendLoad(it) }
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
      if (reason == Player.DISCONTINUITY_REASON_SEEK) sendProgress(newPosition.positionMs)
    }

    override fun onPlayerError(error: PlaybackException) {
      dispatch("topError", Arguments.createMap().apply { putString("message", error.message ?: "Playback error") })
    }
  }

  init {
    setBackgroundColor(Color.BLACK)
    addView(texture, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    reactContext.addLifecycleEventListener(this)
  }

  private fun ensurePlayer(): ExoPlayer =
    player ?: ExoPlayer.Builder(context).build().also {
      it.setSeekParameters(SeekParameters.EXACT)
      it.setVideoTextureView(texture)
      it.addListener(listener)
      it.volume = if (muted) 0f else 1f
      it.repeatMode = Player.REPEAT_MODE_OFF
      player = it
    }

  fun setSource(value: String?) {
    if (value == source) return
    source = value
    loadedSent = false
    videoW = 0
    videoH = 0
    val p = ensurePlayer()
    if (value.isNullOrEmpty()) {
      p.stop()
      p.clearMediaItems()
      return
    }
    p.setMediaItem(MediaItem.fromUri(MediaHelpers.toUri(value)))
    p.playWhenReady = false
    p.prepare()
  }

  fun setResizeMode(value: String?) {
    resizeMode = value ?: "contain"
    layoutTexture()
  }

  fun setMuted(value: Boolean) {
    muted = value
    player?.volume = if (value) 0f else 1f
  }

  fun setProgressInterval(seconds: Double) {
    progressIntervalMs = (seconds * 1000).toLong().coerceAtLeast(16)
  }

  fun play() {
    val p = ensurePlayer()
    if (p.playbackState == Player.STATE_ENDED) p.seekTo(0)
    p.play()
  }

  fun pause() {
    player?.pause()
  }

  fun seek(seconds: Double) {
    val p = ensurePlayer()
    p.seekTo((seconds * 1000).toLong().coerceAtLeast(0))
    sendProgress(p.currentPosition)
  }

  fun release() {
    handler.removeCallbacksAndMessages(null)
    reactContext.removeLifecycleEventListener(this)
    player?.removeListener(listener)
    player?.release()
    player = null
  }

  override fun onHostResume() = Unit

  override fun onHostPause() {
    wasPlayingBeforePause = player?.isPlaying == true
    player?.pause()
  }

  override fun onHostDestroy() = release()

  private fun maybeSendLoad(p: ExoPlayer) {
    if (loadedSent || p.playbackState != Player.STATE_READY) return
    val duration = p.duration
    if (duration <= 0) return
    loadedSent = true
    dispatch("topLoad", Arguments.createMap().apply {
      putDouble("duration", duration / 1000.0)
      putDouble("width", videoW.toDouble())
      putDouble("height", videoH.toDouble())
    })
  }

  private fun sendProgress(positionMs: Long) {
    dispatch("topProgress", Arguments.createMap().apply { putDouble("currentTime", positionMs / 1000.0) })
  }

  private fun dispatch(name: String, data: WritableMap) {
    if (id == NO_ID) return
    val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(reactContext, id) ?: return
    dispatcher.dispatchEvent(PlayerEvent(UIManagerHelper.getSurfaceId(this), id, name, data))
  }

  // React Native does not lay out native children: do it ourselves.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    layoutTexture()
  }

  override fun requestLayout() {
    super.requestLayout()
    post { layoutTexture() }
  }

  private fun layoutTexture() {
    val w = width
    val h = height
    if (w == 0 || h == 0) return
    var tw = w
    var th = h
    if (videoW > 0 && videoH > 0) {
      val scale = if (resizeMode == "cover") {
        maxOf(w.toFloat() / videoW, h.toFloat() / videoH)
      } else {
        minOf(w.toFloat() / videoW, h.toFloat() / videoH)
      }
      tw = (videoW * scale).toInt()
      th = (videoH * scale).toInt()
    }
    val l = (w - tw) / 2
    val t = (h - th) / 2
    texture.measure(MeasureSpec.makeMeasureSpec(tw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(th, MeasureSpec.EXACTLY))
    texture.layout(l, t, l + tw, t + th)
    clipChildren = true
  }
}
