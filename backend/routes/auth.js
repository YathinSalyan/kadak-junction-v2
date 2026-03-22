const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const { authenticateToken } = require('../middleware/auth');
const router = express.Router();

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

    const user = await db.getOne('SELECT * FROM users WHERE username=$1 AND is_active=1', [username.toLowerCase()]);
    if (!user) return res.status(401).json({ error: 'Invalid username or password' });
    if (!bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'Invalid username or password' });

    await db.run('UPDATE users SET last_login=NOW() WHERE id=$1', [user.id]);
    await db.run('INSERT INTO activity_log (user_id,action,details) VALUES ($1,$2,$3)', [user.id, 'LOGIN', `Role: ${user.role}`]);

    const token = jwt.sign(
      { id: user.id, username: user.username, name: user.name, role: user.role },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN }
    );
    res.json({ token, user: { id: user.id, username: user.username, name: user.name, role: user.role } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const user = await db.getOne('SELECT id,username,name,role,last_login FROM users WHERE id=$1', [req.user.id]);
    res.json(user);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/logout', authenticateToken, async (req, res) => {
  try {
    await db.run('INSERT INTO activity_log (user_id,action) VALUES ($1,$2)', [req.user.id, 'LOGOUT']);
    res.json({ message: 'Logged out' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
