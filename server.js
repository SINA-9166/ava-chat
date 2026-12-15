const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 2e9
});

const uploadDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + ext);
  }
});

const upload = multer({ storage, limits: { fileSize: 2 * 1024 * 1024 * 1024 } });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '2gb' }));
app.use(express.urlencoded({ limit: '2gb', extended: true }));

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'فایلی ارسال نشد' });
  const fileUrl = '/uploads/' + req.file.filename;
  res.json({ success: true, fileUrl });
});

const users = new Map();
const pendingUsers = new Map();
const onlineUsers = new Map();
const phoneToSocket = new Map();
const idToPhone = new Map();
const phoneToId = new Map();

const ADMIN_PHONE = '09037577951';
const ADMIN_CODE = '399166';

io.on('connection', (socket) => {
  console.log('کاربر متصل شد:', socket.id);

  socket.on('user-online', (phone) => {
    onlineUsers.set(socket.id, phone);
    phoneToSocket.set(phone, socket.id);
  });

  socket.on('request-login', (phone) => {
    phone = phone.trim();
    if (!phone) { socket.emit('login-error', 'شماره نامعتبر است'); return; }

    phoneToSocket.set(phone, socket.id);
    onlineUsers.set(socket.id, phone);

    if (phone === ADMIN_PHONE) {
      socket.emit('login-pending', { phone, message: 'سلام رییس! کد ثابت خودت رو وارد کن.' });
      return;
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    pendingUsers.set(phone, { code, timestamp: Date.now() });
    
    const adminSocketId = phoneToSocket.get(ADMIN_PHONE);
    if (adminSocketId) {
      io.to(adminSocketId).emit('new-message', {
        chatId: 'admin-requests',
        message: {
          senderPhone: phone,
          senderName: 'درخواست ورود جدید',
          text: `کاربر با شماره ${phone} درخواست ورود دارد. کد ورود: ${code}`,
          code: code,
          time: Date.now()
        }
      });
    }

    socket.emit('login-pending', { 
      phone, 
      message: 'کد ورود به سازنده ارسال شد. لطفاً از او بگیرید یا صبر کنید تا کد را مستقیم به صفحه شما ارسال کند.' 
    });
  });

  socket.on('verify-code', ({ phone, code }) => {
    if (phone === ADMIN_PHONE && code === ADMIN_CODE) {
      socket.emit('login-success', { phone, isAdmin: true });
      return;
    }

    const pending = pendingUsers.get(phone);
    if (pending && pending.code === code) {
      pendingUsers.delete(phone);
      if (!users.has(phone)) {
        users.set(phone, { phone, name: '', lastName: '', username: '', id: '', avatar: '', isAdmin: false });
      }
      socket.emit('login-success', { phone, isAdmin: false });
    } else {
      socket.emit('login-error', 'کد وارد شده اشتباه است');
    }
  });

  socket.on('complete-profile', (data) => {
    if (data.phone) {
      let user = users.get(data.phone) || { phone: data.phone };
      user.name = data.name || '';
      user.lastName = data.lastName || '';
      user.username = data.username || '';
      user.id = data.id || '';
      user.avatar = data.avatar || '';
      user.isAdmin = data.isAdmin || false;
      users.set(data.phone, user);
      
      if (user.id) {
        idToPhone.set(user.id, data.phone);
        phoneToId.set(data.phone, user.id);
      }
    }
  });

  socket.on('check-user-id', (id, callback) => {
    let foundUser = null;
    for (const [phone, user] of users.entries()) {
      if (user.id === id) { foundUser = user; break; }
    }
    if (foundUser) {
      callback({ 
        exists: true, 
        user: { 
          id: foundUser.id, 
          name: foundUser.name, 
          username: foundUser.username,
          avatar: foundUser.avatar,
          phone: foundUser.phone,
          isAdmin: foundUser.isAdmin
        } 
      });
    } else {
      callback({ exists: false });
    }
  });

  socket.on('send-code-to-user', ({ phone, code }) => {
    const targetSocketId = phoneToSocket.get(phone);
    if (targetSocketId) {
      io.to(targetSocketId).emit('code-sent-direct', { code });
    }
  });

  socket.on('send-message', (data) => {
    const senderPhone = data.senderPhone;
    const chatId = data.chatId;
    const message = data.message;

    let senderName = 'کاربر';
    let senderIsAdmin = false;
    if (users.has(senderPhone)) {
      const sender = users.get(senderPhone);
      senderName = sender.username || sender.name || 'کاربر';
      senderIsAdmin = sender.isAdmin;
    } else if (senderPhone === ADMIN_PHONE) {
      senderName = 'سازنده';
      senderIsAdmin = true;
    }

    const newMessage = {
      id: Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      senderPhone,
      senderName,
      senderIsAdmin,
      text: message,
      type: data.type || 'text',
      time: Date.now()
    };

    let targetPhone = null;
    if (chatId.startsWith('private_')) {
      const targetId = chatId.replace('private_', '');
      if (targetId.startsWith('@')) {
        targetPhone = idToPhone.get(targetId);
      } else {
        targetPhone = targetId;
      }
    }

    if (targetPhone) {
      const targetSocketId = phoneToSocket.get(targetPhone);
      if (targetSocketId) {
        io.to(targetSocketId).emit('new-message', { chatId, message: newMessage });
      }
      const senderSocketId = phoneToSocket.get(senderPhone);
      if (senderSocketId && senderSocketId !== targetSocketId) {
        io.to(senderSocketId).emit('new-message', { chatId, message: newMessage });
      }
    } else {
      io.emit('new-message', { chatId, message: newMessage });
    }
  });

  socket.on('disconnect', () => {
    const phone = onlineUsers.get(socket.id);
    if (phone) {
      onlineUsers.delete(socket.id);
      if (phoneToSocket.get(phone) === socket.id) {
        phoneToSocket.delete(phone);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`سرور AVA روی پورت ${PORT} اجرا شد`);
  console.log(`http://localhost:${PORT}`);
});
