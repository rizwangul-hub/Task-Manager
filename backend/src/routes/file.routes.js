import { Router } from 'express';
import { fileController } from '../controllers/file.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';

const router = Router();
router.get('/:id', authenticate, fileController.download);

export default router;
