window.AdminPortal = (function () {
  const { escapeHtml, getCategoryMeta } = window.CampusMap;

  let allVendors = [];
  let activeFilter = 'pending';
  let onToast = () => {};
  let onDataChanged = () => {};

  function showErr(msg) {
    const el = document.getElementById('a-login-error');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function updatePendingBadge(pendingCount) {
    const badge = document.getElementById('admin-pending-badge');
    if (!badge) return;
    if (pendingCount > 0) {
      badge.textContent = String(pendingCount);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  function renderVendors() {
    const listEl = document.getElementById('admin-vendors-list');
    const filtered =
      activeFilter === 'all'
        ? allVendors
        : allVendors.filter((v) => v.status === activeFilter);

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="panel-card"><p class="muted-text">No vendors in the "${escapeHtml(activeFilter)}" queue.</p></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((v) => {
        const meta = getCategoryMeta(v.category);
        const productsHtml =
          v.products.length > 0
            ? v.products
                .map(
                  (p) =>
                    `<span class="mini-tag">${escapeHtml(p.name)} (₱${Number(p.price).toFixed(0)})</span>`
                )
                .join('')
            : `<span class="muted-text">No products listed yet</span>`;

        return `
          <article class="admin-vendor-card" data-vendor-id="${v.id}">
            <div class="avc-head">
              <div>
                <strong>${meta.icon} ${escapeHtml(v.stall_name)}</strong>
                <div class="muted-text">${escapeHtml(v.owner_name)} • ${escapeHtml(v.email)}</div>
                ${v.school_id ? `<div class="muted-text">WMSU ID / Permit: ${escapeHtml(v.school_id)}</div>` : ''}
              </div>
              <span class="status-chip ${v.status}">${escapeHtml(v.status)}</span>
            </div>

            <div class="vendor-info-grid">
              <div><strong>Area:</strong> ${escapeHtml(v.campus_area)}</div>
              ${v.location_note ? `<div><strong>Spot:</strong> ${escapeHtml(v.location_note)}</div>` : ''}
              ${v.contact ? `<div><strong>Contact:</strong> ${escapeHtml(v.contact)}</div>` : ''}
              <div><strong>Hours:</strong> ${escapeHtml(v.hours || 'N/A')}</div>
            </div>

            <div>
              <div class="muted-text" style="margin-bottom:4px;"><strong>Products (${v.products.length}):</strong></div>
              <div class="vlc-preview">${productsHtml}</div>
            </div>

            ${v.admin_note ? `<div class="muted-text"><em>School note: ${escapeHtml(v.admin_note)}</em></div>` : ''}

            <div class="avc-actions">
              ${
                v.status !== 'approved'
                  ? `<button class="btn btn-success btn-sm" data-admin-action="approve" data-id="${v.id}">✓ Accept &amp; Approve</button>`
                  : ''
              }
              ${
                v.status !== 'rejected'
                  ? `<button class="btn btn-danger btn-sm" data-admin-action="reject" data-id="${v.id}">${v.status === 'approved' ? 'Suspend' : '✕ Decline'}</button>`
                  : ''
              }
            </div>
          </article>
        `;
      })
      .join('');
  }

  async function refreshAdminDashboard() {
    const meRes = await fetch('/api/auth/me');
    if (meRes.ok) {
      const me = await meRes.json();
      if (!me.user || me.user.role !== 'admin') {
        showAuthScreen();
        return false;
      }
    }
    const res = await fetch('/api/admin/vendors');
    if (!res.ok) {
      showAuthScreen();
      return false;
    }
    const data = await res.json();
    allVendors = data.vendors || [];

    document.getElementById('admin-auth-section').classList.add('hidden');
    document.getElementById('admin-dashboard-section').classList.remove('hidden');

    document.getElementById('stat-pending').textContent = String(data.stats.pending);
    document.getElementById('stat-approved').textContent = String(data.stats.approved);
    document.getElementById('stat-rejected').textContent = String(data.stats.rejected);
    document.getElementById('stat-clients').textContent = String(data.stats.connectedClients);
    updatePendingBadge(data.stats.pending);

    renderVendors();
    return true;
  }

  function showAuthScreen() {
    document.getElementById('admin-dashboard-section').classList.add('hidden');
    document.getElementById('admin-auth-section').classList.remove('hidden');
  }

  function init(opts) {
    onToast = opts.onToast || (() => {});
    onDataChanged = opts.onDataChanged || (() => {});

    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('');
      const email = document.getElementById('a-login-email').value.trim();
      const password = document.getElementById('a-login-password').value;

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, expectedRole: 'admin' })
      });
      const data = await res.json();
      if (!res.ok) {
        showErr(data.error || 'Admin sign in failed.');
        return;
      }
      onToast('Signed in as WMSU School Admin');
      await refreshAdminDashboard();
    });

    document.getElementById('btn-admin-logout').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      showAuthScreen();
      onToast('Signed out of School Admin Portal.');
    });

    document.querySelectorAll('.admin-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.admin-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        activeFilter = btn.dataset.adminFilter;
        renderVendors();
      });
    });

    document.getElementById('admin-vendors-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-admin-action]');
      if (!btn) return;
      const action = btn.dataset.adminAction;
      const id = Number(btn.dataset.id);

      if (action === 'approve') {
        const res = await fetch(`/api/admin/vendors/${id}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ admin_note: 'Verified & approved by WMSU Administration' })
        });
        if (res.ok) {
          onToast('Vendor approved! Now live on WMSU Student Map.');
          await refreshAdminDashboard();
          onDataChanged();
        }
      } else if (action === 'reject') {
        const reason = window.prompt('Optional reason for declining/suspending this vendor:', 'Pending school clearance verification');
        if (reason === null) return;
        const res = await fetch(`/api/admin/vendors/${id}/reject`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ admin_note: reason })
        });
        if (res.ok) {
          onToast('Vendor status updated.');
          await refreshAdminDashboard();
          onDataChanged();
        }
      }
    });
  }

  return {
    init,
    refreshAdminDashboard,
    showAuthScreen,
    updatePendingBadge
  };
})();
