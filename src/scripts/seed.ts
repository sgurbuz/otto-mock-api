import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import { parse } from 'csv-parse';
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database';
import { OrderAnalytics } from '../models/OrderAnalytics';

// ─── Types ────────────────────────────────────────────────────────────────────

interface OrderRow {
  order_id: number;
  created_at: string;
  website_session_id: number;
  user_id: number;
  primary_product_id: number;
  items_purchased: number;
  price_usd: number;
  cogs_usd: number;
}

interface OrderItemRow {
  order_item_id: number;
  created_at: string;
  order_id: number;
  product_id: number;
  is_primary_item: boolean;
  price_usd: number;
  cogs_usd: number;
}

interface RefundRow {
  order_item_refund_id: number;
  created_at: string;
  order_item_id: number;
  order_id: number;
  refund_amount_usd: number;
}

interface ProductRow {
  product_id: number;
  created_at: string;
  product_name: string;
}

interface SessionRow {
  website_session_id: number;
  created_at: string;
  user_id: number;
  is_repeat_session: boolean;
  utm_source: string;
  utm_campaign: string;
  utm_content: string;
  device_type: 'mobile' | 'desktop';
  http_referer: string;
}

// ─── Status Logic ─────────────────────────────────────────────────────────────

function getStatus(marginPct: number): 'excellent' | 'good' | 'warning' | 'loss' {
  if (marginPct >= 55) return 'excellent';
  if (marginPct >= 35) return 'good';
  if (marginPct >= 0) return 'warning';
  return 'loss';
}

// ─── CSV Parser ───────────────────────────────────────────────────────────────

function parseCsv<T>(filePath: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const records: T[] = [];
    const parser = parse({
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });

    parser.on('readable', () => {
      let record;
      while ((record = parser.read()) !== null) {
        records.push(record);
      }
    });

    parser.on('error', reject);
    parser.on('end', () => resolve(records));

    fs.createReadStream(filePath).pipe(parser);
  });
}

// ─── Main Seed Function ───────────────────────────────────────────────────────

