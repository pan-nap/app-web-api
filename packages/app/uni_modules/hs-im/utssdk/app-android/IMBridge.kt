package hs.im

import android.content.Context
import com.tencent.imsdk.v2.V2TIMMessageReceipt
import io.dcloud.uts.console
import com.tencent.imsdk.v2.V2TIMManager
import com.tencent.imsdk.v2.V2TIMSDKConfig
import com.tencent.imsdk.v2.V2TIMCallback
import com.tencent.imsdk.v2.V2TIMMessage
import com.tencent.imsdk.v2.V2TIMImageElem
import com.tencent.imsdk.v2.V2TIMSDKListener
import com.tencent.imsdk.v2.V2TIMAdvancedMsgListener
import com.tencent.imsdk.v2.V2TIMSendCallback
import com.tencent.imsdk.v2.V2TIMOfflinePushInfo
import com.tencent.imsdk.v2.V2TIMValueCallback
import com.tencent.imsdk.v2.V2TIMConversation
import com.tencent.imsdk.v2.V2TIMConversationListener
import com.tencent.imsdk.v2.V2TIMConversationListFilter
import com.tencent.imsdk.v2.V2TIMConversationResult
import org.json.JSONObject

private data class CachedMessage(
    val msgId: String,
    val sender: String,
    val type: Int,
    val text: String,
    val extra: String,
    val extension: String,
    val timestamp: Long,
    val isSelf: Boolean
)

private data class ConversationRecord(
    val conversationId: String,
    var avatar: String,
    var nickname: String,
    var lastMessage: CachedMessage?,
    var lastMessageTime: Long,
    var unreadCount: Int,
    var hasCustomAvatar: Boolean = false,
    var hasCustomNickname: Boolean = false
)

/**
 * 腾讯 IM SDK 桥接类
 * 直接使用 V2TIMManager SDK 类（自定义基座下编译通过）。
 * UTS 端直接调用本类的静态方法，无需反射。
 *
 * 包名 hs.im —— UTS 中通过 import { IMBridge } from 'hs.im' 导入。
 */
class IMBridge private constructor() {

