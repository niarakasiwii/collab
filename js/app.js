/* ════════════════════════════════════════════════
   SIMPEL POS — app.js
   Storage: Supabase REST API
   Logika UI & render tidak berubah dari versi localStorage
   ════════════════════════════════════════════════ */
'use strict';

// ─── SUPABASE CONFIG ──────────────────────────
const SUPA_URL = 'https://odpbthujdxhaqsaenael.supabase.co';
const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9kcGJ0aHVqZHhoYXFzYWVuYWVsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMxNzIyNTQsImV4cCI6MjA4ODc0ODI1NH0.lcfM4XFKbprhqnyYNt2-Ha2-tC0Raww1a85MFYU7nvQ';
const SB_HDR  = {
  'Content-Type':  'application/json',
  'apikey':        SUPA_KEY,
  'Authorization': `Bearer ${SUPA_KEY}`,
};

// ─── SUPABASE REST HELPERS ────────────────────
async function sbSelect(table, qs = '') {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: SB_HDR });
  if (!r.ok) throw new Error(`GET ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function sbInsert(table, data) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...SB_HDR, 'Prefer': 'return=representation' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error(`INSERT ${table}: ${r.status} ${await r.text()}`);
  return r.json();   // returns array
}
async function sbUpdate(table, match, data) {
  const qs = Object.entries(match).map(([k,v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');
  const r  = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
    method: 'PATCH',
    headers: { ...SB_HDR, 'Prefer': 'return=representation' },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw new Error(`PATCH ${table}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function sbDelete(table, match) {
  const qs = Object.entries(match).map(([k,v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');
  const r  = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
    method: 'DELETE', headers: SB_HDR,
  });
  if (!r.ok) throw new Error(`DELETE ${table}: ${r.status} ${await r.text()}`);
}

// ─── DATA DEFAULT (seed jika tabel kosong) ────
const PRODUCT_DEFAULTS = [
  { id: 'menu-a', name: 'Dimsum Keju',     price: 18000, image_url: '', stock: 30, stock_default: 30, bundle: true,  bundle_discount: 2000 },
  { id: 'menu-b', name: 'Mocktail Galaxy', price: 22000, image_url: '', stock: 25, stock_default: 25, bundle: true,  bundle_discount: 2000 },
];

// ─── STATE ────────────────────────────────────
let products           = [];
let transactions       = [];
let coupons            = [];
let cart               = [];
let selectedStatus     = 'Not Redeemed';
let editingMenuId      = null;
let pendingDeleteId    = null;
let currentPhotoBase64 = '';


// ════════════════════════════════════════════════
// TRIGGER: KURANGI STOK — async, PATCH per produk
// (Identik dengan PostgreSQL AFTER INSERT trigger)
// ════════════════════════════════════════════════
async function decreaseStock(cartItems) {
  // FASE 1: Validasi lokal dulu (rollback style)
  for (const item of cartItems) {
    const p = products.find(x => x.id === item.product_id);
    if (!p) throw new Error(`Produk "${item.name}" tidak ditemukan.`);
    if (p.stock < item.qty)
      throw new Error(`Stok ${p.name} tidak cukup!\nTersisa: ${p.stock}, diminta: ${item.qty}`);
  }
  // FASE 2: Commit ke Supabase
  for (const item of cartItems) {
    const p = products.find(x => x.id === item.product_id);
    const newStock = p.stock - item.qty;
    await sbUpdate('products', { id: p.id }, { stock: newStock });
    p.stock = newStock;
  }
}


// ════════════════════════════════════════════════
// BUNDLE DISCOUNT — FLEKSIBEL (tidak berubah)
// ════════════════════════════════════════════════
function calcBundleDiscount() {
  const bundleItems = cart
    .filter(i => { const p = products.find(x => x.id === i.product_id); return p && p.bundle; })
    .map(i => {
      const p = products.find(x => x.id === i.product_id);
      return { ...i, bundleDiscount: p.bundle_discount || 0 };
    });
  if (bundleItems.length < 2) return 0;

  const pool = bundleItems.map(i => ({ ...i, remaining: i.qty }));
  let total  = 0;
  while (true) {
    const avail = pool.filter(i => i.remaining > 0);
    if (avail.length < 2) break;
    avail.sort((a,b) => b.remaining - a.remaining);
    avail[0].remaining--;
    avail[1].remaining--;
    total += Math.round((avail[0].bundleDiscount + avail[1].bundleDiscount) / 2);
  }
  return total;
}

function getBundleInfoText() {
  const bundleItems = cart.filter(i => { const p = products.find(x => x.id === i.product_id); return p && p.bundle; });
  if (bundleItems.length < 2) return '';
  const names = bundleItems.map(i => products.find(x => x.id === i.product_id).name).join(' + ');
  return `🎉 Bundle: ${names} = <b>${fmt(calcBundleDiscount())}</b> diskon`;
}


// ════════════════════════════════════════════════
// INIT — load semua data dari Supabase
// ════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  initLogo();
  initCashInput();
  initModal();
  initMenuForm();
  initCouponForm();
  initCouponSearch();

  showLoading(true);
  try {
    await loadAllData();
  } catch(e) {
    showToast('⚠️ Gagal konek Supabase: ' + e.message);
    console.error(e);
  }
  showLoading(false);

  renderMenu();
  renderCart();
  renderMenuMgmt();
  renderRecap();
  renderCoupons();
});

