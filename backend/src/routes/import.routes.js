import { Router } from 'express';
import multer from 'multer';
import { fileController } from '../controllers/file.controller.js';
import { incomingDir, prepareStore } from '../services/fileStore.service.js';
import { importController } from '../controllers/import.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { USER_ROLES } from '../models/user.model.js';

// Straight to disk: these files can be large
const receiveFile = multer({
  storage: multer.diskStorage({
    destination: (req, file, done) => prepareStore().then(() => done(null, incomingDir()), done)
  }),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 }
}).single('file');

const router = Router();
router.use(authenticate, authorize(USER_ROLES.ADMIN));
router.post('/board', importController.board);
router.post('/tasks', importController.tasks);
router.post('/updates', importController.updates);
router.get('/files', fileController.missing);
router.post('/files', receiveFile, fileController.add);

export default router;
