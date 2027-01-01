const API_BASE =
  window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    ? 'http://localhost:3000'
    : '';

let allArtworks = [];
let userFavorites = [];
let currentArtwork = null;
let currentUser = null;
let authToken = null;

// --- VARIABEL THREE.JS ---
let scene, camera, renderer, raycaster, mouse;
const paintingMeshes = [];
const wallColliders = []; // Menyimpan kotak batas (Box3) semua dinding & sekat
const keys = {};
let isDragging = false;
let prevMouse = { x: 0, y: 0 };
let yaw = 0;   // Rotasi kiri-kanan
let pitch = 0; // Rotasi atas-bawah
let pointerDownPos = { x: 0, y: 0 };

// Ukuran Dasar Ruang Galeri (Lebar x Panjang x Tinggi)
const GALLERY_W = 28;
const GALLERY_L = 32;
const ROOM_HEIGHT = 5.5;
const WALL_THICK = 0.4;

// --- 1. INISIALISASI ---
window.addEventListener('DOMContentLoaded', async () => {
  initThreeScene();
  await loadArtworks();
  await initGoogleOAuth();
  restoreSession();
  animate();
});

// Helper: Membuat dinding 3D sekaligus mendaftarkannya ke sistem collision
function addWall(x, z, width, depth, material) {
  const geo = new THREE.BoxGeometry(width, ROOM_HEIGHT, depth);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, ROOM_HEIGHT / 2, z);
  scene.add(mesh);

  // Hitung kotak batas (sedikit diperbesar 0.45 agar kamera tidak terlalu mepet tembok)
  const box = new THREE.Box3().setFromObject(mesh);
  box.expandByVector(new THREE.Vector3(0.45, 0, 0.45));
  wallColliders.push(box);
  // Lis bawah gelap (baseboard) agar batas lantai & dinding terlihat tegas
const baseGeo = new THREE.BoxGeometry(width + 0.04, 0.18, depth + 0.04);
const baseMat = new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.8 });
const baseMesh = new THREE.Mesh(baseGeo, baseMat);
baseMesh.position.set(x, 0.09, z);
scene.add(baseMesh);

// Garis tepi sudut tipis supaya dimensi setiap sekat tembok langsung kebaca
const edges = new THREE.EdgesGeometry(geo);
const line = new THREE.LineSegments(
  edges,
  new THREE.LineBasicMaterial({ color: 0xcbd5e1 })
);
line.position.copy(mesh.position);
scene.add(line);
  return mesh;
}

// Helper: Membuat tekstur lantai ubin modern secara prosedural (tanpa perlu file gambar eksternal)
function createTileTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#6b7280';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = '#4b5563';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 512; i += 128) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 8);
  return tex;
}

// Helper: Membuat label/plakat teks judul & seniman di bawah lukisan
function createLabelMesh(title, artist) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 110;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#7c8490';
  ctx.fillRect(0, 0, 512, 110);

  ctx.fillStyle = '#f9fafb';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.textAlign = 'center';
  const shortTitle = title.length > 34 ? title.slice(0, 32) + '...' : title;
  ctx.fillText(shortTitle, 256, 46);

  ctx.fillStyle = '#e5e7eb';
  ctx.font = '20px sans-serif';
  const shortArtist = artist.length > 38 ? artist.slice(0, 36) + '...' : artist;
  ctx.fillText(shortArtist, 256, 82);

  const tex = new THREE.CanvasTexture(canvas);
  const geo = new THREE.PlaneGeometry(1.9, 0.42);
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  return new THREE.Mesh(geo, mat);
}

