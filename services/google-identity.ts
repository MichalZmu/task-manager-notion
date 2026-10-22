import { OAuth2Client, TokenPayload } from 'google-auth-library';
const client = new OAuth2Client();
export interface GoogleIdentity { sub: string; email: string }
export class GoogleAuthError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export function validateGooglePayload(payload: (TokenPayload & { nonce?: string }) | undefined, audience: string, nonce: string): GoogleIdentity {
    if (!payload || payload.aud !== audience || !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)
        || !Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now()
        || !payload.sub?.trim() || !payload.email || payload.email_verified !== true || payload.nonce !== nonce
        || payload.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email))
        throw new GoogleAuthError(401, 'Nie udało się potwierdzić konta Google. Rozpocznij ponownie.');
    return { sub: payload.sub, email: payload.email.trim().toLowerCase() };
}
export async function verifyGoogleCredential(credential: string, audience: string, nonce: string): Promise<GoogleIdentity> {
    try {
        const ticket = await client.verifyIdToken({ idToken: credential, audience });
        return validateGooglePayload(ticket.getPayload(), audience, nonce);
    } catch {
        throw new GoogleAuthError(401, 'Nie udało się potwierdzić konta Google. Rozpocznij ponownie.');
    }
}
