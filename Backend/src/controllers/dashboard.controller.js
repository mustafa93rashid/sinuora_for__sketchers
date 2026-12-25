
const dashboardHelper = require("../helpers/dashboard.helper");

// ==================== Dashboard Controller ====================

class DashboardController {
  // ==================== Get Dashboard Overview ====================

  getOverview = async (req, res) => {
    const data = await dashboardHelper.getOverview(
      req.user,
      req.query
    );

    return res.status(200).json({
      success: true,
      message: "تم جلب إحصائيات لوحة التحكم بنجاح",
      data,
    });
  };


  // ==================== Get Sales Charts ====================

  getSalesCharts = async (req, res) => {
    const data = await dashboardHelper.getSalesCharts(
      req.user,
      req.query
    );

    return res.status(200).json({
      success: true,
      message: "تم جلب الرسوم البيانية للمبيعات بنجاح",
      data,
    });
  };

  // ==================== Get Governorate Distribution ====================

  getGovernorateDistribution = async (req, res) => {
    const data = await dashboardHelper.getGovernorateDistribution(
      req.user,
      req.query
    );

    return res.status(200).json({
      success: true,
      message: "تم جلب التوزيع الجغرافي للطلبات بنجاح",
      data,
    });
  };

  // ==================== Get Employee Performance ====================

  getEmployeePerformance = async (req, res) => {
    const data = await dashboardHelper.getEmployeePerformance(
      req.user,
      req.query
    );

    return res.status(200).json({
      success: true,
      message: "تم جلب أداء الموظفين بنجاح",
      data,
    });
  };

  // ==================== Get Employee Session Detail ====================

  getEmployeeSessionDetail = async (req, res) => {
    const data = await dashboardHelper.getEmployeeSessionDetail(
      req.user,
      req.params.userId,
    );

    return res.status(200).json({
      success: true,
      message: "تم جلب نشاط الموظف بنجاح",
      data,
    });
  };

}

// ==================== Export Controller ====================

module.exports = new DashboardController();