// --- 2. SETUP RUANGAN MUSEUM 3D (BERSEKAT & BELOK-BELOK) ---
function initThreeScene() {
  const canvas = document.getElementById('gallery-canvas');
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ca3af);
  scene.fog = new THREE.Fog(0x9ca3af, 16, 44);

  camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 100);
  // Posisi awal pengunjung: di pintu masuk selatan, menghadap utara
  camera.position.set(0, 1.7, 13);
  camera.rotation.order = 'YXZ';

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  raycaster = new THREE.Raycaster();
  mouse = new THREE.Vector2();

  // Pencahayaan Museum Modern Terang
  const ambient = new THREE.AmbientLight(0xffffff, 0.25);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xe5e7eb, 0x4b5563, 0.55);
  scene.add(hemi);

  // Lantai Ubin
  const floorGeo = new THREE.PlaneGeometry(GALLERY_W, GALLERY_L);
  const floorMat = new THREE.MeshStandardMaterial({
    map: createTileTexture(),
    roughness: 0.55,
    metalness: 0.05
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Langit-langit
  const ceilGeo = new THREE.PlaneGeometry(GALLERY_W, GALLERY_L);
  const ceilMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.95 });
  const ceil = new THREE.Mesh(ceilGeo, ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = ROOM_HEIGHT;
  scene.add(ceil);

  // Material Dinding Putih Galeri
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.9 });

  // --- DINDING LUAR ---
  addWall(-GALLERY_W / 2, 0, WALL_THICK, GALLERY_L, wallMat); // Barat (Kiri)
  addWall(GALLERY_W / 2, 0, WALL_THICK, GALLERY_L, wallMat);  // Timur (Kanan)
  addWall(0, -GALLERY_L / 2, GALLERY_W, WALL_THICK, wallMat); // Utara (Depan)
  addWall(0, GALLERY_L / 2, GALLERY_W, WALL_THICK, wallMat);  // Selatan (Belakang)

  // --- DINDING SEKAT DALAM (MEMBENTUK RUANG BELOK-BELOK) ---
  // Sekat 1: Menjorok dari kiri depan (membentuk belokan masuk)
  addWall(-8, 6, 12, WALL_THICK, wallMat);

  // Sekat 2: Menjorok dari kanan tengah (membentuk jalur S)
  addWall(8, -1, 12, WALL_THICK, wallMat);

  // Sekat 3: Partisi pulau di ruang belakang (bisa dikelilingi 360 derajat)
  addWall(-3.5, -8.5, 9, WALL_THICK, wallMat);

  // Lampu gantung merata di tiap area
  const lightCoords = [
    [0, 10], [-7, 2], [7, 2], [-7, -5], [7, -5], [0, -12]
  ];
  lightCoords.forEach(([lx, lz]) => {
    const bulb = new THREE.PointLight(0xfffaf0, 0.35, 22);
    bulb.position.set(lx, ROOM_HEIGHT - 0.5, lz);
    scene.add(bulb);
  });

  // Event Listeners Kontrol
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', e => { keys[e.code] = true; });
  window.addEventListener('keyup', e => { keys[e.code] = false; });

  canvas.addEventListener('mousedown', e => {
    isDragging = true;
    prevMouse = { x: e.clientX, y: e.clientY };
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('mouseup', e => {
    if (!isDragging) return;
    isDragging = false;
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist < 6 && !isAnyModalOpen()) {
      handlePaintingClick(e);
    }
  });

  window.addEventListener('mousemove', e => {
    if (isDragging && !isAnyModalOpen()) {
      const dx = e.clientX - prevMouse.x;
      const dy = e.clientY - prevMouse.y;
      yaw -= dx * 0.004;
      pitch = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, pitch - dy * 0.004));
      prevMouse = { x: e.clientX, y: e.clientY };
    }
    handlePaintingHover(e);
  });
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// --- 3. PAJANG KARYA SENI DI DINDING & SEKAT ---
function placeArtworksInRoom(artworks) {
  const textureLoader = new THREE.TextureLoader();
  textureLoader.setCrossOrigin('anonymous');

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.5 });
  const backingMat = new THREE.MeshStandardMaterial({ color: 0x111111 });

  // Daftar titik pajang di berbagai ruangan & sekat dinding: [x, z, rotY]
  const spots = [
    // Area Masuk & Sekat 1 (Selatan)
    { x: -8, z: 6.26, rotY: 0 },                    // Depan Sekat 1
    { x: 13.75, z: 9, rotY: -Math.PI / 2 },         // Dinding Kanan Selatan
    { x: -13.75, z: 10.5, rotY: Math.PI / 2 },      // Dinding Kiri Selatan

    // Area Tengah & Sekat 2
    { x: -8, z: 5.74, rotY: Math.PI },              // Belakang Sekat 1
    { x: 8, z: -0.74, rotY: 0 },                    // Depan Sekat 2
    { x: -13.75, z: 2, rotY: Math.PI / 2 },         // Dinding Kiri Tengah
    { x: 13.75, z: 2.5, rotY: -Math.PI / 2 },       // Dinding Kanan Tengah

    // Area Utara & Partisi Pulau (Sekat 3)
    { x: 8, z: -1.26, rotY: Math.PI },              // Belakang Sekat 2
    { x: -3.5, z: -8.24, rotY: 0 },                 // Depan Partisi Pulau
    { x: -3.5, z: -8.76, rotY: Math.PI },           // Belakang Partisi Pulau
    { x: -13.75, z: -6.5, rotY: Math.PI / 2 },      // Dinding Kiri Utara
    { x: 13.75, z: -8.5, rotY: -Math.PI / 2 },      // Dinding Kanan Utara
    { x: -6, z: -15.75, rotY: 0 },                  // Dinding Utama Utara (Kiri)
    { x: 4, z: -15.75, rotY: 0 },                   // Dinding Utama Utara (Kanan)
    { x: -5, z: 15.75, rotY: Math.PI },             // Dinding Belakang Selatan (Kiri)
    { x: 5, z: 15.75, rotY: Math.PI }               // Dinding Belakang Selatan (Kanan)
  ];

  artworks.forEach((art, idx) => {
    const spot = spots[idx % spots.length];
    const group = new THREE.Group();
    group.position.set(spot.x, 2.25, spot.z);
    group.rotation.y = spot.rotY;

    const artWidth = 2.7;
    const artHeight = 2.1;

    // Bingkai tipis minimalis modern
    const frameGeo = new THREE.BoxGeometry(artWidth + 0.14, artHeight + 0.14, 0.08);
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    group.add(frameMesh);

    // Kanvas Lukisan
    const artGeo = new THREE.PlaneGeometry(artWidth, artHeight);
    const artMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.6 });
    const artMesh = new THREE.Mesh(artGeo, artMat);
    artMesh.position.z = 0.05;
    artMesh.userData = { artwork: art };
    group.add(artMesh);
    paintingMeshes.push(artMesh);

    // Label/Plakat Teks di bawah lukisan
    const labelMesh = createLabelMesh(art.title || 'Tanpa Judul', art.artist || 'Seniman');
    labelMesh.position.set(0, -artHeight / 2 - 0.36, 0.02);
    group.add(labelMesh);

    // Muat Gambar lewat Proxy Backend agar tidak kena blokir CORS WebGL
    const proxiedUrl = `${API_BASE}/api/image-proxy?url=${encodeURIComponent(art.imageUrl)}`;
    textureLoader.load(
      proxiedUrl,
      texture => {
        artMat.map = texture;
        artMat.color.set(0xffffff);
        artMat.needsUpdate = true;
      },
      undefined,
      () => {
        artMesh.material = backingMat;
      }
    );

    scene.add(group);
  });
}

