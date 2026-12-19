import http from 'node:http';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.test-signature`;
}

export interface GrampsWireTestServer {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly accessToken: string;
  readonly refreshedAccessToken: string;
  readonly refreshToken: string;
  readonly seenRequests: Array<{
    readonly method: string;
    readonly url: string;
    readonly authorization?: string;
  }>;
  setRequireAuthForMetadata: (requireAuth: boolean) => void;
  setRejectInitialAccessToken: (reject: boolean) => void;
  close: () => Promise<void>;
}

const TEST_PEOPLE = [
  {
    handle: 'p_h001',
    gramps_id: 'I0001',
    change: 1735000000,
    private: false,
    profile: {
      name_given: 'Clara',
      name_surname: 'Henschel',
      birth: { date: '1884-04-12', place_name: 'Lübeck, Germany' },
      death: { date: '1962-11-03', place_name: 'Hamburg, Germany' },
    },
  },
  {
    handle: 'p_h002',
    gramps_id: 'I0002',
    change: 1735000100,
    private: false,
    profile: {
      name_given: 'Heinrich',
      name_surname: 'Henschel',
      birth: { date: '1881-09-21', place_name: 'Bremen, Germany' },
      death: { date: '1954-02-17', place_name: 'Hamburg, Germany' },
    },
  },
  {
    handle: 'p_h003',
    gramps_id: 'I0003',
    change: 1735000200,
    private: false,
    profile: {
      name_given: 'Martin',
      name_surname: 'Henschel',
      birth: { date: '1911-06-08', place_name: 'Hamburg, Germany' },
      death: {},
    },
  },
];

const TEST_FAMILIES = [
  {
    handle: 'f_h001',
    gramps_id: 'F0001',
    child_ref_list: [{ ref: 'p_h003' }],
    profile: {
      father: { name_given: 'Heinrich', name_surname: 'Henschel' },
      mother: { name_given: 'Clara', name_surname: 'Henschel' },
      marriage: { date: '1908-05-14', place_name: 'Lübeck, Germany' },
    },
  },
];

const TEST_EVENTS = [
  {
    handle: 'e_h001',
    gramps_id: 'E0001',
    description: 'Birth of Clara Henschel',
    profile: {
      type: 'Birth',
      date: '1884-04-12',
      place_name: 'Lübeck, Germany',
    },
  },
  {
    handle: 'e_h002',
    gramps_id: 'E0002',
    description: 'Marriage of Heinrich and Clara Henschel',
    profile: {
      type: 'Marriage',
      date: '1908-05-14',
      place_name: 'Lübeck, Germany',
    },
  },
  {
    handle: 'e_h003',
    gramps_id: 'E0003',
    description: 'Relocation to Hamburg harbor district',
    profile: {
      type: 'Residence',
      date: '1910-08-01',
      place_name: 'Hamburg, Germany',
    },
  },
];

const TEST_PLACES = [
  {
    handle: 'pl_h001',
    gramps_id: 'P0001',
    title: 'Lübeck, Germany',
    profile: { name: 'Lübeck, Germany', type: 'City' },
  },
  {
    handle: 'pl_h002',
    gramps_id: 'P0002',
    title: 'Hamburg, Germany',
    profile: { name: 'Hamburg, Germany', type: 'City' },
  },
];

export async function startGrampsWireTestServer(options: {
  readonly requireAuthForMetadata?: boolean;
} = {}): Promise<GrampsWireTestServer> {
  const username = 'archivist';
  const password = 'test-gramps-password-123';
  const accessToken = makeUnsignedJwt({
    sub: username,
    tree: 'tree-main',
    permissions: ['ViewPrivate', 'AddObject', 'EditObject'],
    exp: Math.floor(Date.now() / 1000) + 900,
  });
  const refreshedAccessToken = makeUnsignedJwt({
    sub: username,
    tree: 'tree-main',
    permissions: ['ViewPrivate', 'AddObject', 'EditObject'],
    exp: Math.floor(Date.now() / 1000) + 1800,
    refreshed: true,
  });
  const refreshToken = makeUnsignedJwt({
    sub: username,
    tree: 'tree-main',
    type: 'refresh',
    exp: Math.floor(Date.now() / 1000) + 86400,
  });

  let requireAuthForMetadata = options.requireAuthForMetadata ?? true;
  let rejectInitialAccessToken = false;
  const seenRequests: Array<{
    readonly method: string;
    readonly url: string;
    readonly authorization?: string;
  }> = [];

  const isAuthorized = (authHeader: string | undefined): boolean => {
    if (!authHeader) return false;
    if (authHeader === `Bearer ${refreshedAccessToken}`) return true;
    if (!rejectInitialAccessToken && authHeader === `Bearer ${accessToken}`) return true;
    return false;
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const authHeader = req.headers.authorization;
    seenRequests.push({
      method: req.method || 'GET',
      url: req.url || '/',
      authorization: authHeader,
    });

    const sendJson = (status: number, body: unknown, extraHeaders: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        ...extraHeaders,
      });
      res.end(JSON.stringify(body));
    };

    const readBody = (): Promise<string> =>
      new Promise((resolve) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      });

    if (req.method === 'POST' && reqUrl.pathname === '/api/token/') {
      void readBody().then((raw) => {
        let body: { username?: unknown; password?: unknown } = {};
        try {
          body = JSON.parse(raw) as { username?: unknown; password?: unknown };
        } catch {
          sendJson(400, { error: { message: 'Invalid JSON payload' } });
          return;
        }
        if (body.username === username && body.password === password) {
          sendJson(200, {
            access_token: accessToken,
            refresh_token: refreshToken,
          });
        } else {
          sendJson(401, { error: { message: 'Invalid username or password' } });
        }
      });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/token/refresh/') {
      if (authHeader === `Bearer ${refreshToken}`) {
        sendJson(200, { access_token: refreshedAccessToken });
      } else {
        sendJson(401, { msg: 'Invalid refresh token' });
      }
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/metadata/') {
      if (requireAuthForMetadata && !isAuthorized(authHeader)) {
        sendJson(401, { msg: 'Missing Authorization Header' });
        return;
      }
      sendJson(200, {
        gramps: { version: '5.2.4' },
        gramps_webapi: { version: '2.9.1' },
        database: {
          name: 'Henschel Family Archive',
          type: 'sqlite',
          schema: '20.0',
          actual_schema: '20',
        },
        locale: { language: 'en' },
        object_counts: {
          people: TEST_PEOPLE.length,
          families: TEST_FAMILIES.length,
          events: TEST_EVENTS.length,
          places: TEST_PLACES.length,
          sources: 4,
          citations: 9,
          media: 6,
          notes: 5,
          repositories: 2,
        },
        search: { building: false },
        server: {
          multi_tree: false,
          task_queue: true,
          ocr: false,
          chat: false,
          chat_vision: false,
        },
      });
      return;
    }

    if (!isAuthorized(authHeader)) {
      sendJson(401, { msg: 'Missing or expired Authorization Header' });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/people/') {
      const grampsId = reqUrl.searchParams.get('gramps_id');
      const matched = grampsId
        ? TEST_PEOPLE.filter((p) => p.gramps_id === grampsId)
        : TEST_PEOPLE;
      sendJson(200, matched, { 'X-Total-Count': String(matched.length) });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/families/') {
      sendJson(200, TEST_FAMILIES, { 'X-Total-Count': String(TEST_FAMILIES.length) });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/events/') {
      sendJson(200, TEST_EVENTS, { 'X-Total-Count': String(TEST_EVENTS.length) });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/places/') {
      sendJson(200, TEST_PLACES, { 'X-Total-Count': String(TEST_PLACES.length) });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/search/') {
      const query = (reqUrl.searchParams.get('query') || '').trim().toLowerCase();
      const typeFilter = (reqUrl.searchParams.get('type') || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const pageSize = Math.max(
        1,
        Math.min(50, Number.parseInt(reqUrl.searchParams.get('pagesize') || '20', 10) || 20),
      );

      const allItems: Array<{
        readonly handle: string;
        readonly object_type: string;
        readonly object: Record<string, unknown>;
        readonly rank: number;
      }> = [
        ...TEST_PEOPLE.map((p, idx) => ({
          handle: p.handle,
          object_type: 'person',
          object: p,
          rank: Number((1 - idx * 0.05).toFixed(2)),
        })),
        ...TEST_FAMILIES.map((f) => ({
          handle: f.handle,
          object_type: 'family',
          object: f,
          rank: 0.88,
        })),
        ...TEST_EVENTS.map((e, idx) => ({
          handle: e.handle,
          object_type: 'event',
          object: e,
          rank: Number((0.82 - idx * 0.04).toFixed(2)),
        })),
        ...TEST_PLACES.map((pl, idx) => ({
          handle: pl.handle,
          object_type: 'place',
          object: pl,
          rank: Number((0.75 - idx * 0.03).toFixed(2)),
        })),
      ];

      const filtered = allItems.filter((item) => {
        if (typeFilter.length > 0 && !typeFilter.includes(item.object_type)) {
          return false;
        }
        if (!query) return true;
        return JSON.stringify(item.object).toLowerCase().includes(query);
      });

      sendJson(200, filtered.slice(0, pageSize), {
        'X-Total-Count': String(filtered.length),
      });
      return;
    }

    sendJson(404, { error: { message: 'Not found' } });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as { port: number };
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,
    username,
    password,
    accessToken,
    refreshedAccessToken,
    refreshToken,
    seenRequests,
    setRequireAuthForMetadata: (requireAuth: boolean) => {
      requireAuthForMetadata = requireAuth;
    },
    setRejectInitialAccessToken: (reject: boolean) => {
      rejectInitialAccessToken = reject;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
