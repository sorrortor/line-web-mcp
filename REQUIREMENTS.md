# LINE Chat — Requirements

อัปเดตล่าสุด: 28 ธันวาคม 2026

## 1. เป้าหมาย

เว็บแชท LINE ส่วนตัวที่หน้าตาและการใช้งานใกล้ LINE Desktop เปิดในเบราว์เซอร์ของ MacBook Pro รุ่นปลายปี 2011 และมีโหมด MCP แบบอ่านอย่างเดียวสำหรับ AI client บน Mac M3

## 2. สภาพแวดล้อมเป้าหมาย

| เครื่อง | บทบาท | ข้อกำหนด |
| --- | --- | --- |
| MacBook Pro Late 2011 (ของน้องสาว) | เครื่องใช้งานจริง | macOS 10.13.6 High Sierra, Safari 13.0/13.1.2, Chrome 116, Firefox 115 ESR, Node.js 18.18 ขึ้นไป (ทดสอบบน 18.20.8), ไม่มี native addon `.node` (ใช้ `sql.js` แบบ WASM และ `sips` ของ macOS) |
| Mac M3 | เครื่อง build / test | Node 18.20.8 สำหรับรันและทดสอบ, มี Read-only MCP สำหรับ AI client |

สองเครื่องอยู่คนละบ้าน จึงไม่พึ่ง LAN ระหว่างกัน ชุดติดตั้ง Pro 2011 เป็น zip ที่พกพาได้

ข้อจำกัด JavaScript ฝั่งเบราว์เซอร์: ต้องเป็น ES2017 ห้ามใช้ optional chaining `?.`, nullish coalescing `??`, `BigInt`, CSS `:has()`, flex/grid `gap` และ `<dialog>`

## 3. ฟีเจอร์ที่ทำแล้ว

- หลายบัญชี: LINE ส่วนตัว และทางลัด LINE OA (`chat.line.biz`)
- หน้าตาแบบ LINE Desktop: รายการแชท, ห้องสนทนา, ส่งข้อความและรูป
- หมวดแชท (folders), เรียงลำดับ, ทำเครื่องหมายอ่านแล้วทั้งหมด
- วาง/แนบหลายรูปพร้อมกัน (กันรูปซ้ำจากการวาง) และแนบไฟล์
- โน้ต และอัลบั้มรูปของแชท 1-on-1 และกลุ่ม
- แก้บั๊กแชทที่เราตอบแล้วแต่ยังขึ้นว่ายังไม่อ่าน
- พิมพ์ `@` เพื่อแท็กสมาชิกในแชทกลุ่ม
- สถานะอ่านแล้วแบบ LINE (`อ่านแล้ว` / `อ่านแล้ว N`) และคลิกขวาเพื่อทำเครื่องหมายว่าอ่านแล้ว/ยังไม่อ่าน
- สติกเกอร์
- อีโมจิใส่ข้อความ 6 แบบ (NICE, LOVE, FUN, AMAZED, SAD, OMG)
- ตอบกลับ/อ้างถึงข้อความเฉพาะอัน (`ตอบกลับ`): เก็บ `reply_to_message_id`, อ่าน `relatedMessageId` ของข้อความที่ตอบกลับ, ส่ง `replyToMessageId`, แสดงกล่องข้อความต้นฉบับ และคลิกเพื่อเลื่อนไปยังข้อความนั้น
- ยกเลิกข้อความ (`ยกเลิกข้อความ`): เฉพาะข้อความของเรา, เรียก LINE `unsendMessage`, เก็บสถานะ `unsent`, และอัปเดตเมื่ออีกฝ่ายยกเลิกข้อความ แสดง `ยกเลิกข้อความแล้ว`
- ปักหมุดห้องแชท: คอลัมน์ `pinned` / `pinned_at`, `POST /api/chats/:mid/pin`, แชทที่ปักหมุดอยู่บนสุด, เมนูคลิกขวา `ปักหมุดแชท` / `เลิกปักหมุด`
- ค้นหาข้อความย้อนหลัง: `GET /api/search?q=&chatId=`, ปุ่ม `ค้นหา` ในห้องแชท, และส่วน `ข้อความที่พบ` ใต้ผลค้นหาห้องแชทในแถบซ้าย
- เล่นวิดีโอและข้อความเสียงในแชท: `GET /api/media/:id` รองรับ HTTP Range (`206 Partial Content`, `Accept-Ranges`, `Content-Range`) และ MIME `video/mp4` / `audio/mp4`
- Read-only MCP สำหรับ AI client บน Mac M3

