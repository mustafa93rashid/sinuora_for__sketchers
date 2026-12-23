const alwaseetService = require("../services/alwaseet.service");
const config = require("../config/alwaseet");
const alwaseetMapping = require("../helpers/alwaseetMapping.helper");
const orderIssueHelper = require("../helpers/orderIssue.helper");

// ==================== Al-Waseet Lookup Controller ====================
// Proxies ONLY the verified, read-only Al-Waseet reference lookups
// (cities/regions/package-sizes) to the Dashboard. The Dashboard never
// talks to Al-Waseet directly and never sees a merchant token.

class AlwaseetController {
  getCities = async (req, res) => {
    const cities = await alwaseetService.getCities();

    return res.status(200).json({
      success: true,
      message: "تم جلب المدن بنجاح",
      data: { cities },
    });
  };

  getRegions = async (req, res) => {
    const { cityId } = req.validatedQuery;
    const regions = await alwaseetService.getRegions(cityId);

    return res.status(200).json({
      success: true,
      message: "تم جلب المناطق بنجاح",
      data: { regions },
    });
  };

  getPackageSizes = async (req, res) => {
    const packageSizes = await alwaseetService.getPackageSizes();

    return res.status(200).json({
      success: true,
      message: "تم جلب أحجام الطرود بنجاح",
      data: { packageSizes },
    });
  };

  // ==================== Governorate -> City Mapping ====================
  // Reuses the same alwaseetMapping.helper.js logic the order detail
  // response already computes (shippingMapping) - lets the Create/Edit
  // Order form know, before any order exists, whether a governorate is
  // Al-Waseet-supported and which city it maps to, without duplicating the
  // mapping table client-side.

  getShippingMapping = async (req, res) => {
    const { governorate } = req.validatedQuery;
    const mapping = alwaseetMapping.buildShippingMapping({ governorate });

    return res.status(200).json({
      success: true,
      message: "تم جلب تعيين المحافظة بنجاح",
      data: { mapping },
    });
  };

  // ==================== Integration Status ====================
  // No secrets - just the two booleans the Dashboard needs to show whether
  // live registration is actually possible right now.

  getStatus = async (req, res) => {
    return res.status(200).json({
      success: true,
      message: "تم جلب حالة التكامل بنجاح",
      data: {
        enabled: config.ENABLED,
        configured: config.isConfigured(),
      },
    });
  };

  // ==================== Manual Bulk Issue Sync ====================
  // Admin-triggered run of the same sweep the background interval
  // (services/alwaseetSync.service.js) performs automatically - lets a
  // manager force an immediate sync instead of waiting for the next tick.

  bulkSyncIssues = async (req, res) => {
    const summary = await orderIssueHelper.bulkSyncActiveShipments();

    return res.status(200).json({
      success: true,
      message: "تمت مزامنة الشحنات النشطة",
      data: { summary },
    });
  };

  // ==================== Sync Status (Issues Tab Panel) ====================

  getSyncStatus = async (req, res) => {
    const status = await orderIssueHelper.getSyncStatus();

    return res.status(200).json({
      success: true,
      message: "تم جلب حالة المزامنة بنجاح",
      data: { status },
    });
  };
}

module.exports = new AlwaseetController();
