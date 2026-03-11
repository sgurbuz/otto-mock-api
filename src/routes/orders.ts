import { Router, Request, Response } from 'express';
import { OrderAnalytics } from '../models/OrderAnalytics';

const router = Router();

// GET /api/orders - Returns all order analytics rows
// Query params: limit (default 15000), page (default 1)
router.get('/', async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 15000, 40000);
    const page = parseInt(req.query.page as string) || 1;
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      OrderAnalytics.find({}, { __v: 0 })
        .sort({ order_item_id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      OrderAnalytics.countDocuments(),
    ]);

    res.json({
      data,
      meta: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/orders/stats - Summary statistics
router.get('/stats', async (_req: Request, res: Response) => {
  try {
    const stats = await OrderAnalytics.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: '$revenue' },
          totalProfit: { $sum: '$profit' },
          avgMargin: { $avg: '$margin_pct' },
          totalRefunds: { $sum: '$refund_amount' },
          statusBreakdown: {
            $push: '$status',
          },
        },
      },
    ]);

    res.json(stats[0] || {});
  } catch (error) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