async function seed() {
  // __dirname = server/src/scripts (ts-node) or server/dist/scripts (compiled)
  // 3 levels up → Binary Sunset/ → API/Maven+Fuzzy+Factory
  const CSV_DIR = path.resolve(
    __dirname,
    '../../../API/Maven+Fuzzy+Factory'
  );

  console.log('Loading CSV files...');

  // Load all CSVs in parallel
  const [rawOrders, rawOrderItems, rawRefunds, rawProducts, rawSessions] =
    await Promise.all([
      parseCsv<Record<string, string>>(path.join(CSV_DIR, 'orders.csv')),
      parseCsv<Record<string, string>>(path.join(CSV_DIR, 'order_items.csv')),
      parseCsv<Record<string, string>>(path.join(CSV_DIR, 'order_item_refunds.csv')),
      parseCsv<Record<string, string>>(path.join(CSV_DIR, 'products.csv')),
      parseCsv<Record<string, string>>(path.join(CSV_DIR, 'website_sessions.csv')),
    ]);

  console.log(`Loaded: ${rawOrderItems.length} order items, ${rawOrders.length} orders, ${rawSessions.length} sessions`);

  // ── Build lookup maps ──────────────────────────────────────────────────────

  const ordersMap = new Map<number, OrderRow>();
  for (const o of rawOrders) {
    ordersMap.set(Number(o.order_id), {
      order_id: Number(o.order_id),
      created_at: o.created_at,
      website_session_id: Number(o.website_session_id),
      user_id: Number(o.user_id),
      primary_product_id: Number(o.primary_product_id),
      items_purchased: Number(o.items_purchased),
      price_usd: parseFloat(o.price_usd),
      cogs_usd: parseFloat(o.cogs_usd),
    });
  }

  const productsMap = new Map<number, ProductRow>();
  for (const p of rawProducts) {
    productsMap.set(Number(p.product_id), {
      product_id: Number(p.product_id),
      created_at: p.created_at,
      product_name: p.product_name,
    });
  }

  // Refunds: keyed by order_item_id
  const refundsMap = new Map<number, RefundRow>();
  for (const r of rawRefunds) {
    refundsMap.set(Number(r.order_item_id), {
      order_item_refund_id: Number(r.order_item_refund_id),
      created_at: r.created_at,
      order_item_id: Number(r.order_item_id),
      order_id: Number(r.order_id),
      refund_amount_usd: parseFloat(r.refund_amount_usd),
    });
  }

  // Sessions: keyed by website_session_id
  // Only load sessions that are referenced by orders (performance)
  const neededSessionIds = new Set(Array.from(ordersMap.values()).map(o => o.website_session_id));
  const sessionsMap = new Map<number, SessionRow>();
  for (const s of rawSessions) {
    const sessionId = Number(s.website_session_id);
    if (neededSessionIds.has(sessionId)) {
      sessionsMap.set(sessionId, {
        website_session_id: sessionId,
        created_at: s.created_at,
        user_id: Number(s.user_id),
        is_repeat_session: s.is_repeat_session === '1',
        utm_source: s.utm_source === 'NULL' ? 'direct' : s.utm_source,
        utm_campaign: s.utm_campaign === 'NULL' ? 'direct' : s.utm_campaign,
        utm_content: s.utm_content === 'NULL' ? '' : s.utm_content,
        device_type: s.device_type as 'mobile' | 'desktop',
        http_referer: s.http_referer === 'NULL' ? '' : s.http_referer,
      });
    }
  }

  console.log(`Lookup maps built. Sessions matched: ${sessionsMap.size}`);

  // ── Join and transform ─────────────────────────────────────────────────────

  const LIMIT = 15000; // Limit to 15k rows for MongoDB M0 (512MB)
  const analyticsRows = [];

  for (let i = 0; i < Math.min(rawOrderItems.length, LIMIT); i++) {
    const item = rawOrderItems[i];
    const orderItemId = Number(item.order_item_id);
    const orderId = Number(item.order_id);
    const productId = Number(item.product_id);

    const order = ordersMap.get(orderId);
    const product = productsMap.get(productId);
    const refund = refundsMap.get(orderItemId);
    const session = order ? sessionsMap.get(order.website_session_id) : undefined;

    if (!order || !product) continue;

    const priceUsd = parseFloat(item.price_usd);
    const cogsUsd = parseFloat(item.cogs_usd);
    const itemsCount = order.items_purchased;
    const refundAmount = refund ? refund.refund_amount_usd : 0;
    const revenue = priceUsd * itemsCount;
    const profit = revenue - cogsUsd - refundAmount;
    const marginPct = revenue > 0 ? (profit / revenue) * 100 : 0;

    analyticsRows.push({
      order_item_id: orderItemId,
      order_id: orderId,
      created_at: item.created_at,
      user_id: order.user_id,

      product_id: productId,
      product_name: product.product_name,
      is_primary_item: item.is_primary_item === '1',

      website_session_id: order.website_session_id,
      device_type: session?.device_type ?? 'desktop',
      utm_source: session?.utm_source ?? 'direct',
      utm_campaign: session?.utm_campaign ?? 'direct',
      is_repeat_session: session?.is_repeat_session ?? false,

      price_usd: priceUsd,
      cogs_usd: cogsUsd,
      items_purchased: itemsCount,
      refund_amount: refundAmount,

      revenue,
      profit: parseFloat(profit.toFixed(2)),
      margin_pct: parseFloat(marginPct.toFixed(2)),
      status: getStatus(marginPct),

      is_refunded: !!refund,
    });
  }

  console.log(`Transformed ${analyticsRows.length} rows. Connecting to MongoDB...`);

  await connectDatabase();

  // ── Insert into MongoDB ────────────────────────────────────────────────────

  console.log('Clearing existing data...');
  await OrderAnalytics.deleteMany({});

  console.log('Inserting data in batches...');
  const BATCH_SIZE = 500;
  for (let i = 0; i < analyticsRows.length; i += BATCH_SIZE) {
    const batch = analyticsRows.slice(i, i + BATCH_SIZE);
    await OrderAnalytics.insertMany(batch, { ordered: false });
    process.stdout.write(`\r  Progress: ${Math.min(i + BATCH_SIZE, analyticsRows.length)}/${analyticsRows.length}`);
  }

  console.log('\nSeed complete!');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
