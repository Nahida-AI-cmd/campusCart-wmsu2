(function () {
  const { escapeHtml, getCategoryMeta, createStudentMap } = window.CampusMap;

  let zones = [];
  let approvedVendors = [];
  let activeCategory = 'all';
  let searchQuery = '';
  let selectedVendorId = null;
  let studentMap = null;
  let currentView = 'student';
  let currentUserRole = null;

  function showToast(message) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  }

  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach((v) => {
      const match = v.id === `view-${viewName}`;
      v.classList.toggle('hidden', !match);
      v.classList.toggle('active', match);
    });

    if (viewName === 'vendor') {
      window.VendorPortal.refreshVendorSession();
    } else if (viewName === 'admin') {
      window.AdminPortal.refreshAdminDashboard();
    } else if (viewName === 'student') {
      loadStudentVendors();
    }
  }

  function renderVendorDetail(vendor) {
    selectedVendorId = vendor.id;
    studentMap.selectVendor(vendor.id);

    document.getElementById('drawer-empty').classList.add('hidden');
    document.getElementById('drawer-detail').classList.remove('hidden');

    const meta = getCategoryMeta(vendor.category);
    const availableCount = vendor.products.filter((p) => p.available).length;

    const productsHtml =
      vendor.products.length === 0
        ? `<p class="muted-text">This vendor hasn't listed any products yet.</p>`
        : vendor.products
            .map((p) => {
              const pMeta = getCategoryMeta(p.category);
              return `
                <div class="product-item ${p.available ? '' : 'sold-out'}">
                  <div>
                    <div class="prod-name">${pMeta.icon} ${escapeHtml(p.name)}</div>
                    ${p.description ? `<div class="prod-desc">${escapeHtml(p.description)}</div>` : ''}
                  </div>
                  <div class="prod-price-col">
                    <div class="prod-price">₱${Number(p.price).toFixed(2)}</div>
                    <span class="stock-pill ${p.available ? 'in' : 'out'}">
                      ${p.available ? 'Available' : 'Sold Out'}
                    </span>
                  </div>
                </div>
              `;
            })
            .join('');

    document.getElementById('drawer-detail-content').innerHTML = `
      <div class="vendor-hero">
        <h2>${meta.icon} ${escapeHtml(vendor.stall_name)}</h2>
        <div class="vendor-hero-owner">Vendor: ${escapeHtml(vendor.owner_name)}</div>
        <div class="vendor-info-grid">
          <div>📍 <strong>Area:</strong> ${escapeHtml(vendor.campus_area)}</div>
          ${vendor.location_note ? `<div>🧭 <strong>Spot:</strong> ${escapeHtml(vendor.location_note)}</div>` : ''}
          <div>🕒 <strong>Hours:</strong> ${escapeHtml(vendor.hours || 'Campus hours')}</div>
          ${vendor.contact ? `<div>💬 <strong>Contact:</strong> ${escapeHtml(vendor.contact)}</div>` : ''}
        </div>
      </div>

      <h3 class="products-heading">
        <span>Products for Sale</span>
        <span class="muted-text">${availableCount} available</span>
      </h3>
      <div class="product-cards">${productsHtml}</div>
    `;
  }

  function showVendorList() {
    selectedVendorId = null;
    studentMap.selectVendor(null);
    document.getElementById('drawer-detail').classList.add('hidden');
    document.getElementById('drawer-empty').classList.remove('hidden');
  }

  function renderQuickList() {
    const listEl = document.getElementById('student-vendor-list');
    document.getElementById('map-vendor-count').textContent = `${approvedVendors.length} approved vendor${approvedVendors.length === 1 ? '' : 's'}`;

    if (approvedVendors.length === 0) {
      listEl.innerHTML = `<p class="muted-text">No approved vendors match your filter right now.</p>`;
      return;
    }

    listEl.innerHTML = approvedVendors
      .map((v) => {
        const meta = getCategoryMeta(v.category);
        const topProducts = v.products
          .slice(0, 3)
          .map((p) => `<span class="mini-tag">${escapeHtml(p.name)} • ₱${Number(p.price).toFixed(0)}</span>`)
          .join('');
        return `
          <div class="vendor-list-card" data-select-vendor="${v.id}">
            <div class="vlc-icon">${meta.icon}</div>
            <div class="vlc-body">
              <div class="vlc-title">${escapeHtml(v.stall_name)}</div>
              <div class="vlc-meta">By ${escapeHtml(v.owner_name)} • 📍 ${escapeHtml(v.campus_area)}</div>
              <div class="vlc-preview">
                ${topProducts || '<span class="muted-text">No items yet</span>'}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadStudentVendors(highlightIds = []) {
    const params = new URLSearchParams();
    if (activeCategory && activeCategory !== 'all') params.set('category', activeCategory);
    if (searchQuery.trim()) params.set('q', searchQuery.trim());

    const res = await fetch(`/api/vendors?${params.toString()}`);
    if (!res.ok) return;
    const data = await res.json();
    approvedVendors = data.vendors || [];

    studentMap.setData(approvedVendors, zones, highlightIds);
    renderQuickList();

    if (selectedVendorId !== null) {
      const updated = approvedVendors.find((v) => v.id === selectedVendorId);
      if (updated) {
        renderVendorDetail(updated);
      } else {
        showVendorList();
      }
    }
  }

  function connectLiveSync() {
    const statusEl = document.getElementById('sync-status');
    const labelEl = document.getElementById('sync-label');
    let hasConnectedOnce = false;
    const es = new EventSource('/api/events');

    es.addEventListener('connected', () => {
      statusEl.classList.remove('offline');
      labelEl.textContent = 'Live Sync';
      if (hasConnectedOnce) {
        loadStudentVendors();
      }
      hasConnectedOnce = true;
    });

    es.onerror = () => {
      statusEl.classList.add('offline');
      labelEl.textContent = 'Reconnecting…';
    };

    es.addEventListener('vendor_approved', async (evt) => {
      const payload = JSON.parse(evt.data);
      showToast(`🎉 New approved vendor on map: ${payload.stallName}`);
      await loadStudentVendors([payload.vendorId]);
      if (currentView === 'vendor') window.VendorPortal.refreshVendorSession();
      if (currentView === 'admin') window.AdminPortal.refreshAdminDashboard();
    });

    es.addEventListener('vendor_removed', async (evt) => {
      const payload = JSON.parse(evt.data);
      showToast(`Vendor removed from map: ${payload.stallName}`);
      await loadStudentVendors();
      if (currentView === 'vendor') window.VendorPortal.refreshVendorSession();
      if (currentView === 'admin') window.AdminPortal.refreshAdminDashboard();
    });

    es.addEventListener('vendor_updated', async (evt) => {
      const payload = JSON.parse(evt.data);
      await loadStudentVendors([payload.vendorId]);
    });

    es.addEventListener('product_added', async (evt) => {
      const payload = JSON.parse(evt.data);
      showToast(`🛒 ${payload.stallName} added: ${payload.productName}`);
      await loadStudentVendors([payload.vendorId]);
      if (currentView === 'admin') window.AdminPortal.refreshAdminDashboard();
    });

    es.addEventListener('product_updated', async (evt) => {
      const payload = JSON.parse(evt.data);
      await loadStudentVendors();
      if (selectedVendorId === payload.vendorId) {
        showToast(`Updated item at ${payload.stallName}`);
      }
    });

    es.addEventListener('product_deleted', async () => {
      await loadStudentVendors();
    });

    es.addEventListener('vendor_request_submitted', async (evt) => {
      const payload = JSON.parse(evt.data);
      if (currentUserRole === 'admin' || currentView === 'admin') {
        showToast(`📩 New vendor request: ${payload.stallName}`);
        window.AdminPortal.refreshAdminDashboard();
      }
    });
  }

  async function openPhoneModal() {
    const modal = document.getElementById('phone-modal');
    const listEl = document.getElementById('lan-urls-list');
    modal.classList.remove('hidden');
    listEl.innerHTML = `<p class="muted-text">Detecting Wi-Fi address…</p>`;

    try {
      const res = await fetch('/api/network-info');
      const data = await res.json();
      if (!data.lan || data.lan.length === 0) {
        listEl.innerHTML = `<div class="lan-url-row"><code>${escapeHtml(window.location.origin)}</code></div>`;
        return;
      }
      listEl.innerHTML = data.lan
        .map(
          (item) => `
            <div class="lan-url-row">
              <div>
                <div class="muted-text">${escapeHtml(item.name)}</div>
                <code>${escapeHtml(item.url)}</code>
              </div>
              <button class="btn btn-primary btn-sm" data-copy-url="${escapeHtml(item.url)}">Copy</button>
            </div>
          `
        )
        .join('');
    } catch {
      listEl.innerHTML = `<div class="lan-url-row"><code>${escapeHtml(window.location.origin)}</code></div>`;
    }
  }

  async function bootstrap() {
    const zonesRes = await fetch('/api/zones');
    if (zonesRes.ok) {
      const zData = await zonesRes.json();
      zones = zData.zones || [];
    }

    const meRes = await fetch('/api/auth/me');
    if (meRes.ok) {
      const meData = await meRes.json();
      currentUserRole = meData.user ? meData.user.role : null;
    }

    studentMap = createStudentMap({
      blueprintEl: document.getElementById('blueprint-map'),
      leafletEl: document.getElementById('leaflet-map'),
      onSelectVendor: (vendor) => renderVendorDetail(vendor)
    });

    window.VendorPortal.init({
      zones,
      onToast: showToast,
      onDataChanged: () => loadStudentVendors()
    });

    window.AdminPortal.init({
      onToast: showToast,
      onDataChanged: () => loadStudentVendors()
    });

    // Navigation tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Map mode toggle
    document.getElementById('btn-mode-blueprint').addEventListener('click', () => {
      studentMap.setMode('blueprint');
      document.getElementById('btn-mode-blueprint').classList.add('active');
      document.getElementById('btn-mode-street').classList.remove('active');
    });
    document.getElementById('btn-mode-street').addEventListener('click', () => {
      const ok = studentMap.setMode('street');
      if (!ok) {
        showToast('Street map tiles unavailable offline; using Campus Map.');
        return;
      }
      document.getElementById('btn-mode-street').classList.add('active');
      document.getElementById('btn-mode-blueprint').classList.remove('active');
    });

    // Search & Category filters
    let searchTimer = null;
    document.getElementById('student-search').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadStudentVendors(), 150);
    });

    document.getElementById('category-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-pill');
      if (!btn) return;
      document.querySelectorAll('.cat-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.cat;
      loadStudentVendors();
    });

    // Quick list click
    document.getElementById('student-vendor-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-select-vendor]');
      if (!card) return;
      const id = Number(card.dataset.selectVendor);
      const found = approvedVendors.find((v) => v.id === id);
      if (found) renderVendorDetail(found);
    });

    document.getElementById('btn-back-to-list').addEventListener('click', showVendorList);

    // Phone modal
    document.getElementById('btn-phone-sync').addEventListener('click', openPhoneModal);
    document.getElementById('btn-close-phone-modal').addEventListener('click', () => {
      document.getElementById('phone-modal').classList.add('hidden');
    });
    document.getElementById('phone-modal').addEventListener('click', (e) => {
      if (e.target.id === 'phone-modal') {
        document.getElementById('phone-modal').classList.add('hidden');
      }
    });
    document.getElementById('lan-urls-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-copy-url]');
      if (!btn) return;
      try {
        await navigator.clipboard.writeText(btn.dataset.copyUrl);
        showToast(`Copied ${btn.dataset.copyUrl}`);
      } catch {
        showToast(btn.dataset.copyUrl);
      }
    });

    await loadStudentVendors();
    connectLiveSync();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
