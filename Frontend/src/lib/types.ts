import type { PreferredDeliveryTime } from "./deliveryTimes";
export type Role = "superadmin" | "manager" | "saler" | "follow-up";
export interface User {
  _id: string;
  employeeId?: string | null;
  fullName: string;
  email: string;
  phone?: string;
  role: Role;
  avatar?: { url?: string };
  isActive: boolean;
  isAccountActivated: boolean;
}
// Live presence, derived server-side from Socket.IO connection state plus
// heartbeat recency - never a stored/stale flag.
export type Presence = "online" | "idle" | "offline";
export const statuses = [
  "New",
  "Scheduled",
  // Legacy - no longer reachable from the current workflow, kept only so
  // historical orders still render correctly.
  "Preparing",
  "Prepared",
  "Out For Delivery",
  "Delivered",
  "Returned",
  "Partially Returned",
  "Cancelled",
] as const;
export type Status = (typeof statuses)[number];
// Products-listing card's inventory/financial summary, aggregated
// server-side across the product's active variants only (never the whole
// catalog, never incoming quantities folded into the physical valuations).
// totalPurchaseValue/totalRetailValue/expectedGrossProfit/grossProfitMargin
// are all stripped server-side for non-admin roles (Sales Employees
// included) - absent, not zeroed, for those roles. Quantities are never
// restricted. The product's own per-unit defaultSalePrice is separate and
// stays visible to everyone - only this aggregate retail *value* is gated.
export interface ProductInventorySummary {
  totalStockQuantity: number;
  totalReservedQuantity: number;
  totalAvailableQuantity: number;
  totalIncomingQuantity: number;
  totalRetailValue?: number;
  totalPurchaseValue?: number;
  expectedGrossProfit?: number;
  grossProfitMargin?: number;
}
export interface Product {
  _id: string;
  name: string;
  modelCode: string;
  description: string;
  brand: string;
  category: string;
  costPrice?: number;
  defaultSalePrice: number;
  images: { _id?: string; url: string }[];
  primaryImageId?: string | null;
  isActive: boolean;
  inventorySummary?: ProductInventorySummary;
}
// Batch lifecycle - "قيد الوصول" (pending), "مستلم جزئياً"
// (partially_received), "تم الاستلام" (received), "ملغى" (cancelled).
export const incomingBatchStatuses = [
  "pending",
  "partially_received",
  "received",
  "cancelled",
] as const;
export type IncomingBatchStatus = (typeof incomingBatchStatuses)[number];
export interface IncomingBatch {
  _id: string;
  variant: string;
  expectedQuantity: number;
  receivedQuantity: number;
  preReservedQuantity: number;
  cancelledQuantity: number;
  // Derived (never independently stored) - remainingQuantity = expected -
  // received - cancelled; availableForPreOrder = remaining - preReserved.
  remainingQuantity: number;
  availableForPreOrder: number;
  estimatedArrivalDate: string;
  actualArrivalDate?: string | null;
  status: IncomingBatchStatus;
  isOverdue: boolean;
  notes?: string;
  createdBy?: { fullName: string } | string;
  updatedBy?: { fullName: string } | string | null;
  createdAt: string;
  updatedAt: string;
}
export interface IncomingBatchHistoryEntry {
  _id: string;
  batch: string;
  action:
    | "created"
    | "updated"
    | "received"
    | "cancelled"
    | "pre_reserved"
    | "pre_reservation_released";
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  changedBy?: { fullName: string } | null;
  reason?: string;
  note?: string;
  createdAt: string;
}
export interface Variant {
  _id: string;
  product: Product | string;
  color: string;
  size: number;
  sku?: string;
  stockQuantity: number;
  reservedQuantity: number;
  quarantinedQuantity: number;
  availableQuantity?: number;
  identityLocked?: boolean;
  isActive: boolean;
  // References a subdocument _id inside this variant's own (populated)
  // `product.images`, not a separately uploaded image - resolve the actual
  // url via the `variantImage()` helper in lib/utils.ts.
  imageId?: string | null;
  // Derived from this variant's own active IncomingBatch records - always
  // present on responses that return a variant (section 4), computed
  // server-side, never recomputed on the Frontend.
  incomingQuantity?: number;
  preReservedQuantity?: number;
  availableForPreOrder?: number;
  incomingBatchCount?: number;
  nearestEstimatedArrivalDate?: string | null;
  overdueIncomingBatches?: number;
}
export interface Customer {
  name: string;
  phone: string;
  // Optional secondary mobile number.
  secondaryPhone?: string;
  instagramUsername?: string;
  governorate?: string;
  city?: string;
  nearestLandmark?: string;
  // Superseded by nearestLandmark; still present (and still rendered where
  // read) on orders created before this field existed. Never collected for
  // new or edited orders.
  address?: string;
}
export type ReservationSource = "physical" | "incoming";
export interface OrderItem {
  _id: string;
  product?: Product | string;
  // Populated with just `{_id, imageId}` on order list/detail responses -
  // still a bare id string anywhere else (e.g. inside a form's own values).
  variant: string | Pick<Variant, "_id" | "imageId">;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  dispatchedQuantity: number;
  deliveredQuantity: number;
  returnedQuantity: number;
  // "physical" (default - absent on every order created before this
  // feature existed, treat as "physical") reserves real stock in full at
  // creation. "incoming" pre-reserves against `incomingBatch` instead, and
  // only becomes real physical stock gradually as that batch is received -
  // see `physicalReservedQuantity` below.
  reservationSource?: ReservationSource;
  // Populated with `{_id, estimatedArrivalDate, status}` on the order list/
  // detail responses when `reservationSource === "incoming"` - a bare id
  // string otherwise. Always absent for a "physical" item.
  incomingBatch?:
    | (Pick<IncomingBatch, "_id" | "estimatedArrivalDate" | "status">)
    | string
    | null;
  // How much of `quantity` is currently backed by real physical stock.
  // Always equals `quantity` for a "physical" item. Absent on an order
  // created before this feature existed - treat exactly like the backend
  // does, as equal to `quantity` (fully reserved), never 0.
  physicalReservedQuantity?: number;
  productSnapshot: {
    name: string;
    modelCode: string;
    color: string;
    size: number;
    sku?: string;
  };
}
// Computed fresh by the Backend on every read (never stored) - a separate
// indicator layered on top of the order's own lifecycle `status`, never a
// new status value itself (section 8).
export interface FulfillmentStatus {
  awaiting: boolean;
  label: string | null;
  items: {
    orderItem: string;
    variant: string;
    quantity: number;
    physicalReservedQuantity: number;
    awaitingQuantity: number;
    reservationSource: ReservationSource;
    incomingBatch: Pick<IncomingBatch, "_id" | "estimatedArrivalDate" | "status"> | string | null;
    estimatedArrivalDate: string | null;
  }[];
  nearestEstimatedArrivalDate: string | null;
}
// Computed fresh by the Backend from the order's current customer data on
// every read - never stored, so it can't go stale. `supported: false` means
// Al-Waseet has no verified city for this governorate (e.g. حلبجة) - never
// a guessed fallback.
export interface ShippingMapping {
  supported: boolean;
  governorate: string | null;
  cityId: string | null;
  cityName: string | null;
  normalizedMobile: string | null;
  normalizedMobile2: string | null;
}
export type IntegrationStatus =
  | "not_registered"
  | "registering"
  | "registered"
  | "failed"
  | "pending_unconfirmed";
