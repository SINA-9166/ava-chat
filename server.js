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
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// ============ سرویس فایل‌های استاتیک ============
app.use(express.static(path.join(__dirname, 'public')));

// ============ API آپلود عکس ============
app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'فایلی ارسال نشد' });
  const fileUrl = '/uploads/' + req.file.filename;
  res.json({ success: true, fileUrl });
});

// ============ مدیریت کاربران آنلاین ============
const onlineUsers = new Map(); // socket.id -> username

// ============ Socket.IO ============
io.on('connection', (socket) => {
  console.log('کاربر متصل شد:', socket.id);

  // کاربر وارد می‌شود
  socket.on('join', (username) => {
    onlineUsers.set(socket.id, username);
    io.emit('online-users', Array.from(onlineUsers.values()));
    io.emit('system', `${username} آنلاین شد`);
    console.log(`${username} وارد شد`);
  });

  // پیام متنی
  socket.on('chat-message', (data) => {
    const sender = onlineUsers.get(socket.id) || 'ناشناس';
    io.emit('chat-message', {
      sender: sender,
      text: data.text,
      time: Date.now(),
      type: 'text'
    });
  });

  // پیام عکس (بعد از آپلود موفق)
  socket.on('chat-image', (data) => {
    const sender = onlineUsers.get(socket.id) || 'ناشناس';
    io.emit('chat-message', {
      sender: sender,
      content: data.fileUrl,
      time: Date.now(),
      type: 'image'
    });
  });

  // ============ WebRTC Signaling برای تماس صوتی ============
  // کاربری می‌خواهد تماس برقرار کند
  socket.on('call-user', (data) => {
    const targetSocket = findSocketByUsername(data.target);
    if (targetSocket) {
      io.to(targetSocket).emit('incoming-call', {
        from: onlineUsers.get(socket.id),
        offer: data.offer
      });
    } else {
      socket.emit('call-failed', { reason: 'کاربر آنلاین نیست' });
    }
  });

  // کاربر تماس را پاسخ می‌دهد
  socket.on('answer-call', (data) => {
    const targetSocket = findSocketByUsername(data.target);
    if (targetSocket) {
      io.to(targetSocket).emit('call-answered', {
        from: onlineUsers.get(socket.id),
        answer: data.answer
      });
    }
  });

  // تبادل ICE candidate
  socket.on('ice-candidate', (data) => {
    const targetSocket = findSocketByUsername(data.target);
    if (targetSocket) {
      io.to(targetSocket).emit('ice-candidate', {
        from: onlineUsers.get(socket.id),
        candidate: data.candidate
      });
    }
  });

  // پایان تماس
  socket.on('end-call', (data) => {
    const targetSocket = findSocketByUsername(data.target);
    if (targetSocket) {
      io.to(targetSocket).emit('call-ended');
    }
  });

  // قطع اتصال
  socket.on('disconnect', () => {
    const username = onlineUsers.get(socket.id);
    if (username) {
      onlineUsers.delete(socket.id);
      io.emit('online-users', Array.from(onlineUsers.values()));
      io.emit('system', `${username} آفلاین شد`);
    }
  });
});

// پیدا کردن socket.id با نام کاربری
function findSocketByUsername(username) {
  for (const [id, name] of onlineUsers.entries()) {
    if (name === username) return id;
  }
  return null;
}

// ============ شروع سرور ============
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`سرور AVA روی پورت ${PORT} اجرا شد`);
  console.log(`http://localhost:${PORT}`);
});