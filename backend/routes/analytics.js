const express = require('express');
const { db } = require('../db/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const router = express.Router();

router.get('/dashboard', authenticateToken, requireRole('Manager','Cashier'), async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0,10);

    const todayStats = await db.getOne(`SELECT COUNT(*) as total_orders,
      COALESCE(SUM(total),0) as total_revenue, COALESCE(AVG(total),0) as avg_order_value,
      COALESCE(SUM(gst_amount),0) as total_gst
      FROM orders WHERE status='closed' AND DATE(created_at)=$1`, [today]);

    const monthStats = await db.getOne(`SELECT COUNT(*) as total_orders, COALESCE(SUM(total),0) as total_revenue
      FROM orders WHERE status='closed' AND DATE_TRUNC('month',created_at)=DATE_TRUNC('month',NOW())`);

    const activeOrders = await db.getOne("SELECT COUNT(*) as count FROM orders WHERE status='open'");
    const activeTables = await db.getOne("SELECT COUNT(*) as count FROM tables WHERE status='occupied'");

    const last7Days = await db.getAll(`SELECT DATE(created_at) as date,
      COALESCE(SUM(total),0) as revenue, COUNT(*) as orders
      FROM orders WHERE status='closed' AND created_at >= NOW()-INTERVAL '6 days'
      GROUP BY DATE(created_at) ORDER BY date ASC`);

    const topItems = await db.getAll(`SELECT oi.item_name, SUM(oi.quantity) as qty,
      SUM(oi.item_price*oi.quantity) as revenue
      FROM order_items oi JOIN orders o ON oi.order_id=o.id
      WHERE o.status='closed' AND DATE(o.created_at)=$1
      GROUP BY oi.item_name ORDER BY qty DESC LIMIT 5`, [today]);

    const categoryRevenue = await db.getAll(`SELECT mi.category, SUM(oi.item_price*oi.quantity) as revenue
      FROM order_items oi JOIN orders o ON oi.order_id=o.id JOIN menu_items mi ON oi.menu_item_id=mi.id
      WHERE o.status='closed' AND DATE(o.created_at)=$1 GROUP BY mi.category`, [today]);

    const hourlyBreakdown = await db.getAll(`SELECT EXTRACT(HOUR FROM created_at) as hour,
      COUNT(*) as orders, COALESCE(SUM(total),0) as revenue
      FROM orders WHERE status='closed' AND DATE(created_at)=$1
      GROUP BY EXTRACT(HOUR FROM created_at) ORDER BY hour`, [today]);

    const paymentBreakdown = await db.getAll(`SELECT payment_method, COUNT(*) as count, SUM(total) as total
      FROM orders WHERE status='closed' AND DATE(created_at)=$1 GROUP BY payment_method`, [today]);

    const lowStock = await db.getAll(`SELECT name,stock,min_stock,category FROM menu_items
      WHERE stock<=min_stock AND is_available=1 ORDER BY stock ASC`);

    res.json({
      today: todayStats, month: monthStats,
      active_orders: activeOrders.count, active_tables: activeTables.count,
      last_7_days: last7Days, top_items: topItems, category_revenue: categoryRevenue,
      hourly_breakdown: hourlyBreakdown, payment_breakdown: paymentBreakdown, low_stock_alerts: lowStock
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/monthly', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const { year, month } = req.query;
    const now = new Date();
    const y = year || now.getFullYear();
    const m = month || (now.getMonth() + 1);
    const period = `${y}-${String(m).padStart(2,'0')}`;

    const summary = await db.getOne(`SELECT COUNT(*) as orders, SUM(total) as revenue,
      SUM(gst_amount) as gst, AVG(total) as avg_order
      FROM orders WHERE status='closed' AND TO_CHAR(created_at,'YYYY-MM')=$1`, [period]);

    const daily = await db.getAll(`SELECT DATE(created_at) as date, COUNT(*) as orders, SUM(total) as revenue
      FROM orders WHERE status='closed' AND TO_CHAR(created_at,'YYYY-MM')=$1
      GROUP BY DATE(created_at) ORDER BY date`, [period]);

    const topItems = await db.getAll(`SELECT oi.item_name, SUM(oi.quantity) as qty, SUM(oi.item_price*oi.quantity) as revenue
      FROM order_items oi JOIN orders o ON oi.order_id=o.id
      WHERE o.status='closed' AND TO_CHAR(o.created_at,'YYYY-MM')=$1
      GROUP BY oi.item_name ORDER BY revenue DESC LIMIT 10`, [period]);

    res.json({ period, summary, daily, top_items: topItems });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/staff', authenticateToken, requireRole('Manager'), async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0,10);
    const perf = await db.getAll(`SELECT u.name, u.role,
      COUNT(o.id) as orders_today, COALESCE(SUM(o.total),0) as revenue_today
      FROM users u LEFT JOIN orders o ON u.id=o.staff_id AND o.status='closed' AND DATE(o.created_at)=$1
      WHERE u.is_active=1 GROUP BY u.id,u.name,u.role ORDER BY revenue_today DESC`, [today]);
    res.json(perf);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
