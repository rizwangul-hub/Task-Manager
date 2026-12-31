import { Router } from 'express';
import { boardController } from '../controllers/board.controller.js';
import { dashboardController } from '../controllers/dashboard.controller.js';
import { planningController } from '../controllers/planning.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

const router = Router();
const managers = authorize(USER_ROLES.ADMIN, USER_ROLES.MANAGER);

router.use(authenticate);

router.get('/columns', boardController.getColumns);
router.post('/columns', managers, boardController.createColumn);
router.patch('/columns/:id', managers, boardController.updateColumn);
router.delete('/columns/:id', managers, boardController.deleteColumn);

router.patch('/tasks/:id/field', boardController.setTaskField);
router.post('/tasks/bulk', managers, boardController.bulkUpdate);
router.get('/groups', boardController.getGroups);
router.put('/groups', managers, boardController.saveGroups);
router.put('/layout', managers, boardController.saveLayout);
router.post('/tasks/:id/move', boardController.moveTask);
router.get('/views', boardController.getViews);
router.post('/views', boardController.createView);
router.patch('/views/:id', boardController.updateView);
router.delete('/views/:id', boardController.deleteView);
router.get('/activity', managers, boardController.getActivity);
router.post('/groups/rename', managers, boardController.renameGroup);

router.get('/statuses', planningController.getStatuses);
router.put('/statuses', managers, planningController.saveStatuses);
router.get('/workload', managers, planningController.getWorkload);
router.get('/tasks/:id/repeat', managers, planningController.getRepeat);
router.put('/tasks/:id/repeat', managers, planningController.saveRepeat);
router.get('/repeats', managers, planningController.getRepeats);
router.delete('/repeats/:id', managers, planningController.stopRepeat);

router.get('/automations', managers, boardController.getAutomations);
router.get('/automation-runs', managers, boardController.getAutomationRuns);
router.post('/automations', managers, boardController.saveAutomation);
router.put('/automations/:id', managers, boardController.saveAutomation);
router.patch('/automations/:id', managers, boardController.toggleAutomation);
router.delete('/automations/:id', managers, boardController.deleteAutomation);

router.get('/dashboards', managers, dashboardController.list);
router.post('/dashboards', managers, dashboardController.create);
router.patch('/dashboards/:id', managers, dashboardController.update);
router.delete('/dashboards/:id', managers, dashboardController.remove);
router.get('/dashboards/:id/data', managers, dashboardController.getData);
router.get('/dashboards/:id/items', managers, dashboardController.getItems);

export default router;
