const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Helper: run a query
const db = {
  query: (text, params) => pool.query(text, params),
  
  // Knex-style helpers used in routes
  async getOne(text, params) {
    const res = await pool.query(text, params);
    return res.rows[0] || null;
  },
  async getAll(text, params) {
    const res = await pool.query(text, params);
    return res.rows;
  },
  async run(text, params) {
    const res = await pool.query(text, params);
    return res;
  }
};

async function initializeDatabase() {
  const client = await pool.connect();
  try {
    // Create all tables
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('Manager','Cashier','Waiter')),
        is_active INTEGER DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_login TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS menu_items (
        id SERIAL PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        price REAL NOT NULL,
        category TEXT NOT NULL,
        stock INTEGER DEFAULT 0,
        min_stock INTEGER DEFAULT 10,
        is_available INTEGER DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tables (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        capacity INTEGER DEFAULT 4,
        status TEXT DEFAULT 'available'
      );

      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        bill_number TEXT UNIQUE NOT NULL,
        table_id INTEGER,
        staff_id INTEGER,
        customer_name TEXT,
        customer_phone TEXT,
        subtotal REAL DEFAULT 0,
        gst_amount REAL DEFAULT 0,
        total REAL DEFAULT 0,
        payment_method TEXT DEFAULT 'cash',
        payment_status TEXT DEFAULT 'paid',
        status TEXT DEFAULT 'open',
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        closed_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id SERIAL PRIMARY KEY,
        order_id INTEGER,
        menu_item_id INTEGER,
        item_name TEXT NOT NULL,
        item_price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        kot_status TEXT DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS activity_log (
        id SERIAL PRIMARY KEY,
        user_id INTEGER,
        action TEXT NOT NULL,
        details TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // Seed users only if empty
    const userCount = await client.query('SELECT COUNT(*) as count FROM users');
    if (parseInt(userCount.rows[0].count) === 0) {
      const users = [
        { username: 'manager', name: 'Manager',  password: 'manager123', role: 'Manager' },
        { username: 'admin',   name: 'Admin',    password: 'admin123',   role: 'Manager' },
        { username: 'cashier', name: 'Cashier',  password: 'cash123',    role: 'Cashier' },
        { username: 'waiter1', name: 'Waiter 1', password: 'waiter123',  role: 'Waiter'  },
        { username: 'waiter2', name: 'Waiter 2', password: 'waiter123',  role: 'Waiter'  },
      ];
      for (const u of users) {
        const hash = bcrypt.hashSync(u.password, 10);
        await client.query(
          'INSERT INTO users (username, name, password_hash, role) VALUES ($1,$2,$3,$4)',
          [u.username, u.name, hash, u.role]
        );
      }
      console.log('✅ Users seeded');
    }

    // Seed menu only if empty
    const itemCount = await client.query('SELECT COUNT(*) as count FROM menu_items');
    if (parseInt(itemCount.rows[0].count) === 0) {
      const items = [
        ['Kadak Chai',   10, 'Beverages', 200, 20],
        ['Masala Chai',  15, 'Beverages', 150, 20],
        ['Ginger Chai',  15, 'Beverages', 100, 20],
        ['Green Tea',    20, 'Beverages',  80, 15],
        ['Black Coffee', 25, 'Beverages', 100, 15],
        ['Cappuccino',   40, 'Beverages',  50, 10],
        ['Cold Coffee',  45, 'Beverages',  60, 10],
        ['Lassi',        30, 'Beverages',  70, 10],
        ['Buttermilk',   15, 'Beverages',  80, 15],
        ['Lemonade',     20, 'Beverages',  90, 15],
        ['Biscuits',     10, 'Snacks',    200, 20],
        ['Samosa',       12, 'Snacks',     50, 10],
        ['Vada Pav',     15, 'Snacks',     30,  8],
        ['Pakoda',       18, 'Snacks',     40, 10],
        ['Toast',        20, 'Snacks',     25,  5],
        ['Sandwich',     25, 'Snacks',     20,  5],
        ['Burger',       40, 'Snacks',     15,  5],
        ['Maggi',        30, 'Snacks',     35,  8],
        ['Poha',         25, 'Snacks',     40,  8],
        ['Upma',         30, 'Snacks',     30,  8],
      ];
      for (const [name, price, category, stock, min_stock] of items) {
        await client.query(
          'INSERT INTO menu_items (name, price, category, stock, min_stock) VALUES ($1,$2,$3,$4,$5)',
          [name, price, category, stock, min_stock]
        );
      }
      console.log('✅ Menu seeded');
    }

    // Seed tables only if empty
    const tableCount = await client.query('SELECT COUNT(*) as count FROM tables');
    if (parseInt(tableCount.rows[0].count) === 0) {
      for (let i = 1; i <= 10; i++) {
        await client.query(
          'INSERT INTO tables (id, name, capacity) VALUES ($1,$2,$3)',
          [i, `Table ${i}`, i <= 4 ? 2 : i <= 8 ? 4 : 6]
        );
      }
      console.log('✅ Tables seeded');
    }

    console.log('✅ PostgreSQL database ready');
  } finally {
    client.release();
  }
}

module.exports = { pool, db, initializeDatabase };
