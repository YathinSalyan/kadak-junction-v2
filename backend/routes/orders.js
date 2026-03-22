const express = require('express');
const { db } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const router = express.Router();

async function generateBillNumber() {
  const today = new Date().toISOString().slice(0,10);
  const res = await db.getOne("SELECT COUNT(*) as c FROM orders WHERE DATE(created_at)=$1", [today]);
  const count = parseInt(res.c || 0) + 1;
  return `KJ-${today.replace(/-/g,'')}-${String(count).padStart(4,'0')}`;
}

router.get('/active', authenticateToken, async (req, res) => {
  try {
    const orders = await db.getAll(`
      SELECT o.*, t.name as table_name, u.name as staff_name
      FROM orders o
      JOIN tables t ON o.table_id=t.id
      JOIN users u ON o.staff_id=u.id
      WHERE o.status='open' ORDER BY o.created_at DESC`);
    for (const order of orders) {
      order.items = await db.getAll('SELECT * FROM order_items WHERE order_id=$1', [order.id]);
    }
    res.json(orders);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/table/:tableId', authenticateToken, async (req, res) => {
  try {
    const order = await db.getOne(`
      SELECT o.*, u.name as staff_name FROM orders o
      JOIN users u ON o.staff_id=u.id
      WHERE o.table_id=$1 AND o.status='open' ORDER BY o.created_at DESC LIMIT 1`, [req.params.tableId]);
    if (!order) return res.json(null);
    order.items = await db.getAll('SELECT * FROM order_items WHERE order_id=$1', [order.id]);
    res.json(order);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { table_id, customer_name, customer_phone, items } = req.body;
    if (!table_id || !items?.length) return res.status(400).json({ error: 'Table and items required' });

    const existing = await db.getOne("SELECT id FROM orders WHERE table_id=$1 AND status='open'", [table_id]);
    if (existing) return res.status(400).json({ error: 'Table already has an open order', order_id: existing.id });

    const bill_number = await generateBillNumber();
    const newOrder = await db.getOne(
      'INSERT INTO orders (bill_number,table_id,staff_id,customer_name,customer_phone) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [bill_number, table_id, req.user.id, customer_name || null, customer_phone || null]
    );
    const orderId = newOrder.id;

    for (const item of items) {
      const menuItem = await db.getOne('SELECT * FROM menu_items WHERE id=$1', [item.menu_item_id]);
      if (!menuItem) throw new Error('Item not found');
      if (menuItem.stock < item.quantity) throw new Error(`Insufficient stock for ${menuItem.name}`);
      await db.run('INSERT INTO order_items (order_id,menu_item_id,item_name,item_price,quantity) VALUES ($1,$2,$3,$4,$5)',
        [orderId, item.menu_item_id, menuItem.name, menuItem.price, item.quantity]);
      await db.run('UPDATE menu_items SET stock=stock-$1 WHERE id=$2', [item.quantity, item.menu_item_id]);
    }
    await db.run("UPDATE tables SET status='occupied' WHERE id=$1", [table_id]);
    res.status(201).json({ order_id: orderId, bill_number });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/:id/items', authenticateToken, async (req, res) => {
  try {
    const { items } = req.body;
    if (!items?.length) return res.status(400).json({ error: 'Items required' });
    const order = await db.getOne("SELECT * FROM orders WHERE id=$1 AND status='open'", [req.params.id]);
    if (!order) return res.status(404).json({ error: 'Open order not found' });

    for (const item of items) {
      const menuItem = await db.getOne('SELECT * FROM menu_items WHERE id=$1', [item.menu_item_id]);
      if (!menuItem || menuItem.stock < item.quantity) throw new Error(`Cannot add ${menuItem?.name || 'item'}`);
      const existing = await db.getOne('SELECT * FROM order_items WHERE order_id=$1 AND menu_item_id=$2', [order.id, item.menu_item_id]);
      if (existing) {
        await db.run('UPDATE order_items SET quantity=quantity+$1 WHERE id=$2', [item.quantity, existing.id]);
      } else {
        await db.run('INSERT INTO order_items (order_id,menu_item_id,item_name,item_price,quantity) VALUES ($1,$2,$3,$4,$5)',
          [order.id, item.menu_item_id, menuItem.name, menuItem.price, item.quantity]);
      }
      await db.run('UPDATE menu_items SET stock=stock-$1 WHERE id=$2', [item.quantity, item.menu_item_id]);
    }
    res.json({ message: 'Items added' });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.put('/:id/kot', authenticateToken, async (req, res) => {
  try {
    const { item_id, status } = req.body;
    await db.run('UPDATE order_items SET kot_status=$1 WHERE id=$2 AND order_id=$3', [status, item_id, req.params.id]);
    res.json({ message: 'KOT updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/checkout', authenticateToken, async (req, res) => {
  try {
    const { gst_enabled, payment_method } = req.body;
    const order = await db.getOne("SELECT * FROM orders WHERE id=$1 AND status='open'", [req.params.id]);
    if (!order) return res.status(404).json({ error: 'Open order not found' });

    const items = await db.getAll('SELECT * FROM order_items WHERE order_id=$1', [order.id]);
    const subtotal = items.reduce((s, i) => s + i.item_price * i.quantity, 0);
    const gst_amount = gst_enabled ? Math.round(subtotal * 0.18) : 0;
    const total = subtotal + gst_amount;

    await db.run(`UPDATE orders SET subtotal=$1,gst_amount=$2,total=$3,payment_method=$4,
      payment_status='paid',status='closed',closed_at=NOW() WHERE id=$5`,
      [subtotal, gst_amount, total, payment_method || 'cash', order.id]);
    await db.run("UPDATE tables SET status='available' WHERE id=$1", [order.table_id]);
    await db.run('INSERT INTO activity_log (user_id,action,details) VALUES ($1,$2,$3)',
      [req.user.id, 'ORDER_CLOSED', `Bill ${order.bill_number} ₹${total}`]);

    const fullOrder = await db.getOne('SELECT * FROM orders WHERE id=$1', [order.id]);
    res.json({ ...fullOrder, items });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id/items/:itemId', authenticateToken, async (req, res) => {
  try {
    const item = await db.getOne('SELECT * FROM order_items WHERE id=$1 AND order_id=$2', [req.params.itemId, req.params.id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    await db.run('UPDATE menu_items SET stock=stock+$1 WHERE id=$2', [item.quantity, item.menu_item_id]);
    await db.run('DELETE FROM order_items WHERE id=$1', [item.id]);
    res.json({ message: 'Item removed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/history', authenticateToken, requireRole('Manager','Cashier'), async (req, res) => {
  try {
    const { date, start_date, end_date, limit = 50 } = req.query;
    let q = `SELECT o.*,t.name as table_name,u.name as staff_name FROM orders o
      JOIN tables t ON o.table_id=t.id JOIN users u ON o.staff_id=u.id WHERE o.status='closed'`;
    const params = [];
    if (date) { params.push(date); q += ` AND DATE(o.created_at)=$${params.length}`; }
    else if (start_date && end_date) { params.push(start_date, end_date); q += ` AND DATE(o.created_at) BETWEEN $${params.length-1} AND $${params.length}`; }
    params.push(parseInt(limit));
    q += ` ORDER BY o.closed_at DESC LIMIT $${params.length}`;
    res.json(await db.getAll(q, params));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
