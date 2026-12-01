const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { URL } = require('node:url');

const { initDb, WMSU_ZONES } = require('./lib/db');
const {
  COOKIE_NAME,
  getOrCreateSecret,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  parseCookies,
  makeSessionCookieHeader,
  clearSessionCookieHeader
} = require('./lib/auth');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const VALID_CATEGORIES = new Set(['food', 'drinks', 'supplies', 'printing', 'merch', 'services']);

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  addresses.sort((a, b) => {
    const score = (item) => {
      if (item.address.startsWith('192.168.')) return 0;
      if (item.address.startsWith('10.')) return 1;
      if (item.address.startsWith('172.')) return 2;
      return 3;
    };
    return score(a) - score(b);
  });
  return addresses;
}

function clamp(num, min, max, fallback) {
  const n = Number(num);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function isSecureRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwarded === 'https' || Boolean(req.socket && req.socket.encrypted);
}

function resolveDataDir(preferredDir) {
  const candidates = [
    preferredDir,
    process.env.DATA_DIR,
    path.join(__dirname, 'data'),
    path.join(os.tmpdir(), 'campuscart-data')
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try next writable location
    }
  }
  return path.join(os.tmpdir(), 'campuscart-data');
}

function createCampusCartServer(options = {}) {
  const rootDir = __dirname;
  const dataDir = resolveDataDir(options.dataDir);
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(dataDir, 'campuscart.db');
  const publicDir = options.publicDir || path.join(rootDir, 'public');
  const port = Number(options.port ?? process.env.PORT ?? 3000);

  const db = initDb(dbPath);
  const secret = getOrCreateSecret(dataDir);
  const sseClients = new Set();

  function broadcastEvent(eventName, payload = {}) {
    const message = `event: ${eventName}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
    for (const clientRes of sseClients) {
      try {
        clientRes.write(message);
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }

  const keepAliveTimer = setInterval(() => {
    for (const clientRes of sseClients) {
      try {
        clientRes.write(': ping\n\n');
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }, 15000);
  keepAliveTimer.unref();

  function getAuthUser(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (!token) return null;
    const payload = verifyToken(token, secret);
    if (!payload || !payload.uid) return null;
    const user = db
      .prepare('SELECT id, email, role, full_name, school_id, created_at FROM users WHERE id = ?')
      .get(payload.uid);
    return user ? { ...user } : null;
  }

  function formatVendorWithProducts(vendorRow, includeSensitive = false) {
    const products = db
      .prepare(
        'SELECT id, vendor_id, name, price, category, description, available, image_data, created_at, updated_at FROM products WHERE vendor_id = ? ORDER BY available DESC, id DESC'
      )
      .all(vendorRow.id)
      .map((p) => ({ ...p, available: Boolean(p.available) }));

    const base = {
      id: vendorRow.id,
      stall_name: vendorRow.stall_name,
      owner_name: vendorRow.full_name,
      school_id: includeSensitive ? vendorRow.school_id : undefined,
      email: includeSensitive ? vendorRow.email : undefined,
      category: vendorRow.category,
      campus_area: vendorRow.campus_area,
      location_note: vendorRow.location_note,
      lat: vendorRow.lat,
      lng: vendorRow.lng,
      map_x: vendorRow.map_x,
      map_y: vendorRow.map_y,
      contact: vendorRow.contact,
      hours: vendorRow.hours,
      status: vendorRow.status,
      admin_note: includeSensitive ? vendorRow.admin_note : undefined,
      reviewed_at: vendorRow.reviewed_at,
      created_at: vendorRow.created_at,
      products
    };
    return base;
  }

  function getApprovedVendors(queryStr = '', categoryFilter = '') {
    const rows = db
      .prepare(`
        SELECT v.*, u.full_name
        FROM vendors v
        JOIN users u ON u.id = v.user_id
        WHERE v.status = 'approved'
        ORDER BY v.id DESC
      `)
      .all();

    let list = rows.map((r) => formatVendorWithProducts(r, false));
    if (categoryFilter && categoryFilter !== 'all') {
      list = list.filter(
        (v) =>
          v.category === categoryFilter ||
          v.products.some((p) => p.available && p.category === categoryFilter)
      );
    }
    const q = queryStr.trim().toLowerCase();
    if (q) {
      list = list.filter((v) => {
        const matchVendor =
          v.stall_name.toLowerCase().includes(q) ||
          v.owner_name.toLowerCase().includes(q) ||
          v.campus_area.toLowerCase().includes(q) ||
          (v.location_note || '').toLowerCase().includes(q);
        const matchProduct = v.products.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.description || '').toLowerCase().includes(q)
        );
        return matchVendor || matchProduct;
      });
    }
    return list;
  }

  async function handleApi(req, res, url) {
    const pathname = url.pathname;
    const method = req.method;

    // Health & LAN info
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, clients: sseClients.size });
    }

    if (method === 'GET' && pathname === '/api/network-info') {
      const actualPort = server.address()?.port || port;
      const lan = getLanAddresses().map((entry) => ({
        ...entry,
        url: `http://${entry.address}:${actualPort}`
      }));
      return sendJson(res, 200, { port: actualPort, lan });
    }

    if (method === 'GET' && pathname === '/api/zones') {
      return sendJson(res, 200, { zones: WMSU_ZONES });
    }

    // Real-time SSE stream
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    // Student map public feed (only school-approved vendors)
    if (method === 'GET' && pathname === '/api/vendors') {
      const q = url.searchParams.get('q') || '';
      const category = url.searchParams.get('category') || '';
      const vendors = getApprovedVendors(q, category);
      return sendJson(res, 200, { vendors });
    }

    // Auth status
    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = getAuthUser(req);
      return sendJson(res, 200, { user });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': clearSessionCookieHeader(isSecureRequest(req)) }
      );
    }

    // Separate login (checks expectedRole so Vendor & Admin logins stay strictly separate)
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const expectedRole = body.expectedRole ? String(body.expectedRole) : '';

      if (!email || !password) {
        return sendJson(res, 400, { error: 'Email and password are required.' });
      }

      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      if (expectedRole && user.role !== expectedRole) {
        return sendJson(res, 403, {
          error:
            user.role === 'admin'
              ? 'This is a School Admin account. Please sign in through the School Admin Portal.'
              : 'This is a Vendor account. Please sign in through the Vendor Portal.'
        });
      }

      const token = signToken({ uid: user.id, role: user.role }, secret);
      return sendJson(
        res,
        200,
        {
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            full_name: user.full_name,
            school_id: user.school_id
          }
        },
        { 'Set-Cookie': makeSessionCookieHeader(token, isSecureRequest(req)) }
      );
    }

    // Vendor Registration (requires School Admin approval before appearing on student map)
    if (method === 'POST' && pathname === '/api/auth/register-vendor') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullName = String(body.full_name || '').trim();
      const schoolId = String(body.school_id || '').trim();
      const stallName = String(body.stall_name || '').trim();
      const category = VALID_CATEGORIES.has(body.category) ? body.category : 'food';
      const campusArea = String(body.campus_area || '').trim();
      const locationNote = String(body.location_note || '').trim();
      const contact = String(body.contact || '').trim();
      const hours = String(body.hours || '8:00 AM - 5:00 PM').trim();

      if (!email || !email.includes('@')) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
      }
      if (!fullName || !stallName || !campusArea) {
        return sendJson(res, 400, {
          error: 'Full name, stall/business name, and WMSU campus area are required.'
        });
      }

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        return sendJson(res, 409, { error: 'An account with this email already exists.' });
      }

      const zoneMatch = WMSU_ZONES.find((z) => z.name === campusArea) || WMSU_ZONES[0];
      const lat = clamp(body.lat, 6.905, 6.925, zoneMatch.lat);
      const lng = clamp(body.lng, 122.050, 122.075, zoneMatch.lng);
      const mapX = clamp(body.map_x, 4, 96, zoneMatch.map_x);
      const mapY = clamp(body.map_y, 4, 96, zoneMatch.map_y);
      const now = new Date().toISOString();

      let userId;
      let vendorId;
      try {
        db.exec('BEGIN');
        const userRes = db
          .prepare(
            'INSERT INTO users (email, password_hash, role, full_name, school_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(email, hashPassword(password), 'vendor', fullName, schoolId, now);
        userId = Number(userRes.lastInsertRowid);

        const vendorRes = db
          .prepare(`
            INSERT INTO vendors (
              user_id, stall_name, category, campus_area, location_note,
              lat, lng, map_x, map_y, contact, hours, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
          `)
          .run(
            userId,
            stallName,
            category,
            campusArea,
            locationNote,
            lat,
            lng,
            mapX,
            mapY,
            contact,
            hours,
            now
          );
        vendorId = Number(vendorRes.lastInsertRowid);
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }

      const token = signToken({ uid: userId, role: 'vendor' }, secret);
      broadcastEvent('vendor_request_submitted', { vendorId, stallName, campusArea });

      return sendJson(
        res,
        201,
        {
          user: { id: userId, email, role: 'vendor', full_name: fullName, school_id: schoolId },
          vendorId,
          status: 'pending'
        },
        { 'Set-Cookie': makeSessionCookieHeader(token, isSecureRequest(req)) }
      );
    }

    // Authenticated Vendor routes
    if (pathname.startsWith('/api/vendor')) {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 401, { error: 'Please log in as a vendor first.' });
      if (user.role !== 'vendor') {
        return sendJson(res, 403, { error: 'Vendor access only.' });
      }

      const vendorRow = db
        .prepare(`
          SELECT v.*, u.full_name, u.email, u.school_id
          FROM vendors v
          JOIN users u ON u.id = v.user_id
          WHERE v.user_id = ?
        `)
        .get(user.id);

      if (!vendorRow) {
        return sendJson(res, 404, { error: 'Vendor profile not found.' });
      }

      if (method === 'GET' && pathname === '/api/vendor/me') {
        return sendJson(res, 200, { vendor: formatVendorWithProducts(vendorRow, true) });
      }

      if (method === 'PUT' && pathname === '/api/vendor/profile') {
        const body = await readJsonBody(req);
        const stallName = String(body.stall_name ?? vendorRow.stall_name).trim();
        const category = VALID_CATEGORIES.has(body.category) ? body.category : vendorRow.category;
        const campusArea = String(body.campus_area ?? vendorRow.campus_area).trim();
        const locationNote = String(body.location_note ?? vendorRow.location_note).trim();
        const contact = String(body.contact ?? vendorRow.contact).trim();
        const hours = String(body.hours ?? vendorRow.hours).trim();
        const lat = clamp(body.lat, 6.905, 6.925, vendorRow.lat);
        const lng = clamp(body.lng, 122.050, 122.075, vendorRow.lng);
        const mapX = clamp(body.map_x, 4, 96, vendorRow.map_x);
        const mapY = clamp(body.map_y, 4, 96, vendorRow.map_y);

        if (!stallName || !campusArea) {
          return sendJson(res, 400, { error: 'Stall name and campus area are required.' });
        }

        db.prepare(`
          UPDATE vendors
          SET stall_name = ?, category = ?, campus_area = ?, location_note = ?,
              lat = ?, lng = ?, map_x = ?, map_y = ?, contact = ?, hours = ?
          WHERE id = ?
        `).run(
          stallName,
          category,
          campusArea,
          locationNote,
          lat,
          lng,
          mapX,
          mapY,
          contact,
          hours,
          vendorRow.id
        );

        const updated = db
          .prepare('SELECT v.*, u.full_name, u.email, u.school_id FROM vendors v JOIN users u ON u.id = v.user_id WHERE v.id = ?')
          .get(vendorRow.id);

        if (updated.status === 'approved') {
          broadcastEvent('vendor_updated', {
            vendorId: updated.id,
            stallName: updated.stall_name
          });
        } else {
          broadcastEvent('vendor_request_updated', { vendorId: updated.id });
        }

        return sendJson(res, 200, { vendor: formatVendorWithProducts(updated, true) });
      }

      if (method === 'POST' && pathname === '/api/vendor/products') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const price = Number(body.price);
        const category = VALID_CATEGORIES.has(body.category) ? body.category : vendorRow.category;
        const description = String(body.description || '').trim();
        const available = body.available === false ? 0 : 1;
        const imageData =
          typeof body.image_data === 'string' && body.image_data.length <= 600000
            ? body.image_data
            : '';

        if (!name) {
          return sendJson(res, 400, { error: 'Product name is required.' });
        }
        if (!Number.isFinite(price) || price < 0) {
          return sendJson(res, 400, { error: 'Please enter a valid price in PHP (0 or higher).' });
        }

        const now = new Date().toISOString();
        const result = db
          .prepare(`
            INSERT INTO products (vendor_id, name, price, category, description, available, image_data, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(vendorRow.id, name, price, category, description, available, imageData, now, now);

        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);

        if (vendorRow.status === 'approved') {
          broadcastEvent('product_added', {
            vendorId: vendorRow.id,
            stallName: vendorRow.stall_name,
            productName: name
          });
        }

        return sendJson(res, 201, { product: { ...product, available: Boolean(product.available) } });
      }

      const productMatch = pathname.match(/^\/api\/vendor\/products\/(\d+)$/);
      if (productMatch) {
        const productId = Number(productMatch[1]);
        const existingProduct = db
          .prepare('SELECT * FROM products WHERE id = ? AND vendor_id = ?')
          .get(productId, vendorRow.id);
        if (!existingProduct) {
          return sendJson(res, 404, { error: 'Product not found.' });
        }

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const name = String(body.name ?? existingProduct.name).trim();
          const price = body.price !== undefined ? Number(body.price) : existingProduct.price;
          const category = VALID_CATEGORIES.has(body.category)
            ? body.category
            : existingProduct.category;
          const description = String(body.description ?? existingProduct.description).trim();
          const available =
            body.available !== undefined ? (body.available ? 1 : 0) : existingProduct.available;
          const imageData =
            typeof body.image_data === 'string' && body.image_data.length <= 600000
              ? body.image_data
              : existingProduct.image_data;

          if (!name || !Number.isFinite(price) || price < 0) {
            return sendJson(res, 400, { error: 'Valid product name and price are required.' });
          }

          const now = new Date().toISOString();
          db.prepare(`
            UPDATE products
            SET name = ?, price = ?, category = ?, description = ?, available = ?, image_data = ?, updated_at = ?
            WHERE id = ? AND vendor_id = ?
          `).run(name, price, category, description, available, imageData, now, productId, vendorRow.id);

          const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (vendorRow.status === 'approved') {
            broadcastEvent('product_updated', {
              vendorId: vendorRow.id,
              stallName: vendorRow.stall_name,
              productName: name
            });
          }
          return sendJson(res, 200, {
            product: { ...updated, available: Boolean(updated.available) }
          });
        }

        if (method === 'DELETE') {
          db.prepare('DELETE FROM products WHERE id = ? AND vendor_id = ?').run(
            productId,
            vendorRow.id
          );
          if (vendorRow.status === 'approved') {
            broadcastEvent('product_deleted', {
              vendorId: vendorRow.id,
              stallName: vendorRow.stall_name,
              productId
            });
          }
          return sendJson(res, 200, { ok: true });
        }
      }

      return sendJson(res, 404, { error: 'Vendor endpoint not found.' });
    }

    // School Admin-Only routes
    if (pathname.startsWith('/api/admin')) {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 401, { error: 'Please log in as WMSU School Admin.' });
      if (user.role !== 'admin') {
        return sendJson(res, 403, { error: 'School Admin access required.' });
      }

      if (method === 'GET' && pathname === '/api/admin/vendors') {
        const rows = db
          .prepare(`
            SELECT v.*, u.full_name, u.email, u.school_id
            FROM vendors v
            JOIN users u ON u.id = v.user_id
            ORDER BY
              CASE v.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
              v.id DESC
          `)
          .all();

        const vendors = rows.map((r) => formatVendorWithProducts(r, true));
        const stats = {
          pending: vendors.filter((v) => v.status === 'pending').length,
          approved: vendors.filter((v) => v.status === 'approved').length,
          rejected: vendors.filter((v) => v.status === 'rejected').length,
          totalProducts: vendors
            .filter((v) => v.status === 'approved')
            .reduce((acc, v) => acc + v.products.length, 0),
          connectedClients: sseClients.size
        };
        return sendJson(res, 200, { vendors, stats });
      }

      const approveMatch = pathname.match(/^\/api\/admin\/vendors\/(\d+)\/approve$/);
      if (method === 'POST' && approveMatch) {
        const vendorId = Number(approveMatch[1]);
        const body = await readJsonBody(req);
        const note = String(body.admin_note || 'Approved by WMSU Campus Administration').trim();
        const existing = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);
        if (!existing) return sendJson(res, 404, { error: 'Vendor not found.' });

        const now = new Date().toISOString();
        db.prepare(
          'UPDATE vendors SET status = ?, admin_note = ?, reviewed_at = ? WHERE id = ?'
        ).run('approved', note, now, vendorId);

        broadcastEvent('vendor_approved', {
          vendorId,
          stallName: existing.stall_name,
          campusArea: existing.campus_area
        });

        return sendJson(res, 200, { ok: true, status: 'approved', vendorId });
      }

      const rejectMatch = pathname.match(/^\/api\/admin\/vendors\/(\d+)\/reject$/);
      if (method === 'POST' && rejectMatch) {
        const vendorId = Number(rejectMatch[1]);
        const body = await readJsonBody(req);
        const note = String(
          body.admin_note || 'Not approved by WMSU Administration. Please verify stall clearance.'
        ).trim();
        const existing = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);
        if (!existing) return sendJson(res, 404, { error: 'Vendor not found.' });

        const now = new Date().toISOString();
        db.prepare(
          'UPDATE vendors SET status = ?, admin_note = ?, reviewed_at = ? WHERE id = ?'
        ).run('rejected', note, now, vendorId);

        broadcastEvent('vendor_removed', {
          vendorId,
          stallName: existing.stall_name
        });

        return sendJson(res, 200, { ok: true, status: 'rejected', vendorId });
      }

      return sendJson(res, 404, { error: 'Admin endpoint not found.' });
    }

    return sendJson(res, 404, { error: 'API route not found.' });
  }

  function serveStatic(req, res, url) {
    let reqPath = decodeURIComponent(url.pathname);
    if (reqPath === '/') reqPath = '/index.html';

    const resolved = path.resolve(publicDir, '.' + reqPath);
    if (!resolved.startsWith(path.resolve(publicDir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let filePath = resolved;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(publicDir, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);

      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else {
        serveStatic(req, res, url);
      }
    } catch (err) {
      const status = err.statusCode || 500;
      if (!res.headersSent) {
        sendJson(res, status, { error: err.message || 'Internal server error' });
      }
    }
  });

  server.on('close', () => {
    clearInterval(keepAliveTimer);
    try {
      db.close();
    } catch {}
  });

  return { server, db, port };
}

if (require.main === module) {
  const { server, port } = createCampusCartServer();
  server.listen(port, '0.0.0.0', () => {
    const actualPort = server.address().port;
    const lan = getLanAddresses();
    console.log('');
    console.log('=======================================================');
    console.log('  CampusCart — WMSU Student Vendor Map & Marketplace');
    console.log('=======================================================');
    console.log(`  Local (this laptop):  http://localhost:${actualPort}`);
    for (const item of lan) {
      console.log(`  Phone / LAN (${item.name}): http://${item.address}:${actualPort}`);
    }
    console.log('-------------------------------------------------------');
    console.log('  School Admin Login: admin@wmsu.edu.ph / wmsu-admin-2026');
    console.log('=======================================================');
    console.log('');
  });
}

module.exports = { createCampusCartServer, getLanAddresses };
