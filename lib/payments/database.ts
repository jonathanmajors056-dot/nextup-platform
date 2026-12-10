import type { Order } from "./core";
type Table<Row> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};
type Attempt = {
  payment_id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
  amount_refunded: number;
  purchased_at: string | null;
  updated_at: string;
};
type Entitlement = {
  user_id: string;
  product_id: string;
  mode: string;
  order_id: string;
  payment_id: string;
  active: boolean;
  purchased_at: string;
};
type Material = {
  id: string;
  title: string;
  subject: string;
  description: string;
  preview_questions: string[];
  storage_path: string;
  published: boolean;
  created_at: string;
};
type Inbox = {
  event_id: string;
  body_hash: string;
  event_type: string;
  payment_id: string;
  mode: string;
  created_at: string;
  processed_at: string | null;
  last_attempt_at: string | null;
  failed: boolean;
};
export type PaymentDatabase = {
  public: {
    Tables: {
      payment_orders: Table<
        Order & {
          updated_at: string;
          reconciled_at: string | null;
          reconciliation_error: boolean;
        }
      >;
      payment_attempts: Table<Attempt>;
      premium_entitlements: Table<Entitlement>;
      premium_materials: Table<Material>;
      payment_webhook_inbox: Table<Inbox>;
      payment_webhook_events: Table<{
        event_id: string;
        body_hash: string;
        event_type: string;
        processed_at: string;
      }>;
    };
    Views: Record<string, never>;
    Functions: {
      reserve_payment_order: {
        Args: { p_user: string; p_mode: string; p_key: string };
        Returns: { order: Order; claimed: boolean };
      };
      apply_verified_payment: {
        Args: {
          p_order: string;
          p_payment: unknown;
          p_event: string | null;
          p_hash: string | null;
          p_type: string | null;
        };
        Returns: undefined;
      };
      payment_admin_metrics: {
        Args: { p_mode: string };
        Returns: Record<string, number>;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
