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
const keys = {};
let isDragging = false;
let prevMouse = { x: 0, y: 0 };
let yaw = 0;   // Rotasi kiri-kanan
let pitch = 0; // Rotasi atas-bawah
let pointerDownPos = { x: 0, y: 0 };

// Batas ruangan museum agar user tidak tembus tembok
const ROOM_WIDTH = 16;
const ROOM_LENGTH = 36;
const ROOM_HEIGHT = 6;

// --- 1. INISIALISASI ---
window.addEventListener('DOMContentLoaded', async () => {
  initThreeScene();
  await loadArtworks();
  await initGoogleOAuth();
  restoreSession();
  animate();
});

// --- 2. SETUP RUANGAN MUSEUM 3D ---
function initThreeScene() {
  const canvas = document.getElementById('gallery-canvas');
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0f1115);
  scene.fog = new THREE.Fog(0x0f1115, 12, 42);

  camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 1.7, ROOM_LENGTH / 2 - 3);
  camera.rotation.order = 'YXZ';

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  raycaster = new THREE.Raycaster();
  mouse = new THREE.Vector2();

  // Pencahayaan Museum
  const ambient = new THREE.AmbientLight(0xffffff, 0.55);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xfff5e4, 0x222228, 0.4);
  scene.add(hemi);

  // Lantai Museum
  const floorGeo = new THREE.PlaneGeometry(ROOM_WIDTH, ROOM_LENGTH);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x1d1a16, roughness: 0.7, metalness: 0.1 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Langit-langit Museum
  const ceilGeo = new THREE.PlaneGeometry(ROOM_WIDTH, ROOM_LENGTH);
  const ceilMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
  const ceil = new THREE.Mesh(ceilGeo, ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = ROOM_HEIGHT;
  scene.add(ceil);

  // Material Dinding Galeri
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 0.85 });

  // Dinding Kiri
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_LENGTH, ROOM_HEIGHT), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-ROOM_WIDTH / 2, ROOM_HEIGHT / 2, 0);
  scene.add(leftWall);

  // Dinding Kanan
  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_LENGTH, ROOM_HEIGHT), wallMat);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(ROOM_WIDTH / 2, ROOM_HEIGHT / 2, 0);
  scene.add(rightWall);

  // Dinding Depan
  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_WIDTH, ROOM_HEIGHT), wallMat);
  frontWall.position.set(0, ROOM_HEIGHT / 2, -ROOM_LENGTH / 2);
  scene.add(frontWall);

  // Dinding Belakang
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_WIDTH, ROOM_HEIGHT), wallMat);
  backWall.rotation.y = Math.PI;
  backWall.position.set(0, ROOM_HEIGHT / 2, ROOM_LENGTH / 2);
  scene.add(backWall);

  // Lampu di sepanjang lorong
  for (let z = -ROOM_LENGTH / 2 + 5; z < ROOM_LENGTH / 2; z += 7) {
    const bulb = new THREE.PointLight(0xffe8c2, 0.7, 16);
    bulb.position.set(0, ROOM_HEIGHT - 0.5, z);
    scene.add(bulb);
  }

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

// --- 3. PAJANG KARYA SENI DI DINDING 3D ---
function placeArtworksInRoom(artworks) {
  const textureLoader = new THREE.TextureLoader();
  textureLoader.setCrossOrigin('anonymous');

  const frameMat = new THREE.MeshStandardMaterial({ color: 0xb8860b, metalness: 0.6, roughness: 0.35 });
  const backingMat = new THREE.MeshStandardMaterial({ color: 0x111111 });

  const spacing = 6.2;
  const startZ = ROOM_LENGTH / 2 - 6;

  artworks.forEach((art, idx) => {
    const isLeft = idx % 2 === 0;
    const slot = Math.floor(idx / 2);
    const zPos = startZ - slot * spacing;
    const xPos = isLeft ? -ROOM_WIDTH / 2 + 0.08 : ROOM_WIDTH / 2 - 0.08;
    const rotY = isLeft ? Math.PI / 2 : -Math.PI / 2;

    const group = new THREE.Group();
    group.position.set(xPos, 2.2, zPos);
    group.rotation.y = rotY;

    const artWidth = 2.6;
    const artHeight = 2.0;

    // Bingkai Emas
    const frameGeo = new THREE.BoxGeometry(artWidth + 0.25, artHeight + 0.25, 0.12);
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    group.add(frameMesh);

    // Kanvas Lukisan
    const artGeo = new THREE.PlaneGeometry(artWidth, artHeight);
    const artMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.6 });
    const artMesh = new THREE.Mesh(artGeo, artMat);
    artMesh.position.z = 0.07;
    artMesh.userData = { artwork: art };
    group.add(artMesh);
    paintingMeshes.push(artMesh);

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

// --- 4. INTERAKSI KLIK & HOVER LUKISAN ---
function handlePaintingHover(e) {
  if (isAnyModalOpen()) {
    document.getElementById('hover-tooltip').classList.add('hidden');
    return;
  }
  mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);

  const hits = raycaster.intersectObjects(paintingMeshes);
  const tooltip = document.getElementById('hover-tooltip');
  if (hits.length > 0) {
    const art = hits[0].object.userData.artwork;
    tooltip.textContent = `Klik untuk lihat: ${art.title} (${art.artist})`;
    tooltip.classList.remove('hidden');
    document.body.style.cursor = 'pointer';
  } else {
    tooltip.classList.add('hidden');
    document.body.style.cursor = isDragging ? 'grabbing' : 'grab';
  }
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

// --- 5. GAME LOOP (GERAK WASD) ---
function animate() {
  requestAnimationFrame(animate);

  if (!isAnyModalOpen()) {
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;

    const speed = 0.12;
    const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

    if (keys['KeyW'] || keys['ArrowUp']) camera.position.addScaledVector(forward, speed);
    if (keys['KeyS'] || keys['ArrowDown']) camera.position.addScaledVector(forward, -speed);
    if (keys['KeyA'] || keys['ArrowLeft']) camera.position.addScaledVector(right, -speed);
    if (keys['KeyD'] || keys['ArrowRight']) camera.position.addScaledVector(right, speed);

    camera.position.x = Math.max(-ROOM_WIDTH / 2 + 1.2, Math.min(ROOM_WIDTH / 2 - 1.2, camera.position.x));
    camera.position.z = Math.max(-ROOM_LENGTH / 2 + 1.5, Math.min(ROOM_LENGTH / 2 - 1.5, camera.position.z));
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