
const Order = require("../models/order.model");
const ProductVariant = require("../models/productVariant.model");
const User = require("../models/user.model");
const SessionLog = require("../models/sessionLog.model");
const orderHelper = require("./order.helper");
const sessionHelper = require("../helpers/session.helper");
const { IRAQI_GOVERNORATES } = require("../config/governorates");

// ==================== Dashboard Helper ====================

class DashboardHelper {
  // ==================== Date Range ====================

  getDateRange = ({ from, to } = {}) => {
    const parseDate = (value, endOfDay = false) => {
      if (!value) return null;

      const date = new Date(
        `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+03:00`
      );

      if (Number.isNaN(date.getTime())) {
        throw Object.assign(new Error("تاريخ غير صالح"), {
          statusCode: 400,
        });
      }

      return date;
    };

    const start = parseDate(from);
    const end = parseDate(to, true);

    if (start && end && start > end) {
      throw Object.assign(
        new Error("لا يمكن أن يكون تاريخ البداية بعد تاريخ النهاية"),
        { statusCode: 400 }
      );
    }

    // Unlike sales-charts (capped at 366 days via getChartPeriod), an
    // explicit from/to here had no upper bound at all, letting any
    // role request an open-ended range (e.g. 30 years) that forces a
    // full collection scan on every call (audit finding M-7).
    if (start && end && end - start > 366 * 86400000) {
      throw Object.assign(
        new Error("يجب ألا يتجاوز نطاق التاريخ 366 يومًا"),
        { statusCode: 400 }
      );
    }

    return { start, end };
  };

  // ==================== Today Range ====================