function handlePaintingHover(e) {
  if (isAnyModalOpen()) {
    document.body.style.cursor = 'default';
    return;
  }
  mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);

  const hits = raycaster.intersectObjects(paintingMeshes);
  document.body.style.cursor = hits.length > 0 ? 'pointer' : (isDragging ? 'grabbing' : 'grab');
}

function handlePaintingClick(e) {
  mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);

  const hits = raycaster.intersectObjects(paintingMeshes);
  if (hits.length > 0) {
    const art = hits[0].object.userData.artwork;
    openDetailModal(art.id);
  }
}

// --- 5. GAME LOOP (GERAK WASD + COLLISION SEKAT DINDING) ---
function isPositionBlocked(pos) {
  for (let i = 0; i < wallColliders.length; i++) {
    if (wallColliders[i].containsPoint(pos)) return true;
  }
  return false;
}

function animate() {
  requestAnimationFrame(animate);

  if (!isAnyModalOpen()) {
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;

    const speed = 0.13;
    const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const move = new THREE.Vector3();

    if (keys['KeyW'] || keys['ArrowUp']) move.addScaledVector(forward, speed);
    if (keys['KeyS'] || keys['ArrowDown']) move.addScaledVector(forward, -speed);
    if (keys['KeyA'] || keys['ArrowLeft']) move.addScaledVector(right, -speed);
    if (keys['KeyD'] || keys['ArrowRight']) move.addScaledVector(right, speed);

    // Cek tabrakan terpisah di sumbu X dan Z agar bisa "meluncur" mulus di samping tembok
    const nextX = new THREE.Vector3(camera.position.x + move.x, camera.position.y, camera.position.z);
    if (!isPositionBlocked(nextX)) camera.position.x = nextX.x;

    const nextZ = new THREE.Vector3(camera.position.x, camera.position.y, camera.position.z + move.z);
    if (!isPositionBlocked(nextZ)) camera.position.z = nextZ.z;
  }

  renderer.render(scene, camera);
}

// --- 6. LOAD DATA KARYA SENI ---
async function loadArtworks() {
  try {
    const res = await fetch(`${API_BASE}/api/artworks`);
    allArtworks = await res.json();
    placeArtworksInRoom(allArtworks);
  } catch (err) {
    alert(`Gagal memuat karya seni dari ${API_BASE || 'backend'}. Pastikan server.js sudah berjalan!`);
  } finally {
    document.getElementById('loading-overlay').classList.add('hidden');
  }
}