การเปลี่ยนโครงสร้างฐานข้อมูลใช้ `ALTER TABLE` แบบเพิ่มคอลัมน์เมื่อยังไม่มี และไม่ลบ `data/`

## 4. สิ่งที่ไม่ทำ

- ไม่มีการแจ้งเตือนเดสก์ท็อปและเสียงแจ้งเตือน (ผู้ใช้เลือกข้ามข้อนี้)
- ชุดติดตั้ง Pro 2011 ของน้องสาวไม่เปิด AI/MCP (`MCP_ENABLED=false`)
- ไม่ใช้ native addon `.node`
- การทดสอบต้องไม่ส่งข้อความ สติกเกอร์ อีโมจิ หรือยกเลิกข้อความจริงไปยังผู้ติดต่อ LINE

## 5. Read-only MCP บน Mac M3

ค่าเริ่มต้น:

- `MCP_ENABLED=true` และ `MCP_READ_ONLY=true` ใน `.env` ของ Mac M3
- เมื่อ `MCP_READ_ONLY=true` จะมีเฉพาะเครื่องมืออ่าน ไม่มีเครื่องมือส่งหรือแก้ไข
- `MCP_ENABLED=false` ทำให้ `/mcp` ตอบ 404 และ `dist/mcp/stdio.js` ไม่เริ่มทำงาน
- ตั้ง `MCP_READ_ONLY=false` เพื่อกลับไปใช้เครื่องมือเดิมซึ่งมี `line_send_text` และ `line_send_image`

เครื่องมือเมื่ออ่านอย่างเดียว:

- `get_status` / `line_status`
- `list_accounts`
- `list_chats` / `line_list_chats`
- `get_messages` / `line_get_messages` (รวม reply, reactions, read receipts, sticker, mentions, unsent)
- `search_messages` / `line_search_messages`
- `list_chat_members`
- `get_chat_notes`
- `get_chat_albums`
- `get_album_photos`
- `download_media` / `line_download_media` (ดาวน์โหลดไฟล์แนบลงเครื่องด้วย `mediaId` หรือ `messageId` โดยไม่เขียนทับไฟล์เดิมและไม่เปลี่ยนสถานะ LINE)

stdio อ่านผ่าน HTTP GET ของเซิร์ฟเวอร์ที่รันอยู่ (`http://127.0.0.1:3000` หรือ `LINE_CHAT_URL`) และไม่ส่ง `markRead=1` จึงไม่เปลี่ยนสถานะยังไม่อ่าน

### เชื่อม AI client แบบ stdio

```bash
cd /path/to/line-web-mcp
npm run build
npm run mcp:readonly
```

ตัวอย่างการตั้งค่า client:

```json
{
  "mcpServers": {
    "line-chat-readonly": {
      "command": "/path/to/node",
      "args": ["/path/to/line-web-mcp/dist/mcp/stdio.js"],
      "env": { "LINE_CHAT_URL": "http://127.0.0.1:3000" }
    }
  }
}
```

เซิร์ฟเวอร์ LINE Chat ต้องรันอยู่ก่อน

### เชื่อมผ่าน HTTP

`POST http://127.0.0.1:3000/mcp` พร้อม `Authorization: Bearer <MCP_BEARER_TOKEN>` เมื่อ `MCP_READ_ONLY=true` endpoint นี้ก็เปิดเฉพาะเครื่องมืออ่าน

## 6. ชุดติดตั้ง Pro 2011

- `$HOME/Desktop/LINE-Chat-Pro2011.zip`
- `$HOME/Downloads/LINE-Chat-Pro2011.zip`
- ไม่มีข้อมูลส่วนตัว ไม่มี `.node`
- `LINE Chat.app` เป็น universal (x86_64 + arm64)
- สคริปต์เริ่มทำงานสร้าง `.env` เอง และใส่ `MCP_ENABLED=false` ถ้ายังไม่มีค่านี้

## 7. การตรวจรับ

- `npm test` และ `npm run typecheck` บน Node 18.20.8
- เซิร์ฟเวอร์จริงรัน Node 18.20.8, สถานะบัญชี LINE พร้อมใช้งาน, มี 99 แชท
- ตรวจแบบอ่านอย่างเดียวเท่านั้น ไม่ส่งข้อความจริง
