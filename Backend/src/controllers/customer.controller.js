const Customer = require("../models/customer.model");
const CustomerHistory = require("../models/customerHistory.model");
const Order = require("../models/order.model");

const orderHelper = require("../helpers/order.helper");
const customerHelper = require("../helpers/customer.helper");
const customerExportHelper = require("../helpers/customerExport.helper");
const { normalizeIraqiPhone } = require("../helpers/customerPhone.helper");
const { buildPagination, buildPaginationResponse } = require("../helpers/pagination.helper");

// ==================== Customer Controller ====================

class CustomerController {

  // ==================== Get Customers ====================

  getCustomers = async (req, res) => {
    const { page = 1, limit = 20, sortBy, sortOrder, ...filters } = (req.validatedQuery || {});
    const canViewFinancials = orderHelper.canViewFinancials(req.user);

    const match = customerHelper.buildCustomerMatch(filters);
    const sort = customerHelper.buildCustomerSort({ sortBy, sortOrder }, canViewFinancials);
    const { skip } = buildPagination(page, limit);

    const [customers, total] = await Promise.all([
      Customer.find(match).sort(sort).skip(skip).limit(Number(limit)).lean(),
      Customer.countDocuments(match),
    ]);

    return res.status(200).json({
      success: true,
      message: "تم جلب العملاء بنجاح",
      results: customers.length,
      pagination: buildPaginationResponse(page, limit, total),
      data: {
        customers: customers.map((customer) => customerHelper.redactCustomerFinancials(canViewFinancials, customer)),
      },
    });
  };

  // ==================== Get Customer Statistics ====================

  getCustomerStats = async (req, res) => {
    const stats = await customerHelper.getCustomerStats({
      canViewFinancials: orderHelper.canViewFinancials(req.user),
    });

    return res.status(200).json({
      success: true,
      message: "تم جلب إحصائيات العملاء بنجاح",
      data: { stats },
    });
  };

  // ==================== Search Customer By Phone ====================
  // Used by the Order Form integration (Phase 5) - exact lookup on the
  // normalized phone, never a substring search.

  searchCustomer = async (req, res) => {
    const { normalized, valid } = normalizeIraqiPhone(req.query.phone);

    if (!valid) {
      return res.status(200).json({ success: true, data: { customer: null } });
    }

    const customer = await Customer.findOne({ normalizedPhone: normalized }).lean();
    const canViewFinancials = orderHelper.canViewFinancials(req.user);

    return res.status(200).json({
      success: true,
      data: {
        customer: customer ? customerHelper.redactCustomerFinancials(canViewFinancials, customer) : null,
      },
    });
  };

  // ==================== Export Customers (Excel) ====================

  exportCustomers = async (req, res) => {
    const canViewFinancials = orderHelper.canViewFinancials(req.user);
    const match = customerHelper.buildCustomerMatch(req.validatedQuery || {});

    const customers = await Customer.find(match).sort({ createdAt: -1 }).lean();

    const buffer = await customerExportHelper.buildWorkbook(
      customers.map((customer) => customerHelper.redactCustomerFinancials(canViewFinancials, customer)),
      canViewFinancials
    );

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="customers.xlsx"');

    return res.status(200).send(buffer);
  };

  // ==================== Get Customer By Id ====================

  getCustomerById = async (req, res) => {
    const { id } = req.params;
    const { page = 1, limit = 10 } = (req.validatedQuery || {});
    const canViewFinancials = orderHelper.canViewFinancials(req.user);
    const { skip } = buildPagination(Number(page), Number(limit));

    const customer = await Customer.findById(id).lean();

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "العميل غير موجود",
      });
    }

    const orderMatch = { $and: [{ customerRef: id }, orderHelper.scope(req.user)] };

    const [preferences, orders, totalOrders] = await Promise.all([
      customerHelper.getCustomerPreferences(id),
      Order.find(orderMatch)
        .populate({ path: "items.product", select: "images primaryImageId" })
        .populate({ path: "items.variant", select: "imageId" })
        .populate({ path: "items.incomingBatch", select: "estimatedArrivalDate status" })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Order.countDocuments(orderMatch),
    ]);

    return res.status(200).json({
      success: true,
      message: "تم جلب بيانات العميل بنجاح",
      data: {
        customer: customerHelper.redactCustomerFinancials(canViewFinancials, customer),
        preferences,
        orders: orders.map((order) => orderHelper.serialize(order, req.user)),
        ordersPagination: buildPaginationResponse(Number(page), Number(limit), totalOrders),
      },
    });
  };

  // ==================== Update Customer ====================

  updateCustomer = async (req, res) => {
    const updated = await customerHelper.updateCustomerProfile({
      customerId: req.params.id,
      updates: req.body,
      changedBy: req.user._id,
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "العميل غير موجود",
      });
    }

    const canViewFinancials = orderHelper.canViewFinancials(req.user);

    return res.status(200).json({
      success: true,
      message: "تم تحديث بيانات العميل بنجاح",
      data: { customer: customerHelper.redactCustomerFinancials(canViewFinancials, updated.toObject()) },
    });
  };

  // ==================== Get Customer History ====================

  getCustomerHistory = async (req, res) => {
    const history = await CustomerHistory.find({ customer: req.params.id })
      .populate("changedBy", "fullName email role")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      message: "تم جلب سجل تعديلات العميل بنجاح",
      results: history.length,
      data: { history },
    });
  };
}

// ==================== Export Controller ====================

module.exports = new CustomerController();