// --- 7. GOOGLE OAUTH & RBAC ---
async function initGoogleOAuth() {
  try {
    const res = await fetch(`${API_BASE}/api/config`);
    const { googleClientId } = await res.json();

    if (window.google && googleClientId && !googleClientId.includes('MASUKKAN_')) {
      google.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleCredentialResponse
      });
      google.accounts.id.renderButton(
        document.getElementById('google-signin-container'),
        { theme: 'filled_black', size: 'medium', shape: 'pill' }
      );
    }
  } catch (err) {
    console.error('Google OAuth init error:', err);
  }
}

async function handleGoogleCredentialResponse(response) {
  try {
    const res = await fetch(`${API_BASE}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login gagal');

    authToken = data.token;
    currentUser = data.user;
    localStorage.setItem('artverse_token', authToken);
    localStorage.setItem('artverse_user', JSON.stringify(currentUser));

    applyUserRole();
    await loadFavorites();
  } catch (err) {
    alert('Login gagal: ' + err.message);
  }
}

function restoreSession() {
  const savedToken = localStorage.getItem('artverse_token');
  const savedUser = localStorage.getItem('artverse_user');
  if (savedToken && savedUser) {
    authToken = savedToken;
    currentUser = JSON.parse(savedUser);
    applyUserRole();
    loadFavorites();
  }
}

function logoutGoogle() {
  authToken = null;
  currentUser = null;
  userFavorites = [];
  localStorage.removeItem('artverse_token');
  localStorage.removeItem('artverse_user');

  document.getElementById('google-signin-container').classList.remove('hidden');
  document.getElementById('user-info').classList.add('hidden');
  document.getElementById('user-info').classList.remove('flex');
  document.getElementById('btn-list-fav').classList.add('hidden');

  const badge = document.getElementById('role-badge');
  badge.textContent = 'GUEST';
  badge.className = 'hidden sm:inline-block px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-gray-800/90 text-gray-300 border border-gray-600';
}

function applyUserRole() {
  if (!currentUser) return;
  document.getElementById('google-signin-container').classList.add('hidden');
  const userInfo = document.getElementById('user-info');
  userInfo.classList.remove('hidden');
  userInfo.classList.add('flex');

  document.getElementById('user-avatar').src = currentUser.picture;
  document.getElementById('user-name').textContent = currentUser.name;
  document.getElementById('btn-list-fav').classList.remove('hidden');

  const badge = document.getElementById('role-badge');
  if (currentUser.role === 'admin') {
    badge.textContent = 'CURATOR (ADMIN)';
    badge.className = 'hidden sm:inline-block px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40';
  } else {
    badge.textContent = 'VISITOR';
    badge.className = 'hidden sm:inline-block px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/40';
  }
}

// --- 8. FAVORIT ---
async function loadFavorites() {
  if (!authToken) return;
  const res = await fetch(`${API_BASE}/api/favorites`, {
    headers: { Authorization: `Bearer ${authToken}` }
  });
  if (res.ok) {
    const data = await res.json();
    userFavorites = data.favorites || [];
    document.getElementById('fav-count').textContent = userFavorites.length;
  }
}

async function toggleFavoriteFromModal() {
  if (!authToken) {
    alert('Silakan login dengan Google terlebih dahulu untuk menyimpan karya favorit.');
    return;
  }
  const res = await fetch(`${API_BASE}/api/artworks/${currentArtwork.id}/favorite`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` }
  });
  const data = await res.json();
  if (res.ok) {
    userFavorites = data.favorites;
    document.getElementById('fav-count').textContent = userFavorites.length;
    updateModalFavButton(data.isFavorited);
  }
}

function updateModalFavButton(isFav) {
  const btn = document.getElementById('modal-fav-btn');
  if (isFav) {
    btn.textContent = '♥ Tersimpan di Favorit';
    btn.className = 'flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold bg-red-500/20 text-red-300 border border-red-500/40 transition';
  } else {
    btn.textContent = '♡ Simpan Favorit';
    btn.className = 'flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold bg-white/10 hover:bg-white/15 border border-white/10 transition';
  }
}

