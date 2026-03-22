const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const router = express.Router();

router.get('/tables', authenticateToken, async (req, res) => {
  try {
    const tables = await db.getAll('SELECT * FROM tables ORDER BY id');
    for (const t of tables) {
      const order = await db.getOne("SELECT * FROM orders WHERE table_id=$1 AND status='open' LIMIT 1", [t.id]);
      t.order_id = order?.id || null;
      t.current_total = order?.total || null;
      if (order) {
        const cnt = await db.getOne('SELECT COALESCE(SUM(quantity),0) as s FROM order_items WHERE order_id=$1', [order.id]);
        t.item_count = parseInt(cnt.s);
      } else {
        t.item_count = 0;
      }
    }
    res.json(tables);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/users', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const users = await db.getAll('SELECT id,username,name,role,is_active,last_login,created_at FROM users ORDER BY role,name');
    res.json(users);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/users', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const { username, name, password, role } = req.body;
    if (!username || !name || !password || !role) return res.status(400).json({ error: 'All fields required' });
    const result = await db.getOne(
      'INSERT INTO users (username,name,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id',
      [username.toLowerCase(), name, bcrypt.hashSync(password, 10), role]
    );
    res.status(201).json({ id: result.id, message: 'Staff added' });
  } catch (err) { res.status(400).json({ error: 'Username already exists' }); }
});

router.put('/users/:id', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const { name, role, is_active, password } = req.body;
    const user = await db.getOne('SELECT * FROM users WHERE id=$1', [req.params.id]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const update = { name: name || user.name, role: role || user.role, is_active: is_active !== undefined ? is_active : user.is_active };
    if (password) update.password_hash = bcrypt.hashSync(password, 10);
    const fields = Object.keys(update).map((k, i) => `${k}=$${i+1}`).join(',');
    await db.run(`UPDATE users SET ${fields} WHERE id=$${Object.keys(update).length+1}`, [...Object.values(update), user.id]);
    res.json({ message: 'User updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
