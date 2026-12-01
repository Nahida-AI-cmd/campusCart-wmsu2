window.VendorPortal = (function () {
  const { escapeHtml, getCategoryMeta, createPinPicker } = window.CampusMap;

  let zones = [];
  let currentVendor = null;
  let regPinPicker = null;
  let dashPinPicker = null;
  let onToast = () => {};
  let onDataChanged = () => {};

  function showErr(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function populateZoneSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = zones
      .map((z) => `<option value="${escapeHtml(z.name)}">${escapeHtml(z.name)}</option>`)
      .join('');
  }

  function updateCoordsReadout(coords) {
    const el = document.getElementById('reg-coords-readout');
    if (el) {
      el.textContent = `Pinned on WMSU Map (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
    }
  }

  function renderDashboard(vendor) {
    currentVendor = vendor;
    document.getElementById('vendor-auth-section').classList.add('hidden');
    document.getElementById('vendor-dashboard-section').classList.remove('hidden');

    document.getElementById('vd-stall-title').textContent = vendor.stall_name;
    document.getElementById('vd-owner-sub').textContent =
      `Owner: ${vendor.owner_name} (${vendor.email})${vendor.school_id ? ' • ID: ' + vendor.school_id : ''}`;

    const banner = document.getElementById('vd-status-banner');
    banner.className = `status-banner ${vendor.status}`;
    if (vendor.status === 'pending') {
      banner.innerHTML = `
        <div>
          <strong>⏳ Pending WMSU School Admin Approval</strong><br/>
          <span>You can add your products now! Once the School Admin approves your request, your icon and products will appear live on every student's map.</span>
        </div>
      `;
    } else if (vendor.status === 'approved') {
      banner.innerHTML = `
        <div>
          <strong>✅ Approved by WMSU School Admin — Live on Student Map</strong><br/>
          <span>Any product or location change you save here appears immediately on students' phones and laptops.</span>
        </div>
      `;
    } else {
      banner.innerHTML = `
        <div>
          <strong>❌ Application Declined / Suspended</strong><br/>
          <span>Admin note: ${escapeHtml(vendor.admin_note || 'Please contact WMSU Admin.')}</span>
        </div>
      `;
    }

    // Fill profile form
    document.getElementById('vd-stall-name').value = vendor.stall_name;
    document.getElementById('vd-category').value = vendor.category;
    document.getElementById('vd-area').value = vendor.campus_area;
    document.getElementById('vd-location-note').value = vendor.location_note || '';
    document.getElementById('vd-hours').value = vendor.hours || '';
    document.getElementById('vd-contact').value = vendor.contact || '';

    if (dashPinPicker) {
      dashPinPicker.setCoords({
        map_x: vendor.map_x,
        map_y: vendor.map_y,
        lat: vendor.lat,
        lng: vendor.lng
      });
    }

    // Default product category to vendor's category
    document.getElementById('prod-cat').value = vendor.category;

    // Render products
    const listEl = document.getElementById('vd-products-list');
    document.getElementById('vd-product-count').textContent = `${vendor.products.length} item${vendor.products.length === 1 ? '' : 's'}`;

    if (vendor.products.length === 0) {
      listEl.innerHTML = `<p class="muted-text">No products added yet. Use the form above to add items you sell!</p>`;
      return;
    }

    listEl.innerHTML = vendor.products
      .map((p) => {
        const meta = getCategoryMeta(p.category);
        return `
          <div class="vd-prod-row" data-prod-id="${p.id}">
            <div>
              <div class="prod-name">${meta.icon} ${escapeHtml(p.name)} — <strong>₱${Number(p.price).toFixed(2)}</strong></div>
              <div class="prod-desc">${escapeHtml(p.description || 'No description')}</div>
            </div>
            <div class="vd-prod-actions">
              <button class="btn btn-sm ${p.available ? 'btn-success' : 'btn-outline'}" data-action="toggle" data-id="${p.id}">
                ${p.available ? 'In Stock' : 'Sold Out'}
              </button>
              <button class="btn btn-sm btn-outline" data-action="edit-price" data-id="${p.id}">Edit ₱</button>
              <button class="btn btn-sm btn-danger" data-action="delete" data-id="${p.id}">Delete</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function showAuthScreen() {
    currentVendor = null;
    document.getElementById('vendor-dashboard-section').classList.add('hidden');
    document.getElementById('vendor-auth-section').classList.remove('hidden');
  }

  async function refreshVendorSession() {
    const meRes = await fetch('/api/auth/me');
    if (meRes.ok) {
      const me = await meRes.json();
      if (!me.user || me.user.role !== 'vendor') {
        showAuthScreen();
        return false;
      }
    }
    const res = await fetch('/api/vendor/me');
    if (res.ok) {
      const data = await res.json();
      renderDashboard(data.vendor);
      return true;
    }
    showAuthScreen();
    return false;
  }

  function init(opts) {
    zones = opts.zones || [];
    onToast = opts.onToast || (() => {});
    onDataChanged = opts.onDataChanged || (() => {});

    const regAreaSelect = document.getElementById('v-reg-area');
    const vdAreaSelect = document.getElementById('vd-area');
    populateZoneSelect(regAreaSelect);
    populateZoneSelect(vdAreaSelect);

    regPinPicker = createPinPicker(
      document.getElementById('register-pin-picker'),
      zones[0],
      (c) => updateCoordsReadout(c)
    );
    regPinPicker.setZones(zones);
    if (zones[0]) updateCoordsReadout(zones[0]);

    dashPinPicker = createPinPicker(
      document.getElementById('dashboard-pin-picker'),
      zones[0],
      () => {}
    );
    dashPinPicker.setZones(zones);

    // Sync zone dropdown -> pin coordinates
    regAreaSelect.addEventListener('change', () => {
      const z = zones.find((item) => item.name === regAreaSelect.value);
      if (z) {
        regPinPicker.setCoords(z);
        updateCoordsReadout(z);
      }
    });

    vdAreaSelect.addEventListener('change', () => {
      const z = zones.find((item) => item.name === vdAreaSelect.value);
      if (z) dashPinPicker.setCoords(z);
    });

    // Switch Login / Register tabs
    const tabLogin = document.getElementById('v-tab-login');
    const tabReg = document.getElementById('v-tab-register');
    const loginForm = document.getElementById('vendor-login-form');
    const regForm = document.getElementById('vendor-register-form');

    tabLogin.addEventListener('click', () => {
      tabLogin.classList.add('active');
      tabReg.classList.remove('active');
      loginForm.classList.remove('hidden');
      regForm.classList.add('hidden');
    });

    tabReg.addEventListener('click', () => {
      tabReg.classList.add('active');
      tabLogin.classList.remove('active');
      regForm.classList.remove('hidden');
      loginForm.classList.add('hidden');
    });

    // Vendor Login
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('v-login-error', '');
      const email = document.getElementById('v-login-email').value.trim();
      const password = document.getElementById('v-login-password').value;

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, expectedRole: 'vendor' })
      });
      const data = await res.json();
      if (!res.ok) {
        showErr('v-login-error', data.error || 'Unable to sign in.');
        return;
      }
      onToast('Signed in to Vendor Portal!');
      await refreshVendorSession();
    });

    // Vendor Register
    regForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('v-reg-error', '');
      const coords = regPinPicker.getCoords();
      const payload = {
        full_name: document.getElementById('v-reg-name').value.trim(),
        school_id: document.getElementById('v-reg-school-id').value.trim(),
        email: document.getElementById('v-reg-email').value.trim(),
        password: document.getElementById('v-reg-password').value,
        stall_name: document.getElementById('v-reg-stall').value.trim(),
        category: document.getElementById('v-reg-category').value,
        campus_area: document.getElementById('v-reg-area').value,
        hours: document.getElementById('v-reg-hours').value.trim(),
        location_note: document.getElementById('v-reg-note').value.trim(),
        contact: document.getElementById('v-reg-contact').value.trim(),
        ...coords
      };

      const res = await fetch('/api/auth/register-vendor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        showErr('v-reg-error', data.error || 'Registration failed.');
        return;
      }
      onToast('Vendor request sent to WMSU Admin for approval!');
      await refreshVendorSession();
    });

    // Logout
    document.getElementById('btn-vendor-logout').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      showAuthScreen();
      onToast('Signed out of Vendor Portal.');
    });

    // Add Product
    document.getElementById('add-product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('prod-error', '');
      const payload = {
        name: document.getElementById('prod-name').value.trim(),
        price: Number(document.getElementById('prod-price').value),
        category: document.getElementById('prod-cat').value,
        description: document.getElementById('prod-desc').value.trim()
      };
      const res = await fetch('/api/vendor/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        showErr('prod-error', data.error || 'Could not add product.');
        return;
      }
      document.getElementById('prod-name').value = '';
      document.getElementById('prod-price').value = '';
      document.getElementById('prod-desc').value = '';
      onToast(`Added "${data.product.name}"!`);
      await refreshVendorSession();
      onDataChanged();
    });

    // Product actions (toggle, edit price, delete)
    document.getElementById('vd-products-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !currentVendor) return;
      const action = btn.dataset.action;
      const id = Number(btn.dataset.id);
      const prod = currentVendor.products.find((p) => p.id === id);
      if (!prod) return;

      if (action === 'toggle') {
        await fetch(`/api/vendor/products/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ available: !prod.available })
        });
        await refreshVendorSession();
        onDataChanged();
      } else if (action === 'edit-price') {
        const nextPriceStr = window.prompt(`New price (PHP) for ${prod.name}:`, String(prod.price));
        if (nextPriceStr === null) return;
        const nextPrice = Number(nextPriceStr);
        if (!Number.isFinite(nextPrice) || nextPrice < 0) {
          onToast('Please enter a valid non-negative number.');
          return;
        }
        await fetch(`/api/vendor/products/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ price: nextPrice })
        });
        onToast(`Updated price for ${prod.name}`);
        await refreshVendorSession();
        onDataChanged();
      } else if (action === 'delete') {
        if (!window.confirm(`Delete "${prod.name}"?`)) return;
        await fetch(`/api/vendor/products/${id}`, { method: 'DELETE' });
        onToast(`Deleted "${prod.name}"`);
        await refreshVendorSession();
        onDataChanged();
      }
    });

    // Update stall profile & map pin
    document.getElementById('vd-profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const coords = dashPinPicker.getCoords();
      const payload = {
        stall_name: document.getElementById('vd-stall-name').value.trim(),
        category: document.getElementById('vd-category').value,
        campus_area: document.getElementById('vd-area').value,
        location_note: document.getElementById('vd-location-note').value.trim(),
        hours: document.getElementById('vd-hours').value.trim(),
        contact: document.getElementById('vd-contact').value.trim(),
        ...coords
      };
      const res = await fetch('/api/vendor/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        onToast('Saved stall location & details!');
        await refreshVendorSession();
        onDataChanged();
      }
    });
  }

  return {
    init,
    refreshVendorSession,
    showAuthScreen
  };
})();