async function loadAllData() {
  // Load semua tabel paralel
  const [prods, txns, cpns] = await Promise.all([
    sbSelect('products', 'order=created_at.asc'),
    sbSelect('transactions', 'order=created_at.asc&select=*,transaction_items(*)'),
    sbSelect('coupons', 'order=created_at.asc'),
  ]);

  // Seed produk default jika kosong
  if (!prods.length) {
    for (const p of PRODUCT_DEFAULTS) await sbInsert('products', p);
    products = JSON.parse(JSON.stringify(PRODUCT_DEFAULTS));
  } else {
    products = prods;
  }

  // Map transaksi — gabungkan items dari join
  transactions = txns.map(t => ({
    ...t,
    grand:     t.grand_total,
    items:     (t.transaction_items || []).map(ti => ({
      product_id: ti.product_id,
      name:       ti.name,
      qty:        ti.quantity,
      price:      ti.unit_price,
      image_url:  ti.image_url || '',
    })),
    itemCount: (t.transaction_items || []).reduce((s,ti) => s + ti.quantity, 0),
    time:      t.created_at ? new Date(t.created_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'}) : '',
    date:      t.created_at ? new Date(t.created_at).toLocaleDateString('id-ID') : '',
    cash:      t.cash_received,
    change:    t.change_given,
  }));

  coupons = cpns;
}

function showLoading(show) {
  let el = document.getElementById('loadingOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'loadingOverlay';
    el.innerHTML = `<div class="loading-box"><div class="loading-spinner"></div><p>Memuat data...</p></div>`;
    document.body.appendChild(el);
  }
  el.style.display = show ? 'flex' : 'none';
}


// ════════════════════════════════════════════════
// TABS
// ════════════════════════════════════════════════
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    });
  });
}


// ════════════════════════════════════════════════
// LOGO
// ════════════════════════════════════════════════
function initLogo() {
  document.getElementById('logoUpload').addEventListener('change', handleLogoFile);
}
function triggerLogoUpload() { document.getElementById('logoUpload').click(); }
function handleLogoFile(e) {
  const file = e.target.files[0]; if (!file) return;
  const r = new FileReader();
  r.onload = ev => {
    const box = document.getElementById('logoBox');
    box.innerHTML = `<img src="${ev.target.result}" alt="logo">
      <input type="file" id="logoUpload" accept="image/*" style="display:none">`;
    document.getElementById('logoUpload').addEventListener('change', handleLogoFile);
  };
  r.readAsDataURL(file);
}


