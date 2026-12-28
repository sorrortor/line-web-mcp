export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function layout(title: string, body: string, extraHead = ""): string {
  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/assets/styles.css">
${extraHead}
</head>
<body>
${body}
</body>
</html>`;
}

export function loginPage(error = ""): string {
  return layout(
    "LINE Web — เข้าสู่ระบบ",
    `<main class="login-wrap">
  <h1>LINE Web</h1>
  <p class="muted">ใส่รหัสผ่านเว็บเพื่อเปิดกล่องแชท / Enter the web password to open chats.</p>
  ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
  <form method="post" action="/login" accept-charset="utf-8">
    <label for="password">รหัสผ่าน / Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">เข้าสู่ระบบ / Sign in</button>
  </form>
</main>`,
  );
}

export function appPage(): string {
  return layout(
    "LINE",
    `<div class="shell">
  <nav id="account-rail" class="account-rail" aria-label="สลับบัญชี LINE">
    <div id="account-rail-list" class="account-rail-list"></div>
    <div class="account-rail-bottom">
      <a id="rail-oa-chat-link" class="rail-oa-chat-btn" href="https://chat.line.biz" target="_blank" rel="noopener noreferrer" title="เปิดแชท LINE OA (chat.line.biz)" aria-label="เปิดแชท LINE OA (chat.line.biz)">OA</a>
      <button type="button" id="add-account-btn" class="rail-add-btn" title="เพิ่ม / จัดการบัญชี LINE และ LINE OA" aria-label="เพิ่มบัญชี">+</button>
    </div>
  </nav>

  <div class="main-workspace">
    <p id="boot" class="boot">กำลังเปิด LINE…</p>

    <main id="login-screen" class="login-screen hidden">
      <div class="login-card">
        <div class="login-brand">LINE</div>
        <h1 id="login-heading">เข้าสู่ระบบ LINE</h1>
        <div id="login-tabs" class="login-tabs" role="tablist">
          <button type="button" id="login-tab-email" class="login-tab" role="tab">เข้าสู่ระบบด้วยอีเมล</button>
          <button type="button" id="login-tab-qr" class="login-tab active" role="tab">เข้าสู่ระบบด้วย QR Code</button>
        </div>
        <form id="email-login-form" class="email-login-form hidden" accept-charset="utf-8" autocomplete="off">
          <label class="field-label" for="login-email">อีเมล</label>
          <input id="login-email" class="modal-input" type="email" autocomplete="username" placeholder="email@example.com">
          <label class="field-label" for="login-password">รหัสผ่าน</label>
          <input id="login-password" class="modal-input" type="password" autocomplete="current-password" placeholder="รหัสผ่าน LINE">
          <p class="login-actions">
            <button type="submit" id="email-login-btn" class="big-green">เข้าสู่ระบบ</button>
          </p>
        </form>
        <div id="qr-login-panel">
        <ol class="steps">
          <li>กดปุ่มด้านล่างเพื่อแสดง QR Code</li>
          <li>เปิดแอป LINE บนมือถือ → สแกน QR → กรอกรหัส PIN 6 หลักที่ขึ้นบนหน้าจอ</li>
        </ol>
        <p id="login-wait" class="wait hidden">กำลังเตรียม QR Code กรุณารอสักครู่…</p>
        <div id="qr-box" class="qr-box hidden">
          <p class="qr-caption">สแกน QR Code นี้ด้วยแอป LINE บนมือถือ</p>
          <div id="qr-svg"></div>
        </div>
        <div id="pin-box" class="pin-box hidden">
          <p class="pin-label">กรอกรหัส PIN นี้ในแอป LINE บนมือถือ</p>
          <p id="pin-value" class="pin-value"></p>
        </div>
        <p id="login-error" class="error hidden" role="alert"></p>
        <p class="login-actions">
          <button type="button" id="show-qr" class="big-green">แสดง QR Code เข้าสู่ระบบ LINE</button>
        </p>
        </div>
        <p class="login-actions">
          <button type="button" id="login-cancel" class="login-cancel hidden">ยกเลิก</button>
        </p>
      </div>
    </main>

    <div id="chat-screen" class="app hidden">
      <div id="banner" class="banner hidden" role="status"></div>
      <nav id="category-bar" class="category-bar" aria-label="หมวดหมู่แชท">
        <div id="category-tabs" class="category-tabs"></div>
        <button type="button" id="manage-folders-btn" class="tab-manage-btn" title="จัดหมวดหมู่แชท" aria-label="จัดหมวดหมู่แชท">&#9881;</button>
      </nav>
      <div class="panes">
        <aside class="chat-list" aria-label="รายการแชท">
          <div class="sidebar-top">
            <div class="brand-row">
              <span id="account-avatar" class="avatar avatar-xs account-avatar">LINE</span>
              <span id="account-name" class="account-name"></span>
              <span id="account-oa-tag" class="oa-inline-tag hidden">OA</span>
            </div>
            <div class="sidebar-top-actions">
              <button type="button" id="webhook-info-btn" class="icon-btn icon-btn-oa hidden" title="ดู Webhook URL สำหรับ LINE OA">Webhook</button>
              <button type="button" id="refresh-chats" class="icon-btn" title="รีเฟรชรายการแชท">รีเฟรช</button>
            </div>
          </div>
          <div class="search-wrap">
            <div class="search-row">
              <input id="chat-search" type="search" placeholder="ค้นหาห้องแชท" autocomplete="off">
              <div class="sort-wrap">
                <button type="button" id="sort-menu-btn" class="sort-btn" title="เรียงลำดับ / อ่านทั้งหมด" aria-label="เรียงลำดับแชท" aria-expanded="false">&#8645;</button>
                <div id="sort-menu" class="sort-menu hidden" role="menu">
                  <button type="button" class="sort-option active" data-sort="time" role="menuitem">เวลาที่ได้รับ</button>
                  <button type="button" class="sort-option" data-sort="unread" role="menuitem">ยังไม่ได้อ่าน</button>
                  <div class="sort-divider"></div>
                  <button type="button" id="mark-all-read-btn" class="sort-option" role="menuitem">เปลี่ยนเป็นอ่านแล้วทั้งหมด</button>
                </div>
              </div>
            </div>
          </div>
          <p id="chat-empty" class="sidebar-note hidden">ยังไม่มีแชท</p>
          <p id="chat-loading" class="sidebar-note">กำลังโหลดรายการแชท…</p>
          <ul id="chats" class="chats-ul"></ul>
        </aside>
        <section class="thread" aria-label="ข้อความ">
          <header class="thread-head">
            <div class="thread-head-left">
              <div id="thread-avatar" class="avatar avatar-sm hidden"></div>
              <h2 id="thread-title" class="thread-title">เลือกห้องแชท</h2>
            </div>
            <div class="thread-head-actions">
              <button type="button" id="call-audio-btn" class="icon-btn call-head-btn hidden" title="โทรเสียง 1:1">&#128222; โทร</button>
              <button type="button" id="call-meeting-btn" class="icon-btn call-head-btn hidden" title="วิดีโอคอลด้วยลิงก์ LINE Meeting">&#128249; วิดีโอคอล</button>
              <button type="button" id="open-notes-btn" class="icon-btn hidden" title="ดูโน้ตในห้องแชทนี้">โน้ต</button>
              <button type="button" id="open-albums-btn" class="icon-btn hidden" title="ดูอัลบั้มรูปในห้องแชทนี้">อัลบั้ม</button>
              <button type="button" id="refresh-thread" class="icon-btn hidden" title="รีเฟรชข้อความ">รีเฟรช</button>
            </div>
          </header>
          <div id="thread-empty" class="empty-state">
            <div class="empty-icon">LINE</div>
            <p>เลือกห้องแชททางซ้ายเพื่อเริ่มสนทนา</p>
          </div>
          <div id="thread-loading" class="thread-loading hidden">กำลังโหลดข้อความ…</div>
          <div id="messages" class="messages" tabindex="0"></div>
          <form id="composer" class="composer hidden" accept-charset="utf-8">
            <label class="sr-only" for="text">พิมพ์ข้อความ</label>
            <div id="attach-preview" class="attach-preview hidden">
              <div class="attach-preview-head">
                <span id="attach-preview-count" class="attach-preview-count"></span>
                <span id="attach-preview-progress" class="attach-preview-progress"></span>
                <button type="button" id="attach-preview-clear" class="attach-preview-clear hidden">ล้างทั้งหมด</button>
              </div>
              <div id="attach-preview-strip" class="attach-preview-strip"></div>
            </div>
            <textarea id="text" name="text" rows="2" placeholder="พิมพ์ข้อความ"></textarea>
            <div class="composer-bar">
              <div class="attach-group">
              <label class="attach-btn" for="photo" title="แนบรูปภาพ">
                <span class="attach-icon" aria-hidden="true">&#128206;</span>
                <span>แนบรูป</span>
                <input id="photo" name="photo" type="file" accept="image/*" multiple>
              </label>
              <label class="attach-btn attach-video-btn" for="video-attach" title="ส่งวิดีโอ (MP4, MOV, WebM สูงสุด 200 MB)">
                <span class="attach-icon" aria-hidden="true">&#127916;</span>
                <span>วิดีโอ</span>
                <input id="video-attach" name="video" type="file" accept="video/*,.mp4,.mov,.m4v,.webm" multiple>
              </label>
              <label class="attach-btn attach-file-btn" for="file-attach" title="แนบไฟล์ (PDF, Word, Excel, ZIP ฯลฯ)">
                <span class="attach-icon" aria-hidden="true">&#128196;</span>
                <span>แนบไฟล์</span>
                <input id="file-attach" name="file" type="file" multiple>
              </label>
              <button type="button" id="sticker-btn" class="attach-btn sticker-btn" title="สติ๊กเกอร์">
                <span class="attach-icon" aria-hidden="true">&#9786;</span>
                <span>สติ๊กเกอร์</span>
              </button>
              </div>
              <button type="submit" id="send-btn" class="send-btn">ส่ง</button>
            </div>
            <p id="composer-error" class="error hidden" role="alert"></p>
          </form>
        </section>
      </div>
    </div>
  </div>
</div>

<div id="lightbox" class="lightbox hidden" role="dialog" aria-label="ดูรูปภาพ">
  <div class="lightbox-bar">
    <a id="lightbox-download" class="lightbox-download hidden" href="#" download>ดาวน์โหลด</a>
    <button type="button" id="lightbox-close" class="lightbox-close" aria-label="ปิด">&times;</button>
  </div>
  <img id="lightbox-img" class="lightbox-img" alt="รูปภาพ">
  <video id="lightbox-video" class="lightbox-video hidden" controls playsinline></video>
</div>



<div id="incoming-call-bar" class="call-float call-float-in hidden" role="alert" aria-live="assertive">
  <div class="call-float-info">
    <div id="incoming-call-title" class="call-float-title">สายโทรเข้า</div>
    <div id="incoming-call-sub" class="call-float-sub"></div>
  </div>
  <div class="call-float-actions">
    <button type="button" id="incoming-call-accept" class="call-btn call-btn-accept">รับสาย</button>
    <button type="button" id="incoming-call-meeting" class="call-btn call-btn-meeting hidden">ย้ายไป LINE Meeting</button>
    <button type="button" id="incoming-call-reject" class="call-btn call-btn-reject">ปฏิเสธ</button>
  </div>
</div>

<div id="active-call-bar" class="call-float call-float-active hidden" role="status" aria-live="polite">
  <div class="call-float-info">
    <div id="active-call-title" class="call-float-title">กำลังโทร</div>
    <div id="active-call-sub" class="call-float-sub">00:00</div>
  </div>
  <div class="call-float-actions">
    <button type="button" id="active-call-mute" class="call-btn call-btn-mute">ปิดไมค์</button>
    <button type="button" id="active-call-meeting" class="call-btn call-btn-meeting">สลับเป็นวิดีโอ</button>
    <button type="button" id="active-call-hangup" class="call-btn call-btn-reject">วางสาย</button>
  </div>
</div>

<div id="meeting-modal" class="modal-backdrop hidden" role="dialog" aria-label="วิดีโอคอล LINE Meeting">
  <div class="modal-card modal-card-sm">
    <div class="modal-head">
      <h3 id="meeting-modal-title" class="modal-title">วิดีโอคอล (LINE Meeting)</h3>
      <button type="button" id="meeting-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
    </div>
    <div class="modal-body">
      <p class="meeting-note">ใช้ลิงก์นี้เพื่อเริ่มวิดีโอคอล LINE Meeting กับคนในแชทนี้</p>
      <p id="meeting-loading" class="meeting-loading hidden">กำลังสร้างลิงก์ LINE Meeting…</p>
      <div id="meeting-result-box" class="meeting-result-box hidden">
        <label class="field-label" for="meeting-url-input">ลิงก์ LINE Meeting</label>
        <input id="meeting-url-input" class="modal-input" type="text" readonly>
        <div class="meeting-primary-row">
          <button type="button" id="meeting-send-open-btn" class="big-green meeting-primary-btn">ส่งลิงก์และเปิดห้องเลย</button>
        </div>
        <div class="meeting-actions">
          <a id="meeting-open-link" class="icon-btn meeting-action-btn" href="#" target="_blank" rel="noopener noreferrer">เปิดห้องอย่างเดียว</a>
          <button type="button" id="meeting-send-btn" class="icon-btn meeting-action-btn">ส่งลิงก์เข้าแชท</button>
          <button type="button" id="meeting-copy-btn" class="icon-btn meeting-action-btn">คัดลอกลิงก์</button>
        </div>
      </div>
      <p id="meeting-error" class="error hidden" role="alert"></p>
      <div class="meeting-create-row">
        <button type="button" id="meeting-create-btn" class="icon-btn hidden">สร้างลิงก์ใหม่</button>
      </div>
    </div>
  </div>
</div>

<div id="notes-modal" class="modal-backdrop hidden" role="dialog" aria-label="โน้ตในห้องแชท">
  <div class="modal-card modal-card-content">
    <div class="modal-head">
      <h3 id="notes-modal-title" class="modal-title">โน้ต</h3>
      <div class="modal-head-actions">
        <button type="button" id="notes-refresh-btn" class="icon-btn" title="รีเฟรชโน้ต">รีเฟรช</button>
        <button type="button" id="notes-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
      </div>
    </div>
    <div id="notes-modal-body" class="modal-body content-modal-body"></div>
  </div>
</div>

<div id="albums-modal" class="modal-backdrop hidden" role="dialog" aria-label="อัลบั้มรูปในห้องแชท">
  <div class="modal-card modal-card-content">
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" id="albums-back-btn" class="icon-btn hidden" title="กลับไปหน้ารวมอัลบั้ม">&larr; อัลบั้มทั้งหมด</button>
        <h3 id="albums-modal-title" class="modal-title">อัลบั้มรูป</h3>
      </div>
      <div class="modal-head-actions">
        <button type="button" id="albums-refresh-btn" class="icon-btn" title="รีเฟรชอัลบั้ม">รีเฟรช</button>
        <button type="button" id="albums-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
      </div>
    </div>
    <div id="albums-modal-body" class="modal-body content-modal-body"></div>
  </div>
</div>

<div id="folder-modal" class="modal-backdrop hidden" role="dialog" aria-label="จัดหมวดหมู่แชท">
  <div class="modal-card">
    <div class="modal-head">
      <h3 class="modal-title">จัดหมวดหมู่แชท</h3>
      <button type="button" id="folder-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
    </div>
    <div class="modal-body">
      <div id="folder-list-section" class="folder-list-section">
        <div class="modal-section-head">
          <span>หมวดหมู่ของคุณ</span>
          <button type="button" id="folder-new-btn" class="btn-small-green">+ สร้างหมวดใหม่</button>
        </div>
        <div id="folder-list" class="folder-list"></div>
      </div>
      <form id="folder-form" class="folder-form hidden">
        <h4 id="folder-form-title" class="folder-form-title">สร้างหมวดหมู่ใหม่</h4>
        <label class="field-label" for="folder-name-input">ชื่อหมวดหมู่</label>
        <input id="folder-name-input" type="text" class="modal-input" placeholder="เช่น TOA, งาน, ครอบครัว" maxlength="40" autocomplete="off">
        <label class="field-label" for="folder-chat-search">เลือกห้องแชทในหมวดนี้</label>
        <input id="folder-chat-search" type="search" class="modal-input" placeholder="ค้นหาห้องแชท…" autocomplete="off">
        <div id="folder-chat-picker" class="picker-list"></div>
        <p id="folder-form-error" class="error hidden" role="alert"></p>
        <div class="modal-actions">
          <button type="button" id="folder-cancel-btn" class="btn-secondary">ยกเลิก</button>
          <button type="submit" id="folder-save-btn" class="btn-primary">บันทึก</button>
        </div>
      </form>
    </div>
  </div>
</div>

<div id="share-modal" class="modal-backdrop hidden" role="dialog" aria-label="แชร์ไปยังแชทอื่น">
  <div class="modal-card">
    <div class="modal-head">
      <h3 class="modal-title">แชร์ไปยังห้องแชท</h3>
      <button type="button" id="share-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
    </div>
    <div class="modal-body">
      <input id="share-chat-search" type="search" class="modal-input" placeholder="ค้นหาห้องแชท…" autocomplete="off">
      <div id="share-chat-list" class="picker-list"></div>
      <p id="share-error" class="error hidden" role="alert"></p>
      <div class="modal-actions">
        <button type="button" id="share-cancel-btn" class="btn-secondary">ยกเลิก</button>
        <button type="button" id="share-confirm-btn" class="btn-primary" disabled>ส่งต่อ</button>
      </div>
    </div>
  </div>
</div>

<div id="account-modal" class="modal-backdrop hidden" role="dialog" aria-label="เพิ่มหรือจัดการบัญชี">
  <div class="modal-card modal-card-wide">
    <div class="modal-head">
      <h3 class="modal-title">เพิ่ม / จัดการบัญชี</h3>
      <button type="button" id="account-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
    </div>
    <div class="modal-body">
      <div class="account-tabs">
        <button type="button" id="acct-tab-personal" class="acct-tab active">LINE ส่วนตัว (QR)</button>
        <button type="button" id="acct-tab-oa" class="acct-tab">LINE OA</button>
      </div>

      <div id="acct-panel-personal" class="acct-panel">
        <p class="acct-desc">เพิ่มบัญชี LINE ส่วนตัวอีกบัญชีไว้สลับใช้งานพร้อมกันได้ทันที (Local 100% ไม่ต้องใช้ Tunnel)</p>
        <button type="button" id="add-personal-confirm-btn" class="big-green acct-full-btn">เพิ่มบัญชี LINE ส่วนตัว</button>
      </div>

      <form id="acct-panel-oa" class="acct-panel hidden">
        <div class="oa-web-card">
          <p class="acct-desc oa-web-desc">เปิดเว็บแชททางการของ LINE OA แล้วใช้มือถือสแกน QR หรือกรอกบัญชี LINE Business ID ได้เลย ไม่ต้องลงแอป LINE</p>
          <a id="oa-web-open-btn" class="oa-web-open-btn" href="https://chat.line.biz" target="_blank" rel="noopener noreferrer">เปิดแชท LINE OA (chat.line.biz) ↗</a>
        </div>
        <div class="oa-advanced-divider"></div>
        <button type="button" id="oa-advanced-toggle" class="oa-advanced-toggle" aria-expanded="false" aria-controls="oa-advanced-panel"><span id="oa-advanced-caret" class="oa-advanced-caret">▸</span> เชื่อมต่อผ่าน Messaging API (ขั้นสูง)</button>
        <div id="oa-advanced-panel" class="oa-advanced-panel hidden">
        <p class="acct-desc">เชื่อมต่อ LINE Official Account ผ่าน Messaging API อย่างเป็นทางการ</p>
        <label class="field-label" for="oa-name-input">ชื่อบัญชี (ไม่บังคับ — ดึงจาก LINE OA อัตโนมัติ)</label>
        <input id="oa-name-input" type="text" class="modal-input" placeholder="เช่น ร้านของฉัน OA" maxlength="60" autocomplete="off">
        <label class="field-label" for="oa-token-input">Channel Access Token (Long-lived)</label>
        <input id="oa-token-input" type="password" class="modal-input" placeholder="วาง Channel Access Token ที่นี่" autocomplete="off" required>
        <label class="field-label" for="oa-secret-input">Channel Secret</label>
        <input id="oa-secret-input" type="password" class="modal-input" placeholder="วาง Channel Secret ที่นี่" autocomplete="off" required>
        <p id="oa-form-error" class="error hidden" role="alert"></p>
        <div class="modal-actions">
          <button type="submit" id="add-oa-confirm-btn" class="btn-primary">เชื่อมต่อ LINE OA</button>
        </div>
        </div>
      </form>

      <div class="acct-manage-section">
        <h4 class="acct-manage-title">บัญชีที่เชื่อมต่อไว้</h4>
        <div id="account-manage-list" class="account-manage-list"></div>
      </div>
    </div>
  </div>
</div>

<div id="webhook-modal" class="modal-backdrop hidden" role="dialog" aria-label="ตั้งค่า Webhook LINE OA">
  <div class="modal-card">
    <div class="modal-head">
      <h3 class="modal-title">Webhook URL สำหรับ LINE OA</h3>
      <button type="button" id="webhook-modal-close" class="modal-close" aria-label="ปิด">&times;</button>
    </div>
    <div class="modal-body">
      <p id="webhook-account-label" class="acct-desc"></p>
      <label class="field-label" for="webhook-url-input">Webhook URL / Path</label>
      <div class="webhook-copy-row">
        <input id="webhook-url-input" type="text" class="modal-input webhook-input" readonly>
        <button type="button" id="webhook-copy-btn" class="btn-small-green">คัดลอก</button>
      </div>
      <ol class="webhook-steps">
        <li>เปิด <strong>LINE Developers Console</strong> → เลือก Messaging API Channel ของคุณ (หรือตั้งค่าใน LINE OA Manager → Messaging API)</li>
        <li>นำ URL ด้านบน (ต่อท้ายโดเมน Cloudflare Tunnel ของคุณ เช่น <code>https://xxx.trycloudflare.com</code>) ไปวางในช่อง <strong>Webhook URL</strong> แล้วกด Verify</li>
        <li>เปิดสวิตช์ <strong>Use webhook</strong> — ข้อความใหม่จากลูกค้าจะเด้งเข้ามาในหน้านี้ทันที</li>
      </ol>
      <div class="modal-actions">
        <button type="button" id="webhook-done-btn" class="btn-primary">ปิด</button>
      </div>
    </div>
  </div>
</div>

<div id="toast" class="toast hidden" role="status" aria-live="polite"></div>

<script src="/assets/app.js"></script>`,
  );
}

export function statusPage(): string {
  return layout(
    "LINE Web — สถานะ",
    `<main class="status-wrap">
  <p><a href="/">← กลับไปแชท / Back to chats</a></p>
  <h1>สถานะเซสชัน / Session status</h1>
  <p class="muted">เข้าสู่ระบบ LINE ด้วย QR และ PIN จากหน้านี้เท่านั้น ระบบจะไม่ล็อกอินซ้ำอัตโนมัติ</p>
  <dl id="status-dl" class="status-dl">
    <dt>สถานะ</dt><dd id="st-state">กำลังโหลด…</dd>
    <dt>รายละเอียด</dt><dd id="st-detail"></dd>
    <dt>บัญชี</dt><dd id="st-name"></dd>
    <dt>อุปกรณ์</dt><dd>ANDROIDSECONDARY</dd>
  </dl>
  <div id="qr-box" class="qr-box hidden">
    <h2>สแกน QR / Scan QR</h2>
    <div id="qr-svg"></div>
  </div>
  <div id="pin-box" class="pin-box hidden">
    <h2>PIN</h2>
    <p id="pin-value" class="pin-value"></p>
    <p>ใส่รหัสนี้ในแอป LINE บนมือถือ / Enter this PIN in the LINE mobile app.</p>
  </div>
  <p id="status-error" class="error hidden" role="alert"></p>
  <p>
    <button type="button" id="start-qr">เริ่มเข้าสู่ระบบด้วย QR / Start QR login</button>
  </p>
</main>
<script src="/assets/status.js"></script>`,
  );
}
