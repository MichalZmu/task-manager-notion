export class AiError extends Error {
    constructor(public readonly status: number, public readonly code: string, message: string,
        public readonly retryAfterSeconds?: number) {
        super(message);
    }
}