// ════════════════════════════════════════════════
// MENU KASIR — RENDER
// ════════════════════════════════════════════════
function renderMenu() {
  const grid = document.getElementById('menuGrid');
  const bundleActive = calcBundleDiscount() > 0;

  if (!products.length) {
    grid.innerHTML = `<div class="empty-menu-hint">
      <div style="font-size:40px;margin-bottom:12px">🍽️</div>
      <p>Belum ada menu.</p>
      <p style="font-size:12px;opacity:.6">Tambah menu di tab <b>Menu</b>.</p>
    </div>`;
    return;
  }

  grid.innerHTML = products.map(p => {
    const inCart   = cart.find(i => i.product_id === p.id);
    const soldOut  = p.stock === 0;
    const lowStock = !soldOut && p.stock <= 5;
    const stockLabel = soldOut
      ? '<span class="stock-tag out">Habis</span>'
      : lowStock
        ? `<span class="stock-tag low${p.stock <= 2 ? ' critical' : ''}">Sisa ${p.stock}</span>`
        : `<span class="stock-tag ok">Stok: ${p.stock}</span>`;
    const imgContent = p.image_url
      ? `<img src="${p.image_url}" alt="${p.name}">`
      : `<div class="no-photo-placeholder"><span>📷</span><span>${p.name[0]}</span></div>`;
    const bundleTag = p.bundle ? '<span class="bundle-product-tag">🎉 Bundle</span>' : '';

    return `
      <div class="menu-item ${bundleActive && p.bundle && !soldOut ? 'bundle-highlight' : ''} ${soldOut ? 'sold-out' : ''}"
           onclick="${soldOut ? '' : `addToCart('${p.id}')`}" role="button"
           ${soldOut ? 'aria-disabled="true"' : ''}>
        ${bundleActive && p.bundle && !soldOut ? '<div class="bundle-badge">🎉 DISKON</div>'
          : inCart ? `<div class="bundle-badge" style="background:var(--purple)">${inCart.qty}×</div>` : ''}
        ${soldOut ? '<div class="sold-out-overlay">Habis</div>' : ''}
        <div class="menu-img">${imgContent}</div>
        <div class="menu-info">
          <div class="menu-name">${p.name}</div>
          ${bundleTag}
          <div class="menu-price">${fmt(p.price)}</div>
          <div class="menu-stock-wrap">${stockLabel}</div>
        </div>
      </div>`;
  }).join('');
}


// ════════════════════════════════════════════════
// CART
// ════════════════════════════════════════════════
function addToCart(productId) {
  const product = products.find(p => p.id === productId); if (!product) return;
  const existing = cart.find(i => i.product_id === productId);
  if ((existing ? existing.qty : 0) >= product.stock) {
    showToast(`⚠️ Stok ${product.name} hanya ${product.stock}!`); return;
  }
  if (existing) existing.qty++;
  else cart.push({ product_id: productId, name: product.name, qty: 1, price: product.price, image_url: product.image_url || '' });
  renderCart();
  animateCount();
}

function changeQty(productId, delta) {
  const idx = cart.findIndex(i => i.product_id === productId); if (idx < 0) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  renderCart();
}

function renderCart() {
  const container = document.getElementById('cartItems');
  container.innerHTML = cart.length === 0
    ? `<div class="empty-cart"><div class="empty-icon">🛒</div>
       <p>Keranjang masih kosong</p><p class="empty-hint">Klik menu untuk menambahkan</p></div>`
    : cart.map(item => `
        <div class="cart-item">
          <div class="cart-item-thumb">${item.image_url
            ? `<img src="${item.image_url}" alt="${item.name}">`
            : `<span>${item.name[0]}</span>`}</div>
          <div class="cart-item-name">${item.name}</div>
          <div class="cart-item-qty">
            <button class="qty-btn" onclick="changeQty('${item.product_id}',-1)">−</button>
            <span class="qty-num">${item.qty}</span>
            <button class="qty-btn" onclick="changeQty('${item.product_id}',1)">+</button>
          </div>
          <div class="cart-item-price">${fmt(item.price * item.qty)}</div>
        </div>`).join('');

  const subtotal = cart.reduce((s,i) => s + i.price * i.qty, 0);
  const discount = calcBundleDiscount();
  const grand    = subtotal - discount;

  document.getElementById('subtotalVal').textContent   = fmt(subtotal);
  document.getElementById('discountVal').textContent   = `- ${fmt(discount)}`;
  document.getElementById('grandTotalVal').textContent = fmt(grand);
  document.getElementById('cartCount').textContent     = cart.reduce((s,i) => s + i.qty, 0);

  const info     = document.getElementById('bundleInfo');
  const infoText = getBundleInfoText();
  if (infoText) { info.innerHTML = infoText; info.classList.add('show'); }
  else          { info.classList.remove('show'); }

  document.getElementById('checkoutBtn').disabled = cart.length === 0;
  updateChangeDisplay();
  renderMenu();
}

