const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createCampusCartServer } = require('../server');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'campuscart-test-'));
}

async function request(baseUrl, pathname, { method = 'GET', body, cookie = '' } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const setCookie = res.headers.get('set-cookie');
  const nextCookie = setCookie ? setCookie.split(';')[0] : cookie;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, cookie: nextCookie };
}

function openSseClient(baseUrl) {
  const events = [];
  const req = http.get(`${baseUrl}/api/events`, (res) => {
    let buffer = '';
    res.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) {
        if (!frame.trim() || frame.startsWith(':')) continue;
        const lines = frame.split('\n');
        let eventName = 'message';
        let dataStr = '{}';
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataStr = line.slice(5).trim();
        }
        try {
          events.push({ event: eventName, data: JSON.parse(dataStr) });
        } catch {}
      }
    });
  });

  return {
    events,
    close: () => req.destroy()
  };
}

async function waitForEvent(events, eventName, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find((e) => e.event === eventName);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for SSE event "${eventName}"`);
}

test('CampusCart end-to-end: auth separation, school approval, student map, and live SSE sync', async (t) => {
  const tempDir = makeTempDir();
  const { server } = createCampusCartServer({
    dataDir: tempDir,
    dbPath: path.join(tempDir, 'test.db'),
    port: 0
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const sse = openSseClient(baseUrl);

  t.after(async () => {
    sse.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await waitForEvent(sse.events, 'connected');

  // 1. Student map only exposes approved vendors (4 seeded approved, 1 seeded pending hidden)
  const initialMap = await request(baseUrl, '/api/vendors');
  assert.equal(initialMap.status, 200);
  assert.equal(initialMap.json.vendors.length, 4);
  assert.ok(initialMap.json.vendors.every((v) => v.status === 'approved'));

  // 2. Unauthenticated users cannot add products or access admin
  const unauthProd = await request(baseUrl, '/api/vendor/products', {
    method: 'POST',
    body: { name: 'Sneaky Item', price: 10 }
  });
  assert.equal(unauthProd.status, 401);

  const unauthAdmin = await request(baseUrl, '/api/admin/vendors');
  assert.equal(unauthAdmin.status, 401);

  // 3. Register a new vendor (Simulating Laptop)
  const reg = await request(baseUrl, '/api/auth/register-vendor', {
    method: 'POST',
    body: {
      full_name: 'Maria Clara',
      school_id: 'WMSU-2025-8888',
      email: 'maria.snacks@wmsu.edu.ph',
      password: 'password123',
      stall_name: 'Maria Banana Cue Express',
      category: 'food',
      campus_area: 'College of Teacher Education (CTE)',
      location_note: 'Under the acacia tree near CTE',
      lat: 6.9129,
      lng: 122.0604,
      map_x: 25,
      map_y: 71
    }
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.status, 'pending');
  const vendorCookie = reg.cookie;
  const newVendorId = reg.json.vendorId;

  // Vendor adds product while pending
  const addPendingProd = await request(baseUrl, '/api/vendor/products', {
    method: 'POST',
    cookie: vendorCookie,
    body: {
      name: 'Caramelized Banana Cue (2 pcs)',
      price: 20,
      category: 'food',
      description: 'Freshly cooked sweet saba on bamboo stick'
    }
  });
  assert.equal(addPendingProd.status, 201);

  // Student map MUST NOT show pending vendor yet!
  const beforeApproval = await request(baseUrl, '/api/vendors');
  assert.equal(beforeApproval.json.vendors.some((v) => v.id === newVendorId), false);

  // Vendor cannot log into School Admin portal or access admin endpoints
  const vendorToAdmin = await request(baseUrl, '/api/admin/vendors', { cookie: vendorCookie });
  assert.equal(vendorToAdmin.status, 403);

  const wrongPortalLogin = await request(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: {
      email: 'maria.snacks@wmsu.edu.ph',
      password: 'password123',
      expectedRole: 'admin'
    }
  });
  assert.equal(wrongPortalLogin.status, 403);

  // 4. School Admin logs in separately and approves the vendor
  const adminLogin = await request(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: {
      email: 'admin@wmsu.edu.ph',
      password: 'wmsu-admin-2026',
      expectedRole: 'admin'
    }
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;

  const approveRes = await request(baseUrl, `/api/admin/vendors/${newVendorId}/approve`, {
    method: 'POST',
    cookie: adminCookie,
    body: { admin_note: 'Cleared for CTE quad booth' }
  });
  assert.equal(approveRes.status, 200);

  // Phone's SSE stream immediately receives vendor_approved!
  const approvedEvt = await waitForEvent(sse.events, 'vendor_approved');
  assert.equal(approvedEvt.data.vendorId, newVendorId);

  // Student map now shows the newly approved vendor + its product!
  const afterApproval = await request(baseUrl, '/api/vendors');
  const foundVendor = afterApproval.json.vendors.find((v) => v.id === newVendorId);
  assert.ok(foundVendor);
  assert.equal(foundVendor.stall_name, 'Maria Banana Cue Express');
  assert.equal(foundVendor.products.length, 1);
  assert.equal(foundVendor.products[0].name, 'Caramelized Banana Cue (2 pcs)');

  // 5. Vendor adds another product on laptop -> phone sees live SSE 'product_added'
  const addLiveProd = await request(baseUrl, '/api/vendor/products', {
    method: 'POST',
    cookie: vendorCookie,
    body: {
      name: 'Iced Gulaman Cup',
      price: 15,
      category: 'drinks',
      description: 'Cold brown sugar sago gulaman'
    }
  });
  assert.equal(addLiveProd.status, 201);

  const prodEvt = await waitForEvent(sse.events, 'product_added');
  assert.equal(prodEvt.data.productName, 'Iced Gulaman Cup');

  const searchMap = await request(baseUrl, '/api/vendors?q=Gulaman');
  assert.equal(searchMap.json.vendors.length, 1);
  assert.equal(searchMap.json.vendors[0].id, newVendorId);

  // 6. Admin revokes vendor -> SSE 'vendor_removed' & disappears from student map
  const rejectRes = await request(baseUrl, `/api/admin/vendors/${newVendorId}/reject`, {
    method: 'POST',
    cookie: adminCookie,
    body: { admin_note: 'Permit expired' }
  });
  assert.equal(rejectRes.status, 200);
  await waitForEvent(sse.events, 'vendor_removed');

  const afterRevoke = await request(baseUrl, '/api/vendors');
  assert.equal(afterRevoke.json.vendors.some((v) => v.id === newVendorId), false);
});
