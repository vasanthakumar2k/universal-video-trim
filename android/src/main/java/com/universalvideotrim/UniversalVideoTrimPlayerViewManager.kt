package com.universalvideotrim

import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.UniversalVideoTrimPlayerViewManagerDelegate
import com.facebook.react.viewmanagers.UniversalVideoTrimPlayerViewManagerInterface

@ReactModule(name = UniversalVideoTrimPlayerViewManager.NAME)
class UniversalVideoTrimPlayerViewManager :
  SimpleViewManager<TrimPlayerView>(),
  UniversalVideoTrimPlayerViewManagerInterface<TrimPlayerView> {

  private val delegate = UniversalVideoTrimPlayerViewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<TrimPlayerView> = delegate

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext) = TrimPlayerView(context)

  override fun onDropViewInstance(view: TrimPlayerView) {
    view.release()
    super.onDropViewInstance(view)
  }

  @ReactProp(name = "source")
  override fun setSource(view: TrimPlayerView, value: String?) = view.setSource(value)

  @ReactProp(name = "resizeMode")
  override fun setResizeMode(view: TrimPlayerView, value: String?) = view.setResizeMode(value)

  @ReactProp(name = "muted")
  override fun setMuted(view: TrimPlayerView, value: Boolean) = view.setMuted(value)

  @ReactProp(name = "progressInterval", defaultDouble = 0.05)
  override fun setProgressInterval(view: TrimPlayerView, value: Double) = view.setProgressInterval(value)

  override fun play(view: TrimPlayerView) = view.play()

  override fun pause(view: TrimPlayerView) = view.pause()

  override fun seek(view: TrimPlayerView, time: Double) = view.seek(time)

  override fun receiveCommand(root: TrimPlayerView, commandId: String, args: ReadableArray?) {
    delegate.receiveCommand(root, commandId, args ?: com.facebook.react.bridge.Arguments.createArray())
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> =
    mutableMapOf(
      "topLoad" to mapOf("registrationName" to "onLoad"),
      "topProgress" to mapOf("registrationName" to "onProgress"),
      "topPlayingChange" to mapOf("registrationName" to "onPlayingChange"),
      "topEnd" to mapOf("registrationName" to "onEnd"),
      "topError" to mapOf("registrationName" to "onError"),
    )

  companion object {
    const val NAME = "UniversalVideoTrimPlayerView"
  }
}
