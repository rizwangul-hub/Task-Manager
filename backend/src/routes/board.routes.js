import { Router } from 'express';
import { boardController } from '../controllers/board.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

const router = Router();
const managers = authorize(USER_ROLES.ADMIN, USER_ROLES.MANAGER);

router.use(authenticate);

router.get('/columns', boardController.getColumns);
router.post('/columns', managers, boardController.createColumn);
router.delete('/columns/:id', managers, boardController.deleteColumn);

router.patch('/tasks/:id/field', boardController.setTaskField);
router.post('/tasks/bulk', managers, boardController.bulkUpdate);
router.post('/groups/rename', managers, boardController.renameGroup);

router.get('/automations', managers, boardController.getAutomations);
router.post('/automations', managers, boardController.saveAutomation);
router.put('/automations/:id', managers, boardController.saveAutomation);
router.patch('/automations/:id', managers, boardController.toggleAutomation);
router.delete('/automations/:id', managers, boardController.deleteAutomation);

export default router;