  getTodayRange = () => {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Baghdad",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

    const parts = Object.fromEntries(
      formatter
        .formatToParts(new Date())
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value])
    );

    return this.getDateRange({
      from: `${parts.year}-${parts.month}-${parts.day}`,
      to: `${parts.year}-${parts.month}-${parts.day}`,
    });
  };

  // ==================== Financial Visibility ====================
  // Audit finding H-1: follow-up has no ownership restriction in
  // orderHelper.scope(), so without this check it saw confirmed
  // revenue/returned value across the whole company instead of just
  // the operational counts its role needs.

  canViewDashboardFinancials = (user) =>
    ["superadmin", "manager", "saler"].includes(user?.role);

  redactOverviewFinancials = (user, overview) => {
    if (this.canViewDashboardFinancials(user)) return overview;

    const {
      deliveredItemValue,
      totalOrderValue,
      returnedValue,
      realizedGrossProfit,
      realizedGrossProfitMargin,
      ...operationalStatistics
    } = overview.statistics;

    const { deliveredItemValue: _today, returnedValue: __today, ...operationalToday } =
      overview.today;

    return {
      ...overview,
      statistics: operationalStatistics,
      today: operationalToday,
    };
  };

  redactSalesChartFinancials = (user, charts) => {
    if (this.canViewDashboardFinancials(user)) return charts;

    const stripMoney = ({ revenue, returnedValue, ...rest }) => rest;

    return {
      ...charts,
      summary: stripMoney(charts.summary),
      dailySales: charts.dailySales.map(stripMoney),
      topModels: charts.topModels.map(stripMoney),
      topColors: charts.topColors.map(stripMoney),
      topSizes: charts.topSizes.map(stripMoney),
    };
  };

  // ==================== Build Order Match ====================

  buildOrderMatch = (user, range = {}) => {
    const scope = orderHelper.scope(user);
    const { start, end } = range;

    const match = { ...scope };

    if (start || end) {
      match.createdAt = {};

      if (start) match.createdAt.$gte = start;
      if (end) match.createdAt.$lte = end;
    }

    return match;
  };

  // ==================== Order Statistics ====================

  getOrderStatistics = async (user, range) => {
    const match = this.buildOrderMatch(user, range);

    const [result] = await Order.aggregate([
      { $match: match },
      // Per-order historical cost of the items actually delivered - the
      // same deliveredQuantity used for deliveredAmount, multiplied by
      // each item's own unitCost snapshot (never the product's current
      // cost - see order.helper.js's "Historical Cost Snapshot"). A
      // pre-cost-tracking legacy item can have unitCost === null; $ifNull
      // treats that as 0 rather than throwing, so profit is understated
      // (not crashed) for those few historical orders instead of blocked.
      {
        $addFields: {
          deliveredCost: {
            $reduce: {
              input: "$items",
              initialValue: 0,
              in: {
                $add: [
                  "$$value",
                  {
                    $multiply: [
                      "$$this.deliveredQuantity",
                      { $ifNull: ["$$this.unitCost", 0] },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalOrderValue: { $sum: "$totalAmount" },
          // Item value only - no discount/delivery-fee proration, matching
          // Order.deliveredAmount's own documented semantics (README.md).
          // Named deliveredItemValue, not "revenue", so a dashboard reader
          // doesn't mistake it for actual cash collected (audit finding M-6).
          deliveredItemValue: { $sum: "$deliveredAmount" },
          deliveredCost: { $sum: "$deliveredCost" },
          returnedValue: { $sum: "$returnedAmount" },
          newOrders: {
            $sum: { $cond: [{ $eq: ["$status", "New"] }, 1, 0] },
          },
          preparingOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Preparing"] }, 1, 0] },
          },
          preparedOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Prepared"] }, 1, 0] },
          },
          outForDeliveryOrders: {
            $sum: {
              $cond: [{ $eq: ["$status", "Out For Delivery"] }, 1, 0],
            },
          },
          deliveredOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] },
          },
          returnedOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Returned"] }, 1, 0] },
          },
          partiallyReturnedOrders: {
            $sum: {
              $cond: [{ $eq: ["$status", "Partially Returned"] }, 1, 0],
            },
          },
          cancelledOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
          },
        },
      },
    ]);

    const stats = result || {
      totalOrders: 0,
      totalOrderValue: 0,
      deliveredItemValue: 0,
      deliveredCost: 0,
      returnedValue: 0,
      newOrders: 0,
      preparingOrders: 0,
      preparedOrders: 0,
      outForDeliveryOrders: 0,
      deliveredOrders: 0,
      returnedOrders: 0,
      partiallyReturnedOrders: 0,
      cancelledOrders: 0,
    };

    const returnedCount =
      stats.returnedOrders + stats.partiallyReturnedOrders;

    // Realized gross profit - delivered items actually sold (net of
    // returns, via deliveredQuantity - see getEmployeePerformance's own
    // comment on why that field is already return-adjusted), never the
    // *expected* profit on incoming/not-yet-sold stock
    // (incomingInventory.helper.js's expectedIncomingGrossProfit is a
    // completely separate figure - don't conflate the two).
    const { deliveredCost, ...statsWithoutCost } = stats;
    const realizedGrossProfit = stats.deliveredItemValue - deliveredCost;

    return {
      ...statsWithoutCost,
      returnRate:
        stats.totalOrders > 0
          ? Number(
              ((returnedCount / stats.totalOrders) * 100).toFixed(2)
            )
          : 0,
      realizedGrossProfit,
      realizedGrossProfitMargin:
        stats.deliveredItemValue > 0
          ? Number(
              ((realizedGrossProfit / stats.deliveredItemValue) * 100).toFixed(2)
            )
          : 0,
    };
  };

  // ==================== Low Stock Statistics ====================

  getLowStockStatistics = async (threshold = 5) => {
    const [result] = await ProductVariant.aggregate([
      { $match: { isActive: true } },
      {
        $addFields: {
          availableQuantity: {
            $subtract: ["$stockQuantity", "$reservedQuantity"],
          },
        },
      },
      {
        $match: {
          availableQuantity: { $lte: threshold },
        },
      },
      {
        $group: {
          _id: null,
          lowStockVariants: { $sum: 1 },
          outOfStockVariants: {
            $sum: {
              $cond: [{ $lte: ["$availableQuantity", 0] }, 1, 0],
            },
          },
        },
      },
    ]);

    return result || {
      lowStockVariants: 0,
      outOfStockVariants: 0,
    };
  };

  // ==================== Dashboard Overview ====================

  getOverview = async (user, filters = {}) => {
    const range = this.getDateRange(filters);
    const todayRange = this.getTodayRange();

    const [statistics, today, inventory] = await Promise.all([
      this.getOrderStatistics(user, range),
      this.getOrderStatistics(user, todayRange),
      orderHelper.isAdmin(user)
        ? this.getLowStockStatistics()
        : Promise.resolve(null),
    ]);

    return this.redactOverviewFinancials(user, {
      statistics,
      today: {
        orders: today.totalOrders,
        deliveredItemValue: today.deliveredItemValue,
        returnedValue: today.returnedValue,
      },
      inventory,
      period: {
        from: filters.from || null,
        to: filters.to || null,
        basis: "order_created_at",
        timezone: "Asia/Baghdad",
      },
    });
  };


  // ==================== Build Governorate Rows ====================
  // Pure - merges the aggregation's sparse rows (one per governorate that
  // actually has at least one matching order) onto the full canonical
  // governorate list, so every governorate is represented (zero-order ones
  // included), then computes each one's percentage of the total. Kept
  // separate from the $group call itself so this merge/percentage logic is
  // unit-testable without a database, same as getDateRange/getChartPeriod.
  //
  // `totalOrders` here is the sum across the 19 canonical governorates
  // only - an order whose customer.governorate is missing or a legacy
  // free-text value (order.model.js tolerates both) has nowhere to be
  // placed on the map, so it is excluded from both the per-governorate
  // rows and this total. It is still counted in the Overview's own
  // statistics.totalOrders (a different, broader total).

  buildGovernorateRows = (aggregatedRows) => {
    const byGovernorate = new Map(aggregatedRows.map((row) => [row._id, row]));

    const governorates = IRAQI_GOVERNORATES.map((name) => {
      const row = byGovernorate.get(name);

      return {
        governorate: name,
        totalOrders: row?.totalOrders ?? 0,
        deliveredOrders: row?.deliveredOrders ?? 0,
        cancelledOrders: row?.cancelledOrders ?? 0,
        returnedOrders: row?.returnedOrders ?? 0,
      };
    });

    const totalOrders = governorates.reduce((sum, g) => sum + g.totalOrders, 0);

    const ranked = governorates
      .map((g) => ({
        ...g,
        percentage:
          totalOrders > 0
            ? Number(((g.totalOrders / totalOrders) * 100).toFixed(2))
            : 0,
      }))
      .sort(
        (a, b) =>
          b.totalOrders - a.totalOrders ||
          a.governorate.localeCompare(b.governorate, "ar"),
      );

    const top = ranked[0] && ranked[0].totalOrders > 0 ? ranked[0] : null;

    return {
      totalOrders,
      governoratesWithOrders: ranked.filter((g) => g.totalOrders > 0).length,
      topGovernorate: top?.governorate ?? null,
      topGovernoratePercentage: top?.percentage ?? 0,
      governorates: ranked,
    };
  };

  // ==================== Governorate Distribution ====================
  // Single aggregation (no per-governorate queries - "avoid unnecessary
  // database queries") grouping all orders matching the same scope/date
  // rules as getOrderStatistics by customer.governorate, counting
  // delivered/cancelled/returned alongside the total. Counts are computed
  // across every matching order server-side, not just a paginated slice.

  getGovernorateDistribution = async (user, filters = {}) => {
    const range = this.getDateRange(filters);
    const match = this.buildOrderMatch(user, range);

    const rows = await Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$customer.governorate",
          totalOrders: { $sum: 1 },
          deliveredOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] },
          },
          cancelledOrders: {
            $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
          },
          returnedOrders: {
            $sum: {
              $cond: [
                { $in: ["$status", ["Returned", "Partially Returned"]] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    return {
      ...this.buildGovernorateRows(rows),
      period: {
        from: filters.from || null,
        to: filters.to || null,
        basis: "order_created_at",
        timezone: "Asia/Baghdad",
      },
    };
  };

  // ==================== Build Employee Performance Rows ====================
  // Pure - merges the aggregation's sparse rows (one per employee who has
  // created at least one matching order) onto the FULL employee roster, so
  // every employee is represented (zero-sales ones included), then ranks by
  // net units sold and computes each one's percentage of the total. Kept
  // separate from the $group call itself, same reasoning as
  // buildGovernorateRows - unit-testable without a database.

  buildEmployeePerformanceRows = (employees, aggregatedRows) => {
    const byEmployee = new Map(
      aggregatedRows.map((row) => [String(row._id), row]),
    );

    const ranked = employees
      .map((employee) => {
        const row = byEmployee.get(String(employee._id));

        return {
          _id: String(employee._id),
          employeeId: employee.employeeId ?? null,
          fullName: employee.fullName,
          role: employee.role,
          avatar: employee.avatar?.url || null,
          presence: sessionHelper.presenceFor(employee._id, employee.lastActivityAt),
          unitsSold: row?.unitsSold ?? 0,
          deliveredOrders: row?.deliveredOrders ?? 0,
          returnedUnits: row?.returnedUnits ?? 0,
        };
      })
      .sort(
        (a, b) =>
          b.unitsSold - a.unitsSold ||
          a.fullName.localeCompare(b.fullName, "ar"),
      );

    const totalUnitsSold = ranked.reduce((sum, e) => sum + e.unitsSold, 0);

    const withPercentage = ranked.map((e) => ({
      ...e,
      percentage:
        totalUnitsSold > 0
          ? Number(((e.unitsSold / totalUnitsSold) * 100).toFixed(2))
          : 0,
    }));

    const top =
      withPercentage[0] && withPercentage[0].unitsSold > 0
        ? withPercentage[0]
        : null;

    return {
      totalUnitsSold,
      topEmployeeId: top?._id ?? null,
      employees: withPercentage,
    };
  };

  // ==================== Employee Sales Performance ====================
  // Admin-only, same gate as getOverview's own low-stock figures
  // (orderHelper.isAdmin) - this is cross-employee data (every saler's and
  // follow-up employee's own numbers, visible to each other), not just a
  // money figure, so it is withheld entirely (null) rather than redacted
  // field-by-field for a non-admin viewer. A non-admin's own
  // orderHelper.scope() would otherwise silently filter the match down to
  // just their own orders before the $group by createdBy even runs, making
  // every other employee read as a fake "zero" instead of genuinely hidden
  // data - returning null up front avoids that misleading result entirely.
  //
  // "Units sold" = sum of items.deliveredQuantity (summed per-order via the
  // $sum array operator, no $unwind needed) - order.helper.js's return flow
  // (section "Update Net Delivered Quantity") decrements deliveredQuantity
  // itself when a delivered unit is later returned, so this field is
  // already net of returns (partial or full) by construction; summing it
  // directly is correct and avoids double-subtracting returnedQuantity.
  // Cancelled quantities never increment deliveredQuantity, and an
  // incoming-sourced item not yet delivered contributes 0 - both are
  // naturally excluded with no extra filter. A single aggregation (no
  // per-employee queries) keeps this to one query beyond the employee
  // roster lookup.

  getEmployeePerformance = async (user, filters = {}) => {
    if (!orderHelper.isAdmin(user)) return null;

    const range = this.getDateRange(filters);
    const match = this.buildOrderMatch(user, range);

    const [employees, rows] = await Promise.all([
      User.find({ deletedAt: null })
        .select("fullName role avatar employeeId lastActivityAt")
        .lean(),
      Order.aggregate([
        { $match: match },
        {
          $addFields: {
            orderUnitsSold: { $sum: "$items.deliveredQuantity" },
            // Units actually sent back on this order's items - a separate
            // figure from unitsSold (which is already net of returns), so
            // the card can show both "sold" and "returned" instead of only
            // a single already-netted number.
            orderUnitsReturned: { $sum: "$items.returnedQuantity" },
          },
        },
        {
          $group: {
            _id: "$createdBy",
            unitsSold: { $sum: "$orderUnitsSold" },
            returnedUnits: { $sum: "$orderUnitsReturned" },
            deliveredOrders: {
              $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    return {
      ...this.buildEmployeePerformanceRows(employees, rows),
      period: {
        from: filters.from || null,
        to: filters.to || null,
        basis: "order_created_at",
        timezone: "Asia/Baghdad",
      },
    };
  };

  // ==================== Employee Session Detail ====================
  // Management-only (superadmin/manager, same isAdmin gate as
  // getEmployeePerformance) - the Backend route this is called from
  // enforces that independently too (defense in depth, same pattern as
  // getEmployeePerformance's own null-for-non-admin return). All-time
  // performance figures here are deliberately unfiltered (no date range) -
  // an ID badge's modal reads like a permanent record, not a snapshot of
  // whatever date filter happens to be applied on the Overview page right
  // now.

  buildSessionRow = (session, now = new Date()) => {
    const ongoing = session.logoutAt === null;
    const endedAt = ongoing ? now : session.logoutAt;
    return {
      loginAt: session.loginAt,
      logoutAt: session.logoutAt,
      reason: session.logoutReason,
      ongoing,
      durationSeconds: Math.max(
        0,
        Math.round((endedAt.getTime() - session.loginAt.getTime()) / 1000),
      ),
      activeDurationSeconds: Math.round(session.activeDurationSeconds ?? 0),
    };
  };

  getEmployeeSessionDetail = async (viewer, targetUserId) => {
    if (!orderHelper.isAdmin(viewer)) return null;

    const target = await User.findOne({ _id: targetUserId, deletedAt: null })
      .select("fullName avatar employeeId lastActivityAt")
      .lean();
    if (!target) return null;

    await sessionHelper.lazyExpireOpenSession(targetUserId);

    const [recentSessions, [allTime]] = await Promise.all([
      SessionLog.find({ user: targetUserId })
        .sort({ loginAt: -1 })
        .limit(10)
        .lean(),
      Order.aggregate([
        { $match: { createdBy: target._id } },
        {
          $addFields: {
            orderUnitsSold: { $sum: "$items.deliveredQuantity" },
            orderUnitsReturned: { $sum: "$items.returnedQuantity" },
          },
        },
        {
          $group: {
            _id: null,
            unitsSold: { $sum: "$orderUnitsSold" },
            returnedUnits: { $sum: "$orderUnitsReturned" },
            completedOrders: {
              $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    const now = new Date();
    const rows = recentSessions.map((session) => this.buildSessionRow(session, now));
    const lastClosed = recentSessions.find((session) => session.logoutAt !== null) ?? null;

    return {
      employeeId: target.employeeId ?? null,
      fullName: target.fullName,
      avatar: target.avatar?.url || null,
      presence: sessionHelper.presenceFor(target._id, target.lastActivityAt),
      lastLogin: recentSessions[0] ? { at: recentSessions[0].loginAt } : null,
      lastLogout: lastClosed
        ? { at: lastClosed.logoutAt, reason: lastClosed.logoutReason }
        : null,
      currentOrRecentSession: rows[0] ?? null,
      recentSessions: rows,
      allTime: {
        unitsSold: allTime?.unitsSold ?? 0,
        completedOrders: allTime?.completedOrders ?? 0,
        returnedUnits: allTime?.returnedUnits ?? 0,
      },
    };
  };

  // ==================== Baghdad Date Helpers ====================

  getBaghdadDate = (date = new Date()) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Baghdad",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .formatToParts(date)
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value])
    );

    return `${parts.year}-${parts.month}-${parts.day}`;
  };

  // ==================== Resolve Chart Period ====================

  getChartPeriod = ({ days = 7, from, to } = {}) => {
    if (from || to) {
      if (!from || !to) {
        throw Object.assign(
          new Error("تاريخا البداية والنهاية مطلوبان معًا"),
          { statusCode: 400 }
        );
      }

      const { start, end } = this.getDateRange({ from, to });

      const count =
        Math.round(
          (Date.parse(`${to}T00:00:00Z`) -
            Date.parse(`${from}T00:00:00Z`)) /
            86400000
        ) + 1;

      if (count < 1 || count > 366) {
        throw Object.assign(
          new Error("يجب أن تكون فترة الرسم البياني بين 1 و366 يومًا"),
          { statusCode: 400 }
        );
      }

      return { start, end, from, to, days: count };
    }

    const count = Number(days);

    if (![7, 30].includes(count)) {
      throw Object.assign(
        new Error("يجب أن تكون قيمة الأيام 7 أو 30"),
        { statusCode: 400 }
      );
    }

    const today = this.getBaghdadDate();
    const startDate = new Date(`${today}T00:00:00Z`);

    startDate.setUTCDate(startDate.getUTCDate() - count + 1);

    const first = startDate.toISOString().slice(0, 10);
    const { start, end } = this.getDateRange({
      from: first,
      to: today,
    });

    return {
      start,
      end,
      from: first,
      to: today,
      days: count,
    };
  };

  // ==================== Build Date Labels ====================

  getDateLabels = (from, days) => {
    const start = new Date(`${from}T00:00:00Z`);

    return Array.from({ length: days }, (_, index) => {
      const date = new Date(start);
      date.setUTCDate(date.getUTCDate() + index);
      return date.toISOString().slice(0, 10);
    });
  };

  // ==================== Sales Charts ====================

  getSalesCharts = async (user, filters = {}) => {
    const period = this.getChartPeriod(filters);

    const match = this.buildOrderMatch(user, period);

    const [dailyRows, modelRows, colorRows, sizeRows] =
      await Promise.all([
        // ==================== Daily Sales ====================

        Order.aggregate([
          { $match: match },
          {
            $unwind: "$items",
          },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: "Asia/Baghdad",
                },
              },
              orders: { $addToSet: "$_id" },
              soldQuantity: {
                $sum: "$items.deliveredQuantity",
              },
              returnedQuantity: {
                $sum: "$items.returnedQuantity",
              },
              revenue: {
                $sum: {
                  $multiply: [
                    "$items.deliveredQuantity",
                    "$items.unitPrice",
                  ],
                },
              },
              returnedValue: {
                $sum: {
                  $multiply: [
                    "$items.returnedQuantity",
                    "$items.unitPrice",
                  ],
                },
              },
            },
          },
          {
            $project: {
              _id: 0,
              date: "$_id",
              orders: { $size: "$orders" },
              soldQuantity: 1,
              returnedQuantity: 1,
              revenue: 1,
              returnedValue: 1,
            },
          },
          { $sort: { date: 1 } },
        ]),

        // ==================== Top Models ====================

        this.getTopSalesAggregation(
          match,
          {
            product: "$items.product",
            name: "$items.productSnapshot.name",
            modelCode: "$items.productSnapshot.modelCode",
          },
          10,
          { includeProductImage: true }
        ),

        // ==================== Top Colors ====================

        this.getTopSalesAggregation(
          match,
          "$items.productSnapshot.color",
          10
        ),

        // ==================== Top Sizes ====================

        this.getTopSalesAggregation(
          match,
          "$items.productSnapshot.size",
          10
        ),
      ]);

    // ==================== Fill Missing Days ====================

    const dailyMap = new Map(
      dailyRows.map((row) => [row.date, row])
    );

    const dailySales = this.getDateLabels(
      period.from,
      period.days
    ).map((date) => {
      return (
        dailyMap.get(date) || {
          date,
          orders: 0,
          soldQuantity: 0,
          returnedQuantity: 0,
          revenue: 0,
          returnedValue: 0,
        }
      );
    });

    // ==================== Calculate Summary ====================

    const summary = dailySales.reduce(
      (total, day) => {
        total.orders += day.orders;
        total.soldQuantity += day.soldQuantity;
        total.returnedQuantity += day.returnedQuantity;
        total.revenue += day.revenue;
        total.returnedValue += day.returnedValue;
        return total;
      },
      {
        orders: 0,
        soldQuantity: 0,
        returnedQuantity: 0,
        revenue: 0,
        returnedValue: 0,
      }
    );

    return this.redactSalesChartFinancials(user, {
      period: {
        from: period.from,
        to: period.to,
        days: period.days,
        basis: "order_created_at",
        timezone: "Asia/Baghdad",
      },
      summary,
      dailySales,
      topModels: modelRows,
      topColors: colorRows,
      topSizes: sizeRows,
    });
  };

  // ==================== Top Sales Aggregation ====================

  getTopSalesAggregation = async (
    match,
    groupId,
    limit = 10,
    { includeProductImage = false } = {}
  ) => {
    const pipeline = [
      { $match: match },
      { $unwind: "$items" },
      {
        $group: {
          _id: groupId,
          soldQuantity: {
            $sum: "$items.deliveredQuantity",
          },
          returnedQuantity: {
            $sum: "$items.returnedQuantity",
          },
          revenue: {
            $sum: {
              $multiply: [
                "$items.deliveredQuantity",
                "$items.unitPrice",
              ],
            },
          },
        },
      },
      {
        $match: {
          soldQuantity: { $gt: 0 },
        },
      },
      {
        $sort: {
          soldQuantity: -1,
          revenue: -1,
          _id: 1,
        },
      },
      { $limit: limit },
    ];

    // Top Models only - joins each row's own product back for its current
    // images/primaryImageId, in the exact shape primaryImage() (Frontend's
    // lib/utils.ts) already expects, so the Overview card can show the real
    // product photo instead of a generic placeholder. A product deleted
    // since the sale still returns a row (productDoc empty, images/
    // primaryImageId simply absent) rather than breaking the ranking.
    if (includeProductImage) {
      pipeline.push(
        {
          $lookup: {
            from: "products",
            localField: "_id.product",
            foreignField: "_id",
            as: "productDoc",
          },
        },
        {
          $addFields: {
            "_id.images": { $arrayElemAt: ["$productDoc.images", 0] },
            "_id.primaryImageId": {
              $arrayElemAt: ["$productDoc.primaryImageId", 0],
            },
          },
        },
        { $project: { productDoc: 0 } }
      );
    }

    return Order.aggregate(pipeline);
  };

}

// ==================== Export Helper ====================

module.exports = new DashboardHelper();