function animateCount() {
  const el = document.getElementById('cartCount');
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}


// ════════════════════════════════════════════════
// PEMBAYARAN
// ════════════════════════════════════════════════
function initCashInput() {
  document.getElementById('cashInput').addEventListener('input', updateChangeDisplay);
  document.getElementById('checkoutBtn').addEventListener('click', checkout);
}

function updateChangeDisplay() {
  const cash   = parseInt(document.getElementById('cashInput').value) || 0;
  const grand  = cart.reduce((s,i) => s + i.price * i.qty, 0) - calcBundleDiscount();
  const change = cash - grand;
  const box    = document.getElementById('changeDisplay');
  const label  = box.querySelector('.change-label');
  const value  = document.getElementById('changeValue');

  if (!cash || !grand) {
    box.classList.remove('negative'); label.textContent = 'Kembalian'; value.textContent = 'Rp 0';
  } else if (change < 0) {
    box.classList.add('negative'); label.textContent = 'Kurang'; value.textContent = fmt(Math.abs(change));
  } else {
    box.classList.remove('negative'); label.textContent = 'Kembalian'; value.textContent = fmt(change);
  }
}

async function checkout() {
  const subtotal = cart.reduce((s,i) => s + i.price * i.qty, 0);
  const discount = calcBundleDiscount();
  const grand    = subtotal - discount;
  const cash     = parseInt(document.getElementById('cashInput').value) || 0;
  if (cash < grand) { showToast('⚠️ Uang tidak cukup!'); return; }

  const btn = document.getElementById('checkoutBtn');
  btn.disabled = true; btn.textContent = 'Menyimpan...';

  try {
    // TRIGGER: kurangi stok
    await decreaseStock(cart);

    // Insert transaksi header
    const [txn] = await sbInsert('transactions', {
      subtotal,
      discount,
      grand_total:   grand,
      cash_received: cash,
      change_given:  cash - grand,
    });

    // Insert semua transaction_items
    await sbInsert('transaction_items', cart.map(i => ({
      transaction_id: txn.id,
      product_id:     i.product_id,
      name:           i.name,
      quantity:       i.qty,
      unit_price:     i.price,
      subtotal:       i.price * i.qty,
      image_url:      i.image_url || '',
    })));

    // Update state lokal
    const now = new Date();
    const localTxn = {
      ...txn,
      grand,
      time:      now.toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit' }),
      date:      now.toLocaleDateString('id-ID'),
      items:     cart.map(i => ({ ...i })),
      itemCount: cart.reduce((s,i) => s + i.qty, 0),
      subtotal, discount, cash,
      change: cash - grand,
    };
    transactions.push(localTxn);

    showStruk(localTxn);
    cart = [];
    document.getElementById('cashInput').value = '';
    renderCart();
    renderRecap();

  } catch(err) {
    showToast('⚠️ ' + err.message);
    console.error(err);
  } finally {
    btn.disabled = false; btn.textContent = 'Bayar Sekarang';
  }
}


// ════════════════════════════════════════════════
// STRUK MODAL
// ════════════════════════════════════════════════
function initModal() {
  document.getElementById('modalClose').addEventListener('click', hideModal);
  document.getElementById('modalOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) hideModal();
  });
}

