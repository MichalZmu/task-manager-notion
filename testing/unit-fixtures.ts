// Small query doubles: tests choose storage results and assert the query contract.
export function query(value: any): any {
    const chain: any = {};
    for (const method of ['select', 'sort', 'limit', 'session', 'lean']) chain[method] = () => chain;
    chain.cursor = () => ({ async *[Symbol.asyncIterator]() { for (const row of Array.isArray(value) ? value : []) yield row; }, close: async () => {} });
    chain.orFail = () => value === null ? Promise.reject(new Error('Document not found')) : Promise.resolve(value);
    chain.then = (resolve: any, reject: any) => Promise.resolve(value).then(resolve, reject);
    return chain;
}

export function response(): any {
    return {
        statusCode: 200, body: undefined, headers: {}, cookies: [],
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; },
        set(key: string | object, value?: string) { if (typeof key === 'object') Object.assign(this.headers, key); else this.headers[key] = value; return this; },
        setHeader(key: string, value: string) { this.headers[key] = value; return this; },
        cookie(...args: unknown[]) { this.cookies.push(args); return this; },
        send(body: unknown) { this.body = body; this.headersSent = true; return this; },
    };
}
