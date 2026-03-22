const express = require('express');
const { db } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const router = express.Router();

router.get('/', authenticateToken, async (req, res) => {
  try {
    const items = await db.getAll('SELECT * FROM menu_items WHERE is_available=1 ORDER BY category,name');
    const grouped = items.reduce((acc, item) => {
      if (!acc[item.category]) acc[item.category] = [];
      acc[item.category].push(item);
      return acc;
    }, {});
    res.json({ items, grouped });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id/stock', authenticateToken, requireRole('Manager','Cashier'), async (req, res) => {
  try {
    const { stock } = req.body;
    if (stock === undefined || stock < 0) return res.status(400).json({ error: 'Valid stock required' });
    await db.run('UPDATE menu_items SET stock=$1 WHERE id=$2', [Math.floor(stock), req.params.id]);
    res.json({ message: 'Stock updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id/price', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const { price } = req.body;
    if (!price || price <= 0) return res.status(400).json({ error: 'Valid price required' });
    await db.run('UPDATE menu_items SET price=$1 WHERE id=$2', [price, req.params.id]);
    res.json({ message: 'Price updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const { name, price, category, stock, min_stock } = req.body;
    if (!name || !price || !category) return res.status(400).json({ error: 'Name, price and category required' });
    const result = await db.getOne(
      'INSERT INTO menu_items (name,price,category,stock,min_stock) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [name, price, category, stock || 0, min_stock || 10]
    );
    res.status(201).json({ id: result.id, message: 'Item added' });
  } catch (err) { res.status(400).json({ error: 'Item with this name already exists' }); }
});

router.delete('/:id', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    await db.run('UPDATE menu_items SET is_available=0 WHERE id=$1', [req.params.id]);
    res.json({ message: 'Item removed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
