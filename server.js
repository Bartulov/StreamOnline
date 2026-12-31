const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Citim variabilele secrete din setările Render
const MONGO_URI = process.env.MONGO_URI;
const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;
const JWT_SECRET = process.env.JWT_SECRET || 'cheie_secreta_de_test';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 1. Conectare la baza de date MongoDB
mongoose.connect(MONGO_URI)
  .then(() => console.log('Conectat la MongoDB!'))
  .catch(err => console.error('Eroare MongoDB:', err));

// 2. Cum arată un utilizator în baza de date
const userSchema = new mongoose.Schema({
  name: String,
  email: { type: String, unique: true, required: true },
  password: { type: String, required: true },
  verified: { type: Boolean, default: false },
  verifyCode: String
});
const User = mongoose.model('User', userSchema);

// 3. Configurare trimitere email (Gmail)
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: EMAIL_USER,
    pass: EMAIL_PASS
  }
});

// --- RUTA 1: SIGN UP ---
app.post('/api/signup', async (req, res) => {
  const { name, email, password, confirmPassword } = req.body;

  if (!name || !email || !password || !confirmPassword) {
    return res.status(400).json({ error: 'Completează toate câmpurile!' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Parolele nu coincid!' });
  }

  try {
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ error: 'Există deja un cont cu acest email!' });
    }

    // Criptăm parola și generăm cod de 6 cifre
    const hashedPassword = await bcrypt.hash(password, 10);
    const code = Math.floor(100000 + Math.random() * 900000).toString();

    const user = new User({
      name,
      email,
      password: hashedPassword,
      verifyCode: code
    });
    await user.save();

    // Trimitem emailul cu codul
    await transporter.sendMail({
      from: EMAIL_USER,
      to: email,
      subject: 'Codul tău de confirmare',
      text: `Salut ${name}!\n\nCodul tău de verificare este: ${code}`
    });

    res.json({ message: 'Cont creat! Verifică emailul pentru codul din 6 cifre.' });
  } catch (err) {
    res.status(500).json({ error: 'Eroare la crearea contului sau trimiterea emailului.' });
  }
});

// --- RUTA 2: VERIFICARE COD EMAIL ---
app.post('/api/verify', async (req, res) => {
  const { email, code } = req.body;
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: 'Utilizator negăsit!' });
    if (user.verifyCode !== code) return res.status(400).json({ error: 'Cod greșit!' });

    user.verified = true;
    user.verifyCode = undefined;
    await user.save();

    res.json({ message: 'Email verificat cu succes! Acum te poți loga.' });
  } catch (err) {
    res.status(500).json({ error: 'Eroare la verificare.' });
  }
});

// --- RUTA 3: SIGN IN (LOGIN) ---
app.post('/api/signin', async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: 'Email sau parolă greșită!' });
    if (!user.verified) return res.status(400).json({ error: 'Nu ți-ai confirmat încă emailul!' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ error: 'Email sau parolă greșită!' });

    // Creăm un token de sesiune
    const token = jwt.sign({ id: user._id, name: user.name }, JWT_SECRET, { expiresIn: '1d' });
    res.json({ message: `Bine ai venit, ${user.name}!`, token, name: user.name });
  } catch (err) {
    res.status(500).json({ error: 'Eroare la autentificare.' });
  }
});

app.listen(PORT, () => {
  console.log(`Serverul rulează pe portul ${PORT}`);
});