// Pure business-rule check, computed fresh server-side on every read - the
// single source of truth for "can this order register a shipment right
// now," with the exact Arabic reasons when it can't. Never recomputed or
// second-guessed on the Frontend.
export interface ShippingEligibility {
  eligible: boolean;
  reasons: string[];
}
// Persisted only once a staff member picks a region (setShippingLocation).
// The raw qr_link never reaches the Frontend (see `hasReceipt` below) -
// printing goes through the Backend's own receipt-proxy route instead.
export interface OrderShipping {
  provider?: "alwaseet";
  cityId?: string | null;
  cityName?: string | null;
  regionId?: string | null;
  regionName?: string | null;
  packageSizeId?: string | null;
  packageSizeLabel?: string | null;
  integrationStatus: IntegrationStatus;
  externalOrderId?: string | null;
  hasReceipt?: boolean;
  externalStatus?: string | null;
  externalStatusId?: number | null;
  lastSyncedAt?: string | null;
  registeringBy?: string | null;
  registeredBy?: Pick<User, "_id" | "fullName"> | string | null;
  registeredAt?: string | null;
  lastError?: { message?: string | null; at?: string | null } | null;
  // Al-Waseet's own financial breakdown from registration, for
  // reconciliation display only - absent entirely for a role that can't
  // view financials (see orderHelper.serialize). Never a confirmed final
  // settlement on its own.
  providerFinancials?: {
    price?: number | null;
    companyPrice?: number | null;
    merchantPrice?: number | null;
    cashFee?: number | null;
    cityFees?: number | null;
    pickupId?: string | null;
    merchantCreatedAt?: string | null;
  } | null;
}
export interface AlwaseetCity {
  id: string;
  city_name: string;
}
export interface AlwaseetRegion {
  id: string;
  region_name: string;
}
export type AlwaseetConnectionStatus =
  | "not_configured"
  | "never_run"
  | "ok"
  | "permission_denied"
  | "error";