function showStruk(txn) {
  document.getElementById('strukBody').innerHTML = `
    <div class="struk-row" style="color:var(--muted);font-size:11px">
      <span>📅 ${txn.date}</span><span>🕐 ${txn.time}</span></div>
    <hr class="struk-divider">
    ${txn.items.map(i => `<div class="struk-row"><span>${i.name} ×${i.qty}</span><span>${fmt(i.price * i.qty)}</span></div>`).join('')}
    <hr class="struk-divider">
    <div class="struk-row"><span>Subtotal</span><span>${fmt(txn.subtotal)}</span></div>
    ${txn.discount > 0 ? `<div class="struk-row discount"><span>🎉 Diskon Bundle</span><span>- ${fmt(txn.discount)}</span></div>` : ''}
    <div class="struk-row grand"><span>Grand Total</span><span>${fmt(txn.grand)}</span></div>
    <hr class="struk-divider">
    <div class="struk-row bold"><span>Uang Tunai</span><span>${fmt(txn.cash)}</span></div>
    <div class="struk-row bold" style="color:var(--green)"><span>Kembalian</span><span>${fmt(txn.change)}</span></div>`;
  document.getElementById('modalOverlay').classList.add('show');
}

function hideModal() {
  document.getElementById('modalOverlay').classList.remove('show');
  showToast('✅ Transaksi berhasil disimpan!');
}


// ════════════════════════════════════════════════
// REKAP
// ════════════════════════════════════════════════
function renderRecap() {
  document.getElementById('recapRevenue').textContent = fmt(transactions.reduce((s,t) => s + t.grand, 0));
  document.getElementById('recapItems').textContent   = transactions.reduce((s,t) => s + t.itemCount, 0);
  document.getElementById('recapTxns').textContent    = transactions.length;

  const tbody = document.getElementById('txnBody');
  if (!transactions.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-table">Belum ada transaksi.</td></tr>'; return;
  }
  tbody.innerHTML = [...transactions].reverse().map((t, idx) => {
    const pills = t.items.map(i =>
      `<span class="item-pill">${i.name} <b>×${i.qty}</b></span>`).join('');
    return `
      <tr>
        <td class="td-no">${transactions.length - idx}</td>
        <td class="td-time">${t.time}</td>
        <td class="td-items">${pills}</td>
        <td class="td-money">${fmt(t.subtotal)}</td>
        <td class="td-discount">${t.discount > 0
          ? `<span class="disc-badge">−${fmt(t.discount)}</span>`
          : '<span class="no-disc">—</span>'}</td>
        <td class="td-grand">${fmt(t.grand)}</td>
      </tr>`;
  }).join('');
}

async function clearRecap() {
  if (!confirm('Hapus semua riwayat transaksi?')) return;
  try {
    for (const t of transactions) {
      await sbDelete('transaction_items', { transaction_id: t.id });
      await sbDelete('transactions', { id: t.id });
    }
    transactions = [];
    renderRecap();
    showToast('🗑️ Riwayat dihapus');
  } catch(e) { showToast('⚠️ Gagal hapus: ' + e.message); }
}

async function resetStock() {
  if (!confirm('Reset semua stok ke jumlah default?')) return;
  try {
    for (const p of products) {
      const def = p.stock_default ?? 0;
      await sbUpdate('products', { id: p.id }, { stock: def });
      p.stock = def;
    }
    renderMenu();
    showToast('🔄 Stok berhasil direset');
  } catch(e) { showToast('⚠️ Gagal reset: ' + e.message); }
}


// ════════════════════════════════════════════════
// MENU CRUD
// ════════════════════════════════════════════════
function initMenuForm() {
  document.getElementById('fPhoto').addEventListener('change', function(e) {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      currentPhotoBase64 = ev.target.result;
      document.getElementById('photoPreview').innerHTML = `
        <img src="${ev.target.result}" alt="preview">
        <button class="photo-remove-btn" onclick="removePhoto(event)" type="button">✕</button>`;
    };
    reader.readAsDataURL(file);
  });
  document.getElementById('fBundle').addEventListener('change', function() {
    document.getElementById('fDiscountGroup').style.display = this.checked ? '' : 'none';
    document.getElementById('bundleToggleLabel').textContent = this.checked ? 'Ikut bundle discount' : 'Tidak ikut bundle';
  });
  resetMenuForm();
}