    companion object {

        // ========== 消息类型常量 ==========
        const val MSG_TYPE_TEXT = 0
        const val MSG_TYPE_IMAGE = 1
        const val MSG_TYPE_VIDEO = 2
        const val MSG_TYPE_VOICE = 3
        const val MSG_TYPE_CUSTOM = 4

        private var manager: V2TIMManager? = null
        private var _isLoggedIn: Boolean = false
        private var _currentUserId: String = ""
        private var _context: Context? = null

        // 本地消息缓存（用于 loadMessages / getMessageList 返回历史记录）
        private val _localMessages = mutableListOf<V2TIMMessage>()
        // 消息 ID → V2TIMMessage 映射（用于删除/撤回/已读回执）
        private val _messageCache = mutableMapOf<String, V2TIMMessage>()
        // 分页游标：userId → lastMsg
        private val _lastMsgForPagination = mutableMapOf<String, V2TIMMessage>()
        private val _messageIdAliases = mutableMapOf<String, String>()
        private val _conversations = mutableMapOf<String, ConversationRecord>()
        private const val CONVERSATION_STORE_PREFIX = "hs_im_c2c_conversations_"

        // ========== 回调 ==========
        private var _onKickedOffline: (() -> Unit)? = null
        private var _onUserSigExpired: (() -> Unit)? = null
        private var _onConnecting: (() -> Unit)? = null
        private var _onConnectSuccess: (() -> Unit)? = null
        private var _onConnectFailed: ((Int, String) -> Unit)? = null
        // (msgId, sender, type, text, extra, extension, timestamp, isSelf)
        private var _onMessageReceived: ((String, String, Int, String, String, String, Long, Boolean) -> Unit)? = null
        private var _onMessageRevoked: ((String) -> Unit)? = null
        private var _onLoginSuccess: (() -> Unit)? = null
        private var _onLoginFailed: ((Int, String) -> Unit)? = null
        private var _onLogoutSuccess: (() -> Unit)? = null
        private var _onMessageSendSuccess: ((String, String) -> Unit)? = null
        private var _onMessageSendFailed: ((String, Int, String) -> Unit)? = null
        private var _onC2CConversationChanged: ((String, String, String, String, String, Int, String, String, String, Long, Boolean, Int) -> Unit)? = null
        private var _onC2CConversationRemoved: ((String) -> Unit)? = null
        private var advancedMsgListener: V2TIMAdvancedMsgListener? = null
        private var sdkListener: V2TIMSDKListener? = null
        private var conversationListener: V2TIMConversationListener? = null
        // 最近一次视频消息的封面路径（供 UTS 层在创建本地消息时使用）
        private var _lastVideoSnapshotPath: String = ""

        // ---------- 回调注册方法 ----------

        @JvmStatic
        fun setOnKickedOffline(cb: (() -> Unit)?) { _onKickedOffline = cb }

        @JvmStatic
        fun setOnUserSigExpired(cb: (() -> Unit)?) { _onUserSigExpired = cb }

        @JvmStatic
        fun setOnConnecting(cb: (() -> Unit)?) { _onConnecting = cb }

        @JvmStatic
        fun setOnConnectSuccess(cb: (() -> Unit)?) { _onConnectSuccess = cb }

        @JvmStatic
        fun setOnConnectFailed(cb: ((Int, String) -> Unit)?) { _onConnectFailed = cb }

        @JvmStatic
        fun setOnMessageReceived(cb: ((String, String, Int, String, String, String, Long, Boolean) -> Unit)?) {
            _onMessageReceived = cb
        }

        @JvmStatic
        fun setOnMessageRevoked(cb: ((String) -> Unit)?) { _onMessageRevoked = cb }

        @JvmStatic
        fun setOnLoginSuccess(cb: (() -> Unit)?) { _onLoginSuccess = cb }

        @JvmStatic
        fun setOnLoginFailed(cb: ((Int, String) -> Unit)?) { _onLoginFailed = cb }

        @JvmStatic
        fun setOnLogoutSuccess(cb: (() -> Unit)?) { _onLogoutSuccess = cb }

        @JvmStatic
        fun setOnMessageSendSuccess(cb: ((String, String) -> Unit)?) { _onMessageSendSuccess = cb }

        @JvmStatic
        fun setOnMessageSendFailed(cb: ((String, Int, String) -> Unit)?) { _onMessageSendFailed = cb }

        @JvmStatic
        fun setOnC2CConversationChanged(cb: ((String, String, String, String, String, Int, String, String, String, Long, Boolean, Int) -> Unit)?) {
            _onC2CConversationChanged = cb
        }

        @JvmStatic
        fun setOnC2CConversationRemoved(cb: ((String) -> Unit)?) { _onC2CConversationRemoved = cb }

        // ========== 工具方法 ==========

        private fun getMessageType(msg: V2TIMMessage): Int {
            return when {
                msg.textElem != null -> MSG_TYPE_TEXT
                msg.imageElem != null -> MSG_TYPE_IMAGE
                msg.videoElem != null -> MSG_TYPE_VIDEO
                msg.soundElem != null -> MSG_TYPE_VOICE
                msg.customElem != null -> MSG_TYPE_CUSTOM
                else -> MSG_TYPE_TEXT
            }
        }

        private fun getMessageText(msg: V2TIMMessage): String {
            val elem = msg.textElem
            if (elem != null) return elem.text ?: ""
            val custom = msg.customElem
            if (custom != null) return custom.description ?: "[自定义消息]"
            return ""
        }

        /** 获取消息的附加数据（图片路径/视频路径/语音路径/自定义数据等） */
        private fun getMessageExtra(msg: V2TIMMessage): String {
            return when {
                msg.imageElem != null -> {
                    val img = msg.imageElem
                    val local = img.path ?: ""
                    if (local.isNotEmpty()) {
                        local
                    } else {
                        // 历史消息/重启后 path 为空，回退 imageList 中的远端 URL
                        val images = img.imageList ?: mutableListOf()
                        val pick = images.firstOrNull { it.type == V2TIMImageElem.V2TIM_IMAGE_TYPE_LARGE }
                            ?: images.firstOrNull { it.type == V2TIMImageElem.V2TIM_IMAGE_TYPE_ORIGIN }
                            ?: images.firstOrNull { it.type == V2TIMImageElem.V2TIM_IMAGE_TYPE_THUMB }
                            ?: images.firstOrNull()
                        pick?.url ?: ""
                    }
                }
                msg.videoElem != null -> {
                    val v = msg.videoElem
                    (v.videoPath ?: "") + "|" + (v.snapshotPath ?: "") + "|" + v.duration
                }
                msg.soundElem != null -> {
                    val s = msg.soundElem
                    (s.path ?: "") + "|" + s.duration
                }
                msg.customElem != null -> {
                    val c = msg.customElem
                    val bytes = c.data
                    if (bytes != null) String(bytes, Charsets.UTF_8) else ""
                }
                else -> ""
            }
        }

        private fun getMessageExtension(msg: V2TIMMessage): String {
            val bytes = msg.customElem?.extension ?: return ""
            return if (bytes.isNotEmpty()) String(bytes, Charsets.UTF_8) else ""
        }

        private fun toCachedMessage(msg: V2TIMMessage): CachedMessage {
            val sender = msg.sender ?: ""
            return CachedMessage(
                msgId = msg.msgID ?: "",
                sender = sender,
                type = getMessageType(msg),
                text = getMessageText(msg),
                extra = getMessageExtra(msg),
                extension = getMessageExtension(msg),
                timestamp = msg.timestamp,
                isSelf = sender == _currentUserId
            )
        }

        private fun emitMessage(msg: V2TIMMessage) {
            val cached = toCachedMessage(msg)
            _onMessageReceived?.invoke(
                cached.msgId, cached.sender, cached.type, cached.text, cached.extra,
                cached.extension, cached.timestamp, cached.isSelf
            )
        }

        /** 缓存消息并按真实 ID 去重；临时 ID 保留别名用于删除/撤回/回执。 */
        private fun cacheMessage(msg: V2TIMMessage) {
            val id = msg.msgID ?: return
            if (id.isEmpty()) return
            val aliases = mutableListOf<String>()
            for ((tempId, realId) in _messageIdAliases) {
                if (realId == id) aliases.add(tempId)
            }
            if (_messageCache.containsKey(id)) {
                _messageCache[id] = msg
                return
            }
            _messageCache[id] = msg
            _localMessages.add(msg)
            for (tempId in aliases) {
                val index = _localMessages.indexOfFirst { it.msgID == tempId }
                if (index >= 0) _localMessages.removeAt(index)
            }
        }

        private fun replaceMessageId(tempMsgId: String, realMsgId: String, msg: V2TIMMessage) {
            if (tempMsgId.isEmpty()) return
            if (tempMsgId == realMsgId) {
                cacheMessage(msg)
                return
            }
            _messageCache.remove(tempMsgId)
            _localMessages.removeAll { it.msgID == tempMsgId }
            _messageIdAliases[tempMsgId] = realMsgId
            cacheMessage(msg)
        }

        private fun resolveMessage(msgId: String): V2TIMMessage? {
            val realId = _messageIdAliases[msgId]
            return if (realId != null) _messageCache[realId] else _messageCache[msgId]
        }

        private fun dispatchConversation(
            record: ConversationRecord,
            callback: (String, String, String, String, String, Int, String, String, String, Long, Boolean, Int) -> Unit
        ) {
            val message = record.lastMessage
            if (message == null) {
                callback(
                    record.conversationId, record.avatar, record.nickname, "", "", 0,
                    "", "", "", record.lastMessageTime, false, record.unreadCount
                )
            } else {
                callback(
                    record.conversationId, record.avatar, record.nickname,
                    message.msgId, message.sender, message.type, message.text, message.extra,
                    message.extension, message.timestamp, message.isSelf, record.unreadCount
                )
            }
        }

        private fun emitConversation(record: ConversationRecord) {
            val callback = _onC2CConversationChanged ?: return
            dispatchConversation(record, callback)
        }

        private fun updateConversationFromMessage(msg: V2TIMMessage, incrementUnread: Boolean) {
            if ((msg.groupID ?: "").isNotEmpty()) return
            val sender = msg.sender ?: ""
            val peerId = if (sender == _currentUserId) (msg.userID ?: "") else sender
            if (peerId.isEmpty() || sender.isEmpty()) return
            val cached = toCachedMessage(msg)
            val previous = _conversations[peerId]
            if (previous != null && cached.timestamp < previous.lastMessageTime) return
            val unreadCount = if (incrementUnread && !cached.isSelf) (previous?.unreadCount ?: 0) + 1 else (previous?.unreadCount ?: 0)
            val record = ConversationRecord(
                conversationId = peerId,
                avatar = if (previous?.hasCustomAvatar == true) previous.avatar
                    else msg.faceUrl?.takeIf { it.isNotEmpty() } ?: previous?.avatar ?: "",
                nickname = if (previous?.hasCustomNickname == true) previous.nickname
                    else msg.nickName?.takeIf { it.isNotEmpty() }
                        ?: msg.friendRemark?.takeIf { it.isNotEmpty() } ?: previous?.nickname ?: peerId,
                lastMessage = cached,
                lastMessageTime = cached.timestamp,
                unreadCount = unreadCount,
                hasCustomAvatar = previous?.hasCustomAvatar ?: false,
                hasCustomNickname = previous?.hasCustomNickname ?: false
            )
            _conversations[peerId] = record
            persistConversations()
            emitConversation(record)
        }

        private fun updateConversation(conversation: V2TIMConversation) {
            if (conversation.type != V2TIMConversation.V2TIM_C2C) return
            val id = conversation.userID ?: conversation.conversationID ?: return
            if (id.isEmpty()) return
            val lastMessage = conversation.lastMessage
            val latestCached = if (lastMessage != null) toCachedMessage(lastMessage) else null
            val previous = _conversations[id]
            val useLastMessage = latestCached != null && (previous?.lastMessageTime ?: 0L) <= latestCached.timestamp
            val record = ConversationRecord(
                conversationId = id,
                avatar = if (previous?.hasCustomAvatar == true) previous.avatar
                    else conversation.faceUrl?.takeIf { it.isNotEmpty() } ?: previous?.avatar ?: "",
                nickname = if (previous?.hasCustomNickname == true) previous.nickname
                    else conversation.showName?.takeIf { it.isNotEmpty() } ?: previous?.nickname ?: id,
                lastMessage = if (useLastMessage) latestCached else previous?.lastMessage,
                lastMessageTime = if (useLastMessage) latestCached?.timestamp ?: 0L else previous?.lastMessageTime ?: 0L,
                unreadCount = conversation.unreadCount,
                hasCustomAvatar = previous?.hasCustomAvatar ?: false,
                hasCustomNickname = previous?.hasCustomNickname ?: false
            )
            _conversations[id] = record
            if (lastMessage != null) cacheMessage(lastMessage)
            persistConversations()
            emitConversation(record)
        }

        private fun conversationStoreKey(): String {
            return CONVERSATION_STORE_PREFIX + _currentUserId
        }

        private fun persistConversations() {
            val context = _context ?: return
            if (_currentUserId.isEmpty()) return
            val root = JSONObject()
            for (record in _conversations.values) {
                val item = JSONObject()
                item.put("avatar", record.avatar)
                item.put("nickname", record.nickname)
                item.put("lastMessageTime", record.lastMessageTime)
                item.put("unreadCount", record.unreadCount)
                item.put("hasCustomAvatar", record.hasCustomAvatar)
                item.put("hasCustomNickname", record.hasCustomNickname)
                val message = record.lastMessage
                if (message != null) {
                    val messageJson = JSONObject()
                    messageJson.put("msgId", message.msgId)
                    messageJson.put("sender", message.sender)
                    messageJson.put("type", message.type)
                    messageJson.put("text", message.text)
                    messageJson.put("extra", message.extra)
                    messageJson.put("extension", message.extension)
                    messageJson.put("timestamp", message.timestamp)
                    messageJson.put("isSelf", message.isSelf)
                    item.put("lastMessage", messageJson)
                }
                root.put(record.conversationId, item)
            }
            context.getSharedPreferences(CONVERSATION_STORE_PREFIX, Context.MODE_PRIVATE)
                .edit().putString(conversationStoreKey(), root.toString()).apply()
        }

        private fun loadConversations() {
            _conversations.clear()
            val context = _context ?: return
            if (_currentUserId.isEmpty()) return
            val serialized = context.getSharedPreferences(CONVERSATION_STORE_PREFIX, Context.MODE_PRIVATE)
                .getString(conversationStoreKey(), "{}") ?: "{}"
            try {
                val root = JSONObject(serialized)
                for (id in root.keys()) {
                    val item = root.optJSONObject(id) ?: continue
                    val messageJson = item.optJSONObject("lastMessage")
                    val message = if (messageJson != null) CachedMessage(
                        msgId = messageJson.optString("msgId"),
                        sender = messageJson.optString("sender"),
                        type = messageJson.optInt("type"),
                        text = messageJson.optString("text"),
                        extra = messageJson.optString("extra"),
                        extension = messageJson.optString("extension"),
                        timestamp = messageJson.optLong("timestamp"),
                        isSelf = messageJson.optBoolean("isSelf")
                    ) else null
                    _conversations[id] = ConversationRecord(
                        conversationId = id,
                        avatar = item.optString("avatar"),
                        nickname = item.optString("nickname", id),
                        lastMessage = message,
                        lastMessageTime = item.optLong("lastMessageTime"),
                        unreadCount = item.optInt("unreadCount"),
                        hasCustomAvatar = item.optBoolean("hasCustomAvatar"),
                        hasCustomNickname = item.optBoolean("hasCustomNickname")
                    )
                }
            } catch (e: Exception) {
                console.log("IMBridge: 读取会话索引失败 - " + e.message)
            }
        }

        private fun clearAccountState() {
            _localMessages.clear()
            _messageCache.clear()
            _messageIdAliases.clear()
            _lastMsgForPagination.clear()
            _conversations.clear()
        }

        // ========== 初始化 ==========

        @JvmStatic
        fun init(context: Context, sdkAppId: Long): Boolean {
            if (manager != null) {
                console.log("IMBridge: 已初始化，跳过")
                return true
            }
            try {
                val mgr = V2TIMManager.getInstance()
                val config = V2TIMSDKConfig()
                val ok = mgr.initSDK(context, sdkAppId.toInt(), config)
                if (!ok) {
                    console.log("IMBridge: init 失败, sdkAppId=" + sdkAppId)
                    return false
                }
                manager = mgr
                _context = context
                console.log("IMBridge: init 结果=true, sdkAppId=" + sdkAppId)
                registerListeners(mgr)
                return true
            } catch (e: Exception) {
                console.log("IMBridge: init 异常 - " + e.message)
                return false
            }
        }

        @JvmStatic
        fun isInitialized(): Boolean = manager != null

        // ========== 登录 / 登出 ==========

        @JvmStatic
        fun login(userId: String, userSig: String): Boolean {
            val mgr = manager ?: return false
            if (_isLoggedIn) {
                mgr.logout(null)
                _isLoggedIn = false
                _currentUserId = ""
            }
            mgr.login(userId, userSig, object : V2TIMCallback {
                override fun onSuccess() {
                    console.log("IMBridge: 登录成功 userId=" + userId)
                    _isLoggedIn = true
                    _currentUserId = userId
                    loadConversations()
                    _onLoginSuccess?.invoke()
                }
                override fun onError(code: Int, desc: String?) {
                    val msg = desc ?: "未知错误"
                    console.log("IMBridge: 登录失败 code=" + code + ", desc=" + msg)
                    _onLoginFailed?.invoke(code, msg)
                }
            })
            return true
        }

        @JvmStatic
        fun logout(): Boolean {
            val mgr = manager ?: return false
            mgr.logout(object : V2TIMCallback {
                override fun onSuccess() {
                    console.log("IMBridge: 登出成功")
                    persistConversations()
                    _isLoggedIn = false
                    _currentUserId = ""
                    clearAccountState()
                    _onLogoutSuccess?.invoke()
                }
                override fun onError(code: Int, desc: String?) {
                    persistConversations()
                    _isLoggedIn = false
                    _currentUserId = ""
                    clearAccountState()
                    _onLogoutSuccess?.invoke()
                }
            })
            return true
        }

        @JvmStatic
        fun isLoggedIn(): Boolean = _isLoggedIn

        @JvmStatic
        fun getCurrentUserId(): String = _currentUserId

        // ========== 消息发送 ==========

        /** 内部：发送 V2TIMMessage，返回临时 msgId；创建/调用失败时返回空串并回调。 */
        private fun sendMessageInternal(msg: V2TIMMessage?, toUserId: String): String {
            val mgr = manager
            if (msg == null || !_isLoggedIn || mgr == null || toUserId.isEmpty()) {
                _onMessageSendFailed?.invoke("", -1, "消息创建失败或当前未登录")
                return ""
            }
            var msgId = msg.msgID ?: ""
            if (msgId.isEmpty()) {
                msgId = java.util.UUID.randomUUID().toString()
                console.log("IMBridge: 生成临时 msgId=" + msgId)
            }
            cacheMessage(msg)
            return try {
                V2TIMManager.getMessageManager().sendMessage(
                    msg, toUserId, "", V2TIMMessage.V2TIM_PRIORITY_DEFAULT, false, null,
                    object : V2TIMSendCallback<V2TIMMessage> {
                        override fun onSuccess(message: V2TIMMessage) {
                            val realMsgId = message.msgID?.takeIf { it.isNotEmpty() } ?: msgId
                            console.log("IMBridge: 消息发送成功 tempMsgId=" + msgId + ", realMsgId=" + realMsgId)
                            replaceMessageId(msgId, realMsgId, message)
                            updateConversationFromMessage(message, false)
                            _onMessageSendSuccess?.invoke(msgId, realMsgId)
                        }
                        override fun onError(code: Int, desc: String?) {
                            val error = desc ?: "未知错误"
                            console.log("IMBridge: 消息发送失败 tempMsgId=" + msgId + ", code=" + code + ", desc=" + error)
                            _onMessageSendFailed?.invoke(msgId, code, error)
                        }
                        override fun onProgress(progress: Int) {}
                    })
                msgId
            } catch (e: Exception) {
                val error = e.message ?: "发送异常"
                _onMessageSendFailed?.invoke(msgId, -1, error)
                ""
            }
        }

        @JvmStatic
        fun sendTextMessage(toUserId: String, text: String): String {
            if (text.isEmpty()) {
                _onMessageSendFailed?.invoke("", -1, "文本不能为空")
                return ""
            }
            val msg = V2TIMManager.getMessageManager().createTextMessage(text)
            console.log("IMBridge: 发送文本消息 to=" + toUserId + ", text=" + text)
            return sendMessageInternal(msg, toUserId)
        }

        @JvmStatic
        fun sendImageMessage(toUserId: String, imagePath: String): String {
            console.log("IMBridge: sendImageMessage 开始, to=" + toUserId + ", path=" + imagePath)
            if (imagePath.isEmpty()) {
                console.error("IMBridge: 图片路径为空")
                _onMessageSendFailed?.invoke("", -1, "图片路径为空")
                return ""
            }
            val realPath = if (imagePath.startsWith("file://")) imagePath.substring(7) else imagePath
            val msg = V2TIMManager.getMessageManager().createImageMessage(realPath)
            console.log("IMBridge: createImageMessage 结果, msg=" + msg + ", msgId=" + (msg?.msgID ?: "null"))
            if (msg == null) {
                console.error("IMBridge: createImageMessage 返回 null, 路径可能无效: " + imagePath)
                _onMessageSendFailed?.invoke("", -1, "图片消息创建失败")
                return ""
            }
            console.log("IMBridge: 发送图片消息=>>> to=" + toUserId + ", path=" + imagePath)
            return sendMessageInternal(msg, toUserId)
        }

        @JvmStatic
        fun sendVideoMessage(toUserId: String, videoPath: String, videoType: Int, duration: Int, snapshotPath: String): String {
            if (videoPath.isEmpty()) {
                _onMessageSendFailed?.invoke("", -1, "视频路径为空")
                return ""
            }
            val realVideoPath = if (videoPath.startsWith("file://")) videoPath.substring(7) else videoPath
            // 验证视频文件存在
            val videoFile = java.io.File(realVideoPath)
            if (!videoFile.exists() || videoFile.length() == 0L) {
                console.log("IMBridge: 视频文件不存在或为空, path=" + realVideoPath)
                _onMessageSendFailed?.invoke("", -1, "视频文件不存在或为空")
                return ""
            }
            var realSnapshotPath = if (snapshotPath.startsWith("file://")) snapshotPath.substring(7) else snapshotPath
            if (realSnapshotPath.isEmpty()) {
                realSnapshotPath = generateVideoSnapshot(realVideoPath)
                console.log("IMBridge: 自动生成封面 snapshot=" + realSnapshotPath)
            }
            // 验证封面文件存在
            if (realSnapshotPath.isNotEmpty()) {
                val snapFile = java.io.File(realSnapshotPath)
                if (!snapFile.exists() || snapFile.length() == 0L) {
                    console.log("IMBridge: 封面文件无效（不存在或为空），重新生成")
                    realSnapshotPath = generateVideoSnapshot(realVideoPath)
                }
            }
            // 提取视频文件扩展名作为 type
            val fileExt = videoFile.extension.ifEmpty { "mp4" }
            console.log("IMBridge: createVideoMessage realPath=" + realVideoPath + ", snapshot=" + realSnapshotPath + ", duration=" + duration + ", type=" + fileExt)
            // 参数顺序：(videoFilePath, type, duration, snapshotFilePath)
            val msg = V2TIMManager.getMessageManager().createVideoMessage(realVideoPath, fileExt, duration, realSnapshotPath)
            val msgResult = if (msg == null) "null" else "success"
            console.log("IMBridge: createVideoMessage result=" + msgResult)
            if (msg != null && realSnapshotPath.isNotEmpty()) {
                _lastVideoSnapshotPath = realSnapshotPath
            }
            console.log("IMBridge: 发送视频消息 to=" + toUserId + ", path=" + videoPath)
            return sendMessageInternal(msg, toUserId)
        }

        @JvmStatic
        fun getLastVideoSnapshotPath(): String = _lastVideoSnapshotPath

        private fun generateVideoSnapshot(videoPath: String): String {
            try {
                // 优先使用 MediaMetadataRetriever（兼容 Android 10+）
                var bitmap: android.graphics.Bitmap? = null
                try {
                    val retriever = android.media.MediaMetadataRetriever()
                    retriever.setDataSource(videoPath)
                    bitmap = retriever.frameAtTime
                    if (bitmap == null) {
                        // 尝试指定时间点获取帧
                        bitmap = retriever.getFrameAtTime(0, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    }
                    retriever.release()
                } catch (e1: Exception) {
                    console.log("IMBridge: MediaMetadataRetriever 失败, fallback ThumbnailUtils: " + e1.message)
                }
                if (bitmap == null) {
                    try {
                        bitmap = android.media.ThumbnailUtils.createVideoThumbnail(
                            videoPath, android.provider.MediaStore.Video.Thumbnails.MINI_KIND
                        )
                    } catch (e2: Exception) {
                        console.log("IMBridge: ThumbnailUtils 也失败: " + e2.message)
                    }
                }
                if (bitmap != null) {
                    val ctx = _context
                    if (ctx != null) {
                        val cacheDir = ctx.externalCacheDir
                        if (cacheDir != null) {
                            val snapshotFile = java.io.File(cacheDir, "video_snapshot_" + System.currentTimeMillis() + ".jpg")
                            val fileOut = java.io.FileOutputStream(snapshotFile)
                            val success = bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, fileOut)
                            fileOut.close()
                            if (success && snapshotFile.exists() && snapshotFile.length() > 0) {
                                console.log("IMBridge: 封面生成成功, size=" + snapshotFile.length())
                                return snapshotFile.getAbsolutePath()
                            } else {
                                console.log("IMBridge: 封面压缩失败或文件无效, compress=" + success + ", exists=" + snapshotFile.exists() + ", size=" + snapshotFile.length())
                                if (snapshotFile.exists() && snapshotFile.length() == 0L) {
                                    snapshotFile.delete()
                                }
                            }
                        }
                    }
                } else {
                    console.log("IMBridge: 两种方式均无法生成视频封面")
                }
            } catch (e: Exception) {
                console.log("IMBridge: 生成视频封面失败: " + e.message)
            }
            return ""
        }

        @JvmStatic
        fun sendVoiceMessage(toUserId: String, voicePath: String, duration: Int): String {
            if (voicePath.isEmpty()) {
                _onMessageSendFailed?.invoke("", -1, "语音路径为空")
                return ""
            }
            val realPath = if (voicePath.startsWith("file://")) voicePath.substring(7) else voicePath
            val msg = V2TIMManager.getMessageManager().createSoundMessage(realPath, duration)
            console.log("IMBridge: 发送语音消息 to=" + toUserId + ", path=" + voicePath)
            return sendMessageInternal(msg, toUserId)
        }

        @JvmStatic
        fun sendCustomMessage(toUserId: String, data: String, desc: String, extension: String): String {
            val msg = V2TIMManager.getMessageManager().createCustomMessage(
                data.toByteArray(Charsets.UTF_8),
                desc,
                extension.toByteArray(Charsets.UTF_8)
            )
            // 部分 SDK 版本不返回自定义元素字段，显式回填，确保本地缓存也不丢失。
            msg?.customElem?.description = desc
            msg?.customElem?.extension = extension.toByteArray(Charsets.UTF_8)
            console.log("IMBridge: 发送自定义消息 to=" + toUserId + ", desc=" + desc)
            return sendMessageInternal(msg, toUserId)
        }

        // ========== 消息历史记录 ==========

        /**
         * 从 SDK 服务端拉取 C2C 历史消息（分页）。
         * @param peerUserId 对方用户 ID
         * @param count 拉取条数
         * @param lastMsgId 上一页最后一条消息的 msgId，首次传空串
         * @param onItem 逐条回调：(msgId, sender, type, text, extra, extension, timestamp, isSelf)
         * @param onComplete 完成回调：(total, error)
         */
        @JvmStatic
        fun getC2CMessageList(
            peerUserId: String,
            count: Int,
            lastMsgId: String,
            onItem: (String, String, Int, String, String, String, Long, Boolean) -> Unit,
            onComplete: (Int, String) -> Unit
        ) {
            val mgr = manager
            if (mgr == null) { onComplete(0, "未初始化"); return }
            if (!_isLoggedIn) { onComplete(0, "未登录"); return }

            try {
                // 找到 lastMsg 对象用于分页
                val lastMsg = if (lastMsgId.isNotEmpty()) resolveMessage(lastMsgId) else null
                if (lastMsgId.isNotEmpty() && lastMsg == null) {
                    onComplete(0, "未找到分页消息，请重新加载第一页")
                    return
                }

                V2TIMManager.getMessageManager().getC2CHistoryMessageList(
                    peerUserId, count, lastMsg,
                    object : V2TIMValueCallback<MutableList<V2TIMMessage>> {
                        override fun onSuccess(list: MutableList<V2TIMMessage>?) {
                            if (list == null || list.isEmpty()) {
                                onComplete(0, "")
                                return
                            }
                            var idx = 0
                            val seen = mutableSetOf<String>()
                            for (msgObj in list) {
                                val msg = msgObj ?: continue
                                cacheMessage(msg)
                                val msgId = msg.msgID ?: ""
                                if (msgId.isNotEmpty() && !seen.add(msgId)) continue
                                val sender = msg.sender ?: ""
                                val type = getMessageType(msg)
                                val text = getMessageText(msg)
                                val extra = getMessageExtra(msg)
                                val extension = getMessageExtension(msg)
                                val ts = msg.timestamp
                                val isSelf = (sender == _currentUserId)
                                onItem(msgId, sender, type, text, extra, extension, ts, isSelf)
                                idx++
                            }
                            // 更新分页游标
                            val last = list[list.size - 1] ?: return
                            _lastMsgForPagination[peerUserId] = last
                            updateConversationFromMessage(list[0], false)
                            console.log("IMBridge: getC2CMessageList 返回 " + idx + " 条")
                            onComplete(idx, "")
                        }

                        override fun onError(code: Int, desc: String?) {
                            val msg = desc ?: "未知错误"
                            console.log("IMBridge: getC2CMessageList 失败 code=" + code)
                            onComplete(0, msg)
                        }
                    })
            } catch (e: Exception) {
                console.log("IMBridge: getC2CMessageList 异常 - " + e.message)
                onComplete(0, e.message ?: "未知异常")
            }
        }

        /** 从 TIM 本地持久化存储读取最近消息，按时间升序返回。 */
        @JvmStatic
        fun loadMessages(
            peerUserId: String,
            count: Int,
            onItem: (String, String, Int, String, String, String, Long, Boolean) -> Unit,
            onComplete: (Int, String) -> Unit
        ) {
            val mgr = manager
            if (mgr == null) { onComplete(0, "未初始化"); return }
            if (!_isLoggedIn) { onComplete(0, "未登录"); return }
            if (peerUserId.isEmpty() || count <= 0) { onComplete(0, "参数错误"); return }
            try {
                V2TIMManager.getMessageManager().getC2CHistoryMessageList(
                    peerUserId, count, null,
                    object : V2TIMValueCallback<MutableList<V2TIMMessage>> {
                        override fun onSuccess(list: MutableList<V2TIMMessage>?) {
                            val source = list ?: mutableListOf()
                            val seen = mutableSetOf<String>()
                            val result = source.filter { message ->
                                val id = message.msgID
                                id != null && id.isNotEmpty() && seen.add(id)
                            }.sortedBy { it.timestamp }
                            for (msg in result) {
                                cacheMessage(msg)
                                val cached = toCachedMessage(msg)
                                onItem(
                                    cached.msgId, cached.sender, cached.type, cached.text,
                                    cached.extra, cached.extension, cached.timestamp, cached.isSelf
                                )
                            }
                            val newest = result.lastOrNull()
                            if (newest != null) updateConversationFromMessage(newest, false)
                            console.log("IMBridge: loadMessages 返回本地消息 " + result.size + " 条")
                            onComplete(result.size, "")
                        }

                        override fun onError(code: Int, desc: String?) {
                            onComplete(0, desc ?: "未知错误")
                        }
                    })
            } catch (e: Exception) {
                console.log("IMBridge: loadMessages 异常 - " + e.message)
                onComplete(0, e.message ?: "未知异常")
            }
        }

        // ========== 消息管理 ==========

        @JvmStatic
        fun deleteMessage(msgId: String): Boolean {
            val msg = resolveMessage(msgId) ?: return false
            V2TIMManager.getMessageManager().deleteMessageFromLocalStorage(msg, object : V2TIMCallback {
                override fun onSuccess() {
                    console.log("IMBridge: 消息删除成功 msgId=" + msgId)
                    val realId = msg.msgID ?: msgId
                    _messageCache.remove(msgId)
                    _messageCache.remove(realId)
                    _localMessages.removeAll { it.msgID == msgId || it.msgID == realId }
                    val aliases = _messageIdAliases.filterValues { it == realId || it == msgId }.keys.toList()
                    for (alias in aliases) _messageIdAliases.remove(alias)
                }
                override fun onError(code: Int, desc: String?) {
                    console.log("IMBridge: 消息删除失败 code=" + code)
                }
            })
            return true
        }

        @JvmStatic
        fun revokeMessage(msgId: String): Boolean {
            val msg = resolveMessage(msgId) ?: return false
            V2TIMManager.getMessageManager().revokeMessage(msg, object : V2TIMCallback {
                override fun onSuccess() {
                    console.log("IMBridge: 消息撤回成功 msgId=" + msgId)
                }
                override fun onError(code: Int, desc: String?) {
                    console.log("IMBridge: 消息撤回失败 code=" + code)
                }
            })
            return true
        }

        // ========== 已读标记 ==========

        @JvmStatic
        @Suppress("DEPRECATION")
        fun markC2CMessageAsRead(userId: String): Boolean {
            val mgr = manager ?: return false
            V2TIMManager.getMessageManager().markC2CMessageAsRead(userId, object : V2TIMCallback {
                override fun onSuccess() {
                    console.log("IMBridge: 单聊已读标记成功 userId=" + userId)
                    val record = _conversations[userId]
                    if (record != null) {
                        record.unreadCount = 0
                        persistConversations()
                        emitConversation(record)
                    }
                }
                override fun onError(code: Int, desc: String?) { console.log("IMBridge: 单聊已读标记失败 code=" + code) }
            })
            return true
        }

        @JvmStatic
        @Suppress("DEPRECATION")
        fun markGroupMessageAsRead(groupId: String): Boolean {
            val mgr = manager ?: return false
            V2TIMManager.getMessageManager().markGroupMessageAsRead(groupId, object : V2TIMCallback {
                override fun onSuccess() { console.log("IMBridge: 群聊已读标记成功 groupId=" + groupId) }
                override fun onError(code: Int, desc: String?) { console.log("IMBridge: 群聊已读标记失败 code=" + code) }
            })
            return true
        }

        @JvmStatic
        fun sendMessageReadReceipts(msgIds: String): Boolean {
            val ids = msgIds.split(",").map { it.trim() }.filter { it.isNotEmpty() }
            val msgs = ids.mapNotNull { resolveMessage(it) }
            if (msgs.isEmpty()) return false
            V2TIMManager.getMessageManager().sendMessageReadReceipts(msgs, object : V2TIMCallback {
                override fun onSuccess() { console.log("IMBridge: 已读回执发送成功") }
                override fun onError(code: Int, desc: String?) { console.log("IMBridge: 已读回执发送失败") }
            })
            return true
        }

        // ========== C2C 会话索引 ==========

        @JvmStatic
        fun getC2CConversationList(
            onItem: (String, String, String, String, String, Int, String, String, String, Long, Boolean, Int) -> Unit,
            onComplete: (String) -> Unit
        ) {
            val mgr = manager
            if (mgr == null) { onComplete("未初始化"); return }
            if (!_isLoggedIn) { onComplete("未登录"); return }
            val filter = V2TIMConversationListFilter()
            filter.conversationType = V2TIMConversation.V2TIM_C2C
            fun returnStored(error: String) {
                val records = _conversations.values.sortedByDescending { it.lastMessageTime }
                for (record in records) dispatchConversation(record, onItem)
                onComplete(error)
            }
            fun loadPage(nextSeq: Long) {
                V2TIMManager.getConversationManager().getConversationListByFilter(
                    filter, nextSeq, 100,
                    object : V2TIMValueCallback<V2TIMConversationResult> {
                        override fun onSuccess(result: V2TIMConversationResult?) {
                            val list = result?.conversationList ?: mutableListOf()
                            for (conversation in list) updateConversation(conversation)
                            if (result != null && !result.isFinished) {
                                loadPage(result.nextSeq)
                            } else {
                                returnStored("")
                            }
                        }

                        override fun onError(code: Int, desc: String?) {
                            returnStored(desc ?: "获取会话列表失败")
                        }
                    })
            }
            try {
                loadPage(0L)
            } catch (e: Exception) {
                returnStored(e.message ?: "获取会话列表异常")
            }
        }

        @JvmStatic
        fun updateC2CConversationProfile(conversationId: String, avatar: String, nickname: String): Boolean {
            if (!_isLoggedIn || conversationId.isEmpty()) return false
            val previous = _conversations[conversationId]
            val record = previous ?: ConversationRecord(conversationId, "", "", null, 0L, 0)
            record.avatar = avatar
            record.nickname = nickname
            record.hasCustomAvatar = true
            record.hasCustomNickname = true
            _conversations[conversationId] = record
            persistConversations()
            emitConversation(record)
            return true
        }

        @JvmStatic
        fun deleteC2CConversation(conversationId: String): Boolean {
            val mgr = manager ?: return false
            if (!_isLoggedIn || conversationId.isEmpty()) return false
            return try {
                val sdkConversationId = if (conversationId.startsWith("C2C")) conversationId else "C2C$conversationId"
                V2TIMManager.getConversationManager().deleteConversation(sdkConversationId, object : V2TIMCallback {
                    override fun onSuccess() {
                        if (_conversations.remove(conversationId) != null) {
                            persistConversations()
                            _onC2CConversationRemoved?.invoke(conversationId)
                        }
                    }
                    override fun onError(code: Int, desc: String?) {
                        console.log("IMBridge: 删除会话失败 conversationId=" + conversationId + ", code=" + code)
                    }
                })
                true
            } catch (e: Exception) {
                false
            }
        }

        // ========== SDK 监听器注册 ==========

        private fun registerListeners(mgr: V2TIMManager) {
            // 消息监听
            advancedMsgListener = object : V2TIMAdvancedMsgListener() {
                override fun onRecvNewMessage(msg: V2TIMMessage) {
                    val msgId = msg.msgID ?: ""
                    val sender = msg.sender ?: ""
                    val type = getMessageType(msg)
                    console.log("IMBridge: 收到消息 msgId=" + msgId + ", from=" + sender + ", type=" + type)
                    cacheMessage(msg)
                    updateConversationFromMessage(msg, true)
                    emitMessage(msg)
                }

                override fun onRecvMessageRevoked(msgID: String?) {
                    val id = msgID ?: return
                    console.log("IMBridge: 消息被撤回 msgId=" + id)
                    val realId = _messageIdAliases[id] ?: id
                    _messageCache.remove(id)
                    _messageCache.remove(realId)
                    _localMessages.removeAll { it.msgID == id || it.msgID == realId }
                    _onMessageRevoked?.invoke(id)
                }

                override fun onRecvC2CReadReceipt(receiptList: MutableList<V2TIMMessageReceipt>?) {
                    console.log("IMBridge: 收到单聊已读回执 count=" + (receiptList?.size ?: 0))
                }
            }
            val messageListener = advancedMsgListener
            if (messageListener != null) V2TIMManager.getMessageManager().addAdvancedMsgListener(messageListener)
            console.log("IMBridge: 消息监听器已注册")

            // 连接状态监听
            sdkListener = object : V2TIMSDKListener() {
                override fun onConnecting() { _onConnecting?.invoke() }
                override fun onConnectSuccess() { _onConnectSuccess?.invoke() }
                override fun onConnectFailed(code: Int, error: String?) {
                    _onConnectFailed?.invoke(code, error ?: "未知错误")
                }
                override fun onKickedOffline() {
                    _isLoggedIn = false
                    _currentUserId = ""
                    _onKickedOffline?.invoke()
                }
                override fun onUserSigExpired() {
                    _isLoggedIn = false
                    _currentUserId = ""
                    _onUserSigExpired?.invoke()
                }
            }
            val connectionListener = sdkListener
            if (connectionListener != null) mgr.addIMSDKListener(connectionListener)
            console.log("IMBridge: 连接状态监听器已注册")

            conversationListener = object : V2TIMConversationListener() {
                override fun onNewConversation(conversationList: MutableList<V2TIMConversation>?) {
                    val list = conversationList ?: return
                    for (conversation in list) updateConversation(conversation)
                }

                override fun onConversationChanged(conversationList: MutableList<V2TIMConversation>?) {
                    val list = conversationList ?: return
                    for (conversation in list) updateConversation(conversation)
                }

                override fun onConversationDeleted(conversationIdList: MutableList<String>?) {
                    val list = conversationIdList ?: return
                    for (id in list) {
                        _conversations.remove(id)
                        _onC2CConversationRemoved?.invoke(id)
                    }
                    persistConversations()
                }
            }
            val changedListener = conversationListener
            if (changedListener != null) V2TIMManager.getConversationManager().addConversationListener(changedListener)
            console.log("IMBridge: 会话监听器已注册")
        }

        // ========== 视频播放 ==========

        @JvmStatic
        fun openVideoPlayer(videoPath: String): Boolean {
            try {
                val realPath = if (videoPath.startsWith("file://")) videoPath.substring(7) else videoPath
                val ctx = _context ?: return false
                val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
                val uri = android.net.Uri.parse("file://" + realPath)
                intent.setDataAndType(uri, "video/*")
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(intent)
                console.log("IMBridge: 打开系统播放器 path=" + realPath)
                return true
            } catch (e: Exception) {
                console.log("IMBridge: 打开系统播放器失败: " + e.message)
                return false
            }
        }

        // ========== 资源释放 ==========

        @JvmStatic
        fun destroy() {
            val mgr = manager
            persistConversations()
            if (mgr != null) {
                try { mgr.logout(null) } catch (_: Exception) {}
                val messageListener = advancedMsgListener
                if (messageListener != null) {
                    try { V2TIMManager.getMessageManager().removeAdvancedMsgListener(messageListener) } catch (_: Exception) {}
                }
                val connectionListener = sdkListener
                if (connectionListener != null) {
                    try { mgr.removeIMSDKListener(connectionListener) } catch (_: Exception) {}
                }
                val changedListener = conversationListener
                if (changedListener != null) {
                    try { V2TIMManager.getConversationManager().removeConversationListener(changedListener) } catch (_: Exception) {}
                }
                try { mgr.unInitSDK() } catch (_: Exception) {}
            }
            advancedMsgListener = null
            sdkListener = null
            conversationListener = null
            _onKickedOffline = null
            _onUserSigExpired = null
            _onConnecting = null
            _onConnectSuccess = null
            _onConnectFailed = null
            _onMessageReceived = null
            _onMessageRevoked = null
            _onLoginSuccess = null
            _onLoginFailed = null
            _onLogoutSuccess = null
            _onMessageSendSuccess = null
            _onMessageSendFailed = null
            _onC2CConversationChanged = null
            _onC2CConversationRemoved = null
            _isLoggedIn = false
            _currentUserId = ""
            _lastVideoSnapshotPath = ""
            manager = null
            _context = null
            clearAccountState()
            console.log("IMBridge: 资源已释放")
        }
    }
}

