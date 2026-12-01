const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

// Official WMSU Baliwasan Main Campus bounds & key landmarks
const WMSU_ZONES = [
  {
    id: 'main-gate',
    name: 'Main Gate (Normal Road)',
    lat: 6.9126,
    lng: 122.0612,
    map_x: 50,
    map_y: 86,
    description: 'Main pedestrian entrance along Normal Road, Baliwasan'
  },
  {
    id: 'admin-bldg',
    name: 'Administration Building',
    lat: 6.9130,
    lng: 122.0611,
    map_x: 50,
    map_y: 70,
    description: 'Central university admin plaza & flagpole grounds'
  },
  {
    id: 'cte-quad',
    name: 'College of Teacher Education (CTE)',
    lat: 6.9129,
    lng: 122.0604,
    map_x: 24,
    map_y: 72,
    description: 'CTE front walkway & shaded student benches'
  },
  {
    id: 'bruno-gym',
    name: 'Juanito A. Bruno Gymnasium',
    lat: 6.9137,
    lng: 122.0618,
    map_x: 74,
    map_y: 44,
    description: 'Main covered sports arena & event bleachers'
  },
  {
    id: 'library',
    name: 'University Library',
    lat: 6.9135,
    lng: 122.0610,
    map_x: 47,
    map_y: 48,
    description: 'Central WMSU Library steps & study gazebo'
  },
  {
    id: 'student-center',
    name: 'Student Center & Canteen',
    lat: 6.9133,
    lng: 122.0617,
    map_x: 72,
    map_y: 64,
    description: 'Main food court, student kiosks & org booths'
  },
  {
    id: 'coe-csm',
    name: 'Engineering & Science Complex (COE / CSM)',
    lat: 6.9140,
    lng: 122.0607,
    map_x: 34,
    map_y: 28,
    description: 'Engineering & College of Science walkways'
  },
  {
    id: 'cla-quad',
    name: 'College of Liberal Arts (CLA)',
    lat: 6.9138,
    lng: 122.0602,
    map_x: 18,
    map_y: 42,
    description: 'CLA courtyard & west campus corridor'
  },
  {
    id: 'back-gate',
    name: 'Baliwasan Back Gate / Dorm Side',
    lat: 6.9144,
    lng: 122.0615,
    map_x: 62,
    map_y: 16,
    description: 'North gate pathway toward Baliwasan residential side'
  }
];

function initDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('vendor', 'admin')),
      full_name TEXT NOT NULL,
      school_id TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      stall_name TEXT NOT NULL,
      category TEXT NOT NULL,
      campus_area TEXT NOT NULL,
      location_note TEXT DEFAULT '',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      map_x REAL NOT NULL,
      map_y REAL NOT NULL,
      contact TEXT DEFAULT '',
      hours TEXT DEFAULT '7:30 AM - 5:30 PM',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT DEFAULT '',
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      category TEXT NOT NULL,
      description TEXT DEFAULT '',
      available INTEGER NOT NULL DEFAULT 1,
      image_data TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db) {
  const adminEmail = (process.env.WMSU_ADMIN_EMAIL || 'admin@wmsu.edu.ph').toLowerCase();
  const adminPass = process.env.WMSU_ADMIN_PASSWORD || 'wmsu-admin-2026';

  const existingAdmin = db.prepare('SELECT id FROM users WHERE role = ?').get('admin');
  const now = new Date().toISOString();

  if (!existingAdmin) {
    db.prepare(
      'INSERT INTO users (email, password_hash, role, full_name, school_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(adminEmail, hashPassword(adminPass), 'admin', 'WMSU Campus Administration', 'ADMIN-001', now);
  }

  const vendorCount = db.prepare('SELECT COUNT(*) AS cnt FROM vendors').get().cnt;
  if (vendorCount > 0) return;

  const sampleVendors = [
    {
      email: 'crimson.brews@wmsu.edu.ph',
      password: 'vendor123',
      full_name: 'Al-Rashid Lim',
      school_id: 'WMSU-2023-0184',
      stall_name: 'Crimson Brews & Pastil',
      category: 'food',
      campus_area: 'Student Center & Canteen',
      location_note: 'Corner booth facing the shaded courtyard tables',
      lat: 6.9133,
      lng: 122.0617,
      map_x: 72,
      map_y: 64,
      contact: 'FB: Crimson Brews WMSU • 0917-555-0142',
      hours: '7:00 AM - 6:00 PM',
      status: 'approved',
      products: [
        { name: 'Chicken Pastil Rice Bowl', price: 45, category: 'food', description: 'Warm steamed rice topped with savory shredded chicken pastil & chili garlic' },
        { name: 'Iced Spanish Latte (16oz)', price: 65, category: 'drinks', description: 'Double espresso with condensed milk over ice' },
        { name: 'Satti Skewers (3 pcs + Puso)', price: 55, category: 'food', description: 'Zamboanga-style spicy satti sauce with hanging rice' }
      ]
    },
    {
      email: 'agila.prints@wmsu.edu.ph',
      password: 'vendor123',
      full_name: 'Clarisse Mendoza',
      school_id: 'WMSU-2022-0419',
      stall_name: 'Agila QuickPrint & Supplies',
      category: 'printing',
      campus_area: 'University Library',
      location_note: 'Right beside the Library front steps & bench',
      lat: 6.9135,
      lng: 122.0610,
      map_x: 47,
      map_y: 48,
      contact: 'Messenger: AgilaPrintWMSU • 0926-555-0198',
      hours: '7:30 AM - 5:30 PM',
      status: 'approved',
      products: [
        { name: 'B&W Laser Print (per page)', price: 2, category: 'printing', description: 'Fast crisp A4 / Short / Long bond paper printing' },
        { name: 'Color Print / Diagrams', price: 8, category: 'printing', description: 'Vivid color charts, lab sheets, and thesis drafts' },
        { name: 'Yellow Pad + Blue/Black Ballpen Bundle', price: 35, category: 'supplies', description: 'Exam-ready 80-leaf yellow pad with 2 smooth gel pens' },
        { name: 'Ring Binding (Soft Cover)', price: 45, category: 'services', description: 'Instant binding for reports & laboratory manuals' }
      ]
    },
    {
      email: 'techaid.coe@wmsu.edu.ph',
      password: 'vendor123',
      full_name: 'Engr. Marco Villanueva',
      school_id: 'WMSU-2021-0902',
      stall_name: 'COE Circuit & Draft Corner',
      category: 'supplies',
      campus_area: 'Engineering & Science Complex (COE / CSM)',
      location_note: 'Ground floor lobby near COE bulletin board',
      lat: 6.9140,
      lng: 122.0607,
      map_x: 34,
      map_y: 28,
      contact: 'GCash/Call: 0918-555-0115',
      hours: '8:00 AM - 5:00 PM',
      status: 'approved',
      products: [
        { name: 'Breadboard + Jumper Wire Kit', price: 140, category: 'supplies', description: '830-tie point breadboard with 65 male-to-male jumper wires' },
        { name: 'Graphing Paper Pack (20 sheets)', price: 25, category: 'supplies', description: 'Fine grid engineering & math graphing sheets' },
        { name: 'Scientific Calculator Rental (Day)', price: 30, category: 'services', description: 'Casio fx-991ES Plus rental (bring valid WMSU ID)' }
      ]
    },
    {
      email: 'bruno.refresh@wmsu.edu.ph',
      password: 'vendor123',
      full_name: 'Farhana Abdurahman',
      school_id: 'WMSU-2024-0311',
      stall_name: 'GymSide Mango & Milktea',
      category: 'drinks',
      campus_area: 'Juanito A. Bruno Gymnasium',
      location_note: 'West entrance of Bruno Gym near athlete walkway',
      lat: 6.9137,
      lng: 122.0618,
      map_x: 74,
      map_y: 44,
      contact: 'IG: @gymsidemangowmsu • 0935-555-0177',
      hours: '8:30 AM - 6:30 PM',
      status: 'approved',
      products: [
        { name: 'Fresh Mango Graham Shake', price: 60, category: 'drinks', description: 'Blended sweet Zamboanga mango with crushed graham & cream' },
        { name: 'Okinawa Brown Sugar Milktea', price: 55, category: 'drinks', description: 'With chewy tapioca pearls (16oz)' },
        { name: 'Chilled Bottled Water (500ml)', price: 15, category: 'drinks', description: 'Ice-cold purified drinking water after PE class' }
      ]
    },
    {
      email: 'crimson.merch@wmsu.edu.ph',
      password: 'vendor123',
      full_name: 'Jessa Mae Santos',
      school_id: 'WMSU-2023-0755',
      stall_name: 'WMSU Pride Lanyards & Merch (Pending Demo)',
      category: 'merch',
      campus_area: 'College of Teacher Education (CTE)',
      location_note: 'Outside CTE ground hallway waiting for school stall clearance',
      lat: 6.9129,
      lng: 122.0604,
      map_x: 24,
      map_y: 72,
      contact: 'FB: WMSU Pride Merch • 0995-555-0164',
      hours: '9:00 AM - 4:30 PM',
      status: 'pending',
      products: [
        { name: 'WMSU Crimson Woven Lanyard', price: 85, category: 'merch', description: 'Heavy-duty ID lace with metal clasp & crimson emblem' },
        { name: 'Agila Enamel Pin', price: 70, category: 'merch', description: 'Gold-plated campus pride pin for bags and lanyards' }
      ]
    }
  ];

  const insertUser = db.prepare(
    'INSERT INTO users (email, password_hash, role, full_name, school_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertVendor = db.prepare(`
    INSERT INTO vendors (
      user_id, stall_name, category, campus_area, location_note,
      lat, lng, map_x, map_y, contact, hours, status, reviewed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertProduct = db.prepare(`
    INSERT INTO products (vendor_id, name, price, category, description, available, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `);

  for (const v of sampleVendors) {
    const userRes = insertUser.run(v.email, hashPassword(v.password), 'vendor', v.full_name, v.school_id, now);
    const vendorRes = insertVendor.run(
      userRes.lastInsertRowid,
      v.stall_name,
      v.category,
      v.campus_area,
      v.location_note,
      v.lat,
      v.lng,
      v.map_x,
      v.map_y,
      v.contact,
      v.hours,
      v.status,
      v.status === 'approved' ? now : null,
      now
    );
    for (const p of v.products) {
      insertProduct.run(vendorRes.lastInsertRowid, p.name, p.price, p.category, p.description, now, now);
    }
  }
}

module.exports = {
  WMSU_ZONES,
  initDb
};
