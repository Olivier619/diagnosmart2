import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { diagnosisController } from '../controllers/diagnosisController';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 Mo par fichier
    files: 3
  }
});

// Middleware optionnel : accepte JSON classique ou multipart/form-data avec champ "reports"
function handleAnalyzeUpload(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    upload.array('reports', 3)(req, res, (err: any) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'Fichier trop volumineux (maximum 10 Mo par fichier).' });
          }
          if (err.code === 'LIMIT_FILE_COUNT') {
            return res.status(400).json({ error: 'Vous pouvez joindre au maximum 3 fichiers.' });
          }
          return res.status(400).json({ error: `Erreur d'envoi de fichier: ${err.message}` });
        }
        return res.status(400).json({ error: err.message || 'Erreur fichier invalide.' });
      }
      next();
    });
  } else {
    next();
  }
}

// Provider status
router.get('/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.getStatus(req, res);
  } catch (error) {
    next(error);
  }
});

// Initialize diagnosis session
router.post('/init', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.initSession(req, res);
  } catch (error) {
    next(error);
  }
});

// Add symptom
router.post('/add-symptom', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.addSymptom(req, res);
  } catch (error) {
    next(error);
  }
});

// Remove symptom
router.post('/remove-symptom', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.removeSymptom(req, res);
  } catch (error) {
    next(error);
  }
});

// Analyze and get diagnosis (supports JSON and multipart/form-data medical reports)
router.post('/analyze', handleAnalyzeUpload, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.analyzeDiagnosis(req, res);
  } catch (error) {
    next(error);
  }
});

// Get suggested next questions
router.get('/suggested-features/:sessionId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.getSuggestedFeatures(req, res);
  } catch (error) {
    next(error);
  }
});

// Get suggested tests
router.get('/suggested-tests/:sessionId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await diagnosisController.getSuggestedTests(req, res);
  } catch (error) {
    next(error);
  }
});

export default router;
