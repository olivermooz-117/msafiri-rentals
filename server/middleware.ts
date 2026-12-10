import type { Request, Response, NextFunction } from 'express';
import type { Session, SessionData } from 'express-session';
import { ZodError } from 'zod';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    role?: 'renter' | 'host' | 'super_admin';
    csrfSecret?: string;
    user?: { id: string; role: string; fullName: string };
  }
}

export interface AuthenticatedRequest extends Request {
  session: Session & SessionData;
  user?: { id: string; role: string; fullName: string };
}

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'AppError';
  }
}

export function asyncHandler(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => unknown
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return next(new AppError('Authentication required.', 401));
  }
  req.user = {
    id: req.session.userId,
    role: req.session.role!,
    fullName: req.session.user?.fullName ?? '',
  };
  next();
}

export function requireRole(...allowed: string[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.session.userId) {
      return next(new AppError('Authentication required.', 401));
    }
    const role = req.session.role;
    if (!role || !allowed.includes(role)) {
      return next(new AppError('Insufficient permissions.', 403));
    }
    req.user = {
      id: req.session.userId,
      role,
      fullName: req.session.user?.fullName ?? '',
    };
    next();
  };
}

export const requireAdmin = requireRole('super_admin');
export const requireHost = requireRole('host', 'super_admin');
export const requireRenter = requireRole('renter', 'host', 'super_admin');

export function requireCsrf(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const secret = req.session.csrfSecret;
  const provided = req.headers['x-csrf-token'] as string | undefined;
  if (!secret || !provided) {
    return next(new AppError('CSRF token missing.', 403));
  }
  const expected = Buffer.from(secret, 'base64').toString('hex');
  if (provided !== expected) {
    return next(new AppError('CSRF token mismatch.', 403));
  }
  next();
}

export function validationMiddleware(schema: any) {
  return asyncHandler(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return next(
          new AppError(
            err.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '),
            400
          )
        );
      }
      next(err);
    }
  });
}

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  // Never leak internal details to the client.
  const message = process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message;
  return res.status(500).json({ error: message });
}

export function notFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'Not found.' });
}
