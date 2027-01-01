import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { contactSchema } from '@score-assign/shared';
import { config } from '../config.js';
import { requireAuth } from '../middleware/context.js';
import { asyncRoute, unauthorized } from '../middleware/errors.js';
import { contactEmail, emailProvider } from '../services/email.js';

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.AUTH_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
});

export const contactRouter = Router();
contactRouter.use(requireAuth);

contactRouter.post(
  '/',
  contactLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = contactSchema.parse(req.body);
    if (!req.tenant) throw unauthorized();

    await emailProvider().send(
      contactEmail({
        to: config.SUPPORT_EMAIL,
        name: input.name,
        email: input.email,
        tenantName: req.tenant.name,
        tenantSlug: req.tenant.slug,
        subject: input.subject,
        message: input.message,
      }),
    );

    res.json({ ok: true });
  }),
);
