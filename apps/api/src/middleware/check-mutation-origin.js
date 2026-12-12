import { AppError } from '../lib/app-error.js';

// Cookie-authenticated browser mutations must come from the configured frontend.
export const checkMutationOrigin = ({ webOrigin, requireOrigin }) => (request, _response, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next();
  const origin = request.get('Origin');
  if ((origin && origin !== webOrigin) || (requireOrigin && !origin)) {
    return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This request did not come from the configured application origin.'));
  }
  return next();
};
