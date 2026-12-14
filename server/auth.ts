import { Router } from 'express';
import { compare } from 'bcryptjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  getUserByPhone,
  getUserById,
  createUser,
  countSuperAdmins,
  type User,
} from './store.ts';
import {
  registerSchema,
  loginSchema,
  type RegisterInput,
  type LoginInput,
} from './validation.ts';
import {
  asyncHandler,
  AppError,
  requireAuth,
  requireRole,
  requireCsrf,
  validationMiddleware,
  AuthenticatedRequest,
} from './middleware.ts';

const router = Router();

/** Constant-time string comparison for secrets and tokens. */
export function safeEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function userWithoutPassword(user: User) {
  const { passwordHash, ...rest } = user;
  return rest;
}

function regenerateSession(session: AuthenticatedRequest['session']): Promise<void> {
  return new Promise((resolve, reject) => {
    session.regenerate((err?: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function saveSession(session: AuthenticatedRequest['session']): Promise<void> {
  return new Promise((resolve, reject) => {
    session.save((err?: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function destroySession(session: AuthenticatedRequest['session']): Promise<void> {
  return new Promise((resolve, reject) => {
    session.destroy((err?: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

router.post(
  '/register',
  validationMiddleware(registerSchema),
  asyncHandler(async (req, res) => {
    const input = req.body as RegisterInput;
    const user = await createUser({
      role: input.role,
      fullName: input.fullName,
      phone: input.phone,
      email: input.email,
      password: input.password,
    });

    // Regenerate the session ID to prevent session fixation. Authenticated
    // data is only written to the new session after regeneration succeeds.
    await regenerateSession(req.session);

    req.session.userId = user.id;
    req.session.role = user.role;
    req.session.user = { id: user.id, role: user.role, fullName: user.fullName };
    req.session.csrfSecret = randomBytes(32).toString('base64');
    // If the session store write fails we must not report a successful sign-in.
    await saveSession(req.session);
    res.status(201).json({
      user: userWithoutPassword(user),
      csrfToken: Buffer.from(req.session.csrfSecret!, 'base64').toString('hex'),
    });
  })
);

router.post(
  '/login',
  validationMiddleware(loginSchema),
  asyncHandler(async (req, res) => {
    const input = req.body as LoginInput;
    const user = await getUserByPhone(input.phone);
    if (!user) {
      throw new AppError('Invalid phone number or password.', 401);
    }

    const valid = await compare(input.password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid phone number or password.', 401);
    }

    // Regenerate the session ID to prevent session fixation. Authenticated
    // data is only written to the new session after regeneration succeeds.
    await regenerateSession(req.session);

    req.session.userId = user.id;
    req.session.role = user.role;
    req.session.user = { id: user.id, role: user.role, fullName: user.fullName };
    req.session.csrfSecret = randomBytes(32).toString('base64');
    // If the session store write fails we must not report a successful sign-in.
    await saveSession(req.session);
    res.json({
      user: userWithoutPassword(user),
      csrfToken: Buffer.from(req.session.csrfSecret!, 'base64').toString('hex'),
    });
  })
);

router.post('/logout', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  await destroySession(req.session);
  res.clearCookie('msafiri.sid');
  res.json({ ok: true });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const user = await getUserById(req.session.userId!);
  if (!user) {
    throw new AppError('User not found.', 404);
  }
  res.json({ user: userWithoutPassword(user) });
}));

router.get('/csrf-token', requireAuth, asyncHandler((req, res) => {
  res.json({
    csrfToken: Buffer.from(req.session.csrfSecret!, 'base64').toString('hex'),
  });
}));

// Creates the first super_admin. Protected by ADMIN_SETUP_TOKEN.
// Only works when no super_admin exists yet (bootstrap protection).
router.post(
  '/setup-admin',
  asyncHandler(async (req, res) => {
    const token = req.headers['x-admin-setup-token'] as string | undefined;
    const setupToken = process.env.ADMIN_SETUP_TOKEN;
    if (!setupToken) {
      throw new AppError('Admin setup is not configured.', 500);
    }
    if (!token || token !== setupToken) {
      throw new AppError('Invalid admin setup token.', 401);
    }

    if (await countSuperAdmins() > 0) {
      throw new AppError('A super_admin already exists.', 403);
    }

    const body = req.body as {
      fullName?: string;
      phone?: string;
      email?: string;
      password?: string;
    };
    if (!body.fullName || !body.phone || !body.email || !body.password) {
      throw new AppError('Full name, phone, email, and password are required.', 400);
    }
    if (body.password.length < 8) {
      throw new AppError('Password must be at least 8 characters.', 400);
    }

    const user = await createUser({
      role: 'super_admin',
      fullName: body.fullName,
      phone: body.phone,
      email: body.email,
      password: body.password,
    });

    res.status(201).json({
      user: userWithoutPassword(user),
      message: 'First super_admin created. Securely rotate ADMIN_SETUP_TOKEN.',
    });
  })
);

export default router;