export interface AlwaseetSyncStatus {
  configured: boolean;
  enabled: boolean;
  connectionStatus: AlwaseetConnectionStatus;
  intervalMs: number;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  lastSyncChecked: number;
  lastSyncIssuesCreated: number;
  lastSyncIssuesUpdated: number;
  lastSyncFailed: number;
  lastSyncError: { message?: string | null; code?: string | null } | null;
}
export interface AlwaseetPackageSize {
  id: string;
  size: string;
}
export interface Order {
  _id: string;
  orderNumber: string;
  customer: Customer;
  // The CRM customer profile this order is linked to - always present on
  // the raw Mongoose document (set at creation/edit by order.helper.js)
  // but only meaningful as a link target once the Customer CRM feature
  // exists; null for an order whose customer lookup/creation failed.
  customerRef?: string | null;
  items: OrderItem[];
  status: Status;
  totalAmount: number;
  deliveryFee: number;
  discount: number;
  notes: string;
  // Absent on orders created before this field existed; treat as
  // "unspecified" (the backend applies that same default on read).
  preferredDeliveryTime?: PreferredDeliveryTime;
  createdAt: string;
  // Populated with `{_id, fullName, avatar}` on both the orders list and
  // order detail responses, for the "Created By" column/badge - preserved
  // permanently (section 2: Order Ownership) regardless of who later
  // edits/cancels/ships the order. A bare id string is still possible for
  // any order fetched through a path that doesn't populate it.
  createdBy: string | Pick<User, "_id" | "fullName" | "avatar">;
  followUpCompleted?: boolean;
  deliveredAmount?: number;
  returnedAmount?: number;
  // Always reflects the CURRENT (latest) schedule - only meaningful while
  // status is "Scheduled"; a reschedule overwrites these in place, with
  // earlier schedule events still recoverable from the order's history.
  scheduledFor?: string | null;
  schedulingReason?: string | null;
  schedulingNote?: string | null;
  // Populated with just `{_id, fullName}` on the order detail response.
  scheduledBy?: string | Pick<User, "_id" | "fullName"> | null;
  // Present only on the Orders list response - a bounded, single
  // aggregation over the current page (never per-row), null when the
  // order has no unresolved issues.
  issuesSummary?: {
    unresolvedCount: number;
    highestPriority: IssuePriority | null;
  } | null;
  // Always present on the order detail response (computed, see above).
  shippingMapping?: ShippingMapping;
  // Present only once a shipping location has been set for this order.
  shipping?: OrderShipping | null;
  // Always present (computed server-side) - see ShippingEligibility above.
  shippingEligibility?: ShippingEligibility;
  // Always present (computed server-side, never stored) - see
  // FulfillmentStatus above.
  fulfillmentStatus?: FulfillmentStatus;
}
export interface History {
  _id: string;
  // Present (and both populated) only for an order-status transition -
  // absent for an issue-activity entry (`kind === "issue"`), which uses
  // `label`/`issueNumber`/`issueAction` instead.
  fromStatus?: Status;
  toStatus?: Status;
  // null (never a fictional employee) for a provider-driven automatic
  // issue event (`source === "alwaseet"`) - attribute those to "واسعيت"
  // by checking `source` below, not by falling back to a generic label.
  changedBy?: Pick<User, "fullName" | "avatar"> | null;
  createdAt: string;
  reason?: string;
  note?: string;
  // Absent on history recorded before this field existed - treat as
  // "forward", matching the backend's own default.
  direction?: "forward" | "backward";
  // Set only for an issue-activity entry merged into this same
  // chronological feed server-side (section 6) - never for an order
  // status-transition entry.
  kind?: "issue";
  issueId?: string;
  issueNumber?: string;
  issueAction?:
    | "created"
    | "started_follow_up"
    | "note_added"
    | "resolved"
    | "reopened"
    | "alwaseet_detected"
    | "alwaseet_notes_updated"
    | "alwaseet_delivery_failed"
    | "alwaseet_customer_refused"
    | "alwaseet_return_status";
  // Present on every issue-kind entry - "alwaseet" ones are never
  // attributed to a human (see `changedBy` above).
  source?: IssueSource;
  label?: string;
  resolution?: string;
}
export const issueTypes = [
  "DELIVERY_DELAY",
  "CUSTOMER_NOT_RESPONDING",
  "COURIER_ISSUE",
  "PRODUCT_ERROR",
  "SIZE_ISSUE",
  "COLOR_ISSUE",
  "AMOUNT_ISSUE",
  "PRODUCT_DAMAGE",
  "CUSTOMER_COMPLAINT",
  "OTHER",
] as const;
export type IssueType = (typeof issueTypes)[number];
export const issuePriorities = ["normal", "high", "urgent"] as const;
export type IssuePriority = (typeof issuePriorities)[number];
export const issueStatuses = ["open", "in_progress", "resolved"] as const;
export type IssueStatus = (typeof issueStatuses)[number];
// "internal" - filed by hand through the existing issue-management UI.
// "alwaseet" - automatically imported from a delivery-driver note or a
// verified Al-Waseet status transition - never created manually.
export const issueSources = ["internal", "alwaseet"] as const;
export type IssueSource = (typeof issueSources)[number];
export interface IssueEvent {
  _id: string;
  action:
    | "created"
    | "started_follow_up"
    | "note_added"
    | "resolved"
    | "reopened"
    | "alwaseet_detected"
    | "alwaseet_notes_updated"
    | "alwaseet_delivery_failed"
    | "alwaseet_customer_refused"
    | "alwaseet_return_status";
  note?: string;
  resolution?: string;
  // null (never a fictional employee) for every "alwaseet_*" action.
  performedBy?: Pick<User, "fullName" | "avatar"> | null;
  createdAt: string;
}
export interface OrderIssue {
  _id: string;
  order: string;
  issueNumber: string;
  type: IssueType;
  description: string;
  priority: IssuePriority;
  status: IssueStatus;
  attachments: { url: string; name?: string }[];
  source: IssueSource;
  sourceType: "manual" | "automatic";
  // Present only on an "alwaseet" issue - the shipment identity/status
  // snapshot at the moment this issue was first detected.
  externalShipmentId?: string | null;
  externalStatus?: string | null;
  externalStatusId?: string | null;
  providerUpdatedAt?: string | null;
  syncedAt?: string | null;
  // null (never a fictional employee) for an "alwaseet" issue.
  createdBy?: Pick<User, "fullName" | "avatar"> | string | null;
  resolvedBy?: Pick<User, "fullName" | "avatar"> | string | null;
  resolvedAt?: string | null;
  resolution?: string | null;
  events: IssueEvent[];
  createdAt: string;
  updatedAt: string;
}
export interface IssueOrderRow {
  order: Order;
  issueCount: number;
  unresolvedCount: number;
  highestUnresolvedPriority: IssuePriority | null;
  hasAlwaseetSource: boolean;
}
export interface IssuesStats {
  totalOrders: number;
  unresolvedOrders: number;
}
export interface Movement {
  _id: string;
  type: string;
  quantity: number;
  reason?: string;
  createdAt: string;
  variant?: Variant;
  performedBy?: { fullName: string };
  order?: { _id: string; orderNumber: string } | string;
}
export interface OrderStats {
  totalOrders: number;
  newOrders: number;
  scheduledOrders: number;
  preparingOrders: number;
  preparedOrders: number;
  dispatchedOrders: number;
  deliveredOrders: number;
  returnedOrders: number;
  partiallyReturnedOrders: number;
  cancelledOrders: number;
  totalOrderedUnits: number;
  cancellationRate: number;
  returnRate: number;
  // Stripped by the backend for the follow-up role, same financial-
  // visibility rule as DashboardStatistics above.
  totalOrderValue?: number;
  deliveredRevenue?: number;
  averageDeliveredOrderValue?: number;
}
export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}
export interface DashboardStatistics {
  totalOrders: number;
  newOrders: number;
  preparingOrders: number;
  preparedOrders: number;
  outForDeliveryOrders: number;
  deliveredOrders: number;
  returnedOrders: number;
  partiallyReturnedOrders: number;
  cancelledOrders: number;
  returnRate: number;
  // Stripped by the backend for the follow-up role (audit finding H-1) -
  // only superadmin/manager/saler receive these.
  deliveredItemValue?: number;
  totalOrderValue?: number;
  returnedValue?: number;
  // Realized profit on delivered items (net of returns), never the
  // separate *expected* profit on incoming/not-yet-sold stock
  // (InventorySummary.expectedIncomingGrossProfit below). Same
  // financial-visibility rule as the fields above.
  realizedGrossProfit?: number;
  realizedGrossProfitMargin?: number;
}
export interface DashboardOverview {
  statistics: DashboardStatistics;
  today: {
    orders: number;
    deliveredItemValue?: number;
    returnedValue?: number;
  };
  inventory: { lowStockVariants: number; outOfStockVariants: number } | null;
  period: {
    from: string | null;
    to: string | null;
    basis: string;
    timezone: string;
  };
}
export interface DailySales {
  date: string;
  orders: number;
  soldQuantity: number;
  returnedQuantity: number;
  revenue?: number;
  returnedValue?: number;
}
export interface TopSalesRow {
  _id:
    | {
        product: string;
        name: string;
        modelCode: string;
        // Top Models only - the product's own current images/primaryImageId,
        // in the exact shape primaryImage() (lib/utils.ts) already expects.
        // Absent entirely for a product deleted since the sale.
        images?: { _id?: string; url: string }[];
        primaryImageId?: string | null;
      }
    | string
    | number;
  soldQuantity: number;
  returnedQuantity: number;
  revenue?: number;
}
export interface SalesCharts {
  period: {
    from: string;
    to: string;
    days: number;
    basis: string;
    timezone: string;
  };
  summary: {
    orders: number;
    soldQuantity: number;
    returnedQuantity: number;
    revenue?: number;
    returnedValue?: number;
  };
  dailySales: DailySales[];
  topModels: TopSalesRow[];
  topColors: TopSalesRow[];
  topSizes: TopSalesRow[];
}
// Section 10/8 - product/inventory summary, extended with incoming
// figures kept strictly separate from physical stock and realized sales.
// Cost/retail/profit fields are stripped server-side for a role that
// can't view financials, same rule as every other cost/revenue field.
export interface InventorySummary {
  totalPhysicalStock: number;
  totalReservedPhysical: number;
  totalAvailablePhysical: number;
  totalIncomingStock: number;
  totalPreReservedStock: number;
  totalAvailableIncomingStock: number;
  incomingBatchCount: number;
  nearestEstimatedArrivalDate: string | null;
  overdueIncomingBatches: number;
  expectedIncomingCostValue?: number;
  expectedIncomingRetailValue?: number;
  expectedIncomingGrossProfit?: number;
}
// Overview's "التوزيع الجغرافي للطلبات" (geographic distribution) section -
// `governorates` always has all 19 canonical governorates, zero-order ones
// included, ranked by totalOrders descending.
export interface GovernorateOrderStats {
  governorate: string;
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  percentage: number;
}
export interface GovernorateDistribution {
  totalOrders: number;
  governoratesWithOrders: number;
  topGovernorate: string | null;
  topGovernoratePercentage: number;
  governorates: GovernorateOrderStats[];
  period: {
    from: string | null;
    to: string | null;
    basis: string;
    timezone: string;
  };
}
// Overview's "أداء الموظفين" section - admin-only (superadmin/manager); the
// Backend returns `data: null` for any other role rather than a redacted
// shape, so the Frontend simply omits the section instead of rendering an
// error for it.
export interface EmployeePerformanceEntry {
  _id: string;
  fullName: string;
  role: Role;
  avatar: string | null;
  unitsSold: number;
  deliveredOrders: number;
  returnedUnits: number;
  percentage: number;
}
export interface EmployeePerformance {
  totalUnitsSold: number;
  topEmployeeId: string | null;
  employees: EmployeePerformanceEntry[];
  period: {
    from: string | null;
    to: string | null;
    basis: string;
    timezone: string;
  };
}
// Team Members (/users) page - the roster list itself is already
// superadmin/manager-only (see Users.tsx's route guard), so every row
// here carries live presence alongside the existing User fields.
export interface TeamMember extends User {
  presence: Presence;
}
// Team Members badge modal's session/activity data - fetched on demand per
// member when their card's modal opens, never preloaded for the whole
// roster. Purely identity/session data - no sales figures here, those stay
// in the Overview dashboard's separate, unrelated Employee Performance
// section.
export type SessionEndReason = "manual" | "superseded" | "expired";
export interface SessionHistoryEntry {
  loginAt: string;
  logoutAt: string | null;
  reason: SessionEndReason | null;
  ongoing: boolean;
  durationSeconds: number;
  activeDurationSeconds: number;
}
export interface UserSessionDetail {
  employeeId: string | null;
  fullName: string;
  avatar: string | null;
  presence: Presence;
  lastLogin: { at: string } | null;
  lastLogout: { at: string; reason: SessionEndReason } | null;
  currentSession: SessionHistoryEntry | null;
  lastSession: SessionHistoryEntry | null;
  activeWorkingTimeSeconds: number;
  recentSessions: SessionHistoryEntry[];
}
export interface Response<T> {
  success: boolean;
  data: T;
  message?: string;
  pagination?: Pagination;
}
// ==================== Customer CRM ====================
// Named CustomerProfile, not Customer - that name is already taken above
// by the order's embedded customer SNAPSHOT (Order.customer), a distinct,
// unrelated shape (no _id, no stats, frozen at order-placement time).
export interface CustomerProfile {
  _id: string;
  normalizedPhone: string;
  secondaryPhone: string | null;
  name: string | null;
  username: string | null;
  governorate: string | null;
  city: string | null;
  nearestLandmark: string | null;
  notes: string;
  createdAt: string;
  // Official Al-Waseet identifiers, distinct from the plain governorate/
  // city labels above - always kept in sync with the most recently
  // resolved shipping selection (never a guess). null for a customer whose
  // governorate has no Al-Waseet mapping, or whose shipping has never
  // been resolved yet.
  alwaseetCityId: string | null;
  alwaseetCityName: string | null;
  alwaseetRegionId: string | null;
  alwaseetRegionName: string | null;
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  netUnits: number;
  // Stripped by the backend for the follow-up role (same financial-
  // visibility rule as OrderStats/DashboardStatistics above).
  merchandiseAmount?: number;
  discountTotal?: number;
  deliveryFeeTotal?: number;
  firstPurchaseAt: string | null;
  lastPurchaseAt: string | null;
  loyaltyTier: string;
  loyaltyLabel: string;
}
export interface CustomerStatsOverview {
  totalCustomers: number;
  newCustomers: number;
  returningCustomers: number;
  vipCustomers: number;
  totalCustomerPurchases?: number;
  averageOrderValue?: number;
}
export type CustomerSegment = "all" | "1" | "2" | "3" | "4" | "5" | "6+";
export interface CustomerStats {
  overview: CustomerStatsOverview;
  segments: Record<CustomerSegment, number>;
}
export interface CustomerPreferenceRow {
  value: string | number;
  count: number;
}
export interface CustomerPreferences {
  sizes: CustomerPreferenceRow[];
  colors: CustomerPreferenceRow[];
  models: CustomerPreferenceRow[];
}
export interface CustomerHistoryChange {
  field: string;
  from: unknown;
  to: unknown;
}
export interface CustomerHistoryEntry {
  _id: string;
  customer: string;
  changedBy: { _id: string; fullName: string; email: string; role: Role } | null;
  changes: CustomerHistoryChange[];
  note: string;
  createdAt: string;
}
