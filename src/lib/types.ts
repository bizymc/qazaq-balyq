export type Role = "owner" | "manager" | "worker" | "viewer";
export type LocationId = 1 | 2;

export interface Profile {
  id: string;
  login: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  can_inventory: boolean;
  current_location_id: LocationId | null;
}

export interface ProductRow {
  product_id: string;
  product_name: string;
  kind: "raw" | "processed" | "goods";
  min_stock: number;
  is_archived: boolean;
  category_id: number;
  category_name: string;
  sort_order: number;
  unit_code: string;
  unit_name: string;
  navoi_qty: number;
  esenjan_qty: number;
  on_hand_qty: number;
  in_transit_qty: number;
  network_qty: number;
}

export interface HistoryRow {
  id: number;
  created_at: string;
  operation_id: string;
  op_type: string;
  movement: string;
  location_id: LocationId;
  location_code: string;
  location_name: string;
  user_id: string;
  user_name: string;
  user_login: string;
  product_id: string;
  product_name: string;
  category_name: string;
  qty: number;
  unit_name: string;
  unit_code: string;
  entered_qty: number | null;
  entered_unit: string | null;
  unit_price: number | null;
  reason: string | null;
  supplier: string | null;
  comment: string | null;
  transfer_id: string | null;
  business_date: string;
  reversal_of: string | null;
  is_reversed: boolean;
}

export interface TransferItem {
  id: string;
  product_id: string;
  product_name: string;
  unit_name: string;
  qty_sent: number;
  qty_received: number | null;
  discrepancy: number | null;
}

export interface TransferRow {
  id: string;
  number: number;
  from_location_id: LocationId;
  to_location_id: LocationId;
  from_name: string;
  to_name: string;
  status: string;
  comment: string | null;
  created_by_name: string;
  received_by_name: string | null;
  created_at: string;
  received_at: string | null;
  receive_comment: string | null;
  items: TransferItem[];
}
