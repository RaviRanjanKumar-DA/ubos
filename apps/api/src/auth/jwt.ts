import jwt from 'jsonwebtoken';

type SignOptions = { secret: string | undefined; expiresIn?: number | `${number}${'s' | 'm' | 'h' | 'd'}` };
type VerifyOptions = { secret: string | undefined };

/**
 * Signs and checks UBOS tokens (sessions, sign-in steps, OAuth state). Always HMAC-SHA256: verification accepts
 * no other algorithm, so a token signed with "none" or a public key can never pass.
 */
export class JwtService {
  signAsync(payload: object, opts: SignOptions): Promise<string> {
    const secret = need(opts.secret);
    return new Promise((resolve, reject) => {
      jwt.sign(payload, secret, { algorithm: 'HS256', ...(opts.expiresIn !== undefined ? { expiresIn: opts.expiresIn } : {}) }, (err, token) => (err || !token ? reject(err ?? new Error('Token not signed')) : resolve(token)));
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- claims are checked by each caller (typ, tid, exp)
  verifyAsync<T extends object = any>(token: string, opts: VerifyOptions): Promise<T> {
    const secret = need(opts.secret);
    return new Promise((resolve, reject) => {
      jwt.verify(token, secret, { algorithms: ['HS256'] }, (err, decoded) => (err ? reject(err) : resolve(decoded as T)));
    });
  }
}

function need(secret: string | undefined): string {
  if (!secret) throw new Error('JWT secret is not set');
  return secret;
}