function removePhoto(e) {
  e.stopPropagation();
  currentPhotoBase64 = '';
  document.getElementById('fPhoto').value = '';
  document.getElementById('photoPreview').innerHTML = `
    <div class="photo-placeholder">
      <span class="photo-icon">📷</span>
      <span class="photo-hint">Klik untuk upload foto</span>
      <span class="photo-sub">JPG, PNG, WEBP</span>
    </div>`;
}

function openAddMenuForm() {
  editingMenuId = null;
  resetMenuForm();
  document.getElementById('menuFormTitle').textContent = '➕ Tambah Menu Baru';
  document.getElementById('menuFormSave').textContent  = '💾 Simpan Menu';
  document.getElementById('menuFormCard').classList.remove('hidden');
  document.getElementById('fName').focus();
}

function openEditMenuForm(id) {
  const p = products.find(x => x.id === id); if (!p) return;
  editingMenuId = id;
  document.getElementById('menuFormTitle').textContent = `✏️ Edit: ${p.name}`;
  document.getElementById('menuFormSave').textContent  = '💾 Simpan Perubahan';
  document.getElementById('fName').value     = p.name;
  document.getElementById('fPrice').value    = p.price;
  document.getElementById('fStock').value    = p.stock;
  document.getElementById('fBundle').checked = !!p.bundle;
  document.getElementById('fDiscount').value = p.bundle_discount || 2000;
  document.getElementById('fDiscountGroup').style.display      = p.bundle ? '' : 'none';
  document.getElementById('bundleToggleLabel').textContent     = p.bundle ? 'Ikut bundle discount' : 'Tidak ikut bundle';

  currentPhotoBase64 = p.image_url || '';
  const preview = document.getElementById('photoPreview');
  preview.innerHTML = p.image_url
    ? `<img src="${p.image_url}" alt="preview"><button class="photo-remove-btn" onclick="removePhoto(event)" type="button">✕</button>`
    : `<div class="photo-placeholder"><span class="photo-icon">📷</span><span class="photo-hint">Klik untuk upload foto</span><span class="photo-sub">JPG, PNG, WEBP</span></div>`;

  document.getElementById('menuFormCard').classList.remove('hidden');
  document.getElementById('fName').focus();
}

function cancelMenuForm() {
  editingMenuId = null; resetMenuForm();
  document.getElementById('menuFormCard').classList.add('hidden');
}

