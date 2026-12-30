import { Router } from 'express';
import { contactController } from '../controllers/contact.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

const router = Router();
router.use(authenticate);
// Members get names only
router.get('/', contactController.list);

router.use(authorize(USER_ROLES.ADMIN));
router.post('/:id/login', contactController.giveLogin);
router.patch('/:id/login', contactController.updateLogin);
router.post('/', contactController.create);
router.put('/:id', contactController.update);
router.delete('/:id', contactController.deactivate);

export default router;
