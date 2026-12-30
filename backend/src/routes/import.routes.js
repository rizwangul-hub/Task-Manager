import { Router } from 'express';
import { importController } from '../controllers/import.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

const router = Router();
router.use(authenticate, authorize(USER_ROLES.ADMIN));
router.post('/board', importController.board);
router.post('/tasks', importController.tasks);
router.post('/updates', importController.updates);

export default router;
