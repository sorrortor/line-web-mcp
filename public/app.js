(function () {
  var boot = document.getElementById("boot");
  var loginScreen = document.getElementById("login-screen");
  var chatScreen = document.getElementById("chat-screen");
  var accountName = document.getElementById("account-name");
  var showQrBtn = document.getElementById("show-qr");
  var loginWait = document.getElementById("login-wait");
  var qrBox = document.getElementById("qr-box");
  var qrSvg = document.getElementById("qr-svg");
  var pinBox = document.getElementById("pin-box");
  var pinValue = document.getElementById("pin-value");
  var loginError = document.getElementById("login-error");

  var banner = document.getElementById("banner");
  var categoryTabsEl = document.getElementById("category-tabs");
  var manageFoldersBtn = document.getElementById("manage-folders-btn");
  var chatsEl = document.getElementById("chats");
  var chatSearchEl = document.getElementById("chat-search");
  var sortMenuBtn = document.getElementById("sort-menu-btn");
  var sortMenuEl = document.getElementById("sort-menu");
  var markAllReadBtn = document.getElementById("mark-all-read-btn");
  var chatEmpty = document.getElementById("chat-empty");
  var chatLoading = document.getElementById("chat-loading");
  var refreshBtn = document.getElementById("refresh-chats");

  var threadAvatar = document.getElementById("thread-avatar");
  var threadTitle = document.getElementById("thread-title");
  var openNotesBtn = document.getElementById("open-notes-btn");
  var openAlbumsBtn = document.getElementById("open-albums-btn");
  var refreshThreadBtn = document.getElementById("refresh-thread");
  var threadEmpty = document.getElementById("thread-empty");
  var threadLoading = document.getElementById("thread-loading");
  var messagesEl = document.getElementById("messages");
  var composer = document.getElementById("composer");
  var textEl = document.getElementById("text");
  var photoEl = document.getElementById("photo");
  var sendBtn = document.getElementById("send-btn");
  var composerError = document.getElementById("composer-error");

  var lightbox = document.getElementById("lightbox");
  var lightboxImg = document.getElementById("lightbox-img");
  var lightboxClose = document.getElementById("lightbox-close");
  var lightboxDownload = document.getElementById("lightbox-download");

  var notesModal = document.getElementById("notes-modal");
  var notesModalTitle = document.getElementById("notes-modal-title");
  var notesRefreshBtn = document.getElementById("notes-refresh-btn");
  var notesModalClose = document.getElementById("notes-modal-close");
  var notesModalBody = document.getElementById("notes-modal-body");

  var albumsModal = document.getElementById("albums-modal");
  var albumsBackBtn = document.getElementById("albums-back-btn");
  var albumsModalTitle = document.getElementById("albums-modal-title");
  var albumsRefreshBtn = document.getElementById("albums-refresh-btn");
  var albumsModalClose = document.getElementById("albums-modal-close");
  var albumsModalBody = document.getElementById("albums-modal-body");

  var activeAlbumId = null;
  var activeAlbumTitle = "";
  var cachedAlbumsList = [];

  var folderModal = document.getElementById("folder-modal");
  var folderModalClose = document.getElementById("folder-modal-close");
  var folderListSection = document.getElementById("folder-list-section");
  var folderListEl = document.getElementById("folder-list");
  var folderNewBtn = document.getElementById("folder-new-btn");
  var folderForm = document.getElementById("folder-form");
  var folderFormTitle = document.getElementById("folder-form-title");
  var folderNameInput = document.getElementById("folder-name-input");
  var folderChatSearch = document.getElementById("folder-chat-search");
  var folderChatPicker = document.getElementById("folder-chat-picker");
  var folderFormError = document.getElementById("folder-form-error");
  var folderCancelBtn = document.getElementById("folder-cancel-btn");
  var folderSaveBtn = document.getElementById("folder-save-btn");

  var shareModal = document.getElementById("share-modal");
  var shareModalClose = document.getElementById("share-modal-close");
  var shareChatSearch = document.getElementById("share-chat-search");
  var shareChatList = document.getElementById("share-chat-list");
  var shareError = document.getElementById("share-error");
  var shareCancelBtn = document.getElementById("share-cancel-btn");
  var shareConfirmBtn = document.getElementById("share-confirm-btn");

  var toastEl = document.getElementById("toast");

  var accountRailList = document.getElementById("account-rail-list");
  var addAccountBtn = document.getElementById("add-account-btn");
  var accountOaTag = document.getElementById("account-oa-tag");
  var webhookInfoBtn = document.getElementById("webhook-info-btn");
  var loginHeading = document.getElementById("login-heading");

  var accountModal = document.getElementById("account-modal");
  var accountModalClose = document.getElementById("account-modal-close");
  var acctTabPersonal = document.getElementById("acct-tab-personal");
  var acctTabOa = document.getElementById("acct-tab-oa");
  var acctPanelPersonal = document.getElementById("acct-panel-personal");
  var acctPanelOa = document.getElementById("acct-panel-oa");
  var addPersonalConfirmBtn = document.getElementById("add-personal-confirm-btn");
  var oaNameInput = document.getElementById("oa-name-input");
  var oaTokenInput = document.getElementById("oa-token-input");
  var oaSecretInput = document.getElementById("oa-secret-input");
  var oaFormError = document.getElementById("oa-form-error");
  var addOaConfirmBtn = document.getElementById("add-oa-confirm-btn");
  var accountManageList = document.getElementById("account-manage-list");
  var oaAdvancedToggle = document.getElementById("oa-advanced-toggle");
  var oaAdvancedPanel = document.getElementById("oa-advanced-panel");
  var oaAdvancedCaret = document.getElementById("oa-advanced-caret");

  var webhookModal = document.getElementById("webhook-modal");
  var webhookModalClose = document.getElementById("webhook-modal-close");
  var webhookDoneBtn = document.getElementById("webhook-done-btn");
  var webhookAccountLabel = document.getElementById("webhook-account-label");
  var webhookUrlInput = document.getElementById("webhook-url-input");
  var webhookCopyBtn = document.getElementById("webhook-copy-btn");

  var accountsList = [];
  var activeAccountId = "personal-default";
  try {
    var savedAcct = window.localStorage && window.localStorage.getItem("line_active_account");
    if (savedAcct) activeAccountId = savedAcct;
  } catch (e) {}
  var accountsBusy = false;
  var lastAccountsSig = "";
  var publicBaseUrl = "";

  var view = "boot";
  var allChats = [];
  var folders = [];
  var foldersAccountMid = null;
  var activeTab = "all";
  var sortMode = "time";
  var currentChatId = null;
  var currentChatObj = null;
  var lastRenderedMessages = [];
  var lastChatsSig = "";
  var lastTabsSig = "";
  var lastMsgsSig = "";
  var pollTimer = null;
  var toastTimer = null;
  var statusBusy = false;
  var chatsBusy = false;
  var msgsBusy = false;

  var editingFolderId = null;
  var editingSelectedChatIds = {};
  var shareMessageId = null;
  var shareTargetChatId = null;

  var AVATAR_COLORS = [
    "#06C755",
    "#3B82F6",
    "#8B5CF6",
    "#EC4899",
    "#F59E0B",
    "#10B981",
    "#0EA5E9",
    "#6366F1",
    "#EF4444",
    "#14B8A6"
  ];

  var THAI_MONTHS = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
  ];

  function trimStr(value) {
    return String(value == null ? "" : value).replace(/^\s+|\s+$/g, "");
  }

  function withAccount(url) {
    if (!activeAccountId) return url;
    var sep = url.indexOf("?") === -1 ? "?" : "&";
    return url + sep + "accountId=" + encodeURIComponent(activeAccountId);
  }

  function getActiveAccount() {
    for (var i = 0; i < accountsList.length; i++) {
      if (accountsList[i].id === activeAccountId) return accountsList[i];
    }
    return accountsList.length ? accountsList[0] : null;
  }

  function request(method, url, body, done) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    if (typeof body === "string") {
      xhr.setRequestHeader("Content-Type", "application/json");
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (e) {
        data = null;
      }
      done(xhr.status, data);
    };
    xhr.onerror = function () {
      done(0, null);
    };
    xhr.send(body || null);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(text) {
    if (!toastEl || !text) return;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastEl.innerHTML = escapeHtml(text);
    toastEl.className = "toast";
    toastTimer = window.setTimeout(function () {
      toastEl.className = "toast hidden";
    }, 2800);
  }

  function avatarColor(seed) {
    var str = String(seed || "");
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    }
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  function avatarImgHtml(mid) {
    if (!mid || !/^[A-Za-z0-9_-]{1,80}$/.test(String(mid))) return "";
    return '<img class="avatar-img" src="' + withAccount("/api/avatar/" + encodeURIComponent(mid)) + '" alt="" onerror="this.style.display=\'none\'">';
  }

  function avatarInitial(name) {
    var clean = trimStr(name);
    if (!clean) return "?";
    return clean.charAt(0).toUpperCase();
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function formatBubbleTime(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    return pad2(d.getHours()) + "." + pad2(d.getMinutes()) + " น.";
  }

  function formatSidebarTime(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    var now = new Date();
    var sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return pad2(d.getHours()) + "." + pad2(d.getMinutes()) + " น.";
    }
    var yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (
      d.getFullYear() === yest.getFullYear() &&
      d.getMonth() === yest.getMonth() &&
      d.getDate() === yest.getDate()
    ) {
      return "เมื่อวาน";
    }
    return d.getDate() + " " + THAI_MONTHS[d.getMonth()];
  }

  function formatPreview(text) {
    var t = String(text || "");
    if (t === "[Photo]") return "ส่งรูปภาพ";
    if (t === "[STICKER]") return "ส่งสติกเกอร์";
    if (t === "[VIDEO]") return "ส่งวิดีโอ";
    if (t === "[AUDIO]") return "ส่งข้อความเสียง";
    if (t === "[FILE]") return "ส่งไฟล์";
    return t;
  }

  function cleanSenderName(fromName, chat) {
    var name = String(fromName || "");
    if (/^u[0-9a-f]{32}$/i.test(name)) {
      if (chat && chat.kind === "user" && chat.name) {
        return chat.name;
      }
      return "สมาชิก";
    }
    return name || "สมาชิก";
  }

  function chatCategory(chat) {
    if (chat && chat.chatType) return chat.chatType;
    if (chat && (chat.kind === "group" || chat.kind === "room")) return "group";
    return "friend";
  }

  function findFolderById(folderId) {
    for (var i = 0; i < folders.length; i++) {
      if (folders[i].id === folderId) return folders[i];
    }
    return null;
  }

  function folderContainsChat(folder, chatId) {
    if (!folder || !folder.chatIds) return false;
    for (var i = 0; i < folder.chatIds.length; i++) {
      if (folder.chatIds[i] === chatId) return true;
    }
    return false;
  }

  function chatMatchesTab(chat, tabKey) {
    if (tabKey === "all") return true;
    if (tabKey === "friend") return chatCategory(chat) === "friend";
    if (tabKey === "group") {
      var cat = chatCategory(chat);
      return cat === "group" || cat === "room";
    }
    if (tabKey === "official") return chatCategory(chat) === "official";
    if (tabKey.indexOf("folder:") === 0) {
      var fid = tabKey.slice(7);
      var folder = findFolderById(fid);
      return folder ? folderContainsChat(folder, chat.id) : false;
    }
    return true;
  }

  function tabHasUnread(tabKey) {
    for (var i = 0; i < allChats.length; i++) {
      var c = allChats[i];
      if (Number(c.unread || 0) > 0 && chatMatchesTab(c, tabKey)) {
        return true;
      }
    }
    return false;
  }

  function renderTabs() {
    if (!categoryTabsEl) return;
    if (activeTab.indexOf("folder:") === 0) {
      if (!findFolderById(activeTab.slice(7))) {
        activeTab = "all";
      }
    }

    var tabDefs = [{ key: "all", label: "ทั้งหมด" }];
    for (var f = 0; f < folders.length; f++) {
      tabDefs.push({
        key: "folder:" + folders[f].id,
        label: folders[f].name
      });
    }
    tabDefs.push({ key: "friend", label: "เพื่อน" });
    tabDefs.push({ key: "group", label: "กลุ่ม" });
    tabDefs.push({ key: "official", label: "บัญชีทางการ" });

    var sigParts = [activeTab];
    for (var s = 0; s < tabDefs.length; s++) {
      var td = tabDefs[s];
      sigParts.push(td.key + ":" + td.label + ":" + (tabHasUnread(td.key) ? "1" : "0"));
    }
    var sig = sigParts.join("|");
    if (sig === lastTabsSig) return;
    lastTabsSig = sig;

    var html = [];
    for (var i = 0; i < tabDefs.length; i++) {
      var t = tabDefs[i];
      var isAct = t.key === activeTab;
      var hasDot = tabHasUnread(t.key);
      html.push(
        '<button type="button" class="cat-tab' + (isAct ? " active" : "") + '" data-tab="' + escapeHtml(t.key) + '">' +
          '<span>' + escapeHtml(t.label) + "</span>" +
          (hasDot ? '<span class="tab-dot" aria-label="มีข้อความยังไม่อ่าน"></span>' : "") +
        "</button>"
      );
    }
    categoryTabsEl.innerHTML = html.join("");
  }

  function setView(next) {
    if (view === next) return;
    view = next;
    boot.className = "boot hidden";
    if (next === "chat") {
      loginScreen.className = "login-screen hidden";
      chatScreen.className = "app";
      loadFolders();
      loadChats(false);
    } else {
      chatScreen.className = "app hidden";
      loginScreen.className = "login-screen";
    }
  }

  function setBanner(text) {
    if (!text) {
      banner.className = "banner hidden";
      banner.innerHTML = "";
      return;
    }
    banner.className = "banner";
    banner.innerHTML = escapeHtml(text);
  }

  function showLoginError(text) {
    if (!text) {
      loginError.className = "error hidden";
      loginError.innerHTML = "";
      return;
    }
    loginError.className = "error";
    loginError.innerHTML = escapeHtml(text);
  }

  function showComposerError(text) {
    if (!text) {
      composerError.className = "error hidden";
      composerError.innerHTML = "";
      return;
    }
    composerError.className = "error";
    composerError.innerHTML = escapeHtml(text);
  }

  function renderStatus(data) {
    if (!data) return;
    if (data.accountId && data.accountId !== activeAccountId) return;
    var isOa = data.kind === "oa";
    if (accountOaTag) {
      accountOaTag.className = isOa ? "oa-inline-tag" : "oa-inline-tag hidden";
    }
    if (webhookInfoBtn) {
      webhookInfoBtn.className = isOa ? "icon-btn icon-btn-oa" : "icon-btn icon-btn-oa hidden";
    }
    if (data.state === "ready" || isOa) {
      accountName.innerHTML = escapeHtml(data.displayName || (isOa ? "LINE OA" : ""));
      var accountAvatar = document.getElementById("account-avatar");
      var avatarKey = activeAccountId + ":" + (data.mid || "");
      if (accountAvatar && accountAvatar.getAttribute("data-mid") !== avatarKey) {
        accountAvatar.setAttribute("data-mid", avatarKey);
        if (isOa) {
          accountAvatar.innerHTML =
            '<img class="avatar-img" src="/api/accounts/' +
            encodeURIComponent(activeAccountId) +
            '/avatar" alt="" onerror="this.style.display=\'none\'">';
        } else {
          accountAvatar.innerHTML = avatarImgHtml(data.mid) || "LINE";
        }
      }
      if (isOa && data.state === "error") {
        setBanner("LINE OA เชื่อมต่อไม่สำเร็จ: " + (data.lastError || "ตรวจสอบ Access Token"));
      } else {
        setBanner("");
      }
      var mid = data.mid || activeAccountId;
      var switched = foldersAccountMid !== null && mid !== foldersAccountMid;
      foldersAccountMid = mid;
      setView("chat");
      if (switched) {
        folders = [];
        if (activeTab.indexOf("folder:") === 0) activeTab = "all";
        renderTabs();
        loadFolders();
      }
      return;
    }
    if (loginHeading) {
      var cur = getActiveAccount();
      loginHeading.innerHTML = cur && cur.displayName && cur.displayName !== "LINE ส่วนตัว"
        ? "เข้าสู่ระบบ " + escapeHtml(cur.displayName)
        : "เข้าสู่ระบบ LINE";
    }
    setView("login");
    if (data.state === "qr_pending") {
      if (data.qrSvg) {
        loginWait.className = "wait hidden";
        qrBox.className = "qr-box";
        qrSvg.innerHTML = data.qrSvg;
      } else {
        loginWait.className = "wait";
        qrBox.className = "qr-box hidden";
      }
      pinBox.className = "pin-box hidden";
      showQrBtn.disabled = true;
      showQrBtn.innerHTML = "กำลังรอสแกน QR Code…";
      showLoginError("");
    } else if (data.state === "email_pending") {
      setLoginTab("email");
      loginWait.className = "wait";
      loginWait.innerHTML = "กำลังเข้าสู่ระบบด้วยอีเมล…";
      qrBox.className = "qr-box hidden";
      pinBox.className = "pin-box hidden";
      showLoginError("");
    } else if (data.state === "pin_pending") {
      if (data.loginMethod === "email") setLoginTab("email");
      loginWait.className = "wait hidden";
      if (data.loginMethod === "email") qrBox.className = "qr-box hidden";
      pinBox.className = "pin-box";
      pinValue.innerHTML = escapeHtml(data.pin || "");
      showQrBtn.disabled = true;
      showQrBtn.innerHTML = "กำลังรอยืนยันรหัส PIN บนมือถือ…";
      showLoginError("");
    } else {
      loginWait.className = "wait hidden";
      qrBox.className = "qr-box hidden";
      pinBox.className = "pin-box hidden";
      showQrBtn.disabled = false;
      showQrBtn.innerHTML = "แสดง QR Code เข้าสู่ระบบ LINE";
      if (data.state === "expired") {
        showLoginError("เซสชัน LINE หมดอายุ กรุณากดปุ่มเพื่อสแกน QR ใหม่");
      } else if (data.state === "error") {
        showLoginError("ไม่สามารถเชื่อมต่อ LINE ได้ กรุณาลองใหม่อีกครั้ง");
      } else {
        showLoginError("");
      }
      if (data.detail && data.detail.indexOf("อีเมล") !== -1) showLoginError(data.detail);
      else if (data.lastError && loginTab === "email" && data.state === "needs_login") showLoginError(data.detail || "");
    }
    updateLoginCancel();
  }

  function loadStatus() {
    if (statusBusy) return;
    statusBusy = true;
    var reqAcct = activeAccountId;
    request("GET", withAccount("/api/status"), null, function (status, data) {
      if (reqAcct !== activeAccountId) { statusBusy = false; return; }
      statusBusy = false;
      if (status === 200 && data) {
        renderStatus(data);
      } else if (view === "chat" && status === 0) {
        setBanner("ขาดการเชื่อมต่อชั่วคราว กำลังเชื่อมต่อใหม่…");
      }
    });
  }

  function loadFolders() {
    var reqAcct = activeAccountId;
    request("GET", withAccount("/api/folders"), null, function (status, data) {
      if (reqAcct !== activeAccountId) return;
      if (status === 200 && data && data.folders) {
        folders = data.folders;
        renderTabs();
        renderChats();
      }
    });
  }

  function sortChats(list) {
    return list.slice().sort(function (a, b) {
      var pa = a.pinned ? 1 : 0;
      var pb = b.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (pa && pb) {
        var da = Number(a.pinnedAt || 0);
        var db = Number(b.pinnedAt || 0);
        if (db !== da) return db - da;
      }
      if (sortMode === "unread") {
        var ua = Number(a.unread || 0) > 0 ? 1 : 0;
        var ub = Number(b.unread || 0) > 0 ? 1 : 0;
        if (ub !== ua) return ub - ua;
      }
      var ta = Number(a.lastMessageAt || 0);
      var tb = Number(b.lastMessageAt || 0);
      if (tb !== ta) return tb - ta;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }

  function updateSortMenuUI() {
    var opts = sortMenuEl.querySelectorAll(".sort-option[data-sort]");
    for (var i = 0; i < opts.length; i++) {
      var mode = opts[i].getAttribute("data-sort");
      opts[i].className = "sort-option" + (mode === sortMode ? " active" : "");
    }
  }

  function closeSortMenu() {
    sortMenuEl.className = "sort-menu hidden";
    sortMenuBtn.className = "sort-btn";
    sortMenuBtn.setAttribute("aria-expanded", "false");
  }

  function toggleSortMenu() {
    var isHidden = sortMenuEl.className.indexOf("hidden") !== -1;
    if (isHidden) {
      updateSortMenuUI();
      sortMenuEl.className = "sort-menu";
      sortMenuBtn.className = "sort-btn open";
      sortMenuBtn.setAttribute("aria-expanded", "true");
    } else {
      closeSortMenu();
    }
  }

  function renderChats() {
    renderTabs();
    var q = trimStr(chatSearchEl.value).toLowerCase();
    var sorted = sortChats(allChats);
    var filtered = [];
    for (var i = 0; i < sorted.length; i++) {
      var c = sorted[i];
      if (!chatMatchesTab(c, activeTab)) continue;
      if (q) {
        var hay = (String(c.name || "") + " " + String(c.lastPreview || "")).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      filtered.push(c);
    }

    var sigParts = [q, activeTab, sortMode, currentChatId || "", String(filtered.length)];
    for (var s = 0; s < filtered.length; s++) {
      var fc = filtered[s];
      sigParts.push(fc.id + ":" + (fc.lastMessageAt || 0) + ":" + (fc.unread || 0) + ":" + (fc.lastPreview || "") + ":p" + (fc.pinned ? fc.pinnedAt || 1 : 0));
    }
    var sig = sigParts.join("|");
    if (sig === lastChatsSig) return;
    lastChatsSig = sig;

    chatLoading.className = "sidebar-note hidden";
    if (!filtered.length) {
      chatEmpty.className = "sidebar-note";
      chatEmpty.innerHTML = q ? "ไม่พบห้องแชทที่ค้นหา" : "ยังไม่มีแชทในหมวดนี้";
      chatsEl.innerHTML = "";
      renderSidebarMessageHits();
      return;
    }
    chatEmpty.className = "sidebar-note hidden";

    var html = [];
    for (var j = 0; j < filtered.length; j++) {
      var chat = filtered[j];
      var isActive = chat.id === currentChatId;
      var color = avatarColor(chat.id || chat.name);
      var initial = avatarInitial(chat.name);
      var timeStr = formatSidebarTime(chat.lastMessageAt);
      var preview = formatPreview(chat.lastPreview);
      var unreadHtml = chat.unread > 0
        ? '<span class="unread-pill">' + escapeHtml(chat.unread > 99 ? "99+" : String(chat.unread)) + "</span>"
        : "";
      html.push(
        '<li class="chat-item' + (isActive ? " active" : "") + '" data-chat-id="' + escapeHtml(chat.id) + '">' +
          '<div class="avatar" style="background:' + color + '">' + escapeHtml(initial) + avatarImgHtml(chat.id) + "</div>" +
          '<div class="chat-meta">' +
            '<div class="chat-row-top">' +
              '<span class="chat-name">' + escapeHtml(chat.name || chat.id) + "</span>" +
              '<span class="chat-time">' + (chat.pinned ? '<span class="chat-pin" title="ปักหมุดแล้ว">&#128204;</span>' : "") + escapeHtml(timeStr) + "</span>" +
            "</div>" +
            '<div class="chat-row-bottom">' +
              '<span class="chat-preview">' + escapeHtml(preview) + "</span>" +
              unreadHtml +
            "</div>" +
          "</div>" +
        "</li>"
      );
    }
    chatsEl.innerHTML = html.join("");
  }

  function loadChats(forceRefresh) {
    if (chatsBusy && !forceRefresh) return;
    chatsBusy = true;
    var reqAcct = activeAccountId;
    var url = withAccount(forceRefresh ? "/api/chats?refresh=1" : "/api/chats");
    request("GET", url, null, function (status, data) {
      chatsBusy = false;
      if (reqAcct !== activeAccountId) return;
      if (status === 200 && data && data.chats) {
        allChats = data.chats;
        renderChats();
      }
    });
  }

  function openChat(chatId) {
    if (!chatId) return;
    if (currentChatId !== chatId) {
      clearStagedImages();
      resetMentions();
      clearReplyTarget();
      closeThreadSearch();
    }
    if (threadSearchBtn) threadSearchBtn.className = "icon-btn";
    currentChatId = chatId;
    currentChatObj = null;
    for (var i = 0; i < allChats.length; i++) {
      if (allChats[i].id === chatId) {
        currentChatObj = allChats[i];
        allChats[i].unread = 0;
        break;
      }
    }
    var title = currentChatObj ? currentChatObj.name : chatId;
    threadTitle.innerHTML = escapeHtml(title);
    threadAvatar.className = "avatar avatar-sm";
    threadAvatar.style.background = avatarColor(chatId || title);
    threadAvatar.innerHTML = escapeHtml(avatarInitial(title)) + avatarImgHtml(chatId);
    refreshThreadBtn.className = "icon-btn";
    if (threadSearchBtn) threadSearchBtn.className = "icon-btn";
    if (chatId && chatId !== "local-keep-memo") {
      openNotesBtn.className = "icon-btn";
      openAlbumsBtn.className = "icon-btn";
    } else {
      openNotesBtn.className = "icon-btn hidden";
      openAlbumsBtn.className = "icon-btn hidden";
    }
    updateCallHeaderButtons();
    threadEmpty.className = "empty-state hidden";
    composer.className = "composer";
    showComposerError("");
    prefetchMembers(chatId);
    lastMsgsSig = "";
    messagesEl.innerHTML = "";
    threadLoading.className = "thread-loading";
    renderChats();
    loadMessages(false, true, true);
    textEl.focus();
  }

  function renderMessages(chat, list, forceScrollBottom) {
    if (chat) {
      currentChatObj = chat;
      threadTitle.innerHTML = escapeHtml(chat.name || chat.id);
    }
    var sigParts = [currentChatId || "", String(list.length)];
    for (var s = 0; s < list.length; s++) {
      var sm = list[s];
      sigParts.push(sm.id + ":" + (sm.mediaId || "") + ":" + (sm.text ? sm.text.length : 0) + ":" + (sm.mentions ? sm.mentions.length : 0) + ":r" + (sm.readCount || 0) + ":s" + (sm.stickerId || "") + ":x" + reactionSig(sm.reactions) + ":u" + (sm.unsent ? 1 : 0) + ":q" + (sm.replyTo ? sm.replyTo.id : "") + ":d" + (sm.downloaded ? 1 : 0) + ":c" + (sm.canUnsend ? 1 : 0));
    }
    var sig = sigParts.join("|");
    threadLoading.className = "thread-loading hidden";
    if (sig === lastMsgsSig) return;
    lastMsgsSig = sig;

    var nearBottom =
      forceScrollBottom ||
      messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;

    if (!list.length) {
      messagesEl.innerHTML = '<p class="sidebar-note">ยังไม่มีข้อความในห้องนี้</p>';
      return;
    }

    var isGroup = chat && (chat.kind === "group" || chat.kind === "room");
    lastRenderedMessages = list || [];
    var html = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var timeStr = formatBubbleTime(m.createdAt);
      var bubbleHtml = "";
      var mediaActionsHtml = "";
      var isFile = m.contentType === "FILE";
      var isSticker = m.contentType === "STICKER" && m.stickerId;
      var isVideo = m.contentType === "VIDEO";
      var isAudio = m.contentType === "AUDIO";
      var isMedia = !isFile && !isVideo && !isAudio && (m.contentType === "IMAGE" || Boolean(m.mediaId));
      if (m.unsent) {
        bubbleHtml = '<div class="bubble bubble-unsent">ยกเลิกข้อความแล้ว</div>';
        isVideo = false;
        isAudio = false;
      } else if (isVideo || isAudio) {
        var avId = m.mediaId || m.id;
        var avUrl = withAccount("/api/media/" + encodeURIComponent(avId));
        var avDl = avUrl + "?download=1";
        if (isVideo) {
          var vidBadge = m.fileSize ? '<span class="video-meta-badge">' + escapeHtml(formatFileSize(m.fileSize)) + "</span>" : "";
          bubbleHtml =
            '<div class="bubble bubble-media bubble-video">' +
              '<video class="chat-video" controls playsinline preload="metadata" src="' + avUrl + '"></video>' +
              vidBadge +
            "</div>";
          mediaActionsHtml =
            '<div class="media-actions">' +
              '<button type="button" class="media-action-btn" data-action="video-full" data-video-src="' + escapeHtml(avUrl) + '" data-video-dl="' + escapeHtml(avDl) + '">ดูเต็มจอ</button>' +
              '<button type="button" class="media-action-btn media-download-btn" data-download-id="' + escapeHtml(avId) + '" data-downloaded="' + (m.downloaded ? "1" : "0") + '">' + (m.downloaded ? "เปิดโฟลเดอร์" : "ดาวน์โหลด") + "</button>" +
              '<button type="button" class="media-action-btn" data-action="share" data-msg-id="' + escapeHtml(m.id) + '">แชร์</button>' +
              '<button type="button" class="media-action-btn" data-action="keep-memo" data-msg-id="' + escapeHtml(m.id) + '">ส่งไปยัง Keep Memo</button>' +
            "</div>";
        } else {
          bubbleHtml =
            '<div class="bubble bubble-audio">' +
              '<audio class="chat-audio" controls preload="metadata" src="' + avUrl + '"></audio>' +
            "</div>";
          mediaActionsHtml =
            '<div class="media-actions">' +
              '<button type="button" class="media-action-btn media-download-btn" data-download-id="' + escapeHtml(avId) + '" data-downloaded="' + (m.downloaded ? "1" : "0") + '">' + (m.downloaded ? "เปิดโฟลเดอร์" : "ดาวน์โหลด") + "</button>" +
            "</div>";
        }
      } else if (isSticker) {
        bubbleHtml =
          '<div class="bubble bubble-sticker">' +
            '<img class="chat-sticker" src="' + withAccount("/api/sticker-image/" + encodeURIComponent(m.stickerId)) + '" alt="สติกเกอร์" loading="lazy">' +
          "</div>";
      } else if (isFile) {
        var fid = m.mediaId || m.id;
        var fileName = m.fileName || (m.text && m.text.indexOf("[ไฟล์] ") === 0 ? m.text.slice(7) : "") || "ไฟล์";
        var fileDl = withAccount("/api/media/" + encodeURIComponent(fid) + "?download=1");
        bubbleHtml =
          '<div class="bubble bubble-file">' +
            '<span class="file-card-icon" aria-hidden="true">&#128196;</span>' +
            '<span class="file-card-info">' +
              '<span class="file-card-name" title="' + escapeHtml(fileName) + '">' + escapeHtml(fileName) + '</span>' +
              '<span class="file-card-size">' + escapeHtml(m.fileSize ? formatFileSize(m.fileSize) : "ไฟล์แนบ") + '</span>' +
            '</span>' +
          '</div>';
        mediaActionsHtml =
          '<div class="media-actions">' +
            '<button type="button" class="media-action-btn media-download-btn" data-download-id="' + escapeHtml(fid) + '" data-downloaded="' + (m.downloaded ? "1" : "0") + '">' + (m.downloaded ? "เปิดโฟลเดอร์" : "ดาวน์โหลด") + "</button>" +
          '</div>';
      } else if (isMedia) {
        var mid = m.mediaId || m.id;
        var mediaUrl = withAccount("/api/media/" + encodeURIComponent(mid));
        var downloadUrl = mediaUrl + "?download=1";
        bubbleHtml =
          '<div class="bubble bubble-media">' +
            '<img class="chat-photo" src="' + mediaUrl + '" alt="รูปภาพ" loading="lazy" data-full="' + mediaUrl + '">' +
          "</div>";
        mediaActionsHtml =
          '<div class="media-actions">' +
            '<button type="button" class="media-action-btn media-download-btn" data-download-id="' + escapeHtml(mid) + '" data-downloaded="' + (m.downloaded ? "1" : "0") + '">' + (m.downloaded ? "เปิดโฟลเดอร์" : "ดาวน์โหลด") + "</button>" +
            '<span class="media-action-sep">|</span>' +
            '<button type="button" class="media-action-btn" data-action="share" data-msg-id="' + escapeHtml(m.id) + '">แชร์</button>' +
            '<span class="media-action-sep">|</span>' +
            '<button type="button" class="media-action-btn" data-action="keep-memo" data-msg-id="' + escapeHtml(m.id) + '">ส่งไปยัง Keep Memo</button>' +
          "</div>";
      } else {
        var bodyText = m.text || formatPreview("[" + m.contentType + "]");
        bubbleHtml = '<div class="bubble">' + (m.text ? renderTextWithMentions(m.text, m.mentions) : escapeHtml(bodyText)) + "</div>";
      }

      var quoteHtml = m.replyTo && !m.unsent ? quoteBlockHtml(m.replyTo) : "";
      var actionBtns = m.unsent ? "" : reactionTriggerHtml(m) + replyButtonHtml(m) + (m.isMine ? unsendButtonHtml(m) : "");
      var actionsHtml = actionBtns ? '<div class="msg-actions">' + actionBtns + "</div>" : "";

      if (m.isMine) {
        var readLabel = "";
        var rc = Number(m.readCount || 0);
        if (rc >= 1 && String(m.id).indexOf("local-") !== 0) {
          readLabel = isGroup ? "อ่านแล้ว " + rc : "อ่านแล้ว";
        }
        var timeHtml = readLabel
          ? '<span class="msg-meta"><span class="msg-read">' + escapeHtml(readLabel) + '</span><span class="msg-time">' + escapeHtml(timeStr) + "</span></span>"
          : '<span class="msg-time">' + escapeHtml(timeStr) + "</span>";
        html.push(
          '<div class="msg-row mine" data-message-id="' + escapeHtml(m.id) + '">' +
            '<div class="msg-col">' +
              '<div class="bubble-stack bubble-stack-mine">' +
                quoteHtml +
                '<div class="msg-bubble-line">' +
                  timeHtml +
                  bubbleHtml +
                "</div>" +
                mediaActionsHtml +
                reactionBadgesHtml(m) +
                actionsHtml +
              "</div>" +
            "</div>" +
          "</div>"
        );
      } else {
        var senderLabel = cleanSenderName(m.fromName, chat);
        var senderColor = avatarColor(m.fromId || senderLabel);
        var senderInit = avatarInitial(senderLabel);
        var senderNameHtml = isGroup
          ? '<div class="msg-sender">' + escapeHtml(senderLabel) + "</div>"
          : "";
        html.push(
          '<div class="msg-row other" data-message-id="' + escapeHtml(m.id) + '">' +
            '<div class="avatar avatar-sm msg-avatar" style="background:' + senderColor + '">' + escapeHtml(senderInit) + avatarImgHtml(m.fromId) + "</div>" +
            '<div class="msg-col">' +
              senderNameHtml +
              '<div class="bubble-stack bubble-stack-other">' +
                quoteHtml +
                '<div class="msg-bubble-line">' +
                  bubbleHtml +
                  '<span class="msg-time">' + escapeHtml(timeStr) + "</span>" +
                "</div>" +
                mediaActionsHtml +
                reactionBadgesHtml(m) +
                actionsHtml +
              "</div>" +
            "</div>" +
          "</div>"
        );
      }
    }
    messagesEl.innerHTML = html.join("");
    applyPendingHighlight();
    if (nearBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function loadMessages(forceRefresh, forceScrollBottom, markRead) {
    if (!currentChatId) return;
    if (msgsBusy && !forceRefresh && !forceScrollBottom) return;
    var reqChatId = currentChatId;
    msgsBusy = true;
    var qs = [];
    if (forceRefresh) qs.push("refresh=1");
    if (markRead) qs.push("markRead=1");
    var url = withAccount("/api/chats/" + encodeURIComponent(reqChatId) + "/messages" + (qs.length ? "?" + qs.join("&") : ""));
    request("GET", url, null, function (status, data) {
      msgsBusy = false;
      if (reqChatId !== currentChatId) return;
      if (status === 200 && data) {
        renderMessages(data.chat, data.messages || [], Boolean(forceScrollBottom));
      } else {
        threadLoading.className = "thread-loading hidden";
      }
    });
  }

  /* Folder Manager Modal */
  function renderFolderList() {
    if (!folders.length) {
      folderListEl.innerHTML = '<p class="sidebar-note">ยังไม่มีหมวดหมู่ที่สร้างเอง กด "+ สร้างหมวดใหม่" เพื่อเพิ่ม</p>';
      return;
    }
    var html = [];
    for (var i = 0; i < folders.length; i++) {
      var f = folders[i];
      var cnt = f.chatIds ? f.chatIds.length : 0;
      html.push(
        '<div class="folder-row">' +
          '<div class="folder-row-info">' +
            '<span class="folder-row-name">' + escapeHtml(f.name) + "</span>" +
            '<span class="folder-row-count">(' + cnt + " แชท)</span>" +
          "</div>" +
          '<div class="folder-row-actions">' +
            '<button type="button" data-folder-edit="' + escapeHtml(f.id) + '">แก้ไข</button>' +
            '<button type="button" class="btn-danger" data-folder-delete="' + escapeHtml(f.id) + '">ลบ</button>' +
          "</div>" +
        "</div>"
      );
    }
    folderListEl.innerHTML = html.join("");
  }

  function renderFolderChatPicker() {
    var q = trimStr(folderChatSearch.value).toLowerCase();
    var sorted = sortChats(allChats);
    var html = [];
    for (var i = 0; i < sorted.length; i++) {
      var c = sorted[i];
      var name = String(c.name || c.id);
      if (q && name.toLowerCase().indexOf(q) === -1) continue;
      var checked = editingSelectedChatIds[c.id] ? " checked" : "";
      html.push(
        '<label class="picker-item' + (checked ? " selected" : "") + '">' +
          '<input type="checkbox" data-pick-chat="' + escapeHtml(c.id) + '"' + checked + ">" +
          '<span class="picker-item-name">' + escapeHtml(name) + "</span>" +
        "</label>"
      );
    }
    if (!html.length) {
      folderChatPicker.innerHTML = '<p class="sidebar-note">ไม่พบห้องแชท</p>';
      return;
    }
    folderChatPicker.innerHTML = html.join("");
  }

  function showFolderForm(folder) {
    editingFolderId = folder ? folder.id : null;
    editingSelectedChatIds = {};
    if (folder && folder.chatIds) {
      for (var i = 0; i < folder.chatIds.length; i++) {
        editingSelectedChatIds[folder.chatIds[i]] = true;
      }
    }
    folderFormTitle.innerHTML = folder ? "แก้ไขหมวดหมู่" : "สร้างหมวดหมู่ใหม่";
    folderNameInput.value = folder ? folder.name : "";
    folderChatSearch.value = "";
    folderFormError.className = "error hidden";
    folderFormError.innerHTML = "";
    folderListSection.className = "folder-list-section hidden";
    folderForm.className = "folder-form";
    renderFolderChatPicker();
    folderNameInput.focus();
  }

  function showFolderList() {
    folderForm.className = "folder-form hidden";
    folderListSection.className = "folder-list-section";
    renderFolderList();
  }

  function openFolderModal() {
    showFolderList();
    folderModal.className = "modal-backdrop";
  }

  function closeFolderModal() {
    folderModal.className = "modal-backdrop hidden";
  }

  /* Share Modal */
  function renderShareChatList() {
    var q = trimStr(shareChatSearch.value).toLowerCase();
    var sorted = sortChats(allChats);
    var html = [];
    for (var i = 0; i < sorted.length; i++) {
      var c = sorted[i];
      var name = String(c.name || c.id);
      if (q && name.toLowerCase().indexOf(q) === -1) continue;
      var isSel = c.id === shareTargetChatId;
      html.push(
        '<div class="picker-item' + (isSel ? " selected" : "") + '" data-share-chat="' + escapeHtml(c.id) + '">' +
          '<span class="picker-item-name">' + escapeHtml(name) + "</span>" +
        "</div>"
      );
    }
    if (!html.length) {
      shareChatList.innerHTML = '<p class="sidebar-note">ไม่พบห้องแชท</p>';
      return;
    }
    shareChatList.innerHTML = html.join("");
  }

  function openShareModal(msgId) {
    shareMessageId = msgId;
    shareTargetChatId = null;
    shareChatSearch.value = "";
    shareError.className = "error hidden";
    shareError.innerHTML = "";
    shareConfirmBtn.disabled = true;
    shareConfirmBtn.innerHTML = "ส่งต่อ";
    renderShareChatList();
    shareModal.className = "modal-backdrop";
    shareChatSearch.focus();
  }

  function closeShareModal() {
    shareModal.className = "modal-backdrop hidden";
    shareMessageId = null;
    shareTargetChatId = null;
  }

  function sendToKeepMemo(msgId, triggerBtn) {
    if (!msgId) return;
    if (triggerBtn) triggerBtn.disabled = true;
    request("POST", withAccount("/api/messages/" + encodeURIComponent(msgId) + "/keep-memo"), "{}", function (status, data) {
      if (triggerBtn) triggerBtn.disabled = false;
      if (status === 200 && data && data.ok) {
        showToast(data.message || "ส่งไปยัง Keep Memo แล้ว");
        loadChats(false);
      } else {
        showToast("ส่งไปยัง Keep Memo ไม่สำเร็จ");
      }
    });
  }

  function openLightbox(src, downloadUrl, isVideo) {
    if (isVideo && lightboxVideo) {
      lightboxImg.src = "";
      lightboxImg.className = "lightbox-img hidden";
      lightboxVideo.src = src;
      lightboxVideo.className = "lightbox-video";
      try { lightboxVideo.play(); } catch (e) {}
    } else {
      if (lightboxVideo) {
        try { lightboxVideo.pause(); } catch (e) {}
        lightboxVideo.src = "";
        lightboxVideo.className = "lightbox-video hidden";
      }
      lightboxImg.className = "lightbox-img";
      lightboxImg.src = src;
    }
    if (lightboxDownload) {
      if (downloadUrl) {
        lightboxDownload.href = downloadUrl;
        lightboxDownload.className = "lightbox-download";
      } else {
        lightboxDownload.href = "#";
        lightboxDownload.className = "lightbox-download hidden";
      }
    }
    lightbox.className = "lightbox";
  }

  function closeLightbox() {
    lightbox.className = "lightbox hidden";
    lightboxImg.src = "";
    lightboxImg.className = "lightbox-img";
    if (lightboxVideo) {
      try { lightboxVideo.pause(); } catch (e) {}
      lightboxVideo.src = "";
      lightboxVideo.className = "lightbox-video hidden";
    }
    if (lightboxDownload) {
      lightboxDownload.href = "#";
      lightboxDownload.className = "lightbox-download hidden";
    }
  }

  /* Event Handlers */
  categoryTabsEl.onclick = function (event) {
    var target = event.target;
    while (target && target !== categoryTabsEl) {
      if (target.getAttribute && target.getAttribute("data-tab")) {
        activeTab = target.getAttribute("data-tab");
        renderChats();
        return;
      }
      target = target.parentNode;
    }
  };

  manageFoldersBtn.onclick = openFolderModal;
  folderModalClose.onclick = closeFolderModal;
  folderModal.onclick = function (event) {
    if (event.target === folderModal) closeFolderModal();
  };
  folderNewBtn.onclick = function () {
    showFolderForm(null);
  };
  folderCancelBtn.onclick = showFolderList;
  folderChatSearch.oninput = renderFolderChatPicker;

  folderChatPicker.onchange = function (event) {
    var target = event.target;
    if (target && target.getAttribute && target.getAttribute("data-pick-chat")) {
      var cid = target.getAttribute("data-pick-chat");
      if (target.checked) {
        editingSelectedChatIds[cid] = true;
      } else {
        delete editingSelectedChatIds[cid];
      }
      if (target.parentNode) {
        target.parentNode.className = "picker-item" + (target.checked ? " selected" : "");
      }
    }
  };

  folderListEl.onclick = function (event) {
    var target = event.target;
    if (!target || !target.getAttribute) return;
    var editId = target.getAttribute("data-folder-edit");
    if (editId) {
      var f = findFolderById(editId);
      if (f) showFolderForm(f);
      return;
    }
    var delId = target.getAttribute("data-folder-delete");
    if (delId) {
      request("DELETE", withAccount("/api/folders/" + encodeURIComponent(delId)), null, function (status) {
        if (status === 200) {
          if (activeTab === "folder:" + delId) activeTab = "all";
          loadFolders();
          showToast("ลบหมวดหมู่แล้ว");
          window.setTimeout(renderFolderList, 120);
        }
      });
    }
  };

  folderForm.onsubmit = function (event) {
    event.preventDefault();
    var name = trimStr(folderNameInput.value);
    if (!name) {
      folderFormError.className = "error";
      folderFormError.innerHTML = "กรุณาระบุชื่อหมวดหมู่";
      return false;
    }
    var chatIds = [];
    for (var k in editingSelectedChatIds) {
      if (Object.prototype.hasOwnProperty.call(editingSelectedChatIds, k) && editingSelectedChatIds[k]) {
        chatIds.push(k);
      }
    }
    folderSaveBtn.disabled = true;
    var method = editingFolderId ? "PUT" : "POST";
    var url = withAccount(editingFolderId
      ? "/api/folders/" + encodeURIComponent(editingFolderId)
      : "/api/folders");
    request(method, url, JSON.stringify({ name: name, chatIds: chatIds }), function (status, data) {
      folderSaveBtn.disabled = false;
      if ((status === 200 || status === 201) && data && data.folder) {
        loadFolders();
        showToast(editingFolderId ? "บันทึกหมวดหมู่แล้ว" : "สร้างหมวดหมู่แล้ว");
        showFolderList();
      } else {
        folderFormError.className = "error";
        folderFormError.innerHTML = "บันทึกหมวดหมู่ไม่สำเร็จ";
      }
    });
    return false;
  };

  sortMenuBtn.onclick = function (event) {
    event.stopPropagation();
    toggleSortMenu();
  };

  sortMenuEl.onclick = function (event) {
    event.stopPropagation();
    var target = event.target;
    if (!target || !target.getAttribute) return;
    var mode = target.getAttribute("data-sort");
    if (mode === "time" || mode === "unread") {
      sortMode = mode;
      updateSortMenuUI();
      closeSortMenu();
      renderChats();
    }
  };

  markAllReadBtn.onclick = function (event) {
    event.stopPropagation();
    closeSortMenu();
    request("POST", withAccount("/api/chats/mark-all-read"), "{}", function (status) {
      if (status === 200) {
        for (var i = 0; i < allChats.length; i++) {
          allChats[i].unread = 0;
        }
        renderChats();
        showToast("เปลี่ยนเป็นอ่านแล้วทั้งหมดแล้ว");
      }
    });
  };

  document.onclick = function () {
    closeSortMenu();
  };

  shareModalClose.onclick = closeShareModal;
  shareCancelBtn.onclick = closeShareModal;
  shareModal.onclick = function (event) {
    if (event.target === shareModal) closeShareModal();
  };
  shareChatSearch.oninput = renderShareChatList;

  shareChatList.onclick = function (event) {
    var target = event.target;
    while (target && target !== shareChatList) {
      if (target.getAttribute && target.getAttribute("data-share-chat")) {
        shareTargetChatId = target.getAttribute("data-share-chat");
        shareConfirmBtn.disabled = false;
        renderShareChatList();
        return;
      }
      target = target.parentNode;
    }
  };

  shareConfirmBtn.onclick = function () {
    if (!shareMessageId || !shareTargetChatId) return;
    shareConfirmBtn.disabled = true;
    shareConfirmBtn.innerHTML = "กำลังส่งต่อ…";
    shareError.className = "error hidden";
    request(
      "POST",
      withAccount("/api/messages/" + encodeURIComponent(shareMessageId) + "/forward"),
      JSON.stringify({ targetChatId: shareTargetChatId }),
      function (status) {
        shareConfirmBtn.disabled = false;
        shareConfirmBtn.innerHTML = "ส่งต่อ";
        if (status === 200) {
          closeShareModal();
      closeNotesModal();
      closeAlbumsModal();
          showToast("ส่งต่อเรียบร้อยแล้ว");
          loadChats(false);
        } else {
          shareError.className = "error";
          shareError.innerHTML = "ส่งต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
        }
      }
    );
  };


  /* ---------- Right-click: mark chat as read / unread ---------- */
  var chatCtxMenu = null;

  function closeChatContextMenu() {
    if (chatCtxMenu) chatCtxMenu.className = "chat-ctx-menu hidden";
  }

  function ensureChatContextMenu() {
    if (chatCtxMenu) return chatCtxMenu;
    chatCtxMenu = document.createElement("div");
    chatCtxMenu.id = "chat-ctx-menu";
    chatCtxMenu.className = "chat-ctx-menu hidden";
    document.body.appendChild(chatCtxMenu);
    chatCtxMenu.onclick = function (event) {
      event.stopPropagation();
      var btn = event.target;
      while (btn && btn !== chatCtxMenu && !(btn.getAttribute && btn.getAttribute("data-ctx-action"))) btn = btn.parentNode;
      if (!btn || btn === chatCtxMenu) return;
      var action = btn.getAttribute("data-ctx-action");
      var chatId = chatCtxMenu.getAttribute("data-chat-id");
      closeChatContextMenu();
      if (!chatId) return;
      if (action === "pin" || action === "unpin") {
        var wantPin = action === "pin";
        request("POST", withAccount("/api/chats/" + encodeURIComponent(chatId) + "/pin"), JSON.stringify({ pinned: wantPin }), function (status) {
          if (status !== 200) {
            showToast("ปักหมุดไม่สำเร็จ");
            return;
          }
          for (var pi = 0; pi < allChats.length; pi++) {
            if (allChats[pi].id === chatId) {
              allChats[pi].pinned = wantPin;
              allChats[pi].pinnedAt = wantPin ? new Date().getTime() : 0;
              break;
            }
          }
          renderChats();
          loadChats(false);
        });
        return;
      }
      var makeUnread = action === "unread";
      request("POST", withAccount("/api/chats/" + encodeURIComponent(chatId) + (makeUnread ? "/unread" : "/read")), "{}", function (status) {
        if (status !== 200) {
          showToast("เปลี่ยนสถานะไม่สำเร็จ");
          return;
        }
        for (var i = 0; i < allChats.length; i++) {
          if (allChats[i].id === chatId) {
            allChats[i].unread = makeUnread ? Math.max(1, Number(allChats[i].unread || 0)) : 0;
            break;
          }
        }
        renderChats();
        loadChats(false);
      });
    };
    return chatCtxMenu;
  }

  chatsEl.oncontextmenu = function (event) {
    var target = event.target;
    var row = null;
    while (target && target !== chatsEl) {
      if (target.getAttribute && target.getAttribute("data-chat-id")) {
        row = target;
        break;
      }
      target = target.parentNode;
    }
    if (!row) return;
    event.preventDefault();
    var chatId = row.getAttribute("data-chat-id");
    var unread = 0;
    for (var i = 0; i < allChats.length; i++) {
      if (allChats[i].id === chatId) {
        unread = Number(allChats[i].unread || 0);
        break;
      }
    }
    var menu = ensureChatContextMenu();
    menu.setAttribute("data-chat-id", chatId);
    var pinned = false;
    for (var k = 0; k < allChats.length; k++) {
      if (allChats[k].id === chatId) {
        pinned = Boolean(allChats[k].pinned);
        break;
      }
    }
    menu.innerHTML = (unread > 0
      ? '<button type="button" class="chat-ctx-item" data-ctx-action="read">ทำเครื่องหมายว่าอ่านแล้ว</button>'
      : '<button type="button" class="chat-ctx-item" data-ctx-action="unread">ทำเครื่องหมายว่ายังไม่อ่าน</button>') +
      '<button type="button" class="chat-ctx-item" data-ctx-action="' + (pinned ? "unpin" : "pin") + '">' + (pinned ? "เลิกปักหมุด" : "ปักหมุดแชท") + "</button>";
    menu.className = "chat-ctx-menu";
    var x = event.clientX || 0;
    var y = event.clientY || 0;
    var w = menu.offsetWidth || 200;
    var h = menu.offsetHeight || 40;
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    if (x + w > vw - 4) x = Math.max(4, vw - w - 4);
    if (y + h > vh - 4) y = Math.max(4, vh - h - 4);
    menu.style.left = x + "px";
    menu.style.top = y + "px";
  };

  document.addEventListener("click", function () {
    closeChatContextMenu();
  });
  document.addEventListener("scroll", function () {
    closeChatContextMenu();
  }, true);
  window.addEventListener("resize", function () {
    closeChatContextMenu();
  });

  chatsEl.onclick = function (event) {
    var target = event.target;
    while (target && target !== chatsEl) {
      if (target.getAttribute && target.getAttribute("data-chat-id")) {
        openChat(target.getAttribute("data-chat-id"));
        return;
      }
      target = target.parentNode;
    }
  };

  messagesEl.onclick = function (event) {
    var target = event.target;
    var rnode = target;
    while (rnode && rnode !== messagesEl && !(rnode.getAttribute && (rnode.getAttribute("data-react-open") != null || rnode.getAttribute("data-react-badge") != null))) {
      rnode = rnode.parentNode;
    }
    var anode = target;
    while (anode && anode !== messagesEl && !(anode.getAttribute && (anode.getAttribute("data-reply-to") != null || anode.getAttribute("data-unsend") != null || anode.getAttribute("data-quote-id") != null))) {
      anode = anode.parentNode;
    }
    if (anode && anode !== messagesEl) {
      if (anode.getAttribute("data-reply-to") != null) setReplyTarget(anode.getAttribute("data-reply-to"));
      else if (anode.getAttribute("data-unsend") != null) unsendMessage(anode.getAttribute("data-unsend"));
      else highlightMessage(anode.getAttribute("data-quote-id"));
      return;
    }
    if (rnode && rnode !== messagesEl) {
      event.stopPropagation();
      if (rnode.getAttribute("data-react-open") != null) {
        openReactionBar(rnode, rnode.getAttribute("data-react-open"));
      } else if (rnode.getAttribute("data-react-self") === "1") {
        sendReaction(rnode.getAttribute("data-react-badge"), null);
      } else {
        openReactionBar(rnode, rnode.getAttribute("data-react-badge"));
      }
      return;
    }
    closeReactionBar();
    if (target && target.tagName === "IMG" && target.getAttribute("data-full")) {
      openLightbox(target.getAttribute("data-full"));
      return;
    }
    var dlBtn = target;
    while (dlBtn && dlBtn !== messagesEl && !(dlBtn.getAttribute && dlBtn.getAttribute("data-download-id") != null)) dlBtn = dlBtn.parentNode;
    if (dlBtn && dlBtn !== messagesEl) {
      handleLocalDownloadClick(dlBtn);
      return;
    }
    if (target && target.getAttribute && target.getAttribute("data-action")) {
      var action = target.getAttribute("data-action");
      var msgId = target.getAttribute("data-msg-id");
      if (action === "video-full") {
        openLightbox(target.getAttribute("data-video-src"), target.getAttribute("data-video-dl"), true);
        return;
      }
      if (action === "share" && msgId) {
        openShareModal(msgId);
      } else if (action === "keep-memo" && msgId) {
        sendToKeepMemo(msgId, target);
      }
    }
  };

  lightboxClose.onclick = closeLightbox;
  lightbox.onclick = function (event) {
    if (event.target === lightbox) closeLightbox();
  };

  document.onkeydown = function (event) {
    var key = event.key || event.keyCode;
    if (key === "Escape" || key === "Esc" || key === 27) {
      closeChatContextMenu();
      closeStickerPicker();
      closeReactionBar();
      closeLightbox();
      closeFolderModal();
      closeShareModal();
      closeSortMenu();
      if (stagedImages.length) clearStagedImages();
    }
  };

  chatSearchEl.oninput = function () {
    renderChats();
    scheduleSidebarMessageSearch();
  };


  /* ---------- Email login, tabs, cancel pending account ---------- */
  var loginTab = "qr";
  var loginTabEmail = document.getElementById("login-tab-email");
  var loginTabQr = document.getElementById("login-tab-qr");
  var emailLoginForm = document.getElementById("email-login-form");
  var qrLoginPanel = document.getElementById("qr-login-panel");
  var loginEmailInput = document.getElementById("login-email");
  var loginPasswordInput = document.getElementById("login-password");
  var emailLoginBtn = document.getElementById("email-login-btn");
  var loginCancelBtn = document.getElementById("login-cancel");
  var loginSteps = document.querySelector ? document.querySelector("#login-screen .steps") : null;

  function setLoginTab(tab) {
    loginTab = tab === "email" ? "email" : "qr";
    if (loginTabEmail) loginTabEmail.className = loginTab === "email" ? "login-tab active" : "login-tab";
    if (loginTabQr) loginTabQr.className = loginTab === "qr" ? "login-tab active" : "login-tab";
    if (emailLoginForm) emailLoginForm.className = loginTab === "email" ? "email-login-form" : "email-login-form hidden";
    if (qrLoginPanel) qrLoginPanel.className = loginTab === "qr" ? "" : "hidden";
    if (loginSteps) loginSteps.className = loginTab === "qr" ? "steps" : "steps hidden";
  }

  function accountIsPending(acct) {
    if (!acct || acct.kind === "oa") return false;
    return acct.state !== "ready" && !acct.lineMid;
  }

  function updateLoginCancel() {
    if (!loginCancelBtn) return;
    var cur = getActiveAccount();
    var othersReady = false;
    for (var i = 0; i < accountsList.length; i++) {
      if (accountsList[i].id !== activeAccountId && accountsList[i].state === "ready") othersReady = true;
    }
    var show = accountsList.length > 1 || othersReady || (cur && accountIsPending(cur) && accountsList.length > 1);
    loginCancelBtn.className = show ? "login-cancel" : "login-cancel hidden";
  }

  function firstReadyAccountId(exceptId) {
    for (var i = 0; i < accountsList.length; i++) {
      if (accountsList[i].id !== exceptId && accountsList[i].state === "ready") return accountsList[i].id;
    }
    for (var j = 0; j < accountsList.length; j++) {
      if (accountsList[j].id !== exceptId) return accountsList[j].id;
    }
    return null;
  }

  function cancelPendingLogin(accountId) {
    if (!accountId) return;
    request("POST", "/api/accounts/" + encodeURIComponent(accountId) + "/login/cancel", "{}", function (status, data) {
      if (status !== 200 || !data) {
        showToast("ยกเลิกไม่สำเร็จ");
        return;
      }
      if (loginPasswordInput) loginPasswordInput.value = "";
      var next = data.switchTo;
      loadAccounts(function () {
        if (data.deleted) {
          var target = next && next !== accountId ? next : firstReadyAccountId(accountId);
          if (target && target !== activeAccountId) switchAccount(target);
          else {
            activeAccountId = target || activeAccountId;
            loadStatus();
          }
          showToast("ยกเลิกการเพิ่มบัญชีแล้ว");
        } else {
          loadStatus();
        }
        renderAccountRail();
      });
    });
  }

  if (loginTabEmail) loginTabEmail.onclick = function () { setLoginTab("email"); };
  if (loginTabQr) loginTabQr.onclick = function () { setLoginTab("qr"); };
  if (loginCancelBtn) {
    loginCancelBtn.onclick = function () {
      cancelPendingLogin(activeAccountId);
    };
  }
  if (emailLoginForm) {
    emailLoginForm.onsubmit = function (event) {
      if (event && event.preventDefault) event.preventDefault();
      var email = trimStr(loginEmailInput ? loginEmailInput.value : "");
      var password = loginPasswordInput ? loginPasswordInput.value : "";
      if (!email || email.indexOf("@") === -1 || !password) {
        showLoginError("กรุณากรอกอีเมลและรหัสผ่าน");
        return false;
      }
      if (emailLoginBtn) emailLoginBtn.disabled = true;
      showLoginError("");
      var body = JSON.stringify({ email: email, password: password });
      if (loginPasswordInput) loginPasswordInput.value = "";
      request("POST", "/api/accounts/" + encodeURIComponent(activeAccountId) + "/login/email", body, function (status, data) {
        if (emailLoginBtn) emailLoginBtn.disabled = false;
        if (status === 200 && data) {
          renderStatus(data);
        } else {
          showLoginError((data && data.error) || "เข้าสู่ระบบด้วยอีเมลไม่สำเร็จ");
        }
      });
      return false;
    };
  }

  showQrBtn.onclick = function () {
    showQrBtn.disabled = true;
    showQrBtn.innerHTML = "กำลังเตรียม QR Code…";
    loginWait.className = "wait";
    showLoginError("");
    request("POST", "/api/accounts/" + encodeURIComponent(activeAccountId) + "/qr/start", null, function (status, data) {
      if (status === 200 && data) {
        renderStatus(data);
      } else {
        showQrBtn.disabled = false;
        showQrBtn.innerHTML = "แสดง QR Code เข้าสู่ระบบ LINE";
        loginWait.className = "wait hidden";
        showLoginError("ไม่สามารถสร้าง QR Code ได้ กรุณาลองใหม่อีกครั้ง");
      }
    });
  };

  var stagedImages = [];
  var stagedSeq = 0;
  var stagedGen = 0;
  var stagedSending = false;
  var MAX_STAGED_IMAGES = 10;
  var MAX_ATTACH_FILE_BYTES = 50 * 1024 * 1024;
  var MAX_ATTACH_VIDEO_BYTES = 200 * 1024 * 1024;
  function isVideoFile(file) {
    if (!file) return false;
    var type = String(file.type || "").toLowerCase();
    if (type.indexOf("video/") === 0) return true;
    return /.(mp4|mov|m4v|webm)$/i.test(String(file.name || ""));
  }
  var fileEl = document.getElementById("file-attach");
  var attachPreview = document.getElementById("attach-preview");
  var attachPreviewStrip = document.getElementById("attach-preview-strip");
  var attachPreviewCount = document.getElementById("attach-preview-count");
  var attachPreviewProgress = document.getElementById("attach-preview-progress");
  var attachPreviewClear = document.getElementById("attach-preview-clear");
  var threadPane = composer.parentNode;

  function isImageFile(file) {
    if (!file) return false;
    var type = String(file.type || "");
    if (type.indexOf("image/") === 0) return true;
    if (type) return false;
    var name = String(file.name || "").toLowerCase();
    return /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/.test(name);
  }

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (Math.round((n / 1024) * 10) / 10) + " KB";
    return (Math.round((n / (1024 * 1024)) * 10) / 10) + " MB";
  }

  function revokeUrl(url) {
    if (!url) return;
    try {
      URL.revokeObjectURL(url);
    } catch (e) {}
  }

  function setStagedProgress(text) {
    if (!attachPreviewProgress) return;
    attachPreviewProgress.innerHTML = escapeHtml(text || "");
  }

  function renderStagedImages() {
    var n = stagedImages.length;
    if (!attachPreview) return;
    if (!n) {
      attachPreview.className = "attach-preview hidden";
      if (attachPreviewStrip) attachPreviewStrip.innerHTML = "";
      if (!stagedSending) setStagedProgress("");
      return;
    }
    var html = [];
    var images = 0;
    var files = 0;
    for (var i = 0; i < n; i++) {
      var item = stagedImages[i];
      var label = escapeHtml(item.file.name || (item.kind === "file" ? "ไฟล์" : "รูปภาพ"));
      var sizeLabel = escapeHtml(formatFileSize(item.file.size));
      if (item.kind === "file") {
        files++;
        html.push(
          '<div class="attach-file-chip" title="' + label + " (" + sizeLabel + ')">' +
            '<span class="attach-file-icon" aria-hidden="true">&#128196;</span>' +
            '<span class="attach-file-text">' +
              '<span class="attach-file-name">' + label + '</span>' +
              '<span class="attach-file-size">' + sizeLabel + '</span>' +
            '</span>' +
            '<button type="button" class="attach-thumb-remove" data-staged-remove="' + item.id + '" title="เอาไฟล์นี้ออก" aria-label="เอาไฟล์นี้ออก">&times;</button>' +
          '</div>'
        );
      } else {
        images++;
        html.push(
          '<div class="attach-thumb" title="' + label + " (" + sizeLabel + ')">' +
            (item.url
              ? '<img class="attach-thumb-img" src="' + escapeHtml(item.url) + '" alt="' + label + '">'
              : '<span class="attach-thumb-fallback">' + label + "</span>") +
            '<button type="button" class="attach-thumb-remove" data-staged-remove="' + item.id + '" title="เอารูปนี้ออก" aria-label="เอารูปนี้ออก">&times;</button>' +
          "</div>"
        );
      }
    }
    if (attachPreviewStrip) attachPreviewStrip.innerHTML = html.join("");
    var countText;
    if (images && files) countText = n + " รายการ";
    else if (files) countText = files + " ไฟล์";
    else countText = images >= 2 ? images + " รูป" : "1 รูป";
    if (attachPreviewCount) attachPreviewCount.innerHTML = countText;
    if (attachPreviewClear) {
      attachPreviewClear.className = n >= 2 && !stagedSending ? "attach-preview-clear" : "attach-preview-clear hidden";
    }
    attachPreview.className = "attach-preview";
  }

  function clearStagedImages() {
    stagedGen++;
    for (var i = 0; i < stagedImages.length; i++) revokeUrl(stagedImages[i].url);
    stagedImages = [];
    if (photoEl) photoEl.value = "";
    if (fileEl) fileEl.value = "";
    if (!stagedSending) setStagedProgress("");
    renderStagedImages();
  }

  function removeStagedImage(id) {
    for (var i = 0; i < stagedImages.length; i++) {
      if (stagedImages[i].id === id) {
        revokeUrl(stagedImages[i].url);
        stagedImages.splice(i, 1);
        break;
      }
    }
    renderStagedImages();
  }

  function appendStagedImages(files) {
    return appendStagedItems(files, true);
  }

  // imagesOnly=true keeps the old behaviour for the photo picker and paste.
  function appendStagedItems(files, imagesOnly) {
    if (!currentChatId || !files || !files.length) return 0;
    var added = 0;
    var skipped = 0;
    var tooBig = 0;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (!file) continue;
      var isImg = isImageFile(file);
      if (!isImg && imagesOnly) continue;
      if (stagedImages.length >= MAX_STAGED_IMAGES) {
        skipped++;
        continue;
      }
      var isVid = !isImg && isVideoFile(file);
      if (isVid && file.size > MAX_ATTACH_VIDEO_BYTES) {
        tooBig++;
        continue;
      }
      if (!isImg && !isVid && file.size > MAX_ATTACH_FILE_BYTES) {
        tooBig++;
        continue;
      }
      var url = null;
      if (isImg) {
        try {
          url = URL.createObjectURL(file);
        } catch (e) {
          url = null;
        }
      }
      stagedSeq++;
      stagedImages.push({ id: "s" + stagedSeq, file: file, url: url, kind: isImg ? "image" : (isVid ? "video" : "file") });
      added++;
    }
    var err = "";
    if (skipped) err = "แนบได้สูงสุด " + MAX_STAGED_IMAGES + " รายการต่อครั้ง";
    else if (tooBig) err = "ไฟล์ใหญ่เกิน 50 MB ส่งไม่ได้";
    if (added) {
      renderStagedImages();
      showComposerError(err);
      try {
        textEl.focus();
      } catch (e2) {}
    } else if (err) {
      showComposerError(err);
    }
    return added;
  }

  function fileKey(file) {
    // lastModified is left out on purpose: Chrome gives the clipboardData.files copy
    // and the clipboardData.items copy of one pasted image lastModified values 1 ms apart.
    return String(file.name || "") + "|" + String(file.size || 0) + "|" + String(file.type || "");
  }

  function clipboardImageRank(file) {
    var type = String(file.type || "").toLowerCase();
    var name = String(file.name || "").toLowerCase();
    if (type === "image/png" || /\.png$/.test(name)) return 0;
    if (type === "image/jpeg" || type === "image/jpg" || /\.jpe?g$/.test(name)) return 1;
    if (type === "image/gif" || /\.gif$/.test(name)) return 2;
    if (type === "image/webp" || /\.webp$/.test(name)) return 3;
    if (type === "image/tiff" || type === "image/tif" || /\.tiff?$/.test(name)) return 9;
    return 5;
  }

  function isGenericClipboardName(file) {
    // Screenshots / copied image data arrive as "image.png", "image.tiff", "blob" or no name.
    // Real files copied in Finder keep their own names.
    var n = String(file.name || "").toLowerCase();
    return !n || n === "blob" || /^image\.[a-z0-9]+$/.test(n);
  }

  function imagesFromClipboard(cd) {
    var out = [];
    var seenObj = [];
    var seenKey = [];
    function add(file) {
      if (!isImageFile(file)) return;
      var k = fileKey(file);
      for (var s = 0; s < seenObj.length; s++) {
        if (seenObj[s] === file) return;
      }
      for (var t = 0; t < seenKey.length; t++) {
        if (seenKey[t] === k) return;
      }
      seenObj.push(file);
      seenKey.push(k);
      out.push(file);
    }
    if (!cd) return out;
    var i;
    // Prefer clipboardData.files. Only read clipboardData.items when files has no image,
    // because on macOS both lists describe the same pasted image(s).
    if (cd.files && cd.files.length) {
      for (i = 0; i < cd.files.length; i++) add(cd.files[i]);
    }
    if (!out.length && cd.items && cd.items.length) {
      for (i = 0; i < cd.items.length; i++) {
        var item = cd.items[i];
        if (!item || item.kind !== "file") continue;
        if (item.type && String(item.type).indexOf("image/") !== 0) continue;
        var f = null;
        try {
          f = item.getAsFile();
        } catch (e) {
          f = null;
        }
        add(f);
      }
    }
    // One copied image exposed as several formats (image.png + image.tiff):
    // keep only the preferred PNG/JPEG representation.
    if (out.length > 1) {
      var allGeneric = true;
      var types = [];
      for (i = 0; i < out.length; i++) {
        if (!isGenericClipboardName(out[i])) allGeneric = false;
        var ty = String(out[i].type || "").toLowerCase();
        if (types.indexOf(ty) === -1) types.push(ty);
      }
      if (allGeneric && types.length > 1) {
        var best = out[0];
        for (i = 1; i < out.length; i++) {
          if (clipboardImageRank(out[i]) < clipboardImageRank(best)) best = out[i];
        }
        return [best];
      }
    }
    return out;
  }

  function composerVisible() {
    return Boolean(currentChatId) && (" " + composer.className + " ").indexOf(" hidden ") === -1;
  }

  function onPasteImage(event) {
    // paste is bound on nested elements (textarea, composer, messages, thread);
    // handle each paste event only once as it bubbles up.
    if (event.__linePasteHandled) return;
    event.__linePasteHandled = true;
    if (!composerVisible()) return;
    var files = imagesFromClipboard(event.clipboardData || window.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    if (stagedSending) return;
    appendStagedImages(files);
  }

  function dragHasFiles(event) {
    var dt = event.dataTransfer;
    if (!dt || !dt.types) return true;
    for (var i = 0; i < dt.types.length; i++) {
      if (dt.types[i] === "Files" || dt.types[i] === "application/x-moz-file") return true;
    }
    return false;
  }

  function setDropHighlight(on) {
    if (!threadPane) return;
    var cls = " " + threadPane.className + " ";
    var has = cls.indexOf(" drop-target ") !== -1;
    if (on && !has) threadPane.className = threadPane.className + " drop-target";
    if (!on && has) threadPane.className = cls.replace(" drop-target ", " ").replace(/^\s+|\s+$/g, "");
  }

  var dragDepth = 0;

  function onDragEnter(event) {
    if (!composerVisible() || !dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    setDropHighlight(true);
  }

  function onDragOver(event) {
    if (!composerVisible() || !dragHasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      try {
        event.dataTransfer.dropEffect = "copy";
      } catch (e) {}
    }
    setDropHighlight(true);
  }

  function onDragLeave(event) {
    if (dragDepth > 0) dragDepth--;
    if (dragDepth === 0) setDropHighlight(false);
  }

  function onDropImage(event) {
    dragDepth = 0;
    setDropHighlight(false);
    var dt = event.dataTransfer;
    if (!dt) return;
    event.preventDefault();
    if (!composerVisible()) return;
    var files = dt.files;
    if (!files || !files.length) return;
    if (stagedSending) return;
    var images = [];
    for (var i = 0; i < files.length; i++) {
      if (isImageFile(files[i])) images.push(files[i]);
    }
    appendStagedItems(files, false);
    // Dropped images are staged too (same as appendStagedImages(images); before files were supported).
  }

  function bindPasteDrop(el) {
    if (!el) return;
    el.addEventListener("paste", onPasteImage, false);
  }

  bindPasteDrop(textEl);
  bindPasteDrop(composer);
  setupSearchUi();
  bindPasteDrop(messagesEl);
  bindPasteDrop(threadPane);

  if (threadPane) {
    threadPane.addEventListener("dragenter", onDragEnter, false);
    threadPane.addEventListener("dragover", onDragOver, false);
    threadPane.addEventListener("dragleave", onDragLeave, false);
    threadPane.addEventListener("drop", onDropImage, false);
  }

  if (attachPreviewStrip) {
    attachPreviewStrip.onclick = function (event) {
      var target = event.target;
      while (target && target !== attachPreviewStrip && !(target.getAttribute && target.getAttribute("data-staged-remove"))) {
        target = target.parentNode;
      }
      if (!target || target === attachPreviewStrip) return;
      if (stagedSending) return;
      removeStagedImage(target.getAttribute("data-staged-remove"));
      try {
        textEl.focus();
      } catch (e) {}
    };
  }

  if (attachPreviewClear) {
    attachPreviewClear.onclick = function () {
      if (stagedSending) return;
      clearStagedImages();
      try {
        textEl.focus();
      } catch (e) {}
    };
  }

  function sendTextOnly() {
    var text = trimStr(textEl.value);
    if (!text) return;
    var mentions = collectMentions(textEl.value, text);
    var payload = { text: text };
    if (mentions.length) payload.mentions = mentions;
    if (replyTarget && replyTarget.chatId === currentChatId) payload.replyToMessageId = replyTarget.id;
    sendBtn.disabled = true;
    request(
      "POST",
      withAccount("/api/chats/" + encodeURIComponent(currentChatId) + "/messages"),
      JSON.stringify(payload),
      function (status, data) {
        sendBtn.disabled = false;
        if (status !== 200) {
          showComposerError((data && data.error) || "ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
          return;
        }
        textEl.value = "";
        resetMentions();
        clearReplyTarget();
        loadMessages(false, true, true);
        loadChats(false);
      }
    );
  }

  function sendStagedImages() {
    if (!currentChatId || !stagedImages.length || stagedSending) return;
    stagedSending = true;
    showComposerError("");
    var chatId = currentChatId;
    var gen = stagedGen;
    var text = trimStr(textEl.value);
    var total = stagedImages.length;
    var done = 0;
    sendBtn.disabled = true;
    renderStagedImages();

    function aborted() {
      return gen !== stagedGen || currentChatId !== chatId;
    }

    function finishSending() {
      stagedSending = false;
      sendBtn.disabled = false;
      setStagedProgress("");
      renderStagedImages();
      loadMessages(false, true, true);
      loadChats(false);
    }

    function sendTextAfter() {
      if (!text || aborted()) {
        finishSending();
        return;
      }
      request(
        "POST",
        withAccount("/api/chats/" + encodeURIComponent(chatId) + "/messages"),
        JSON.stringify((function () {
          var body = { text: text };
          var ms = collectMentions(textEl.value, text);
          if (ms.length) body.mentions = ms;
          return body;
        })()),
        function (textStatus) {
          if (textStatus !== 200) {
            showComposerError("ส่งไฟล์แนบแล้ว แต่ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
          } else if (trimStr(textEl.value) === text) {
            textEl.value = "";
            resetMentions();
          }
          finishSending();
        }
      );
    }

    function sendNext() {
      if (aborted()) {
        stagedSending = false;
        sendBtn.disabled = !currentChatId;
        setStagedProgress("");
        renderStagedImages();
        return;
      }
      if (!stagedImages.length) {
        setStagedProgress("");
        sendTextAfter();
        return;
      }
      var item = stagedImages[0];
      var isFileItem = item.kind === "file";
      var isVideoItem = item.kind === "video";
      setStagedProgress((isVideoItem ? "กำลังส่งวิดีโอ " : (isFileItem ? "กำลังส่งไฟล์ " : "กำลังส่งรูป ")) + (done + 1) + "/" + total + "...");
      var form = new FormData();
      if (isVideoItem) form.append("video", item.file, item.file.name || "video.mp4");
      else if (isFileItem) form.append("file", item.file, item.file.name || "file");
      else form.append("photo", item.file, item.file.name || "photo.png");
      var uploadSuffix = isVideoItem ? "/video" : (isFileItem ? "/file" : "/photo");
      request("POST", withAccount("/api/chats/" + encodeURIComponent(chatId) + uploadSuffix), form, function (status, data) {
        if (status !== 200) {
          stagedSending = false;
          sendBtn.disabled = false;
          setStagedProgress("");
          renderStagedImages();
          var errMsg = (data && data.error) ? data.error : ((isFileItem ? "ส่งไฟล์ไม่สำเร็จ (" : "ส่งรูปไม่สำเร็จ (") + (done + 1) + "/" + total + ") กรุณาลองใหม่อีกครั้ง");
          showComposerError(errMsg);
          if (done > 0) {
            loadMessages(false, true, true);
            loadChats(false);
          }
          return;
        }
        done++;
        // Remove only the image that was sent, so a later failure leaves just the unsent ones.
        for (var i = 0; i < stagedImages.length; i++) {
          if (stagedImages[i] === item) {
            revokeUrl(item.url);
            stagedImages.splice(i, 1);
            break;
          }
        }
        renderStagedImages();
        sendNext();
      });
    }

    sendNext();
  }


  /* ---------- @mention autocomplete (group / room chats) ---------- */
  var mentionCache = {};
  var mentionOpen = false;
  var mentionFiltered = [];
  var mentionIndex = 0;
  var mentionStart = -1;
  var mentionDismissedAt = -1;
  var trackedMentions = [];
  var mentionPopover = null;

  function isGroupChatId(chatId) {
    if (!chatId) return false;
    var c = chatId.charAt(0);
    return c === "c" || c === "r";
  }

  function ensureMentionPopover() {
    if (mentionPopover) return mentionPopover;
    mentionPopover = document.createElement("div");
    mentionPopover.id = "mention-popover";
    mentionPopover.className = "mention-popover hidden";
    mentionPopover.setAttribute("role", "listbox");
    composer.insertBefore(mentionPopover, composer.firstChild);
    mentionPopover.onmousedown = function (event) {
      // Keep focus in the textarea.
      event.preventDefault();
    };
    mentionPopover.onclick = function (event) {
      var node = event.target;
      while (node && node !== mentionPopover && !(node.getAttribute && node.getAttribute("data-mention-index") != null)) {
        node = node.parentNode;
      }
      if (!node || node === mentionPopover) return;
      pickMention(Number(node.getAttribute("data-mention-index")));
    };
    return mentionPopover;
  }

  function prefetchMembers(chatId) {
    if (!isGroupChatId(chatId)) return;
    var entry = mentionCache[chatId];
    if (entry && (entry.loading || Date.now() - entry.at < 5 * 60 * 1000)) return;
    mentionCache[chatId] = { loading: true, at: Date.now(), members: entry ? entry.members : [] };
    request("GET", withAccount("/api/chats/" + encodeURIComponent(chatId) + "/members"), null, function (status, data) {
      if (status === 200 && data && data.members) {
        mentionCache[chatId] = { loading: false, at: Date.now(), members: data.members };
        if (mentionOpen && currentChatId === chatId) updateMentionPopover();
      } else {
        mentionCache[chatId] = { loading: false, at: 0, members: [] };
      }
    });
  }

  function resetMentions() {
    trackedMentions = [];
    mentionDismissedAt = -1;
    closeMentionPopover();
  }

  function closeMentionPopover() {
    mentionOpen = false;
    mentionFiltered = [];
    mentionStart = -1;
    if (mentionPopover) mentionPopover.className = "mention-popover hidden";
  }

  function isMentionBoundary(ch) {
    return ch === " " || ch === "\n" || ch === "\t" || ch === "\r" || ch === "\u00a0";
  }

  function findMentionQuery() {
    var caret = typeof textEl.selectionStart === "number" ? textEl.selectionStart : textEl.value.length;
    var value = textEl.value;
    var i = caret - 1;
    while (i >= 0) {
      var ch = value.charAt(i);
      if (ch === "@") break;
      if (ch === "\n" || ch === "\r") return null;
      if (caret - i > 40) return null;
      i--;
    }
    if (i < 0 || value.charAt(i) !== "@") return null;
    if (i > 0 && !isMentionBoundary(value.charAt(i - 1))) return null;
    var query = value.substring(i + 1, caret);
    // A completed mention ("@Name ") should not reopen the list.
    for (var t = 0; t < trackedMentions.length; t++) {
      var tm = trackedMentions[t];
      if (tm.start === i && caret > i + tm.label.length) return null;
    }
    return { start: i, caret: caret, query: query };
  }

  function updateMentionPopover() {
    if (!isGroupChatId(currentChatId)) {
      closeMentionPopover();
      return;
    }
    var found = findMentionQuery();
    if (!found) {
      mentionDismissedAt = -1;
      closeMentionPopover();
      return;
    }
    if (mentionDismissedAt === found.start) {
      closeMentionPopover();
      return;
    }
    prefetchMembers(currentChatId);
    var entry = mentionCache[currentChatId];
    var members = entry && entry.members ? entry.members : [];
    var q = found.query.toLowerCase();
    var filtered = [];
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var name = String(m.displayName || "");
      if (!q || name.toLowerCase().indexOf(q) !== -1 || (m.all && "all".indexOf(q) === 0)) filtered.push(m);
    }
    if (!filtered.length && !(entry && entry.loading)) {
      closeMentionPopover();
      return;
    }
    var pop = ensureMentionPopover();
    var keepIndex = mentionOpen && mentionStart === found.start ? mentionIndex : 0;
    mentionOpen = true;
    mentionStart = found.start;
    mentionFiltered = filtered;
    mentionIndex = keepIndex < filtered.length ? keepIndex : 0;
    var html = [];
    if (!filtered.length) {
      html.push('<div class="mention-empty">กำลังโหลดรายชื่อ…</div>');
    }
    for (var j = 0; j < filtered.length; j++) {
      var fm = filtered[j];
      var label = fm.all ? "@All (ทั้งหมด)" : String(fm.displayName || fm.mid);
      var avatar = fm.all
        ? '<span class="avatar avatar-sm mention-avatar mention-avatar-all">@</span>'
        : '<span class="avatar avatar-sm mention-avatar" style="background:' + avatarColor(fm.mid || label) + '">' +
          escapeHtml(avatarInitial(label)) + avatarImgHtml(fm.mid) + "</span>";
      html.push(
        '<div class="mention-item' + (j === mentionIndex ? " active" : "") + '" role="option" data-mention-index="' + j + '">' +
          avatar + '<span class="mention-name">' + escapeHtml(label) + "</span></div>"
      );
    }
    pop.innerHTML = html.join("");
    pop.className = "mention-popover";
    var active = pop.querySelector ? pop.querySelector(".mention-item.active") : null;
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: "nearest" }); } catch (e) { active.scrollIntoView(false); }
    }
  }

  function moveMentionSelection(delta) {
    if (!mentionFiltered.length) return;
    mentionIndex = (mentionIndex + delta + mentionFiltered.length) % mentionFiltered.length;
    var pop = ensureMentionPopover();
    var items = pop.getElementsByClassName("mention-item");
    for (var i = 0; i < items.length; i++) {
      items[i].className = "mention-item" + (i === mentionIndex ? " active" : "");
    }
    var active = items[mentionIndex];
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: "nearest" }); } catch (e) { active.scrollIntoView(false); }
    }
  }

  function pickMention(index) {
    var m = mentionFiltered[index];
    if (!m || mentionStart < 0) return;
    var value = textEl.value;
    var caret = typeof textEl.selectionStart === "number" ? textEl.selectionStart : value.length;
    var name = m.all ? "All" : String(m.displayName || m.mid);
    var label = "@" + name;
    var insert = label + " ";
    var start = mentionStart;
    textEl.value = value.substring(0, start) + insert + value.substring(caret);
    var newCaret = start + insert.length;
    // Shift tracked mentions that sit after the replaced range.
    var delta = insert.length - (caret - start);
    var kept = [];
    for (var i = 0; i < trackedMentions.length; i++) {
      var tm = trackedMentions[i];
      if (tm.start >= caret) {
        tm.start += delta;
        kept.push(tm);
      } else if (tm.start + tm.label.length <= start) {
        kept.push(tm);
      }
    }
    kept.push({ mid: m.all ? "" : m.mid, all: Boolean(m.all), label: label, start: start });
    kept.sort(function (a, b) { return a.start - b.start; });
    trackedMentions = kept;
    closeMentionPopover();
    textEl.focus();
    if (textEl.setSelectionRange) textEl.setSelectionRange(newCaret, newCaret);
  }

  /** Builds mention offsets for the trimmed text that will be sent. */
  function collectMentions(rawValue, trimmedText) {
    var out = [];
    if (!trackedMentions.length || !trimmedText) return out;
    var lead = rawValue.length - rawValue.replace(/^\s+/, "").length;
    var searchFrom = 0;
    var sorted = trackedMentions.slice().sort(function (a, b) { return a.start - b.start; });
    for (var i = 0; i < sorted.length; i++) {
      var tm = sorted[i];
      var expected = tm.start - lead;
      var idx = -1;
      if (expected >= 0 && trimmedText.substr(expected, tm.label.length) === tm.label) {
        idx = expected;
      } else {
        idx = trimmedText.indexOf(tm.label, searchFrom);
      }
      if (idx >= 0 && idx < searchFrom) idx = trimmedText.indexOf(tm.label, searchFrom);
      if (idx < 0) continue; // user edited/deleted this mention
      var end = idx + tm.label.length;
      if (end > trimmedText.length) continue;
      var item = { start: idx, end: end };
      if (tm.all) item.all = true;
      else item.mid = tm.mid;
      out.push(item);
      searchFrom = end;
    }
    return out;
  }

  function renderTextWithMentions(text, mentions) {
    if (!mentions || !mentions.length) return escapeHtml(text);
    var html = "";
    var pos = 0;
    var list = mentions.slice().sort(function (a, b) { return a.start - b.start; });
    for (var i = 0; i < list.length; i++) {
      var s = Number(list[i].start);
      var e = Number(list[i].end);
      if (!(s >= pos && e > s && e <= text.length)) continue;
      html += escapeHtml(text.substring(pos, s));
      html += '<span class="mention-tag">' + escapeHtml(text.substring(s, e)) + "</span>";
      pos = e;
    }
    html += escapeHtml(text.substring(pos));
    return html;
  }


  /* ---------- Sticker picker ---------- */
  var stickerBtn = document.getElementById("sticker-btn");
  var stickerPicker = null;
  var stickerPacks = null;
  var stickerActivePack = 0;
  var stickerSending = false;

  function closeStickerPicker() {
    if (stickerPicker) stickerPicker.className = "sticker-picker hidden";
  }

  function stickerPickerOpen() {
    return stickerPicker && stickerPicker.className.indexOf("hidden") === -1;
  }

  function ensureStickerPicker() {
    if (stickerPicker) return stickerPicker;
    stickerPicker = document.createElement("div");
    stickerPicker.id = "sticker-picker";
    stickerPicker.className = "sticker-picker hidden";
    composer.appendChild(stickerPicker);
    stickerPicker.onclick = function (event) {
      event.stopPropagation();
      var node = event.target;
      while (node && node !== stickerPicker && !(node.getAttribute && (node.getAttribute("data-pack-index") != null || node.getAttribute("data-sticker-id") != null))) {
        node = node.parentNode;
      }
      if (!node || node === stickerPicker) return;
      if (node.getAttribute("data-pack-index") != null) {
        stickerActivePack = Number(node.getAttribute("data-pack-index")) || 0;
        renderStickerPicker();
        return;
      }
      sendSticker(
        node.getAttribute("data-sticker-id"),
        node.getAttribute("data-package-id"),
        node.getAttribute("data-sticker-version") || "1"
      );
    };
    return stickerPicker;
  }

  function renderStickerPicker() {
    var picker = ensureStickerPicker();
    if (!stickerPacks || !stickerPacks.length) {
      picker.innerHTML = '<div class="sticker-empty">กำลังโหลดสติ๊กเกอร์…</div>';
      return;
    }
    if (stickerActivePack >= stickerPacks.length) stickerActivePack = 0;
    var tabs = ['<div class="sticker-tabs">'];
    for (var i = 0; i < stickerPacks.length; i++) {
      tabs.push(
        '<button type="button" class="sticker-tab' + (i === stickerActivePack ? " active" : "") + '" data-pack-index="' + i + '">' +
          escapeHtml(stickerPacks[i].name || stickerPacks[i].packageId) + "</button>"
      );
    }
    tabs.push("</div>");
    var pack = stickerPacks[stickerActivePack];
    var grid = ['<div class="sticker-grid">'];
    var list = pack.stickers || [];
    for (var j = 0; j < list.length; j++) {
      var st = list[j];
      grid.push(
        '<button type="button" class="sticker-cell" data-sticker-id="' + escapeHtml(st.id) + '" data-package-id="' + escapeHtml(st.packageId) + '" data-sticker-version="' + escapeHtml(st.version || "1") + '">' +
          '<img src="' + withAccount("/api/sticker-image/" + encodeURIComponent(st.id)) + '" alt="" loading="lazy">' +
        "</button>"
      );
    }
    if (!list.length) grid.push('<div class="sticker-empty">ไม่มีสติ๊กเกอร์ในชุดนี้</div>');
    grid.push("</div>");
    picker.innerHTML = tabs.join("") + grid.join("");
  }

  function loadStickerPacks(done) {
    request("GET", withAccount("/api/stickers"), null, function (status, data) {
      if (status === 200 && data && data.packs) {
        stickerPacks = data.packs;
      } else if (!stickerPacks) {
        stickerPacks = [];
      }
      if (done) done();
    });
  }

  function sendSticker(stickerId, packageId, version) {
    if (!currentChatId || !stickerId || !packageId || stickerSending) return;
    if (currentChatId === "local-keep-memo") {
      showComposerError("ส่งสติ๊กเกอร์ไปยัง Keep Memo ไม่ได้");
      return;
    }
    stickerSending = true;
    closeStickerPicker();
    request(
      "POST",
      withAccount("/api/chats/" + encodeURIComponent(currentChatId) + "/sticker"),
      JSON.stringify({ stickerId: stickerId, packageId: packageId, version: version || "1" }),
      function (status, data) {
        stickerSending = false;
        if (status !== 200) {
          showComposerError((data && data.error) || "ส่งสติ๊กเกอร์ไม่สำเร็จ");
          return;
        }
        stickerPacks = null;
        loadMessages(false, true, true);
        loadChats(false);
      }
    );
  }

  if (stickerBtn) {
    stickerBtn.onclick = function (event) {
      event.stopPropagation();
      var picker = ensureStickerPicker();
      if (stickerPickerOpen()) {
        closeStickerPicker();
        return;
      }
      picker.className = "sticker-picker";
      renderStickerPicker();
      loadStickerPacks(function () {
        if (stickerPickerOpen()) renderStickerPicker();
      });
    };
  }

  document.addEventListener("click", function (event) {
    if (!stickerPickerOpen()) return;
    var node = event.target;
    while (node) {
      if (node === stickerPicker || node === stickerBtn) return;
      node = node.parentNode;
    }
    closeStickerPicker();
  });


  /* ---------- Message reactions (LINE 6 predefined) ---------- */
  var REACTION_EMOJI = { NICE: "👍", LOVE: "❤️", FUN: "😆", AMAZED: "😮", SAD: "😢", OMG: "😱" };
  var REACTION_ORDER = ["NICE", "LOVE", "FUN", "AMAZED", "SAD", "OMG"];
  var reactionBar = null;
  var reactionBusy = false;

  function reactionSig(list) {
    if (!list || !list.length) return "";
    var parts = [];
    for (var i = 0; i < list.length; i++) parts.push(list[i].type + list[i].count + (list[i].bySelf ? "s" : ""));
    return parts.join(",");
  }

  function canReactTo(m) {
    if (!m || !currentChatId || currentChatId === "local-keep-memo") return false;
    var id = String(m.id || "");
    if (!/^\d+$/.test(id)) return false;
    var ct = m.contentType;
    return ct !== "CHATEVENT" && ct !== "CALL";
  }

  function reactionTriggerHtml(m) {
    if (!canReactTo(m)) return "";
    return '<button type="button" class="reaction-trigger" data-react-open="' + escapeHtml(m.id) + '" title="ใส่อีโมจิ">&#9786;+</button>';
  }

  function reactionBadgesHtml(m) {
    var list = m.reactions;
    if (!list || !list.length) return "";
    var html = ['<div class="reaction-badges">'];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var emoji = REACTION_EMOJI[r.type] || "";
      if (!emoji) continue;
      html.push(
        '<button type="button" class="reaction-badge' + (r.bySelf ? " mine" : "") + '" data-react-badge="' + escapeHtml(m.id) + '" data-react-type="' + escapeHtml(r.type) + '" data-react-self="' + (r.bySelf ? "1" : "0") + '">' +
          '<span class="reaction-emoji">' + emoji + "</span>" +
          (Number(r.count) > 1 ? '<span class="reaction-count">' + escapeHtml(String(r.count)) + "</span>" : "") +
        "</button>"
      );
    }
    html.push("</div>");
    return html.join("");
  }

  function closeReactionBar() {
    if (reactionBar) reactionBar.className = "reaction-bar hidden";
  }

  function ensureReactionBar() {
    if (reactionBar) return reactionBar;
    reactionBar = document.createElement("div");
    reactionBar.id = "reaction-bar";
    reactionBar.className = "reaction-bar hidden";
    document.body.appendChild(reactionBar);
    reactionBar.onclick = function (event) {
      event.stopPropagation();
      var btn = event.target;
      while (btn && btn !== reactionBar && !(btn.getAttribute && btn.getAttribute("data-react-pick"))) btn = btn.parentNode;
      if (!btn || btn === reactionBar) return;
      var type = btn.getAttribute("data-react-pick");
      var msgId = reactionBar.getAttribute("data-message-id");
      var selfType = reactionBar.getAttribute("data-self-type") || "";
      closeReactionBar();
      sendReaction(msgId, selfType === type ? null : type);
    };
    return reactionBar;
  }

  function openReactionBar(anchor, msgId) {
    var bar = ensureReactionBar();
    var selfType = "";
    var row = anchor;
    while (row && !(row.getAttribute && row.getAttribute("data-message-id"))) row = row.parentNode;
    if (row && row.querySelector) {
      var mine = row.querySelector('.reaction-badge.mine');
      if (mine) selfType = mine.getAttribute("data-react-type") || "";
    }
    var html = [];
    for (var i = 0; i < REACTION_ORDER.length; i++) {
      var t = REACTION_ORDER[i];
      html.push('<button type="button" class="reaction-pick' + (t === selfType ? " active" : "") + '" data-react-pick="' + t + '">' + REACTION_EMOJI[t] + "</button>");
    }
    bar.innerHTML = html.join("");
    bar.setAttribute("data-message-id", msgId);
    bar.setAttribute("data-self-type", selfType);
    bar.className = "reaction-bar";
    var rect = anchor.getBoundingClientRect();
    var w = bar.offsetWidth || 230;
    var h = bar.offsetHeight || 44;
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var left = rect.left + rect.width / 2 - w / 2;
    if (left + w > vw - 6) left = vw - w - 6;
    if (left < 6) left = 6;
    var top = rect.top - h - 6;
    if (top < 6) top = rect.bottom + 6;
    bar.style.left = Math.round(left) + "px";
    bar.style.top = Math.round(top) + "px";
  }

  function sendReaction(msgId, type) {
    if (!currentChatId || !msgId || reactionBusy) return;
    reactionBusy = true;
    request(
      "POST",
      withAccount("/api/chats/" + encodeURIComponent(currentChatId) + "/messages/" + encodeURIComponent(msgId) + "/react"),
      JSON.stringify({ reactionType: type }),
      function (status, data) {
        reactionBusy = false;
        if (status !== 200) {
          showToast((data && data.error) || "กดอีโมจิไม่สำเร็จ");
          return;
        }
        lastMsgsSig = "";
        loadMessages(false, false, false);
      }
    );
  }



  /* ---------- Search messages ---------- */
  var threadSearchBtn = null;
  var threadSearchBar = null;
  var threadSearchInput = null;
  var threadSearchCount = null;
  var threadSearchHits = [];
  var threadSearchIndex = -1;
  var threadSearchTimer = null;
  var pendingHighlightId = null;
  var sidebarHitsEl = null;
  var sidebarHits = [];
  var sidebarSearchTimer = null;
  var sidebarSearchSeq = 0;

  function setupSearchUi() {
    var actions = document.querySelector ? document.querySelector(".thread-head-actions") : null;
    var head = document.querySelector ? document.querySelector(".thread-head") : null;
    if (actions && head) {
      threadSearchBtn = document.createElement("button");
      threadSearchBtn.type = "button";
      threadSearchBtn.id = "thread-search-btn";
      threadSearchBtn.className = "icon-btn hidden";
      threadSearchBtn.title = "ค้นหาข้อความในห้องนี้";
      threadSearchBtn.innerHTML = "ค้นหา";
      actions.insertBefore(threadSearchBtn, actions.firstChild);
      threadSearchBar = document.createElement("div");
      threadSearchBar.id = "thread-search-bar";
      threadSearchBar.className = "thread-search-bar hidden";
      threadSearchBar.innerHTML =
        '<input id="thread-search-input" type="search" placeholder="ค้นหาในห้องแชทนี้" autocomplete="off">' +
        '<span id="thread-search-count" class="thread-search-count"></span>' +
        '<button type="button" class="icon-btn" data-thread-search="prev" title="ก่อนหน้า">&#9650;</button>' +
        '<button type="button" class="icon-btn" data-thread-search="next" title="ถัดไป">&#9660;</button>' +
        '<button type="button" class="icon-btn" data-thread-search="close" title="ปิดการค้นหา">&times;</button>';
      if (head.nextSibling) head.parentNode.insertBefore(threadSearchBar, head.nextSibling);
      else head.parentNode.appendChild(threadSearchBar);
      threadSearchInput = document.getElementById("thread-search-input");
      threadSearchCount = document.getElementById("thread-search-count");
      threadSearchBtn.onclick = function () {
        if (!currentChatId) return;
        if ((" " + threadSearchBar.className + " ").indexOf(" hidden ") !== -1) {
          threadSearchBar.className = "thread-search-bar";
          threadSearchInput.focus();
        } else {
          closeThreadSearch();
        }
      };
      threadSearchInput.oninput = function () {
        if (threadSearchTimer) window.clearTimeout(threadSearchTimer);
        threadSearchTimer = window.setTimeout(runThreadSearch, 250);
      };
      threadSearchInput.onkeydown = function (event) {
        var key = event.key || event.keyCode;
        if (key === "Enter" || key === 13) {
          event.preventDefault();
          stepThreadSearch(event.shiftKey ? -1 : 1);
        } else if (key === "Escape" || key === 27) {
          closeThreadSearch();
        }
      };
      threadSearchBar.onclick = function (event) {
        var t = event.target;
        while (t && t !== threadSearchBar && !(t.getAttribute && t.getAttribute("data-thread-search"))) t = t.parentNode;
        if (!t || t === threadSearchBar) return;
        var act = t.getAttribute("data-thread-search");
        if (act === "close") closeThreadSearch();
        else if (act === "prev") stepThreadSearch(-1);
        else if (act === "next") stepThreadSearch(1);
      };
    }
    if (chatsEl && chatsEl.parentNode) {
      sidebarHitsEl = document.createElement("div");
      sidebarHitsEl.id = "sidebar-message-hits";
      sidebarHitsEl.className = "sidebar-message-hits hidden";
      if (chatsEl.nextSibling) chatsEl.parentNode.insertBefore(sidebarHitsEl, chatsEl.nextSibling);
      else chatsEl.parentNode.appendChild(sidebarHitsEl);
      sidebarHitsEl.onclick = function (event) {
        var t = event.target;
        while (t && t !== sidebarHitsEl && !(t.getAttribute && t.getAttribute("data-hit-chat"))) t = t.parentNode;
        if (!t || t === sidebarHitsEl) return;
        openChatAtMessage(t.getAttribute("data-hit-chat"), t.getAttribute("data-hit-message"));
      };
    }
  }

  function closeThreadSearch() {
    threadSearchHits = [];
    threadSearchIndex = -1;
    if (threadSearchBar) threadSearchBar.className = "thread-search-bar hidden";
    if (threadSearchInput) threadSearchInput.value = "";
    if (threadSearchCount) threadSearchCount.innerHTML = "";
  }

  function runThreadSearch() {
    if (!currentChatId || !threadSearchInput) return;
    var q = trimStr(threadSearchInput.value);
    var chatId = currentChatId;
    if (!q) {
      threadSearchHits = [];
      threadSearchIndex = -1;
      threadSearchCount.innerHTML = "";
      return;
    }
    request("GET", withAccount("/api/search?q=" + encodeURIComponent(q) + "&chatId=" + encodeURIComponent(chatId)), null, function (status, data) {
      if (chatId !== currentChatId) return;
      if (status !== 200 || !data) {
        threadSearchCount.innerHTML = "ค้นหาไม่สำเร็จ";
        return;
      }
      threadSearchHits = data.results || [];
      threadSearchIndex = threadSearchHits.length ? 0 : -1;
      updateThreadSearchCount();
      if (threadSearchIndex >= 0) jumpToSearchHit();
    });
  }

  function updateThreadSearchCount() {
    if (!threadSearchCount) return;
    if (!threadSearchHits.length) {
      threadSearchCount.innerHTML = "ไม่พบ";
      return;
    }
    threadSearchCount.innerHTML = escapeHtml(String(threadSearchIndex + 1) + "/" + String(threadSearchHits.length));
  }

  function stepThreadSearch(dir) {
    if (!threadSearchHits.length) return;
    threadSearchIndex = (threadSearchIndex + dir + threadSearchHits.length) % threadSearchHits.length;
    updateThreadSearchCount();
    jumpToSearchHit();
  }

  function jumpToSearchHit() {
    var hit = threadSearchHits[threadSearchIndex];
    if (!hit) return;
    if (!highlightMessage(hit.messageId)) {
      threadSearchCount.innerHTML = escapeHtml(String(threadSearchIndex + 1) + "/" + String(threadSearchHits.length)) + " (อยู่นอกข้อความที่โหลด)";
    }
  }

  function scheduleSidebarMessageSearch() {
    if (sidebarSearchTimer) window.clearTimeout(sidebarSearchTimer);
    var q = trimStr(chatSearchEl.value);
    if (!q) {
      sidebarHits = [];
      renderSidebarMessageHits();
      return;
    }
    sidebarSearchTimer = window.setTimeout(function () {
      var seq = ++sidebarSearchSeq;
      request("GET", withAccount("/api/search?q=" + encodeURIComponent(q)), null, function (status, data) {
        if (seq !== sidebarSearchSeq) return;
        sidebarHits = status === 200 && data && data.results ? data.results : [];
        renderSidebarMessageHits();
      });
    }, 300);
  }

  function renderSidebarMessageHits() {
    if (!sidebarHitsEl) return;
    var q = trimStr(chatSearchEl.value);
    if (!q || !sidebarHits.length) {
      sidebarHitsEl.className = "sidebar-message-hits hidden";
      sidebarHitsEl.innerHTML = "";
      return;
    }
    var html = ['<div class="sidebar-hits-title">ข้อความที่พบ</div>'];
    for (var i = 0; i < sidebarHits.length; i++) {
      var h = sidebarHits[i];
      html.push(
        '<button type="button" class="sidebar-hit" data-hit-chat="' + escapeHtml(h.chatId) + '" data-hit-message="' + escapeHtml(h.messageId) + '">' +
          '<span class="sidebar-hit-chat">' + escapeHtml(h.chatName || "") + "</span>" +
          '<span class="sidebar-hit-text"><span class="sidebar-hit-sender">' + escapeHtml(h.senderName || "") + ": </span>" + escapeHtml(h.text || "") + "</span>" +
        "</button>"
      );
    }
    sidebarHitsEl.innerHTML = html.join("");
    sidebarHitsEl.className = "sidebar-message-hits";
  }

  function openChatAtMessage(chatId, messageId) {
    if (!chatId) return;
    pendingHighlightId = messageId || null;
    if (currentChatId === chatId) {
      if (pendingHighlightId && highlightMessage(pendingHighlightId)) pendingHighlightId = null;
      return;
    }
    openChat(chatId);
  }

  function applyPendingHighlight() {
    if (!pendingHighlightId) return;
    var id = pendingHighlightId;
    window.setTimeout(function () {
      if (highlightMessage(id)) {
        if (pendingHighlightId === id) pendingHighlightId = null;
      }
    }, 50);
  }

  /* ---------- Reply / quote ---------- */
  var LINE_UNSEND_WINDOW_MS = 60 * 60 * 1000;
  var replyTarget = null;
  var replyBanner = null;

  function replyButtonHtml(m) {
    if (!m || !currentChatId || currentChatId === "local-keep-memo") return "";
    if (!/^\d+$/.test(String(m.id || ""))) return "";
    if (m.contentType === "CHATEVENT") return "";
    return '<button type="button" class="reaction-trigger reply-trigger" data-reply-to="' + escapeHtml(m.id) + '" title="ตอบกลับ">ตอบกลับ</button>';
  }

  function unsendButtonHtml(m) {
    if (!m || !m.isMine || m.unsent) return "";
    if (!/^\d+$/.test(String(m.id || ""))) return "";
    if (m.canUnsend === false) return "";
    if (m.canUnsend !== true) {
      var age = new Date().getTime() - Number(m.createdAt || 0);
      if (!m.createdAt || age > LINE_UNSEND_WINDOW_MS) return "";
    }
    return '<button type="button" class="reaction-trigger unsend-trigger" data-unsend="' + escapeHtml(m.id) + '" title="ยกเลิกข้อความ">ยกเลิก</button>';
  }

  function quoteBlockHtml(q) {
    var label = q.senderName || "";
    var text = q.text || "";
    if (text.length > 120) text = text.substring(0, 120) + "…";
    return '<div class="quote-block" data-quote-id="' + escapeHtml(q.id) + '" title="ไปที่ข้อความต้นฉบับ">' +
      (label ? '<div class="quote-sender">' + escapeHtml(label) + "</div>" : "") +
      '<div class="quote-text">' + escapeHtml(text) + "</div></div>";
  }

  function ensureReplyBanner() {
    if (replyBanner) return replyBanner;
    replyBanner = document.createElement("div");
    replyBanner.id = "reply-banner";
    replyBanner.className = "reply-banner hidden";
    composer.insertBefore(replyBanner, composer.firstChild);
    replyBanner.onclick = function (event) {
      var t = event.target;
      if (t && t.getAttribute && t.getAttribute("data-reply-cancel") != null) clearReplyTarget();
    };
    return replyBanner;
  }

  function findLoadedMessage(id) {
    for (var i = 0; i < lastRenderedMessages.length; i++) {
      if (String(lastRenderedMessages[i].id) === String(id)) return lastRenderedMessages[i];
    }
    return null;
  }

  function setReplyTarget(id) {
    var m = findLoadedMessage(id);
    if (!m) return;
    var preview = m.unsent ? "ยกเลิกข้อความแล้ว" : m.contentType === "NONE" ? (m.text || "") : (m.text || "[" + m.contentType + "]");
    if (m.contentType === "IMAGE") preview = "รูปภาพ";
    if (m.contentType === "STICKER") preview = "สติกเกอร์";
    if (m.contentType === "VIDEO") preview = "วิดีโอ";
    if (m.contentType === "AUDIO") preview = "ข้อความเสียง";
    if (m.contentType === "FILE") preview = "ไฟล์ " + (m.fileName || "");
    replyTarget = { id: String(m.id), chatId: currentChatId };
    var banner = ensureReplyBanner();
    banner.innerHTML = '<div class="reply-banner-body"><div class="reply-banner-title">ตอบกลับ ' +
      escapeHtml(m.isMine ? "ตัวเอง" : (m.fromName || "")) + '</div><div class="reply-banner-text">' + escapeHtml(preview) + "</div></div>" +
      '<button type="button" class="reply-banner-cancel" data-reply-cancel="1" title="ยกเลิกการตอบกลับ">&times;</button>';
    banner.className = "reply-banner";
    textEl.focus();
  }

  function clearReplyTarget() {
    replyTarget = null;
    if (replyBanner) replyBanner.className = "reply-banner hidden";
  }

  function highlightMessage(id) {
    var row = messagesEl.querySelector ? messagesEl.querySelector('[data-message-id="' + String(id).replace(/"/g, "") + '"]') : null;
    if (!row) return false;
    if (row.scrollIntoView) {
      try { row.scrollIntoView({ block: "center" }); } catch (e) { row.scrollIntoView(false); }
    }
    var cls = row.className;
    if (cls.indexOf("msg-highlight") === -1) row.className = cls + " msg-highlight";
    window.setTimeout(function () {
      row.className = row.className.replace(/\s*msg-highlight/g, "");
    }, 1800);
    return true;
  }

  function unsendMessage(id) {
    if (!currentChatId || !id) return;
    if (!window.confirm("ยกเลิกข้อความนี้ใช่ไหม? อีกฝ่ายจะเห็นว่า 'ยกเลิกข้อความแล้ว'")) return;
    request("POST", withAccount("/api/chats/" + encodeURIComponent(currentChatId) + "/messages/" + encodeURIComponent(id) + "/unsend"), "{}", function (status, data) {
      if (status !== 200) {
        showToast((data && data.error) || "ยกเลิกข้อความไม่สำเร็จ");
        return;
      }
      lastMsgsSig = "";
      loadMessages(true, false, false);
      loadChats(false);
    });
  }


  function handleLocalDownloadClick(btn) {
    var id = btn.getAttribute("data-download-id");
    if (!id) return;
    var already = btn.getAttribute("data-downloaded") === "1";
    if (already) {
      request("POST", withAccount("/api/media/" + encodeURIComponent(id) + "/open-folder"), "{}", function (status, data) {
        if (status === 200) return;
        if (data && data.downloaded === false) {
          btn.setAttribute("data-downloaded", "0");
          btn.innerHTML = "ดาวน์โหลด";
          lastMsgsSig = "";
          loadMessages(true, false, false);
          return;
        }
        showToast((data && data.error) || "เปิดโฟลเดอร์ไม่สำเร็จ");
      });
      return;
    }
    btn.disabled = true;
    btn.innerHTML = "กำลังบันทึก...";
    request("POST", withAccount("/api/media/" + encodeURIComponent(id) + "/save-local"), "{}", function (status, data) {
      btn.disabled = false;
      if (status === 200 && data && data.ok) {
        btn.setAttribute("data-downloaded", "1");
        btn.innerHTML = "เปิดโฟลเดอร์";
        for (var i = 0; i < lastRenderedMessages.length; i++) {
          var lm = lastRenderedMessages[i];
          if (String(lm.id) === String(id) || String(lm.mediaId || "") === String(id)) lm.downloaded = true;
        }
      } else {
        btn.innerHTML = "ดาวน์โหลด";
        showToast((data && data.error) || "บันทึกไฟล์ไม่สำเร็จ");
      }
    });
  }

  function submitMessage() {
    if (!currentChatId || stagedSending) return;
    showComposerError("");
    if (stagedImages.length) {
      sendStagedImages();
      return;
    }
    sendTextOnly();
  }

  composer.onsubmit = function (event) {
    event.preventDefault();
    submitMessage();
    return false;
  };

  textEl.onkeydown = function (event) {
    var key = event.key || "";
    var code = event.keyCode;
    if (mentionOpen) {
      if (key === "ArrowDown" || code === 40) {
        event.preventDefault();
        moveMentionSelection(1);
        return;
      }
      if (key === "ArrowUp" || code === 38) {
        event.preventDefault();
        moveMentionSelection(-1);
        return;
      }
      if (((key === "Enter" || code === 13) && !event.shiftKey) || key === "Tab" || code === 9) {
        if (mentionFiltered.length) {
          event.preventDefault();
          pickMention(mentionIndex);
          return;
        }
        closeMentionPopover();
      }
      if (key === "Escape" || key === "Esc" || code === 27) {
        event.preventDefault();
        event.stopPropagation();
        closeMentionPopover();
        mentionDismissedAt = mentionStart;
        return;
      }
    }
    var isEnter = key === "Enter" || code === 13;
    if (isEnter && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submitMessage();
    }
  };

  textEl.oninput = function () {
    updateMentionPopover();
  };
  textEl.onclick = function () {
    updateMentionPopover();
  };
  textEl.onblur = function () {
    window.setTimeout(function () {
      if (document.activeElement !== textEl) closeMentionPopover();
    }, 150);
  };

  photoEl.onchange = function () {
    if (!photoEl.files || !photoEl.files.length) return;
    var picked = [];
    for (var i = 0; i < photoEl.files.length; i++) picked.push(photoEl.files[i]);
    if (!stagedSending) appendStagedImages(picked);
    photoEl.value = "";
  };

  if (fileEl) {
    fileEl.onchange = function () {
      if (!fileEl.files || !fileEl.files.length) return;
      var pickedFiles = [];
      for (var j = 0; j < fileEl.files.length; j++) pickedFiles.push(fileEl.files[j]);
      if (!stagedSending) appendStagedItems(pickedFiles, false);
      fileEl.value = "";
    };
  }

  refreshBtn.onclick = function () {
    loadChats(true);
    loadFolders();
    loadStatus();
  };


  function formatThaiDateTime(ts) {
    if (!ts) return "";
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return "";
    var months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    var day = d.getDate();
    var mon = months[d.getMonth()];
    var yr = d.getFullYear() + 543;
    var hh = String(d.getHours());
    var mm = String(d.getMinutes());
    if (hh.length < 2) hh = "0" + hh;
    if (mm.length < 2) mm = "0" + mm;
    return day + " " + mon + " " + yr + " " + hh + ":" + mm;
  }

  function formatThaiDate(ts) {
    if (!ts) return "";
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return "";
    var months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    return d.getDate() + " " + months[d.getMonth()] + " " + (d.getFullYear() + 543);
  }

  /* --- Notes Modal --- */
  function openNotesModal() {
    if (!currentChatId || currentChatId === "local-keep-memo") return;
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : currentChatId;
    notesModalTitle.textContent = "โน้ต — " + chatName;
    notesModal.className = "modal-backdrop";
    loadNotesForActiveChat();
  }

  function closeNotesModal() {
    if (notesModal) notesModal.className = "modal-backdrop hidden";
  }

  function loadNotesForActiveChat() {
    if (!currentChatId) return;
    var reqChat = currentChatId;
    var reqAcct = activeAccountId;
    notesModalBody.innerHTML = '<div class="content-state-box">กำลังโหลดโน้ต…</div>';
    request("GET", withAccount("/api/chats/" + encodeURIComponent(reqChat) + "/notes"), null, function (status, data) {
      if (reqChat !== currentChatId || reqAcct !== activeAccountId) return;
      if (status !== 200 || !data) {
        var errMsg = (data && data.error) ? data.error : "ไม่สามารถโหลดโน้ตได้ กรุณาลองใหม่อีกครั้ง";
        notesModalBody.innerHTML =
          '<div class="content-state-box is-error">' +
          escapeHtml(errMsg) +
          '<br><button type="button" id="notes-retry-btn" class="content-retry-btn">ลองใหม่</button>' +
          '</div>';
        var retryBtn = document.getElementById("notes-retry-btn");
        if (retryBtn) retryBtn.onclick = loadNotesForActiveChat;
        return;
      }
      var list = data.notes || [];
      if (list.length === 0) {
        var emptyText = data.notice ? data.notice : "ยังไม่มีโน้ตในห้องแชทนี้";
        notesModalBody.innerHTML = '<div class="content-state-box">' + escapeHtml(emptyText) + '</div>';
        return;
      }
      var html = "";
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        var authorName = n.authorName || "ไม่ระบุชื่อ";
        var avBg = avatarColor(n.authorMid || authorName);
        var avHtml = escapeHtml(avatarInitial(authorName)) + (n.authorMid ? avatarImgHtml(n.authorMid) : "");
        html += '<article class="note-card">';
        html += '<div class="note-card-head">';
        html += '<div class="avatar avatar-sm" style="background:' + avBg + '">' + avHtml + '</div>';
        html += '<div class="note-author-meta">';
        html += '<div class="note-author-name">' + escapeHtml(authorName) + '</div>';
        html += '<div class="note-time">' + escapeHtml(formatThaiDateTime(n.createdTime)) + '</div>';
        html += '</div></div>';
        if (n.text) {
          html += '<p class="note-text">' + escapeHtml(n.text) + '</p>';
        }
        var mediaList = n.media || [];
        if (mediaList.length > 0) {
          html += '<div class="note-media-grid">';
          for (var j = 0; j < mediaList.length; j++) {
            var m = mediaList[j];
            html += '<div class="note-media-item"><div class="note-media-box">';
            if (m.type === "VIDEO") {
              html += '<div class="album-photo-video">วิดีโอ</div>';
            } else {
              html += '<img class="note-media-thumb" src="' + escapeHtml(m.url) + '" data-full="' + escapeHtml(m.url) + '" data-dl="' + escapeHtml(m.downloadUrl) + '" alt="รูปในโน้ต" loading="lazy">';
            }
            html += '<a class="note-media-dl" href="' + escapeHtml(m.downloadUrl) + '" download>ดาวน์โหลด</a>';
            html += '</div></div>';
          }
          html += '</div>';
        }
        if ((n.likeCount && n.likeCount > 0) || (n.commentCount && n.commentCount > 0)) {
          html += '<div class="note-footer">';
          if (n.likeCount > 0) html += '<span class="note-stat">ถูกใจ ' + n.likeCount + '</span>';
          if (n.commentCount > 0) html += '<span class="note-stat">คอมเมนต์ ' + n.commentCount + '</span>';
          html += '</div>';
        }
        html += '</article>';
      }
      notesModalBody.innerHTML = html;
    });
  }

  /* --- Albums Modal --- */
  function openAlbumsModal() {
    if (!currentChatId || currentChatId === "local-keep-memo") return;
    activeAlbumId = null;
    activeAlbumTitle = "";
    cachedAlbumsList = [];
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : currentChatId;
    albumsModalTitle.textContent = "อัลบั้มรูป — " + chatName;
    albumsBackBtn.className = "icon-btn hidden";
    albumsModal.className = "modal-backdrop";
    loadAlbumsForActiveChat();
  }

  function closeAlbumsModal() {
    if (albumsModal) albumsModal.className = "modal-backdrop hidden";
    activeAlbumId = null;
    activeAlbumTitle = "";
  }

  function loadAlbumsForActiveChat() {
    if (!currentChatId) return;
    var reqChat = currentChatId;
    var reqAcct = activeAccountId;
    activeAlbumId = null;
    activeAlbumTitle = "";
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : reqChat;
    albumsModalTitle.textContent = "อัลบั้มรูป — " + chatName;
    albumsBackBtn.className = "icon-btn hidden";
    albumsModalBody.innerHTML = '<div class="content-state-box">กำลังโหลดอัลบั้มรูป…</div>';
    request("GET", withAccount("/api/chats/" + encodeURIComponent(reqChat) + "/albums"), null, function (status, data) {
      if (reqChat !== currentChatId || reqAcct !== activeAccountId) return;
      if (status !== 200 || !data) {
        var errMsg = (data && data.error) ? data.error : "ไม่สามารถโหลดอัลบั้มรูปได้ กรุณาลองใหม่อีกครั้ง";
        albumsModalBody.innerHTML =
          '<div class="content-state-box is-error">' +
          escapeHtml(errMsg) +
          '<br><button type="button" id="albums-retry-btn" class="content-retry-btn">ลองใหม่</button>' +
          '</div>';
        var retryBtn = document.getElementById("albums-retry-btn");
        if (retryBtn) retryBtn.onclick = loadAlbumsForActiveChat;
        return;
      }
      var list = data.albums || [];
      cachedAlbumsList = list;
      if (list.length === 0) {
        var emptyText = data.notice ? data.notice : "ยังไม่มีอัลบั้มรูปในห้องแชทนี้";
        albumsModalBody.innerHTML = '<div class="content-state-box">' + escapeHtml(emptyText) + '</div>';
        return;
      }
      renderAlbumsGrid(list);
    });
  }

  function renderAlbumsGrid(list) {
    var html = '<div class="album-grid">';
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      html += '<div class="album-card-wrap">';
      html += '<button type="button" class="album-card" data-album-id="' + escapeHtml(a.id) + '" data-album-title="' + escapeHtml(a.title || "อัลบั้ม") + '">';
      html += '<div class="album-cover-box">';
      if (a.coverUrl) {
        html += '<img class="album-cover-img" src="' + escapeHtml(a.coverUrl) + '" alt="' + escapeHtml(a.title || "อัลบั้ม") + '" loading="lazy">';
      } else {
        html += '<span>ไม่มีรูปปก</span>';
      }
      html += '<span class="album-count-badge">' + (a.photoCount || 0) + ' รูป</span>';
      html += '</div>';
      html += '<div class="album-card-info">';
      html += '<div class="album-card-title">' + escapeHtml(a.title || "ไม่มีชื่ออัลบั้ม") + '</div>';
      html += '<div class="album-card-date">' + escapeHtml(formatThaiDate(a.updatedTime || a.createdTime)) + '</div>';
      html += '</div></button></div>';
    }
    html += '</div>';
    albumsModalBody.innerHTML = html;
  }

  function loadAlbumPhotos(albumId, albumTitle) {
    if (!currentChatId || !albumId) return;
    var reqChat = currentChatId;
    var reqAcct = activeAccountId;
    activeAlbumId = albumId;
    activeAlbumTitle = albumTitle || "อัลบั้ม";
    albumsModalTitle.textContent = activeAlbumTitle;
    albumsBackBtn.className = "icon-btn";
    albumsModalBody.innerHTML = '<div class="content-state-box">กำลังโหลดรูปภาพในอัลบั้ม…</div>';
    request(
      "GET",
      withAccount("/api/chats/" + encodeURIComponent(reqChat) + "/albums/" + encodeURIComponent(albumId)),
      null,
      function (status, data) {
        if (reqChat !== currentChatId || reqAcct !== activeAccountId || activeAlbumId !== albumId) return;
        if (status !== 200 || !data) {
          var errMsg = (data && data.error) ? data.error : "ไม่สามารถโหลดรูปในอัลบั้มได้";
          albumsModalBody.innerHTML =
            '<div class="content-state-box is-error">' +
            escapeHtml(errMsg) +
            '<br><button type="button" id="album-photos-retry-btn" class="content-retry-btn">ลองใหม่</button>' +
            '</div>';
          var retryBtn = document.getElementById("album-photos-retry-btn");
          if (retryBtn) {
            retryBtn.onclick = function () { loadAlbumPhotos(albumId, activeAlbumTitle); };
          }
          return;
        }
        var photos = data.photos || [];
        if (photos.length === 0) {
          var emptyText = data.notice ? data.notice : "ไม่มีรูปภาพในอัลบั้มนี้";
          albumsModalBody.innerHTML = '<div class="content-state-box">' + escapeHtml(emptyText) + '</div>';
          return;
        }
        var html = '<div class="album-photos-grid">';
        for (var i = 0; i < photos.length; i++) {
          var p = photos[i];
          html += '<div class="album-photo-wrap"><div class="album-photo-card">';
          if (p.prefix === "album/v" || p.resourceType === "VIDEO") {
            html += '<div class="album-photo-video-wrap"><video class="album-photo-video-el" controls playsinline preload="metadata" src="' + escapeHtml(p.url) + '"></video><button type="button" class="album-video-full-btn" data-album-video-src="' + escapeHtml(p.url) + '" data-album-video-dl="' + escapeHtml(p.downloadUrl) + '">ดูเต็มจอ</button></div>';
          } else {
            html += '<img class="album-photo-img" src="' + escapeHtml(p.url) + '" data-full="' + escapeHtml(p.url) + '" data-dl="' + escapeHtml(p.downloadUrl) + '" alt="รูปในอัลบั้ม" loading="lazy">';
          }
          html += '<div class="album-photo-bar">';
          html += '<span class="album-photo-meta">' + escapeHtml(formatThaiDate(p.createdTime || p.shotTime)) + '</span>';
          html += '<a class="album-photo-dl" href="' + escapeHtml(p.downloadUrl) + '" download>ดาวน์โหลด</a>';
          html += '</div></div></div>';
        }
        html += '</div>';
        albumsModalBody.innerHTML = html;
      }
    );
  }

  openNotesBtn.onclick = openNotesModal;
  openAlbumsBtn.onclick = openAlbumsModal;
  notesModalClose.onclick = closeNotesModal;
  albumsModalClose.onclick = closeAlbumsModal;
  notesRefreshBtn.onclick = loadNotesForActiveChat;
  albumsRefreshBtn.onclick = function () {
    if (activeAlbumId) {
      loadAlbumPhotos(activeAlbumId, activeAlbumTitle);
    } else {
      loadAlbumsForActiveChat();
    }
  };
  albumsBackBtn.onclick = function () {
    activeAlbumId = null;
    activeAlbumTitle = "";
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : currentChatId;
    albumsModalTitle.textContent = "อัลบั้มรูป — " + chatName;
    albumsBackBtn.className = "icon-btn hidden";
    if (cachedAlbumsList && cachedAlbumsList.length > 0) {
      renderAlbumsGrid(cachedAlbumsList);
    } else {
      loadAlbumsForActiveChat();
    }
  };
  notesModal.onclick = function (event) {
    if (event.target === notesModal) closeNotesModal();
  };
  albumsModal.onclick = function (event) {
    if (event.target === albumsModal) closeAlbumsModal();
  };
  notesModalBody.onclick = function (event) {
    var target = event.target;
    if (target && target.tagName === "IMG" && target.getAttribute("data-full")) {
      openLightbox(target.getAttribute("data-full"), target.getAttribute("data-dl"));
    }
  };
  albumsModalBody.onclick = function (event) {
    var target = event.target;
    if (target && target.getAttribute && target.getAttribute("data-album-video-src")) {
      openLightbox(target.getAttribute("data-album-video-src"), target.getAttribute("data-album-video-dl"), true);
      return;
    }
    if (target && target.tagName === "IMG" && target.getAttribute("data-full")) {
      openLightbox(target.getAttribute("data-full"), target.getAttribute("data-dl"));
      return;
    }
    while (target && target !== albumsModalBody) {
      if (target.getAttribute && target.getAttribute("data-album-id")) {
        loadAlbumPhotos(target.getAttribute("data-album-id"), target.getAttribute("data-album-title"));
        return;
      }
      target = target.parentNode;
    }
  };

  refreshThreadBtn.onclick = function () {
    if (currentChatId) {
      loadMessages(true, false, true);
    }
  };

  function renderAccountRail() {
    if (!accountRailList) return;
    var sig = activeAccountId + "|";
    for (var i = 0; i < accountsList.length; i++) {
      var a = accountsList[i];
      sig += a.id + ":" + a.displayName + ":" + a.unreadTotal + ":" + a.state + ":" + (a.avatarUrl || "") + "|";
    }
    if (sig === lastAccountsSig) return;
    lastAccountsSig = sig;

    var html = [];
    for (var j = 0; j < accountsList.length; j++) {
      var acct = accountsList[j];
      var isActive = acct.id === activeAccountId;
      var label = acct.displayName || (acct.kind === "oa" ? "LINE OA" : "LINE");
      var color = avatarColor(acct.lineMid || acct.id);
      var initial = avatarInitial(label);
      var avatarInner = escapeHtml(initial);
      if (acct.avatarUrl) {
        avatarInner += '<img src="' + escapeHtml(acct.avatarUrl) + '" alt="" onerror="this.style.display=\'none\'">';
      }
      var titleText = label + (acct.kind === "oa" ? " (LINE OA)" : " (LINE ส่วนตัว)");
      html.push(
        '<div class="rail-item' + (isActive ? ' active' : '') + '">' +
          '<span class="rail-active-bar"></span>' +
          '<button type="button" class="rail-btn" data-account-id="' + escapeHtml(acct.id) + '" data-pending="' + (accountIsPending(acct) ? "1" : "0") + '" title="' + escapeHtml(titleText) + '">' +
            '<span class="rail-avatar-wrap" style="background:' + color + '">' + avatarInner + '</span>' +
            (acct.kind === "oa" ? '<span class="rail-oa-pill">OA</span>' : '') +
            (acct.unreadTotal > 0 ? '<span class="rail-unread">' + (acct.unreadTotal > 99 ? '99+' : String(acct.unreadTotal)) + '</span>' : '') +
          '</button>' +
          (accountIsPending(acct) && accountsList.length > 1 ? '<button type="button" class="rail-remove" data-cancel-account="' + escapeHtml(acct.id) + '" title="ยกเลิกการเพิ่มบัญชีนี้">&times;</button>' : '') +
        '</div>'
      );
    }
    accountRailList.innerHTML = html.join("");
  }

  function renderAccountManageList() {
    if (!accountManageList) return;
    if (!accountsList.length) {
      accountManageList.innerHTML = '<p class="muted-small">ยังไม่มีบัญชี</p>';
      return;
    }
    var html = [];
    for (var i = 0; i < accountsList.length; i++) {
      var acct = accountsList[i];
      var label = acct.displayName || (acct.kind === "oa" ? "LINE OA" : "LINE ส่วนตัว");
      var kindLabel = acct.kind === "oa" ? "LINE OA (Messaging API)" : "LINE ส่วนตัว";
      var stateLabel = acct.state === "ready" ? "พร้อมใช้งาน" : acct.state === "needs_login" ? "รอสแกน QR" : acct.state;
      html.push(
        '<div class="account-manage-row">' +
          '<div class="account-manage-info">' +
            '<div class="account-manage-name">' + escapeHtml(label) + '</div>' +
            '<div class="account-manage-meta">' + escapeHtml(kindLabel + " • " + stateLabel) + '</div>' +
          '</div>' +
          '<div class="account-manage-btns">' +
            (acct.kind === "oa"
              ? '<button type="button" class="icon-btn icon-btn-oa" data-acct-webhook="' + escapeHtml(acct.id) + '">Webhook</button>'
              : '') +
            '<button type="button" class="btn-danger-sm" data-acct-del="' + escapeHtml(acct.id) + '">ลบ</button>' +
          '</div>' +
        '</div>'
      );
    }
    accountManageList.innerHTML = html.join("");
  }

  function loadAccounts(done) {
    if (accountsBusy) return;
    accountsBusy = true;
    request("GET", "/api/accounts", null, function (status, data) {
      accountsBusy = false;
      if (status === 200 && data && data.accounts) {
        accountsList = data.accounts;
        publicBaseUrl = data.publicBaseUrl || "";
        var found = false;
        for (var i = 0; i < accountsList.length; i++) {
          if (accountsList[i].id === activeAccountId) {
            found = true;
            break;
          }
        }
        if (!found && accountsList.length) {
          activeAccountId = accountsList[0].id;
          try {
            if (window.localStorage) window.localStorage.setItem("line_active_account", activeAccountId);
          } catch (e) {}
        }
        renderAccountRail();
        if (accountModal && accountModal.className.indexOf("hidden") === -1) {
          renderAccountManageList();
        }
      }
      if (done) done();
    });
  }

  function switchAccount(nextId) {
    if (!nextId || nextId === activeAccountId) return;
    activeAccountId = nextId;
    try {
      if (window.localStorage) window.localStorage.setItem("line_active_account", activeAccountId);
    } catch (e) {}
    currentChatId = null;
    currentChatObj = null;
    allChats = [];
    folders = [];
    foldersAccountMid = null;
    activeTab = "all";
    lastChatsSig = "";
    lastTabsSig = "";
    lastMsgsSig = "";
    view = "boot";
    chatsEl.innerHTML = "";
    messagesEl.innerHTML = "";
    threadTitle.innerHTML = "เลือกห้องแชท";
    threadAvatar.className = "avatar avatar-sm hidden";
    refreshThreadBtn.className = "icon-btn hidden";
    if (threadSearchBtn) threadSearchBtn.className = "icon-btn hidden";
    closeThreadSearch();
    openNotesBtn.className = "icon-btn hidden";
    openAlbumsBtn.className = "icon-btn hidden";
    closeNotesModal();
    closeAlbumsModal();
    threadEmpty.className = "empty-state";
    composer.className = "composer hidden";
    chatLoading.className = "sidebar-note";
    chatEmpty.className = "sidebar-note hidden";
    clearStagedImages();
    renderAccountRail();
    loadStatus();
  }

  function openWebhookModal(acct) {
    if (!webhookModal || !acct) return;
    var display = acct.displayName || "LINE OA";
    var urlText = acct.webhookUrl || ((publicBaseUrl ? publicBaseUrl : window.location.origin) + (acct.webhookPath || "/webhook/line-oa/" + encodeURIComponent(acct.id)));
    if (webhookAccountLabel) {
      webhookAccountLabel.innerHTML = "บัญชี: <strong>" + escapeHtml(display) + "</strong>" +
        (acct.webhookUrl ? "" : " (หากใช้ Cloudflare Tunnel ให้นำโดเมน https:// ของ Tunnel มาแทน " + escapeHtml(window.location.origin) + ")");
    }
    if (webhookUrlInput) webhookUrlInput.value = urlText;
    webhookModal.className = "modal-backdrop";
  }

  function closeWebhookModal() {
    if (webhookModal) webhookModal.className = "modal-backdrop hidden";
  }

  function setAccountModalTab(tab) {
    if (tab === "oa") {
      acctTabPersonal.className = "acct-tab";
      acctTabOa.className = "acct-tab active";
      acctPanelPersonal.className = "acct-panel hidden";
      acctPanelOa.className = "acct-panel";
    } else {
      acctTabPersonal.className = "acct-tab active";
      acctTabOa.className = "acct-tab";
      acctPanelPersonal.className = "acct-panel";
      acctPanelOa.className = "acct-panel hidden";
    }
  }

  function setOaAdvancedOpen(open) {
    if (oaAdvancedPanel) oaAdvancedPanel.className = open ? "oa-advanced-panel" : "oa-advanced-panel hidden";
    if (oaAdvancedToggle) oaAdvancedToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (oaAdvancedCaret) oaAdvancedCaret.innerHTML = open ? "▾" : "▸";
  }

  function openAccountModal() {
    if (!accountModal) return;
    setOaAdvancedOpen(false);
    if (oaFormError) {
      oaFormError.className = "error hidden";
      oaFormError.innerHTML = "";
    }
    setAccountModalTab("personal");
    renderAccountManageList();
    accountModal.className = "modal-backdrop";
  }

  function closeAccountModal() {
    if (accountModal) accountModal.className = "modal-backdrop hidden";
  }

  if (accountRailList) {
    accountRailList.oncontextmenu = function (event) {
      var target = event.target;
      var pendingId = null;
      while (target && target !== accountRailList) {
        if (target.getAttribute && target.getAttribute("data-cancel-account")) {
          pendingId = target.getAttribute("data-cancel-account");
          break;
        }
        if (target.getAttribute && target.getAttribute("data-account-id")) {
          if (target.getAttribute("data-pending") === "1") pendingId = target.getAttribute("data-account-id");
          break;
        }
        target = target.parentNode;
      }
      if (!pendingId || accountsList.length < 2) return;
      if (event.preventDefault) event.preventDefault();
      if (window.confirm("ยกเลิกการเพิ่มบัญชีนี้และลบออกจากแถบด้านซ้ายใช่ไหม?")) cancelPendingLogin(pendingId);
    };
    accountRailList.onclick = function (event) {
      var target = event.target;
      while (target && target !== accountRailList) {
        if (target.getAttribute && target.getAttribute("data-cancel-account")) {
          cancelPendingLogin(target.getAttribute("data-cancel-account"));
          return;
        }
        if (target.getAttribute && target.getAttribute("data-account-id")) {
          switchAccount(target.getAttribute("data-account-id"));
          return;
        }
        target = target.parentNode;
      }
    };
  }

  if (addAccountBtn) addAccountBtn.onclick = openAccountModal;
  if (accountModalClose) accountModalClose.onclick = closeAccountModal;
  if (accountModal) {
    accountModal.onclick = function (event) {
      if (event.target === accountModal) closeAccountModal();
    };
  }
  if (acctTabPersonal) {
    acctTabPersonal.onclick = function () { setAccountModalTab("personal"); };
  }
  if (acctTabOa) {
    acctTabOa.onclick = function () { setAccountModalTab("oa"); };
  }

  if (addPersonalConfirmBtn) {
    addPersonalConfirmBtn.onclick = function () {
      addPersonalConfirmBtn.disabled = true;
      request("POST", "/api/accounts/personal", "{}", function (status, data) {
        addPersonalConfirmBtn.disabled = false;
        if (status === 201 && data && data.account) {
          var newId = data.account.id;
          closeAccountModal();
          loadAccounts(function () {
            switchAccount(newId);
            request("POST", "/api/accounts/" + encodeURIComponent(newId) + "/qr/start", null, function (qs, qd) {
              if (qs === 200 && qd) renderStatus(qd);
            });
          });
          showToast("เพิ่มช่องบัญชี LINE ส่วนตัวแล้ว กรุณาสแกน QR");
        } else {
          showToast("เพิ่มบัญชีไม่สำเร็จ");
        }
      });
    };
  }

  if (oaAdvancedToggle) {
    oaAdvancedToggle.onclick = function () {
      var isOpen = oaAdvancedPanel && (" " + oaAdvancedPanel.className + " ").indexOf(" hidden ") === -1;
      setOaAdvancedOpen(!isOpen);
    };
  }

  if (acctPanelOa) {
    acctPanelOa.onsubmit = function (event) {
      event.preventDefault();
      var name = trimStr(oaNameInput.value);
      var token = trimStr(oaTokenInput.value);
      var secret = trimStr(oaSecretInput.value);
      if (!token || !secret) {
        oaFormError.innerHTML = "กรุณากรอก Channel Access Token และ Channel Secret";
        oaFormError.className = "error";
        return false;
      }
      oaFormError.className = "error hidden";
      addOaConfirmBtn.disabled = true;
      addOaConfirmBtn.innerHTML = "กำลังตรวจสอบ…";
      request(
        "POST",
        "/api/accounts/oa",
        JSON.stringify({ displayName: name, channelAccessToken: token, channelSecret: secret }),
        function (status, data) {
          addOaConfirmBtn.disabled = false;
          addOaConfirmBtn.innerHTML = "เชื่อมต่อ LINE OA";
          if (status === 201 && data && data.account) {
            var acct = data.account;
            oaNameInput.value = "";
            oaTokenInput.value = "";
            oaSecretInput.value = "";
            closeAccountModal();
            loadAccounts(function () {
              switchAccount(acct.id);
              openWebhookModal(acct);
            });
            showToast("เชื่อมต่อ LINE OA เรียบร้อยแล้ว");
          } else {
            oaFormError.innerHTML = escapeHtml((data && data.error) || "เชื่อมต่อ LINE OA ไม่สำเร็จ");
            oaFormError.className = "error";
          }
        }
      );
      return false;
    };
  }

  if (accountManageList) {
    accountManageList.onclick = function (event) {
      var target = event.target;
      while (target && target !== accountManageList) {
        if (target.getAttribute && target.getAttribute("data-acct-webhook")) {
          var wid = target.getAttribute("data-acct-webhook");
          for (var i = 0; i < accountsList.length; i++) {
            if (accountsList[i].id === wid) {
              closeAccountModal();
              openWebhookModal(accountsList[i]);
              return;
            }
          }
          return;
        }
        if (target.getAttribute && target.getAttribute("data-acct-del")) {
          var did = target.getAttribute("data-acct-del");
          if (!window.confirm("ต้องการลบบัญชีนี้และประวัติแชทของบัญชีนี้หรือไม่?")) return;
          request("DELETE", "/api/accounts/" + encodeURIComponent(did), null, function (status) {
            if (status === 200) {
              showToast("ลบบัญชีเรียบร้อยแล้ว");
              loadAccounts(function () {
                if (did === activeAccountId && accountsList.length) {
                  activeAccountId = "";
                  switchAccount(accountsList[0].id);
                } else {
                  renderAccountManageList();
                }
              });
            } else {
              showToast("ลบบัญชีไม่สำเร็จ");
            }
          });
          return;
        }
        target = target.parentNode;
      }
    };
  }

  if (webhookInfoBtn) {
    webhookInfoBtn.onclick = function () {
      var cur = getActiveAccount();
      if (cur && cur.kind === "oa") openWebhookModal(cur);
    };
  }
  if (webhookModalClose) webhookModalClose.onclick = closeWebhookModal;
  if (webhookDoneBtn) webhookDoneBtn.onclick = closeWebhookModal;
  if (webhookModal) {
    webhookModal.onclick = function (event) {
      if (event.target === webhookModal) closeWebhookModal();
    };
  }
  if (webhookCopyBtn) {
    webhookCopyBtn.onclick = function () {
      if (!webhookUrlInput) return;
      webhookUrlInput.select();
      try {
        document.execCommand("copy");
        showToast("คัดลอก Webhook URL แล้ว");
      } catch (e) {
        showToast("กรุณากด Cmd+C เพื่อคัดลอก");
      }
    };
  }

  function tick() {
    loadAccounts();
    loadStatus();
    if (view === "chat") {
      loadChats(false);
      if (currentChatId) loadMessages(false, false, false);
      pollCallStatus();
    }
  }

  loadAccounts(function () {
    loadStatus();
  });
  pollTimer = window.setInterval(tick, 4000);
  window.onbeforeunload = function () {
    if (pollTimer) window.clearInterval(pollTimer);
  };

  /* ---- Watch Video, Send Video, Voice Call & LINE Meeting (ES2017 High Sierra Safe) ---- */
  var callAudioBtn = document.getElementById("call-audio-btn");
  var callMeetingBtn = document.getElementById("call-meeting-btn");
  var videoEl = document.getElementById("video-attach");
  var lightboxVideo = document.getElementById("lightbox-video");

  var incomingCallBar = document.getElementById("incoming-call-bar");
  var incomingCallTitle = document.getElementById("incoming-call-title");
  var incomingCallSub = document.getElementById("incoming-call-sub");
  var incomingCallAccept = document.getElementById("incoming-call-accept");
  var incomingCallMeeting = document.getElementById("incoming-call-meeting");
  var incomingCallReject = document.getElementById("incoming-call-reject");

  var activeCallBar = document.getElementById("active-call-bar");
  var activeCallTitle = document.getElementById("active-call-title");
  var activeCallSub = document.getElementById("active-call-sub");
  var activeCallMute = document.getElementById("active-call-mute");
  var activeCallHangup = document.getElementById("active-call-hangup");
  var activeCallMeeting = document.getElementById("active-call-meeting");

  var meetingModal = document.getElementById("meeting-modal");
  var meetingModalTitle = document.getElementById("meeting-modal-title");
  var meetingModalClose = document.getElementById("meeting-modal-close");
  var meetingResultBox = document.getElementById("meeting-result-box");
  var meetingUrlInput = document.getElementById("meeting-url-input");
  var meetingOpenLink = document.getElementById("meeting-open-link");
  var meetingCopyBtn = document.getElementById("meeting-copy-btn");
  var meetingSendBtn = document.getElementById("meeting-send-btn");
  var meetingSendOpenBtn = document.getElementById("meeting-send-open-btn");
  var meetingError = document.getElementById("meeting-error");
  var meetingCreateBtn = document.getElementById("meeting-create-btn");

  var currentCallStatus = null;
  var callUiDismissed = false;
  var callTimerInterval = null;
  var callEventSource = null;
  var callWs = null;
  var callAudioCtx = null;
  var callMicStream = null;
  var callMicProcessor = null;
  var callNextPlayTime = 0;

  function formatCallTimer(ms) {
    var totalSec = Math.max(0, Math.floor(ms / 1000));
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    return (mins < 10 ? "0" : "") + mins + ":" + (secs < 10 ? "0" : "") + secs;
  }

  function updateCallHeaderButtons() {
    var isKeep = !currentChatId || currentChatId === "local-keep-memo";
    var isOneToOne = !isKeep && currentChatId.charAt(0) === "u";
    if (callAudioBtn) {
      callAudioBtn.className = isOneToOne ? "icon-btn call-head-btn" : "icon-btn call-head-btn hidden";
    }
    if (callMeetingBtn) {
      callMeetingBtn.className = !isKeep ? "icon-btn call-head-btn" : "icon-btn call-head-btn hidden";
    }
  }

  function stopBrowserCallAudio() {
    if (callWs) {
      try { callWs.close(); } catch (e) {}
      callWs = null;
    }
    if (callMicProcessor) {
      try { callMicProcessor.disconnect(); } catch (e) {}
      callMicProcessor = null;
    }
    if (callMicStream) {
      try {
        var tracks = callMicStream.getTracks();
        for (var i = 0; i < tracks.length; i++) tracks[i].stop();
      } catch (e) {}
      callMicStream = null;
    }
    if (callAudioCtx) {
      try { callAudioCtx.close(); } catch (e) {}
      callAudioCtx = null;
    }
    callNextPlayTime = 0;
  }

  function downsampleFloatTo48kInt16(float32, srcRate) {
    var dstRate = 48000;
    if (srcRate === dstRate) {
      var direct = new Int16Array(float32.length);
      for (var i = 0; i < float32.length; i++) {
        var s = Math.max(-1, Math.min(1, float32[i]));
        direct[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      }
      return direct;
    }
    var ratio = srcRate / dstRate;
    var outLen = Math.max(1, Math.floor(float32.length / ratio));
    var out = new Int16Array(outLen);
    for (var j = 0; j < outLen; j++) {
      var idx = j * ratio;
      var lo = Math.floor(idx);
      var hi = Math.min(float32.length - 1, lo + 1);
      var frac = idx - lo;
      var sample = float32[lo] * (1 - frac) + float32[hi] * frac;
      sample = Math.max(-1, Math.min(1, sample));
      out[j] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
    }
    return out;
  }

  function playRemotePcm(arrayBuf) {
    if (!callAudioCtx || !arrayBuf || arrayBuf.byteLength < 2) return;
    var int16 = new Int16Array(arrayBuf);
    var audioBuf = callAudioCtx.createBuffer(1, int16.length, 48000);
    var ch = audioBuf.getChannelData(0);
    for (var i = 0; i < int16.length; i++) {
      ch[i] = int16[i] / 32768;
    }
    var src = callAudioCtx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(callAudioCtx.destination);
    var now = callAudioCtx.currentTime;
    if (callNextPlayTime < now) callNextPlayTime = now + 0.02;
    src.start(callNextPlayTime);
    callNextPlayTime += audioBuf.duration;
  }

  function startBrowserCallAudio() {
    if (callWs) return;
    var proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    var wsUrl = proto + "//" + window.location.host + withAccount("/ws/call");
    try {
      callWs = new WebSocket(wsUrl);
      callWs.binaryType = "arraybuffer";
    } catch (e) {
      showToast("เบราว์เซอร์ไม่รองรับ WebSocket สำหรับเสียงโทร");
      return;
    }

    var AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
    if (AudioCtxCtor) {
      try {
        callAudioCtx = new AudioCtxCtor();
      } catch (e2) {
        callAudioCtx = null;
      }
    }

    callWs.onmessage = function (ev) {
      if (typeof ev.data === "string") {
        try {
          var parsed = JSON.parse(ev.data);
          if (parsed && parsed.type === "status" && parsed.status) {
            renderCallUi(parsed.status);
          }
        } catch (e) {}
        return;
      }
      if (ev.data instanceof ArrayBuffer) {
        playRemotePcm(ev.data);
      }
    };

    callWs.onclose = function () {
      callWs = null;
    };

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && callAudioCtx) {
      navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(function (stream) {
        callMicStream = stream;
        if (!callAudioCtx || !callWs) {
          stopBrowserCallAudio();
          return;
        }
        var micSource = callAudioCtx.createMediaStreamSource(stream);
        var proc = callAudioCtx.createScriptProcessor(2048, 1, 1);
        callMicProcessor = proc;
        proc.onaudioprocess = function (audioEvent) {
          if (!callWs || callWs.readyState !== 1) return;
          if (currentCallStatus && currentCallStatus.muted) return;
          var input = audioEvent.inputBuffer.getChannelData(0);
          var pcm = downsampleFloatTo48kInt16(input, callAudioCtx.sampleRate || 48000);
          try {
            callWs.send(pcm.buffer);
          } catch (e) {}
        };
        micSource.connect(proc);
        proc.connect(callAudioCtx.destination);
      }).catch(function () {
        showToast("ไม่ได้รับอนุญาตใช้ไมโครโฟน — คุณยังฟังเสียงอีกฝ่ายได้");
      });
    }
  }

  function renderCallUi(st) {
    if (callUiDismissed) {
      if (!st || st.state === "idle") {
        callUiDismissed = false;
      } else if (st.state === "ended") {
        dismissCallUi();
        return;
      } else {
        callUiDismissed = false;
      }
    }
    currentCallStatus = st || null;
    if (callTimerInterval) {
      clearInterval(callTimerInterval);
      callTimerInterval = null;
    }
    if (!st || st.state === "idle") {
      if (incomingCallBar) incomingCallBar.className = "call-float call-float-in hidden";
      if (activeCallBar) activeCallBar.className = "call-float call-float-active hidden";
      stopBrowserCallAudio();
      return;
    }

    if (st.state === "ringing_in") {
      if (activeCallBar) activeCallBar.className = "call-float call-float-active hidden";
      if (incomingCallBar) {
        var isVid = st.callType === "VIDEO" || st.isVideo === true;
        incomingCallTitle.textContent = (isVid ? "สายวิดีโอคอลเข้าจาก " : "สายโทรเข้าจาก ") + (st.peerName || st.peerMid || "ผู้ติดต่อ");
        incomingCallSub.textContent = st.notice || (isVid ? "รับสายวิดีโอคอลบนมือถือ หรือใช้ลิงก์ LINE Meeting" : "กดรับสายเพื่อเริ่มสนทนาด้วยเสียง");
        if (incomingCallAccept) {
          incomingCallAccept.className = "call-btn call-btn-accept";
          incomingCallAccept.textContent = isVid ? "รับแบบเสียง" : "รับสาย";
        }
        if (incomingCallMeeting) {
          incomingCallMeeting.className = isVid ? "call-btn call-btn-meeting" : "call-btn call-btn-meeting hidden";
          incomingCallMeeting.textContent = "ย้ายไป LINE Meeting";
        }
        incomingCallBar.className = "call-float call-float-in";
      }
      return;
    }

    if (incomingCallBar) incomingCallBar.className = "call-float call-float-in hidden";
    if (activeCallBar) {
      activeCallTitle.textContent = (st.peerName || st.peerMid || "กำลังโทร");
      if (st.state === "ringing_out") {
        activeCallSub.textContent = st.notice || "กำลังโทรออก…";
        startBrowserCallAudio();
      } else if (st.state === "active") {
        startBrowserCallAudio();
        var baseTime = st.connectedAt || st.startedAt || Date.now();
        activeCallSub.textContent = "เชื่อมต่อแล้ว · " + formatCallTimer(Date.now() - baseTime);
        callTimerInterval = setInterval(function () {
          if (currentCallStatus && currentCallStatus.state === "active") {
            activeCallSub.textContent = "เชื่อมต่อแล้ว · " + formatCallTimer(Date.now() - baseTime);
          }
        }, 1000);
      } else if (st.state === "ended") {
        activeCallSub.textContent = st.error || st.notice || "วางสายแล้ว";
        stopBrowserCallAudio();
      }
      if (activeCallMute) {
        activeCallMute.textContent = st.muted ? "เปิดไมค์" : "ปิดไมค์";
        activeCallMute.className = st.muted ? "call-btn call-btn-mute muted" : "call-btn call-btn-mute";
        activeCallMute.disabled = st.state === "ended";
      }
      if (activeCallHangup) {
        activeCallHangup.disabled = false;
        activeCallHangup.textContent = st.state === "ended" ? "ปิด" : "วางสาย";
      }
      if (activeCallMeeting) {
        activeCallMeeting.className = st.state === "active" ? "call-btn call-btn-meeting" : "call-btn call-btn-meeting hidden";
        activeCallMeeting.disabled = st.state !== "active";
      }
      activeCallBar.className = "call-float call-float-active";
    }
  }

  function pollCallStatus() {
    if (view !== "chat") return;
    request("GET", withAccount("/api/calls/status"), null, function (status, data) {
      if (status === 200 && data && data.status) {
        renderCallUi(data.status);
      }
    });
  }

  function connectCallEvents() {
    if (callEventSource) {
      try { callEventSource.close(); } catch (e) {}
      callEventSource = null;
    }
    if (typeof window.EventSource !== "function") return;
    try {
      callEventSource = new EventSource(withAccount("/api/calls/events"));
      callEventSource.addEventListener("call", function (ev) {
        try {
          var st = JSON.parse(ev.data);
          renderCallUi(st);
        } catch (e) {}
      });
    } catch (e2) {
      callEventSource = null;
    }
  }

  if (callAudioBtn) {
    callAudioBtn.onclick = function () {
      if (!currentChatId || currentChatId.charAt(0) !== "u") return;
      var peerName = currentChatObj && currentChatObj.name ? currentChatObj.name : currentChatId;
      callAudioBtn.disabled = true;
      request("POST", withAccount("/api/calls/start"), JSON.stringify({ chatId: currentChatId, peerName: peerName }), function (status, data) {
        callAudioBtn.disabled = false;
        if (status === 200 && data && data.status) {
          callUiDismissed = false;
          renderCallUi(data.status);
        } else {
          showToast((data && data.error) || "โทรออกไม่สำเร็จ");
        }
      });
    };
  }

  if (incomingCallAccept) {
    incomingCallAccept.onclick = function () {
      incomingCallAccept.disabled = true;
      request("POST", withAccount("/api/calls/answer"), "{}", function (status, data) {
        incomingCallAccept.disabled = false;
        if (status === 200 && data && data.status) {
          renderCallUi(data.status);
        } else {
          showToast((data && data.error) || "รับสายไม่สำเร็จ");
        }
      });
    };
  }

  function openMeetingHandoffWindow() {
    try {
      return window.open("about:blank", "_blank");
    } catch (e) {
      return null;
    }
  }

  function navigateMeetingWindow(win, url) {
    if (!win || !url) return false;
    try {
      win.location = url;
      try { win.opener = null; } catch (e2) {}
      return true;
    } catch (e) {
      return false;
    }
  }

  function closeMeetingWindow(win) {
    if (!win) return;
    try { win.close(); } catch (e) {}
  }

  function usableMeetingUrl(meeting) {
    if (!meeting || typeof meeting.url !== "string") return "";
    var url = meeting.url;
    if (url.indexOf("[object Object]") !== -1) return "";
    if (url.indexOf("https://") === 0 || url.indexOf("http://") === 0) return url;
    return "";
  }

  function sendMeetingLinkToChat(chatId, url, done) {
    request(
      "POST",
      withAccount("/api/chats/" + encodeURIComponent(chatId) + "/messages"),
      JSON.stringify({ text: "ลิงก์วิดีโอคอล LINE Meeting: " + url }),
      function (status) { done(status === 200); }
    );
  }

  function resolveMeetingLink(chatId, done) {
    request("GET", withAccount("/api/chats/" + encodeURIComponent(chatId) + "/meeting"), null, function (status, data) {
      var cached = status === 200 && data ? usableMeetingUrl(data.meeting) : "";
      if (cached) {
        sendMeetingLinkToChat(chatId, cached, function () {
          done(cached);
        });
        return;
      }
      request(
        "POST",
        withAccount("/api/chats/" + encodeURIComponent(chatId) + "/meeting"),
        JSON.stringify({ sendToChat: true }),
        function (postStatus, postData) {
          var created = postStatus === 200 && postData ? usableMeetingUrl(postData.meeting) : "";
          done(created);
        }
      );
    });
  }

  function finishMeetingHandoff(win, chatId, url) {
    if (!url) {
      closeMeetingWindow(win);
      showToast("สร้างลิงก์ LINE Meeting ไม่สำเร็จ");
      return;
    }
    var navigated = navigateMeetingWindow(win, url);
    if (!navigated) {
      closeMeetingWindow(win);
      if (chatId) openChat(chatId);
      openMeetingModal();
      showToast("ส่งลิงก์ LINE Meeting แล้ว กรุณากดเปิดห้องอย่างเดียว");
      return;
    }
    showToast("ย้ายไป LINE Meeting แล้ว");
  }

  if (incomingCallMeeting) {
    incomingCallMeeting.onclick = function () {
      var chatId = currentCallStatus && currentCallStatus.peerMid ? currentCallStatus.peerMid : "";
      if (!chatId) return;
      var win = openMeetingHandoffWindow();
      incomingCallMeeting.disabled = true;
      request("POST", withAccount("/api/calls/reject"), "{}", function (status, data) {
        if (status === 200 && data && data.status) renderCallUi(data.status);
      });
      resolveMeetingLink(chatId, function (url) {
        incomingCallMeeting.disabled = false;
        finishMeetingHandoff(win, chatId, url);
      });
    };
  }

  if (activeCallMeeting) {
    activeCallMeeting.onclick = function () {
      var chatId = currentCallStatus && currentCallStatus.peerMid ? currentCallStatus.peerMid : currentChatId;
      if (!chatId) return;
      var win = openMeetingHandoffWindow();
      activeCallMeeting.disabled = true;
      resolveMeetingLink(chatId, function (url) {
        activeCallMeeting.disabled = false;
        if (!url) {
          closeMeetingWindow(win);
          showToast("สร้างลิงก์ LINE Meeting ไม่สำเร็จ");
          return;
        }
        dismissCallUi();
        request("POST", withAccount("/api/calls/hangup"), "{}", function () {
          dismissCallUi();
        });
        finishMeetingHandoff(win, chatId, url);
      });
    };
  }

  if (incomingCallReject) {
    incomingCallReject.onclick = function () {
      request("POST", withAccount("/api/calls/reject"), "{}", function (status, data) {
        if (status === 200 && data && data.status) renderCallUi(data.status);
      });
    };
  }

  if (activeCallMute) {
    activeCallMute.onclick = function () {
      var nextMuted = !(currentCallStatus && currentCallStatus.muted);
      request("POST", withAccount("/api/calls/mute"), JSON.stringify({ muted: nextMuted }), function (status, data) {
        if (status === 200 && data && data.status) renderCallUi(data.status);
      });
    };
  }

  function dismissCallUi() {
    callUiDismissed = true;
    currentCallStatus = null;
    if (callTimerInterval) {
      clearInterval(callTimerInterval);
      callTimerInterval = null;
    }
    if (incomingCallBar) incomingCallBar.className = "call-float call-float-in hidden";
    if (activeCallBar) activeCallBar.className = "call-float call-float-active hidden";
    if (activeCallHangup) {
      activeCallHangup.disabled = false;
      activeCallHangup.textContent = "วางสาย";
    }
    stopBrowserCallAudio();
  }

  if (activeCallHangup) {
    activeCallHangup.onclick = function () {
      dismissCallUi();
      request("POST", withAccount("/api/calls/hangup"), "{}", function (status, data) {
        dismissCallUi();
        if (status === 200 && data && data.status && data.status.state !== "idle") {
          renderCallUi(data.status);
          dismissCallUi();
        }
      });
    };
  }

  /* ---- LINE Meeting Modal ---- */
  var meetingLoading = document.getElementById("meeting-loading");
  var meetingRequestSeq = 0;

  function isUsableMeeting(meeting) {
    if (!meeting || typeof meeting.url !== "string") return false;
    var url = meeting.url;
    if (url.indexOf("[object Object]") !== -1) return false;
    return url.indexOf("https://") === 0 || url.indexOf("http://") === 0;
  }

  function setMeetingLoading(on) {
    if (!meetingLoading) return;
    meetingLoading.className = on ? "meeting-loading" : "meeting-loading hidden";
  }

  function setMeetingCreateVisible(on, label) {
    if (!meetingCreateBtn) return;
    meetingCreateBtn.className = on ? "icon-btn" : "icon-btn hidden";
    meetingCreateBtn.disabled = false;
    meetingCreateBtn.textContent = label || "สร้างลิงก์ใหม่";
  }

  function showMeetingResult(meeting) {
    if (!isUsableMeeting(meeting)) {
      if (meetingResultBox) meetingResultBox.className = "meeting-result-box hidden";
      return false;
    }
    setMeetingLoading(false);
    if (meetingUrlInput) meetingUrlInput.value = meeting.url;
    if (meetingOpenLink) meetingOpenLink.href = meeting.url;
    if (meetingResultBox) meetingResultBox.className = "meeting-result-box";
    setMeetingCreateVisible(true, "สร้างลิงก์ใหม่");
    return true;
  }

  function showMeetingError(message) {
    setMeetingLoading(false);
    if (meetingError) {
      meetingError.textContent = message || "สร้างลิงก์ LINE Meeting ไม่สำเร็จ";
      meetingError.className = "error";
    }
    setMeetingCreateVisible(true, "ลองสร้างลิงก์อีกครั้ง");
  }

  function createMeetingLinkNow(chatId, seq) {
    setMeetingLoading(true);
    showMeetingResult(null);
    setMeetingCreateVisible(false);
    if (meetingError) {
      meetingError.className = "error hidden";
      meetingError.textContent = "";
    }
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : "";
    request(
      "POST",
      withAccount("/api/chats/" + encodeURIComponent(chatId) + "/meeting"),
      JSON.stringify({
        title: chatName ? "LINE Meeting — " + chatName : "LINE Meeting",
        sendToChat: false
      }),
      function (status, data) {
        if (seq !== meetingRequestSeq || chatId !== currentChatId) return;
        if (status === 200 && data && showMeetingResult(data.meeting)) {
          return;
        }
        showMeetingError((data && data.error) || "สร้างลิงก์ LINE Meeting ไม่สำเร็จ");
      }
    );
  }

  function openMeetingModal() {
    if (!currentChatId || currentChatId === "local-keep-memo" || !meetingModal) return;
    var chatId = currentChatId;
    var chatName = currentChatObj && currentChatObj.name ? currentChatObj.name : chatId;
    meetingRequestSeq++;
    var seq = meetingRequestSeq;
    if (meetingModalTitle) meetingModalTitle.textContent = "วิดีโอคอล (LINE Meeting) — " + chatName;
    if (meetingError) {
      meetingError.className = "error hidden";
      meetingError.textContent = "";
    }
    showMeetingResult(null);
    setMeetingCreateVisible(false);
    setMeetingLoading(true);
    meetingModal.className = "modal-backdrop";
    request("GET", withAccount("/api/chats/" + encodeURIComponent(chatId) + "/meeting"), null, function (status, data) {
      if (seq !== meetingRequestSeq || chatId !== currentChatId) return;
      if (status === 200 && data && showMeetingResult(data.meeting)) {
        return;
      }
      createMeetingLinkNow(chatId, seq);
    });
  }

  function closeMeetingModal() {
    meetingRequestSeq++;
    if (meetingModal) meetingModal.className = "modal-backdrop hidden";
  }

  if (callMeetingBtn) callMeetingBtn.onclick = openMeetingModal;
  if (meetingModalClose) meetingModalClose.onclick = closeMeetingModal;
  if (meetingModal) {
    meetingModal.onclick = function (event) {
      if (event.target === meetingModal) closeMeetingModal();
    };
  }

  if (meetingCreateBtn) {
    meetingCreateBtn.onclick = function () {
      if (!currentChatId || currentChatId === "local-keep-memo") return;
      meetingRequestSeq++;
      createMeetingLinkNow(currentChatId, meetingRequestSeq);
    };
  }

  if (meetingCopyBtn) {
    meetingCopyBtn.onclick = function () {
      if (!meetingUrlInput || !meetingUrlInput.value) return;
      meetingUrlInput.select();
      try {
        document.execCommand("copy");
        showToast("คัดลอกลิงก์ LINE Meeting แล้ว");
      } catch (e) {
        showToast("กรุณากด Cmd+C เพื่อคัดลอกลิงก์");
      }
    };
  }

  if (meetingSendBtn) {
    meetingSendBtn.onclick = function () {
      if (!currentChatId || !meetingUrlInput || !meetingUrlInput.value) return;
      var urlText = "ลิงก์วิดีโอคอล LINE Meeting: " + meetingUrlInput.value;
      meetingSendBtn.disabled = true;
      request(
        "POST",
        withAccount("/api/chats/" + encodeURIComponent(currentChatId) + "/messages"),
        JSON.stringify({ text: urlText }),
        function (status) {
          meetingSendBtn.disabled = false;
          if (status === 200) {
            showToast("ส่งลิงก์ LINE Meeting เข้าแชทแล้ว");
            closeMeetingModal();
            loadMessages(false, true, true);
            loadChats(false);
          } else {
            showToast("ส่งลิงก์เข้าแชทไม่สำเร็จ");
          }
        }
      );
    };
  }

  if (meetingSendOpenBtn) {
    meetingSendOpenBtn.onclick = function () {
      if (!currentChatId || !meetingUrlInput || !meetingUrlInput.value) return;
      var url = meetingUrlInput.value;
      if (url.indexOf("https://") !== 0 && url.indexOf("http://") !== 0) return;
      var chatId = currentChatId;
      // Open synchronously inside the click so Safari 13 / Chrome do not block the tab.
      var opened = null;
      try {
        opened = window.open(url, "_blank");
      } catch (e) {
        opened = null;
      }
      if (opened) {
        try { opened.opener = null; } catch (e2) {}
      }
      meetingSendOpenBtn.disabled = true;
      request(
        "POST",
        withAccount("/api/chats/" + encodeURIComponent(chatId) + "/messages"),
        JSON.stringify({ text: "ลิงก์วิดีโอคอล LINE Meeting: " + url }),
        function (status) {
          meetingSendOpenBtn.disabled = false;
          if (status === 200) {
            showToast(opened ? "ส่งลิงก์เข้าแชทและเปิดห้อง LINE Meeting แล้ว" : "ส่งลิงก์เข้าแชทแล้ว แต่เบราว์เซอร์บล็อกการเปิดห้อง กรุณากดเปิดห้องอย่างเดียว");
            closeMeetingModal();
            loadMessages(false, true, true);
            loadChats(false);
          } else {
            showToast(opened ? "เปิดห้องแล้ว แต่ส่งลิงก์เข้าแชทไม่สำเร็จ" : "ส่งลิงก์และเปิดห้องไม่สำเร็จ");
          }
        }
      );
    };
  }

  if (videoEl) {
    videoEl.onchange = function () {
      if (!currentChatId || !videoEl.files || !videoEl.files.length) return;
      if (stagedSending) return;
      appendStagedItems(videoEl.files, false);
      videoEl.value = "";
    };
  }

  connectCallEvents();

})();
