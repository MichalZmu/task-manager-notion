import { randomUUID } from 'node:crypto';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { MyTaskImage } from '../models/MyTaskImage.js';
import {
    IMAGE_LIMIT, PENDING_IMAGE_MS, imageType, type CardContent, type SaveCardContent,
} from './my-task-content-contract.js';
import { emptyPlanning } from './my-task-fields-contract.js';
import { validatePlanning } from './my-task-fields.js';
import { MyTasksError, changeBoard, activeCard, missingCard, publicCard } from './my-tasks.js';

function details(card: Parameters<typeof publicCard>[0] & { contentVersion?: number | null; content?: unknown; planning?: unknown }) {
    return {
        ...publicCard(card),
        version: card.contentVersion ?? 0,
        planning: card.planning ?? emptyPlanning(),
        content: (card.content ?? { schemaVersion: 1, blocks: [] }) as CardContent,
    };
}

const validImage = (now: Date) => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });
const missingImage = () => new MyTasksError(404, 'IMAGE_NOT_FOUND', 'Nie znaleziono obrazu.');

export async function getCardContent(owner: string, cardId: string) {
    const card = await MyTaskCard.findOne(activeCard(owner, cardId)).lean();
    if (!card) throw missingCard();
    return details(card);
}

export async function saveCardContent(owner: string, cardId: string, input: SaveCardContent) {
    await MyTaskImage.init();
    const target = activeCard(owner, cardId);
    const version = input.version === 0
        ? { $or: [{ contentVersion: 0 }, { contentVersion: { $exists: false } }] }
        : { contentVersion: input.version };
    const assetIds = [...new Set(input.content.blocks.flatMap(block => block.type === 'image' ? [block.assetId] : []))];

    return changeBoard(owner, async (board, session) => {
        const card = await MyTaskCard.findOneAndUpdate(
            { ...target, ...version },
            { $set: { title: input.title, content: input.content, ...(input.planning ? { planning: input.planning } : {}) }, $inc: { contentVersion: 1 } },
            { new: true, session },
        ).lean();
        if (!card) {
            if (!await MyTaskCard.exists(target).session(session)) throw missingCard();
            throw new MyTasksError(409, 'CONTENT_VERSION_CONFLICT', 'Treść karty zmieniła się w innym oknie.');
        }

        if (input.planning) validatePlanning(input.planning, board.tagFields);
        const now = new Date();
        if (assetIds.length) {
            const images = await MyTaskImage.updateMany(
                { owner, cardId, _id: { $in: assetIds }, ...validImage(now) },
                { $set: { expiresAt: null } },
                { session },
            );
            if (images.matchedCount !== assetIds.length) {
                throw new MyTasksError(400, 'INVALID_IMAGE_REFERENCE', 'Co najmniej jeden obraz nie należy do tej karty lub wygasł.');
            }
        }
        await MyTaskImage.updateMany(
            { owner, cardId, _id: { $nin: assetIds }, expiresAt: null },
            { $set: { expiresAt: new Date(now.getTime() + PENDING_IMAGE_MS) } },
            { session },
        );
        return details(card);
    });
}

export async function uploadCardImage(owner: string, cardId: string, bytes: unknown, contentType: string | undefined) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) {
        throw new MyTasksError(400, 'INVALID_IMAGE', 'Plik obrazu jest pusty lub nieprawidłowy.');
    }
    if (bytes.length > IMAGE_LIMIT) throw new MyTasksError(413, 'IMAGE_TOO_LARGE', 'Obraz może mieć najwyżej 5 MB.');
    const mime = imageType(bytes);
    if (!mime || mime !== contentType) {
        throw new MyTasksError(400, 'INVALID_IMAGE', 'Plik musi być poprawnym obrazem PNG, JPEG lub WebP.');
    }
    if (!await MyTaskCard.exists(activeCard(owner, cardId))) throw missingCard();

    const assetId = randomUUID();
    await MyTaskImage.create({
        _id: assetId, owner, cardId, mime, bytes, expiresAt: new Date(Date.now() + PENDING_IMAGE_MS),
    });
    return assetId;
}

export async function getCardImage(owner: string, cardId: string, assetId: string) {
    if (!await MyTaskCard.exists(activeCard(owner, cardId))) throw missingImage();
    const image = await MyTaskImage.findOne({ _id: assetId, owner, cardId, ...validImage(new Date()) }).select('+bytes');
    if (!image) throw missingImage();
    return image;
}
