export const DEFAULT_BODY_BYTES = 16384;
export const MB = 1024 * 1024;

let clientErrorWindow = 0;
let clientErrorCount = 0;

export function allowClientErrorReport() {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== clientErrorWindow) {
    clientErrorWindow = minute;
    clientErrorCount = 0;
  }
  return ++clientErrorCount <= 10;
}

export function fail(code, message, errorCode) {
  throw Object.assign(Error(message), {code, publicMessage: message, ...(errorCode ? {errorCode} : {})});
}

export function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !names.includes(k))) {
    fail(400, 'Check the form and try again.');
  }
  return value;
}

export function string(value, min, max) {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    fail(400, 'Check the form and try again.');
  }
  return value;
}

export function credentials(body, register) {
  fields(body, register ? ['email', 'password', 'name'] : ['email', 'password']);
  const email = string(body.email, 3, 320).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email.', 'auth.invalidEmail');
  return {
    email,
    password: string(body.password, 8, 256),
    ...(register ? {name: string(body.name, 1, 128).trim()} : {}),
  };
}

export function requireParams(searchParams, allowed, required = allowed, errorMessage = 'Invalid query.') {
  const keys = [...searchParams.keys()];
  if (
    keys.some(k => !allowed.includes(k) || searchParams.getAll(k).length !== 1) ||
    required.some(k => !searchParams.has(k))
  ) {
    fail(400, errorMessage);
  }
  return Object.fromEntries(searchParams);
}

export async function readBody(req, limit = DEFAULT_BODY_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.body ?? []) {
    size += chunk.length;
    if (size > limit) fail(413, 'Request too large.');
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, 'Invalid request.');
  }
}
