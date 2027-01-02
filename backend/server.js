require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { OAuth2Client } = require('google-auth-library');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Konfigurasi Google OAuth & Admin
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '456287912567-uqm6jmskuk5q3lda3uculdi68hcu07l9.apps.googleusercontent.com';
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'aliyamhmd1207@gmail.com')
  .split(',')
  .map(e => e.trim().toLowerCase());

const client = new OAuth2Client(GOOGLE_CLIENT_ID);

// Load data karya seni dari artworks.json
const artworksPath = path.join(__dirname, 'artworks.json');
let artworks = [];
try {
  artworks = JSON.parse(fs.readFileSync(artworksPath, 'utf-8'));
} catch (err) {
  console.warn('⚠️ artworks.json belum ditemukan. Jalankan "node fetch-met.js" dulu.');
}

// Penyimpanan sementara Like/Favorit di memori (per email user)
const userFavorites = {};

// Helper: Verifikasi Token Google dari Header Authorization
async function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token tidak ditemukan. Silakan login.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();
    const email = payload.email.toLowerCase();
    req.user = {
      email,
      name: payload.name,
      picture: payload.picture,
      role: ADMIN_EMAILS.includes(email) ? 'admin' : 'visitor'
    };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token Google tidak valid atau kedaluwarsa.' });
  }
}

// Helper: Khusus Admin
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Akses ditolak. Khusus Curator/Admin.' });
  }
  next();
}

// --- ROUTES ---

// 1. Endpoint Config publik (untuk mengirim GOOGLE_CLIENT_ID ke frontend)
app.get('/api/config', (req, res) => {
  res.json({ googleClientId: GOOGLE_CLIENT_ID });
});

// 2. Autentikasi Google (Login)
app.post('/api/auth/google', async (req, res) => {
  const { credential } = req.body;
  if (!credential) {
    return res.status(400).json({ error: 'Credential Google tidak ada.' });
  }

  try {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();
    const email = payload.email.toLowerCase();
    const role = ADMIN_EMAILS.includes(email) ? 'admin' : 'visitor';

    res.json({
      token: credential,
      user: {
        email,
        name: payload.name,
        picture: payload.picture,
        role
      }
    });
  } catch (err) {
    console.error('Auth error:', err.message);
    res.status(401).json({ error: 'Gagal memverifikasi akun Google.' });
  }
});

// 3. Ambil semua karya seni (Publik / Guest bisa akses)
app.get('/api/artworks', (req, res) => {
  res.json(artworks);
});

// 4. Ambil daftar favorit user (Wajib Login)
app.get('/api/favorites', verifyToken, (req, res) => {
  const favs = userFavorites[req.user.email] || [];
  res.json({ favorites: favs });
});

/// 5. Toggle Like / Favorit karya seni (Wajib Login, via Supabase)
app.post('/api/artworks/:id/favorite', verifyToken, async (req, res) => {
  const artId = req.params.id;
  const email = req.user.email;

  const { data: existing, error: findError } = await supabase
    .from('favorites')
    .select('id')
    .eq('artwork_id', artId)
    .eq('user_email', email)
    .maybeSingle();

  if (findError) return res.status(500).json({ error: findError.message });

  let isFavorited = false;

  if (existing) {
    // Jika sudah ada, hapus (unlike)
    const { error } = await supabase.from('favorites').delete().eq('id', existing.id);
    if (error) return res.status(500).json({ error: error.message });
    isFavorited = false;
  } else {
    // Jika belum ada, simpan ke database
    const { error } = await supabase
      .from('favorites')
      .insert([{ artwork_id: artId, user_email: email }]);
    if (error) return res.status(500).json({ error: error.message });
    isFavorited = true;
  }

  // Ambil daftar favorit terbaru milik user agar sesuai format frontend
  const { data: allFavs, error: listError } = await supabase
    .from('favorites')
    .select('artwork_id')
    .eq('user_email', email);

  if (listError) return res.status(500).json({ error: listError.message });

  res.json({
    artworkId: artId,
    isFavorited,
    favorites: allFavs.map(item => item.artwork_id)
  });
});

// 6. Edit karya seni (Khusus Curator / Admin)
app.put('/api/artworks/:id', verifyToken, requireAdmin, (req, res) => {
  const artId = req.params.id;
  const { title, artist, year, desc } = req.body;

  const art = artworks.find(a => a.id === artId);
  if (!art) {
    return res.status(404).json({ error: 'Karya seni tidak ditemukan.' });
  }

  if (title) art.title = title;
  if (artist) art.artist = artist;
  if (year) art.year = year;
  if (desc) art.desc = desc;

  res.json({ message: 'Karya seni berhasil diperbarui.', artwork: art });
});

// --- TAMBAHAN 1: PROXY GAMBAR (Agar tekstur 3D tidak diblokir CORS) ---
app.get('/api/image-proxy', async (req, res) => {
  const imageUrl = req.query.url;
  if (!imageUrl) return res.status(400).send('URL kosong');
  try {
    const response = await fetch(imageUrl);
    if (!response.ok) return res.status(response.status).send('Gagal mengambil gambar');
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await response.arrayBuffer();
    res.set('Content-Type', contentType);
    res.set('Access-Control-Allow-Origin', '*');
    res.send(Buffer.from(arrayBuffer));
  } catch (err) {
    res.status(500).send('Proxy error');
  }
});

// --- TAMBAHAN 2: FITUR KOMENTAR (VIA SUPABASE) ---

// Ambil komentar (Publik / Guest bisa baca)
app.get('/api/artworks/:id/comments', async (req, res) => {
  const artId = req.params.id;
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .eq('artwork_id', artId)
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });

  // Format ulang biar tetap cocok sama frontend/app.js yang lama
  const formattedComments = data.map(item => ({
    id: item.id.toString(),
    name: item.user_name,
    content: item.content,
    text: item.content,
    createdAt: item.created_at
  }));

  res.json({ comments: formattedComments });
});

// Tambah komentar (Wajib Login Google)
app.post('/api/artworks/:id/comments', verifyToken, async (req, res) => {
  const artId = req.params.id;
  const { text } = req.body;

  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Komentar tidak boleh kosong' });
  }

  const { data, error } = await supabase
    .from('comments')
    .insert([{
      artwork_id: artId,
      user_email: req.user.email || 'anonymous',
      user_name: req.user.name || 'Visitor',
      content: text.trim()
    }])
    .select();

  if (error) return res.status(500).json({ error: error.message });

  const newComment = {
    id: data[0].id.toString(),
    name: req.user.name,
    picture: req.user.picture,
    role: req.user.role,
    text: data[0].content,
    createdAt: data[0].created_at
  };

  res.status(201).json({ comment: newComment });
});

// Export untuk Vercel Serverless
module.exports = app;

// Jalankan server secara lokal jika tidak di-import sebagai module
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🎨 ArtVerse Backend berjalan di http://localhost:${PORT}`);
  });
}