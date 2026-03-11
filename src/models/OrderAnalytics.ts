import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderAnalytics extends Document {
  order_item_id: number;
  order_id: number;
  created_at: string;
  user_id: number;

  // Product
  product_id: number;
  product_name: string;
  is_primary_item: boolean;

  // Session
  website_session_id: number;
  device_type: 'mobile' | 'desktop';
  utm_source: string;
  utm_campaign: string;
  is_repeat_session: boolean;

  // Financials (price_usd is editable by users)
  price_usd: number;
  cogs_usd: number;
  items_purchased: number;
  refund_amount: number;

  // Calculated at seed time (recalculated client-side on edit)
  revenue: number;
  profit: number;
  margin_pct: number;
  status: 'excellent' | 'good' | 'warning' | 'loss';

  // Booleans
  is_refunded: boolean;
}

const OrderAnalyticsSchema = new Schema<IOrderAnalytics>(
  {
    order_item_id: { type: Number, required: true, unique: true, index: true },
    order_id: { type: Number, required: true, index: true },
    created_at: { type: String, required: true },
    user_id: { type: Number, required: true },

    product_id: { type: Number, required: true },
    product_name: { type: String, required: true },
    is_primary_item: { type: Boolean, default: true },

    website_session_id: { type: Number, required: true },
    device_type: { type: String, enum: ['mobile', 'desktop'], required: true },
    utm_source: { type: String, default: 'direct' },
    utm_campaign: { type: String, default: 'direct' },
    is_repeat_session: { type: Boolean, default: false },

    price_usd: { type: Number, required: true },
    cogs_usd: { type: Number, required: true },
    items_purchased: { type: Number, default: 1 },
    refund_amount: { type: Number, default: 0 },

    revenue: { type: Number, required: true },
    profit: { type: Number, required: true },
    margin_pct: { type: Number, required: true },
    status: { type: String, enum: ['excellent', 'good', 'warning', 'loss'], required: true },

    is_refunded: { type: Boolean, default: false },
  },
  {
    collection: 'order_analytics',
    timestamps: false,
  }
);

export const OrderAnalytics = mongoose.model<IOrderAnalytics>('OrderAnalytics', OrderAnalyticsSchema);
