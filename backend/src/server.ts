import path from 'path';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import diagnosisRoutes from './routes/diagnosisRoutes';
import symptomsRoutes from './routes/symptomsRoutes';
import { errorHandler } from './middleware/errorHandler';
import { getProviderStatus } from './services/aiDiagnosisService';

const app: Express = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Routes
app.use('/api/diagnosis', diagnosisRoutes);
app.use('/api/symptoms', symptomsRoutes);

// Health check
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    ai: getProviderStatus()
  });
});

// Error handling
app.use(errorHandler);

// 404
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Route not found',
    path: req.path,
    method: req.method
  });
});

app.listen(PORT, () => {
  const aiStatus = getProviderStatus();
  console.log(`🏥 Medical Diagnosis Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`AI Provider: ${aiStatus.provider} (configured: ${aiStatus.configured}, model: ${aiStatus.model})`);
});

export default app;
