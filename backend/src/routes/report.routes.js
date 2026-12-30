import { Router } from 'express';
import { reportController } from '../controllers/report.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

const router = Router();

// Protect all report routes
router.use(authenticate, authorize(USER_ROLES.ADMIN, USER_ROLES.MANAGER));

// Management reports summary aggregation
router.get('/summary', reportController.getReportSummary);

// Export report data as safe CSV
router.get('/export/csv', reportController.exportReportCsv);

export default router;