function openFavModal() {
  const listEl = document.getElementById('fav-list');
  const favArts = allArtworks.filter(a => userFavorites.includes(a.id));
  if (favArts.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-gray-400 text-center py-8">Belum ada karya favorit. Klik lukisan di dinding lalu simpan!</p>`;
  } else {
    listEl.innerHTML = favArts.map(a => `
      <div onclick="closeFavModal(); openDetailModal('${a.id}')" class="flex items-center gap-4 p-2 rounded-xl bg-white/5 hover:bg-white/10 cursor-pointer transition">
        <img src="${a.imageUrl}" class="w-16 h-16 object-cover rounded-lg" />
        <div>
          <p class="font-serif-art text-sm font-bold text-white">${a.title}</p>
          <p class="text-xs text-gray-400">${a.artist} • ${a.year}</p>
        </div>
      </div>
    `).join('');
  }
  const modal = document.getElementById('fav-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeFavModal() {
  const modal = document.getElementById('fav-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

// --- 9. MODAL DETAIL & EDIT (ADMIN) ---
function isAnyModalOpen() {
  return (
    !document.getElementById('detail-modal').classList.contains('hidden') ||
    !document.getElementById('edit-modal').classList.contains('hidden') ||
    !document.getElementById('fav-modal').classList.contains('hidden')
  );
}

function openDetailModal(id) {
  const art = allArtworks.find(a => a.id === id);
  if (!art) return;
  currentArtwork = art;

  document.getElementById('modal-img').src = art.imageUrl;
  document.getElementById('modal-dept').textContent = art.department || 'Seni Rupa';
  document.getElementById('modal-title').textContent = art.title;
  document.getElementById('modal-artist').textContent = art.artist;
  document.getElementById('modal-year').textContent = art.year;
  document.getElementById('modal-medium').textContent = art.medium || '-';
  document.getElementById('modal-desc').textContent = art.desc;

  updateModalFavButton(userFavorites.includes(art.id));
  document.getElementById('modal-edit-btn').classList.toggle('hidden', !(currentUser && currentUser.role === 'admin'));

  loadComments(art.id);

  const modal = document.getElementById('detail-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeDetailModal() {
  const modal = document.getElementById('detail-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function openEditModal() {
  document.getElementById('edit-title').value = currentArtwork.title;
  document.getElementById('edit-artist').value = currentArtwork.artist;
  document.getElementById('edit-year').value = currentArtwork.year;
  document.getElementById('edit-desc').value = currentArtwork.desc;
  const modal = document.getElementById('edit-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeEditModal() {
  const modal = document.getElementById('edit-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function submitEditArtwork(e) {
  e.preventDefault();
  const payload = {
    title: document.getElementById('edit-title').value,
    artist: document.getElementById('edit-artist').value,
    year: document.getElementById('edit-year').value,
    desc: document.getElementById('edit-desc').value
  };
  const res = await fetch(`${API_BASE}/api/artworks/${currentArtwork.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (res.ok) {
    Object.assign(currentArtwork, data.artwork);
    closeEditModal();
    openDetailModal(currentArtwork.id);
    alert('Perubahan berhasil disimpan!');
  } else {
    alert('Gagal menyimpan: ' + data.error);
  }
}

// --- 10. FITUR KOMENTAR ---
async function loadComments(artId) {
  const listEl = document.getElementById('comment-list');
  const countEl = document.getElementById('comment-count');
  try {
    const res = await fetch(`${API_BASE}/api/artworks/${artId}/comments`);
    const data = await res.json();
    const comments = data.comments || [];
    countEl.textContent = comments.length;
    if (comments.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-gray-500 italic">Belum ada komentar. Jadilah yang pertama!</p>`;
      return;
    }
    listEl.innerHTML = comments.map(c => `
      <div class="flex gap-2.5 bg-white/5 p-2.5 rounded-lg">
        <img src="${c.picture}" class="w-7 h-7 rounded-full border border-white/10 shrink-0" />
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-gray-100">${c.name}</span>
            ${c.role === 'admin' ? '<span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold">CURATOR</span>' : ''}
            <span class="text-[10px] text-gray-500">${c.createdAt}</span>
          </div>
          <p class="text-xs text-gray-300 mt-0.5 break-words">${c.text}</p>
        </div>
      </div>
    `).join('');
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-red-400">Gagal memuat komentar.</p>`;
  }
}

async function submitComment(e) {
  e.preventDefault();
  if (!authToken) {
    alert('Silakan login dengan Google terlebih dahulu untuk menulis komentar.');
    return;
  }
  const input = document.getElementById('comment-input');
  const text = input.value.trim();
  if (!text) return;

  const res = await fetch(`${API_BASE}/api/artworks/${currentArtwork.id}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ text })
  });
  if (res.ok) {
    input.value = '';
    loadComments(currentArtwork.id);
  } else {
    const data = await res.json();
    alert('Gagal mengirim komentar: ' + (data.error || 'Terjadi kesalahan'));
  }
}