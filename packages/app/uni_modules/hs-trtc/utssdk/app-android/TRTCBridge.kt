package hs.trtc

import android.content.Context
import android.view.View
import android.view.ViewGroup
import io.dcloud.uts.console
import com.tencent.trtc.TRTCCloud
import com.tencent.trtc.TRTCCloudListener
import com.tencent.trtc.TRTCCloudDef
import com.tencent.liteav.device.TXDeviceManager
import com.tencent.rtmp.ui.TXCloudVideoView

/**
 * TRTC SDK 桥接类。
 * UTS 通过静态方法调用，所有 View 均使用 Application Context 创建，避免持有页面 Activity。
 */
class TRTCBridge private constructor() {

    companion object {

        private var cloud: TRTCCloud? = null
        private var appContext: Context? = null
        private var localPreviewView: TXCloudVideoView? = null
        private var frontCamera: Boolean = true

        private val remoteViewMap = mutableMapOf<String, TXCloudVideoView>()

        private var _onRemoteUserEnter: ((String) -> Unit)? = null
        private var _onRemoteUserLeave: ((String) -> Unit)? = null
        private var _onEnterRoom: ((Long) -> Unit)? = null
        private var _onExitRoom: ((Int) -> Unit)? = null
        private var _onUserVideoAvailable: ((String, Boolean) -> Unit)? = null
        private var _onError: ((Int, String) -> Unit)? = null

        @JvmStatic
        fun setOnRemoteUserEnter(callback: ((String) -> Unit)?) {
            _onRemoteUserEnter = callback
        }

        @JvmStatic
        fun setOnRemoteUserLeave(callback: ((String) -> Unit)?) {
            _onRemoteUserLeave = callback
        }

        @JvmStatic
        fun setOnEnterRoom(callback: ((Long) -> Unit)?) {
            _onEnterRoom = callback
        }

        @JvmStatic
        fun setOnExitRoom(callback: ((Int) -> Unit)?) {
            _onExitRoom = callback
        }

        @JvmStatic
        fun setOnUserVideoAvailable(callback: ((String, Boolean) -> Unit)?) {
            _onUserVideoAvailable = callback
        }

        @JvmStatic
        fun setOnError(callback: ((Int, String) -> Unit)?) {
            _onError = callback
        }

        private val listener = object : TRTCCloudListener() {
            override fun onRemoteUserEnterRoom(userId: String?) {
                if (userId == null) return
                val callback = _onRemoteUserEnter ?: return
                callback(userId)
            }

            override fun onRemoteUserLeaveRoom(userId: String?, reason: Int) {
                if (userId == null) return
                removeRemoteView(userId)
                val callback = _onRemoteUserLeave ?: return
                callback(userId)
            }

            override fun onEnterRoom(result: Long) {
                val callback = _onEnterRoom ?: return
                callback(result)
            }

            override fun onExitRoom(reason: Int) {
                val callback = _onExitRoom ?: return
                callback(reason)
            }

            override fun onUserVideoAvailable(userId: String?, available: Boolean) {
                if (userId == null) return
                val callback = _onUserVideoAvailable ?: return
                callback(userId, available)
            }

            override fun onError(errCode: Int, errMsg: String?, extraInfo: android.os.Bundle?) {
                emitError(errCode, errMsg ?: "")
            }

            override fun onWarning(warningCode: Int, warningMsg: String?, extraInfo: android.os.Bundle?) {
                console.log("TRTCBridge: onWarning, code=" + warningCode + ", msg=" + (warningMsg ?: ""))
            }

            override fun onFirstVideoFrame(userId: String?, streamType: Int, width: Int, height: Int) {
                console.log("TRTCBridge: onFirstVideoFrame, userId=" + (userId ?: "local") + ", streamType=" + streamType)
            }

            override fun onConnectionLost() {
                console.log("TRTCBridge: onConnectionLost")
            }

            override fun onTryToReconnect() {
                console.log("TRTCBridge: onTryToReconnect")
            }

            override fun onConnectionRecovery() {
                console.log("TRTCBridge: onConnectionRecovery")
            }
        }

        private fun emitError(code: Int, message: String) {
            val callback = _onError ?: return
            try {
                callback(code, message)
            } catch (_: Exception) {
                // 原生回调不能因调用方异常而中断 SDK 事件分发。
            }
        }

        private fun removeViewFromParent(view: View?) {
            if (view == null) return
            val parent = view.parent
            if (parent is ViewGroup) {
                parent.removeView(view)
            }
        }

        private fun removeRemoteView(userId: String) {
            val view = remoteViewMap.remove(userId)
            removeViewFromParent(view)
            view?.removeAllViews()
        }

        private fun clearCallbacks() {
            _onRemoteUserEnter = null
            _onRemoteUserLeave = null
            _onEnterRoom = null
            _onExitRoom = null
            _onUserVideoAvailable = null
            _onError = null
        }

        @JvmStatic
        fun init(context: Context) {
            if (cloud != null) return
            val applicationContext = context.applicationContext
            try {
                val instance = TRTCCloud.sharedInstance(applicationContext)
                cloud = instance
                appContext = applicationContext
                instance.addListener(listener)
                console.log("TRTCBridge: init 成功, SDK=" + TRTCCloud.getSDKVersion())
            } catch (e: Exception) {
                try {
                    cloud?.removeListener(listener)
                    TRTCCloud.destroySharedInstance()
                } catch (_: Exception) {
                }
                cloud = null
                appContext = null
                console.log("TRTCBridge: init 失败 - " + e.message)
            }
        }

        @JvmStatic
        fun isCloudReady(): Boolean {
            return cloud != null
        }

        @JvmStatic
        fun enterRoom(sdkAppId: Int, userId: String, userSig: String, roomId: Int) {
            val instance = cloud ?: return
            try {
                val params = TRTCCloudDef.TRTCParams()
                params.sdkAppId = sdkAppId
                params.userId = userId
                params.userSig = userSig
                params.roomId = roomId
                instance.enterRoom(params, TRTCCloudDef.TRTC_APP_SCENE_VIDEOCALL)
            } catch (e: Exception) {
                emitError(-1, "进入房间失败 - " + e.message)
            }
        }

        /**
         * 只发起退房。资源销毁由 UTS 在 onExitRoom 返回后执行，超时场景也会兜底销毁。
         */
        @JvmStatic
        fun exitRoom() {
            val instance = cloud ?: return
            try {
                instance.exitRoom()
            } catch (e: Exception) {
                emitError(-1, "离开房间失败 - " + e.message)
            }
        }

        @JvmStatic
        fun getOrCreateLocalView(context: Context): TXCloudVideoView? {
            if (localPreviewView == null) {
                try {
                    val viewContext = appContext ?: context.applicationContext
                    localPreviewView = TXCloudVideoView(viewContext)
                    localPreviewView?.layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                } catch (e: Exception) {
                    console.log("TRTCBridge: 创建本地预览 View 失败 - " + e.message)
                }
            }
            return localPreviewView
        }

        @JvmStatic
        fun removeLocalViewFromParent() {
            removeViewFromParent(localPreviewView)
        }

        @JvmStatic
        fun startLocalPreview(frontCamera: Boolean) {
            val instance = cloud ?: return
            val view = localPreviewView ?: return
            try {
                instance.startLocalPreview(frontCamera, view)
                this.frontCamera = frontCamera
            } catch (e: Exception) {
                emitError(-1, "启动本地预览失败 - " + e.message)
            }
        }

        @JvmStatic
        fun startLocalPreviewInContainer(container: ViewGroup) {
            if (localPreviewView == null) {
                try {
                    val viewContext = appContext ?: container.context
                    localPreviewView = TXCloudVideoView(viewContext)
                    localPreviewView?.layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                } catch (e: Exception) {
                    emitError(-1, "创建本地预览 View 失败 - " + e.message)
                    return
                }
            }

            val view = localPreviewView ?: return
            val currentParent = view.parent
            if (currentParent is ViewGroup && currentParent !== container) {
                currentParent.removeView(view)
            }
            if (view.parent == null) {
                container.addView(view)
            }
            startLocalPreview(frontCamera)
        }

        @JvmStatic
        fun stopLocalPreview() {
            val instance = cloud ?: return
            try {
                instance.stopLocalPreview()
            } catch (e: Exception) {
                emitError(-1, "停止本地预览失败 - " + e.message)
            }
        }

        /**
         * 关闭本地视频发布并停止预览；重新开启时恢复预览。
         */
        @JvmStatic
        fun setLocalVideoEnabled(enabled: Boolean) {
            val instance = cloud ?: return
            try {
                instance.muteLocalVideo(TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, !enabled)
            } catch (e: Exception) {
                emitError(-1, "设置本地视频状态失败 - " + e.message)
            }
            if (!enabled) {
                stopLocalPreview()
            }
        }

        /**
         * 前后摄像头切换。TXDeviceManager 需要明确的前后置参数。
         */
        @JvmStatic
        fun toggleCamera() {
            val instance = cloud ?: return
            try {
                val manager: TXDeviceManager = instance.deviceManager
                val nextFrontCamera = !manager.isFrontCamera()
                manager.switchCamera(nextFrontCamera)
                frontCamera = nextFrontCamera
            } catch (e: Exception) {
                emitError(-1, "切换摄像头失败 - " + e.message)
            }
        }

        @JvmStatic
        fun startRemoteView(userId: String, container: ViewGroup) {
            val instance = cloud ?: return
            try {
                var view = remoteViewMap[userId]
                if (view == null) {
                    val viewContext = appContext ?: container.context
                    view = TXCloudVideoView(viewContext)
                    view.layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    remoteViewMap[userId] = view
                }

                val currentParent = view.parent
                if (currentParent is ViewGroup && currentParent !== container) {
                    currentParent.removeView(view)
                }
                if (view.parent == null) {
                    container.addView(view)
                }
                instance.startRemoteView(userId, TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, view)
            } catch (e: Exception) {
                emitError(-1, "绑定远端视频失败 - " + e.message)
            }
        }

        @JvmStatic
        fun stopRemoteView(userId: String) {
            try {
                cloud?.stopRemoteView(userId, TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG)
            } catch (_: Exception) {
            }
            removeRemoteView(userId)
        }

        /**
         * 静音只暂停发布，不停止麦克风采集；退房和 destroy 才停止采集。
         */
        @JvmStatic
        fun setLocalAudioMuted(muted: Boolean) {
            val instance = cloud ?: return
            try {
                if (!muted) {
                    instance.startLocalAudio(TRTCCloudDef.TRTC_AUDIO_QUALITY_DEFAULT)
                }
                instance.muteLocalAudio(muted)
            } catch (e: Exception) {
                emitError(-1, "设置麦克风状态失败 - " + e.message)
            }
        }

        @JvmStatic
        fun startLocalAudio() {
            val instance = cloud ?: return
            try {
                instance.startLocalAudio(TRTCCloudDef.TRTC_AUDIO_QUALITY_DEFAULT)
            } catch (e: Exception) {
                emitError(-1, "启动麦克风采集失败 - " + e.message)
            }
        }

        @JvmStatic
        fun stopLocalAudio() {
            try {
                cloud?.stopLocalAudio()
            } catch (_: Exception) {
            }
        }

        /**
         * 幂等释放：先解绑 SDK 监听，再销毁实例、移除 View、清空静态引用和回调。
         */
        @JvmStatic
        fun destroy() {
            val instance = cloud
            try {
                instance?.removeListener(listener)
            } catch (_: Exception) {
            }
            try {
                instance?.stopLocalPreview()
                instance?.stopLocalAudio()
            } catch (_: Exception) {
            }
            try {
                TRTCCloud.destroySharedInstance()
            } catch (_: Exception) {
            }

            removeViewFromParent(localPreviewView)
            localPreviewView?.removeAllViews()
            localPreviewView = null
            frontCamera = true

            for (view in remoteViewMap.values) {
                removeViewFromParent(view)
                view.removeAllViews()
            }
            remoteViewMap.clear()

            cloud = null
            appContext = null
            clearCallbacks()
        }
    }
}
