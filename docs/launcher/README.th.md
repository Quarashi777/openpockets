[English](README.md) | [日本語](README.ja.md) | **ไทย**

# ตัวเปิดแอป (launcher): หน้าเว็บทางเข้าสำหรับไอคอนโลโก้บนหน้าจอโฮม

หน้าเว็บทางเข้าแบบไม่บังคับ สำหรับเพิ่ม OpenPockets ไว้ที่หน้าจอโฮมของ iPhone ด้วยไอคอนโลโก้ เมื่อเปิดจากไอคอนบนหน้าจอโฮม จะย้ายไปที่ OpenPockets ของคุณเอง (Apps Script web app)

**ข้อควรระวัง**: ไอคอนจะเป็นโลโก้ แต่หลังจากเปิดแล้วหน้าจะย้ายไปที่ script.google.com ทำให้ iPhone แสดงแถบด้านบนและด้านล่าง และไม่เป็นแบบเต็มหน้าจอ นอกจากนี้ URL ของแอปของคุณจะปรากฏอยู่บนหน้า GitHub Pages ที่เปิดเป็นสาธารณะ (ถึงแม้คนอื่นจะรู้ URL ก็ยังต้องเข้าสู่ระบบด้วยบัญชี Google และต้องมีชื่ออยู่ในชีต `users` จึงจะใช้แอปได้) ดูรายละเอียดได้ที่หัวข้อ "เพิ่มแอปไว้ที่หน้าจอโฮมของมือถือ" ใน [README](../../README.th.md) ของ repository

## วิธีใช้

1. สร้าง repository ใหม่แบบ**สาธารณะ (public)** บน GitHub (การใช้ GitHub Pages ในแพ็กเกจฟรีต้องเป็น repository สาธารณะ)
2. ใส่ URL ของ web app ของคุณ (`https://script.google.com/macros/s/<deployment ID>/exec`) ไว้ใน `''` ของ `var APP_URL: string = '';` ในไฟล์ `config.ts` ของโฟลเดอร์นี้ แล้วรัน `npm run build` ที่ root ของ repository นี้ จะได้ `index.html` และ `apple-touch-icon-180.png` ใน `docs/launcher/dist/` (สคริปต์จะถูกแปลงจาก TypeScript และใส่ไว้ใน `index.html`)
3. คัดลอก `index.html` และ `apple-touch-icon-180.png` จาก `docs/launcher/dist/` ไปไว้ที่ root ของ repository นั้น แล้ว commit และ push
4. ที่ **Settings → Pages** ของ repository ตั้ง Source เป็น "Deploy from a branch" ตั้ง Branch เป็น `main` และตั้งโฟลเดอร์เป็น `/ (root)` แล้วกดบันทึก (Save)
5. รอสักครู่ แล้วเปิด URL ที่เผยแพร่ (`https://<username>.github.io/<repository name>/`) ใน Safari บน iPhone หน้าเว็บจะแสดงโลโก้และคำแนะนำโดยไม่ย้ายไปไหน
6. กด แชร์ → "เพิ่มไปยังหน้าจอโฮม" เมื่อเปิดจากไอคอนที่เพิ่มไว้ จะย้ายไปที่แอป

ถ้าเปิดหน้าเว็บโดยที่ `APP_URL` ยังว่างอยู่ จะแสดงข้อความ "Set APP_URL in docs/launcher/config.ts to your web app URL, then run npm run build." และจะไม่ย้ายไปไหน ให้ใส่ URL ใน `config.ts` แล้ว build ใหม่อีกครั้ง
