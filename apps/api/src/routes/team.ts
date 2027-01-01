import { Router, type Request } from 'express';
import { requireAnyRole, requireAuth, tenantContext } from '../middleware/context.js';
import { asyncRoute } from '../middleware/errors.js';
import { createTenantInvite, listTenantMembers } from './tenantAdmin.js';

export const teamRouter = Router();
teamRouter.use(requireAuth, requireAnyRole('owner', 'admin'));

teamRouter.get(
  '/',
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    res.json(await listTenantMembers(tenant, db));
  }),
);

teamRouter.post(
  '/invites',
  asyncRoute(async (req: Request, res) => {
    const result = await createTenantInvite(req);
    res.status(201).json(result);
  }),
);
