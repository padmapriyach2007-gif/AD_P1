import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { env, hasGoogleMapsServerKey } from './config/env.js';
import { checkDatabaseHealth } from './db/pool.js';
import { generalApiLimiter, googleProxyLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/security.js';
import { facilitiesRouter } from './routes/facilities.js';
import { placesRouter } from './routes/places.js';
import { createBloodBanksRouter } from './routes/bloodBanks.js';
import { donorsRouter } from './routes/donors.js';
import { createEmergencyRequestsRouter } from './routes/emergencyRequests.js';
import { createTrackingRouter } from './routes/tracking.js';
import { routesRouter } from './routes/routes.js';
import { authRouter } from './routes/auth.js';
import { createPlatformRouter } from './routes/platform.js';
import { realBloodBanksRouter } from './routes/finder.js';
import { createBloodbeeRouter } from './routes/bloodbee.js';
import { createAvailabilityDashboardRouter } from './routes/availabilityDashboard.js';
import { bloodAvailabilityModuleRouter } from './routes/bloodAvailabilityModule.js';
import { createBloodbeePlatformRouter } from './routes/bloodbeePlatform.js';
import { InventorySyncEngine } from './services/inventorySyncEngine.js';
import { createInventorySyncRouter } from './routes/inventorySync.js';
import { globalFacilitiesRouter } from './routes/globalFacilities.js';
import { assistantRouter } from './routes/assistant.js';

const app = express();
const httpServer = http.createServer(app);

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: env.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH'],
  },
});

const inventorySyncEngine = new InventorySyncEngine(io);

io.on('connection', (socket) => {
  socket.on('join:donor', (donorId: string) => {
    if (typeof donorId === 'string' && donorId.length < 80) {
      void socket.join(`donor:${donorId}`);
    }
  });
  socket.on('join:bank', (bankId: string) => {
    if (typeof bankId === 'string' && bankId.length < 80) {
      void socket.join(`bank:${bankId}`);
    }
  });
  socket.on('join:tracking', (deliveryId: string) => {
    if (typeof deliveryId === 'string' && deliveryId.length < 80) {
      void socket.join(`tracking:${deliveryId}`);
    }
  });
  socket.on('join:request', (requestId: string) => {
    if (typeof requestId === 'string' && requestId.length < 80) {
      void socket.join(`request:${requestId}`);
    }
  });
});

app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigins,
    credentials: false,
  }),
);
app.use(express.json({ limit: '512kb' }));
app.use(generalApiLimiter);

app.get('/api/health', async (_req, res) => {
  const db = await checkDatabaseHealth();
  res.json({
    ok: true,
    googleMapsServerKeyConfigured: hasGoogleMapsServerKey(),
    database: db,
    socketIo: true,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/facilities', googleProxyLimiter, facilitiesRouter);
app.use('/api/places', googleProxyLimiter, placesRouter);
app.use('/api/blood-banks', createBloodBanksRouter(io));
app.use('/api/donors', donorsRouter);
app.use('/api/emergency-requests', createEmergencyRequestsRouter(io));
app.use('/api/tracking', createTrackingRouter(io));
app.use('/api/routes', googleProxyLimiter, routesRouter);
app.use('/api/auth', authRouter);
app.use('/api/platform', createPlatformRouter(io));
app.use('/api', googleProxyLimiter, realBloodBanksRouter);
app.use('/api/bloodbee', createBloodbeeRouter(io));
app.use('/api/availability-dashboard', googleProxyLimiter, createAvailabilityDashboardRouter(io));
app.use('/api/blood-availability', googleProxyLimiter, bloodAvailabilityModuleRouter);
app.use('/api/v2', googleProxyLimiter, createBloodbeePlatformRouter(io));
app.use('/api/sync', createInventorySyncRouter(inventorySyncEngine));
app.use('/api/global', googleProxyLimiter, globalFacilitiesRouter);
app.use('/api/assistant', assistantRouter);

app.use(errorHandler);

httpServer.listen(env.port, () => {
  console.log(`[bloodlink-server] Listening on http://localhost:${env.port}`);
  console.log(
    `[bloodlink-server] Google Maps server key: ${hasGoogleMapsServerKey() ? 'CONFIGURED' : 'NOT SET'}`,
  );
  inventorySyncEngine.start();
});
