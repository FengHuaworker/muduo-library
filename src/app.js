import { createRouter } from './router.js';
import * as authRoutes from './routes/auth.js';
import * as catalogRoutes from './routes/catalog.js';
import * as messageRoutes from './routes/messages.js';
import * as adminRoutes from './routes/admin.js';

export const app = createRouter();

authRoutes.register(app);
catalogRoutes.register(app);
messageRoutes.register(app);
adminRoutes.register(app);
