const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// ============ تنظیمات آپلود عکس ============
const uploadDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'فایلی ارسال نشد' });
  const fileUrl = '/uploads/' + req.file.filename;
  res.json({ success: true, fileUrl });
});

// ============ دیتابیس ساده ============
const users = new Map();
const pendingUsers = new Map();
const onlineUsers = new Map(); // socket.id -> phone

const ADMIN_PHONE = '09037577951';
const ADMIN_CODE = '399166';

// ============ Socket.IO ============
io.on('connection', (socket) => {
  console.log('کاربر متصل شد:', socket.id);

  // ثبت آنلاین
  socket.on('user-online', (phone) => {
    onlineUsers.set(socket.id, phone);
    console.log(`${phone} آنلاین شد`);
  });

  // درخواست ورود
  socket.on('request-login', (phone) => {
    phone = phone.trim();
    if (!phone) { socket.emit('login-error', 'شماره نامعتبر است'); return; }

    if (phone === ADMIN_PHONE) {
      socket.emit('login-pending', { phone, message: 'سلام رییس! کد ثابت خودت رو وارد کن.' });
      return;
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    pendingUsers.set(phone, { code, timestamp: Date.now() });
    
    // اطلاع به ادمین
    const adminSocketId = findSocketByPhone(ADMIN_PHONE);
    if (adminSocketId) {
      console.log(`ارسال پیام به ادمین (${adminSocketId}) برای شماره ${phone}`);
      io.to(adminSocketId).emit('new-message', {
        chatId: 'admin-requests',
        message: {
          senderPhone: phone,
          senderName: 'درخواست ورود جدید',
          text: `کاربر با شماره ${phone} درخواست ورود دارد. کد ورود: ${code}`,
          time: Date.now()
        }
      });
    } else {
      console.log('ادمین آنلاین نیست! پیام ذخیره نشد.');
    }

    socket.emit('login-pending', { phone, message: 'کد ورود به سازنده ارسال شد. لطفاً از او بگیرید.' });
  });

  // تایید کد
  socket.on('verify-code', ({ phone, code }) => {
    if (phone === ADMIN_PHONE && code === ADMIN_CODE) {
      socket.emit('login-success', { phone, isAdmin: true });
      return;
    }

    const pending = pendingUsers.get(phone);
    if (pending && pending.code === code) {
      pendingUsers.delete(phone);
      if (!users.has(phone)) {
        users.set(phone, { phone, name: '', username: '', id: '', avatar: '', isAdmin: false });
      }
      socket.emit('login-success', { phone, isAdmin: false });
    } else {
      socket.emit('login-error', 'کد وارد شده اشتباه است');
    }
  });

  // ثبت پروفایل
  socket.on('complete-profile', (data) => {
    if (data.phone && users.has(data.phone)) {
      const user = users.get(data.phone);
      user.name = data.name || '';
      user.username = data.username || '';
      user.id = data.id || '';
      user.avatar = data.avatar || '';
      users.set(data.phone, user);
    }
  });

  // بررسی آیدی
  socket.on('check-user-id', (id, callback) => {
    let foundUser = null;
    for (const [phone, user] of users.entries()) {
      if (user.id === id) { foundUser = user; break; }
    }
    if (foundUser) {
      callback({ exists: true, user: { id: foundUser.id, name: foundUser.name, phone: foundUser.phone } });
    } else {
      callback({ exists: false });
    }
  });

  // قطع اتصال
  socket.on('disconnect', () => {
    const phone = onlineUsers.get(socket.id);
    if (phone) {
      onlineUsers.delete(socket.id);
      console.log(`${phone} آفلاین شد`);
    }
  });
});

function findSocketByPhone(phone) {
  for (const [id, userPhone] of onlineUsers.entries()) {
    if (userPhone === phone) return id;
  }
  return null;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`سرور AVA روی پورت ${PORT} اجرا شد`);
  console.log(`http://localhost:${PORT}`);
});