function resetMenuForm() {
  ['fName','fPrice','fStock'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('fBundle').checked   = false;
  document.getElementById('fDiscount').value   = '2000';
  document.getElementById('fDiscountGroup').style.display      = 'none';
  document.getElementById('bundleToggleLabel').textContent     = 'Tidak ikut bundle';
  currentPhotoBase64 = '';
  document.getElementById('fPhoto').value = '';
  const pr = document.getElementById('photoPreview');
  if (pr) pr.innerHTML = `<div class="photo-placeholder"><span class="photo-icon">📷</span><span class="photo-hint">Klik untuk upload foto</span><span class="photo-sub">JPG, PNG, WEBP</span></div>`;
}

async function saveMenu() {
  const name           = document.getElementById('fName').value.trim();
  const price          = parseInt(document.getElementById('fPrice').value)    || 0;
  const stock          = parseInt(document.getElementById('fStock').value)    || 0;
  const isBundle       = document.getElementById('fBundle').checked;
  const bundleDiscount = parseInt(document.getElementById('fDiscount').value) || 0;

  if (!name)      { showToast('⚠️ Nama menu wajib diisi!');       document.getElementById('fName').focus();  return; }
  if (price <= 0) { showToast('⚠️ Harga harus lebih dari 0!');    document.getElementById('fPrice').focus(); return; }
  if (stock < 0)  { showToast('⚠️ Stok tidak boleh negatif!');    return; }

  const btn = document.getElementById('menuFormSave');
  btn.disabled = true; btn.textContent = 'Menyimpan...';

  try {
    if (editingMenuId) {
      const upd = { name, price, stock, stock_default: stock,
        image_url: currentPhotoBase64, bundle: isBundle,
        bundle_discount: isBundle ? bundleDiscount : 0 };
      await sbUpdate('products', { id: editingMenuId }, upd);
      Object.assign(products.find(x => x.id === editingMenuId), upd);
      showToast(`✅ Menu "${name}" diperbarui!`);
    } else {
      const newP = { id: 'menu-' + Date.now(), name, price, stock,
        stock_default: stock, image_url: currentPhotoBase64,
        bundle: isBundle, bundle_discount: isBundle ? bundleDiscount : 0 };
      await sbInsert('products', newP);
      products.push(newP);
      showToast(`✅ Menu "${name}" ditambahkan!`);
    }
    editingMenuId = null;
    resetMenuForm();
    document.getElementById('menuFormCard').classList.add('hidden');
    renderMenuMgmt(); renderMenu();
  } catch(e) {
    showToast('⚠️ Gagal simpan: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = editingMenuId ? '💾 Simpan Perubahan' : '💾 Simpan Menu';
  }
}

function confirmDeleteMenu(id) {
  const p = products.find(x => x.id === id); if (!p) return;
  pendingDeleteId = id;
  document.getElementById('deleteModalDesc').textContent = `"${p.name}" akan dihapus permanen.`;
  document.getElementById('deleteModalOverlay').classList.add('show');
  document.getElementById('deleteConfirmBtn').onclick = executeDeleteMenu;
}
function closeDeleteModal() {
  pendingDeleteId = null;
  document.getElementById('deleteModalOverlay').classList.remove('show');
}
async function executeDeleteMenu() {
  if (!pendingDeleteId) return;
  const p = products.find(x => x.id === pendingDeleteId);
  try {
    await sbDelete('products', { id: pendingDeleteId });
    products = products.filter(x => x.id !== pendingDeleteId);
    cart     = cart.filter(i => i.product_id !== pendingDeleteId);
    renderMenuMgmt(); renderMenu(); renderCart();
    closeDeleteModal();
    showToast(`🗑️ Menu "${p?.name}" dihapus`);
  } catch(e) { showToast('⚠️ Gagal hapus: ' + e.message); }
}

function renderMenuMgmt() {
  document.getElementById('menuCount').textContent = `${products.length} menu`;
  const list = document.getElementById('menuCardsList');

  if (!products.length) {
    list.innerHTML = `<div class="empty-menu-list">
      <div style="font-size:36px;margin-bottom:8px">🍽️</div>
      <p>Belum ada menu. Klik <b>+ Tambah Menu</b> untuk mulai.</p>
    </div>`;
    return;
  }

  list.innerHTML = products.map(p => {
    const sc = p.stock === 0 ? 'stock-out' : p.stock <= 5 ? 'stock-low' : 'stock-ok';
    const sl = p.stock === 0 ? 'Habis' : `Stok: ${p.stock}`;
    const bi = p.bundle
      ? `<span class="mgmt-bundle-tag">🎉 Bundle · −${fmt(p.bundle_discount || 0)}/pasang</span>`
      : '<span class="mgmt-no-bundle">Tanpa bundle</span>';
    return `
      <div class="mgmt-card">
        <div class="mgmt-thumb">${p.image_url
          ? `<img src="${p.image_url}" alt="${p.name}">`
          : `<div class="mgmt-no-photo">${p.name[0]}</div>`}</div>
        <div class="mgmt-info">
          <div class="mgmt-name">${p.name}</div>
          <div class="mgmt-price">${fmt(p.price)}</div>
          <div class="mgmt-meta"><span class="mgmt-stock ${sc}">${sl}</span>${bi}</div>
        </div>
        <div class="mgmt-actions">
          <button class="mgmt-edit-btn" onclick="openEditMenuForm('${p.id}')">✏️ Edit</button>
          <button class="mgmt-delete-btn" onclick="confirmDeleteMenu('${p.id}')">🗑️</button>
        </div>
      </div>`;
  }).join('');
}


// ════════════════════════════════════════════════
// KUPON
// ════════════════════════════════════════════════
function initCouponForm() {
  document.querySelectorAll('.status-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.status-opt').forEach(b => b.classList.remove('active','not-redeemed','redeemed'));
      selectedStatus = btn.dataset.val;
      btn.classList.add('active', selectedStatus === 'Not Redeemed' ? 'not-redeemed' : 'redeemed');
    });
  });
  document.querySelector('.status-opt[data-val="Not Redeemed"]').classList.add('active','not-redeemed');
  document.getElementById('saveCouponBtn').addEventListener('click', saveCoupon);
  document.getElementById('inputCouponNo').addEventListener('keydown', e => { if (e.key==='Enter') saveCoupon(); });
}
function initCouponSearch() {
  document.getElementById('couponSearch').addEventListener('input', e =>
    renderCoupons(e.target.value.trim().toUpperCase()));
}

