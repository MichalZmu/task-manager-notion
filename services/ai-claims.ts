import { AiError } from './ai-error.js';

export function replayAiOperation(state: any, operationId: string): 'new' | 'replay' {
    const op = state.operations.find((value: any) => value.operationId === operationId);
    if (!op) return 'new';
    if (op.status === 'pending') throw new AiError(409, 'GENERATION_IN_PROGRESS', 'Analiza jest już w toku.');
    if (op.status === 'completed' && state.lastResult && state.lastResult.summaryId === op.resultId) return 'replay';
    throw new AiError(409, 'OPERATION_FINISHED', 'To żądanie zostało już zakończone. Odczytaj ostatni wynik.');
}

export function reserveAiUsage(account: any, now: Date) {
    const hourStart = Math.floor(now.getTime() / 3600000) * 3600000;
    const dayStart = Math.floor(now.getTime() / 86400000) * 86400000;
    const hour = account.hour && new Date(account.hour.startsAt).getTime() === hourStart ? { ...account.hour } : { startsAt: new Date(hourStart), count: 0 };
    const day = account.day && new Date(account.day.startsAt).getTime() === dayStart ? { ...account.day } : { startsAt: new Date(dayStart), count: 0 };
    const blockedUntil = Math.max(hour.count >= 5 ? hourStart + 3600000 : 0, day.count >= 20 ? dayStart + 86400000 : 0);
    if (blockedUntil > now.getTime()) throw new AiError(429, 'AI_LIMIT', 'Osiągnięto limit prób analizy.', Math.ceil((blockedUntil - now.getTime()) / 1000));
    hour.count++; day.count++;
    return { hour, day };
}

export function assertAiClaim(account: any, state: any, claim: any, now: Date) {
    const active = account.activeGeneration;
    if (!active || active.token !== claim.token || new Date(active.leaseUntil) <= now || now.getTime() >= claim.deadline ||
        account.keyRevision !== claim.keyRevision || account.integrationEpoch !== claim.integrationEpoch ||
        state.journalRevision !== claim.journalRevision || state.analysisEpoch !== claim.analysisEpoch) {
        throw new AiError(409, 'CONTEXT_CHANGED', 'Kontekst zadania zmienił się podczas analizy. Poprzedni wynik zachowano.');
    }
}