async function saveCoupon() {
  const input = document.getElementById('inputCouponNo');
  const no    = input.value.trim().toUpperCase();
  if (!no)                                   { showToast('⚠️ Nomor kupon wajib diisi!'); input.focus(); return; }
  if (coupons.find(c => c.coupon_no === no)) { showToast('⚠️ Nomor sudah ada!');         input.focus(); return; }
  try {
    const [newC] = await sbInsert('coupons', { coupon_no: no, status: selectedStatus });
    coupons.push(newC);
    input.value = '';
    renderCoupons();
    showToast(`✅ Kupon ${no} disimpan!`);
  } catch(e) { showToast('⚠️ Gagal simpan: ' + e.message); }
}

function renderCoupons(filter = '') {
  const list  = filter ? coupons.filter(c => c.coupon_no.includes(filter)) : coupons;
  const tbody = document.getElementById('couponBody');
  document.getElementById('couponCount').textContent = `${coupons.length} kupon`;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-table">${filter ? `Tidak ada kupon "${filter}".` : 'Belum ada kupon.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map((c, i) => `
    <tr>
      <td class="td-no">${i+1}</td>
      <td class="td-coupon-no">${c.coupon_no}</td>
      <td><span class="badge ${c.status==='Redeemed'?'badge-redeemed':'badge-active'}">${c.status==='Redeemed'?'✗':'✓'} ${c.status}</span></td>
      <td class="td-time">${c.created_at ? new Date(c.created_at).toLocaleDateString('id-ID') : '-'}</td>
      <td><div class="action-group">
        <button class="toggle-btn" onclick="toggleCoupon('${c.id}')">${c.status==='Redeemed'?'↩ Batalkan':'✓ Redeem'}</button>
        <button class="delete-btn" onclick="deleteCoupon('${c.id}')">✕</button>
      </div></td>
    </tr>`).join('');
}

async function toggleCoupon(id) {
  const c = coupons.find(x => x.id === id); if (!c) return;
  const ns = c.status === 'Redeemed' ? 'Not Redeemed' : 'Redeemed';
  try {
    await sbUpdate('coupons', { id }, { status: ns });
    c.status = ns;
    renderCoupons(document.getElementById('couponSearch').value.trim().toUpperCase());
    showToast(`🎟️ ${c.coupon_no} → ${c.status}`);
  } catch(e) { showToast('⚠️ ' + e.message); }
}

async function deleteCoupon(id) {
  const c = coupons.find(x => x.id === id); if (!c) return;
  if (!confirm(`Hapus kupon ${c.coupon_no}?`)) return;
  try {
    await sbDelete('coupons', { id });
    coupons = coupons.filter(x => x.id !== id);
    renderCoupons(document.getElementById('couponSearch').value.trim().toUpperCase());
    showToast(`🗑️ ${c.coupon_no} dihapus`);
  } catch(e) { showToast('⚠️ ' + e.message); }
}


// ════════════════════════════════════════════════
// UTILS
// ════════════════════════════════════════════════
function fmt(n) { return 'Rp ' + Math.round(n).toLocaleString('id-ID'); }

let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}
