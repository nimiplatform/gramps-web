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
  readonly limitedAccessToken: string;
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
  {
    handle: 'p_h004',
    gramps_id: 'I0004',
    change: 1735000300,
    private: true,
    profile: {
      name_given: 'Living',
      name_surname: 'Henschel',
      birth: { date: '1992-03-19', place_name: 'Hamburg, Germany' },
      death: {},
    },
  },
];

const TEST_FAMILIES = [
  {
    handle: 'f_h001',
    gramps_id: 'F0001',
    father_handle: 'p_h002',
    mother_handle: 'p_h001',
    child_ref_list: [{ ref: 'p_h003' }],
    profile: {
      father: { handle: 'p_h002', name_given: 'Heinrich', name_surname: 'Henschel' },
      mother: { handle: 'p_h001', name_given: 'Clara', name_surname: 'Henschel' },
      marriage: { date: '1908-05-14', place_name: 'Lübeck, Germany' },
    },
  },
];

const TEST_EVENTS = [
  {
    handle: 'e_h001',
    gramps_id: 'E0001',
    description: 'Birth of Clara Henschel',
    citation_list: ['c_h001'],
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
    citation_list: ['c_h001'],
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
    citation_list: [],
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

const TEST_SOURCES = [
  {
    handle: 's_h001',
    gramps_id: 'S0001',
    title: 'Lübeck Parish Baptism Register 1880-1890',
    author: 'St. Marien Parish Archive',
    pubinfo: 'Lübeck Municipal Archives, Microfilm Reel 14',
    private: false,
    profile: {
      title: 'Lübeck Parish Baptism Register 1880-1890',
    },
  },
  {
    handle: 's_h002',
    gramps_id: 'S0002',
    title: 'Hamburg Civil Registry 1900-1920',
    author: 'Standesamt Hamburg',
    pubinfo: 'Staatsarchiv Hamburg, Series 332-5',
    private: false,
    profile: {
      title: 'Hamburg Civil Registry 1900-1920',
    },
  },
];

const TEST_CITATIONS = [
  {
    handle: 'c_h001',
    gramps_id: 'C0001',
    source_handle: 's_h001',
    page: 'fol. 42, entry 118',
    confidence: 3,
    private: false,
    profile: {
      source_title: 'Lübeck Parish Baptism Register 1880-1890',
      page: 'fol. 42, entry 118',
      date: '1884-04-12',
    },
    extended: {
      source: TEST_SOURCES[0],
    },
  },
  {
    handle: 'c_h002',
    gramps_id: 'C0002',
    source_handle: 's_h002',
    page: 'vol. 7, p. 19 (sealed living record)',
    confidence: 2,
    private: true,
    profile: {
      source_title: 'Hamburg Civil Registry 1900-1920',
      page: 'vol. 7, p. 19 (sealed living record)',
      date: '1992-03-19',
    },
    extended: {
      source: TEST_SOURCES[1],
    },
  },
];

const KINSHIP_RELATIONS: Record<
  string,
  {
    readonly relationship_string: string;
    readonly distance_common_orig: number;
    readonly distance_common_other: number;
    readonly paths: ReadonlyArray<ReadonlyArray<{ readonly handle: string; readonly gramps_id: string }>>;
  }
> = {
  'p_h001:p_h003': {
    relationship_string: 'mother',
    distance_common_orig: 0,
    distance_common_other: 1,
    paths: [
      [
        { handle: 'p_h001', gramps_id: 'I0001' },
        { handle: 'p_h003', gramps_id: 'I0003' },
      ],
    ],
  },
  'p_h003:p_h001': {
    relationship_string: 'son',
    distance_common_orig: 1,
    distance_common_other: 0,
    paths: [
      [
        { handle: 'p_h003', gramps_id: 'I0003' },
        { handle: 'p_h001', gramps_id: 'I0001' },
      ],
    ],
  },
  'p_h002:p_h003': {
    relationship_string: 'father',
    distance_common_orig: 0,
    distance_common_other: 1,
    paths: [
      [
        { handle: 'p_h002', gramps_id: 'I0002' },
        { handle: 'p_h003', gramps_id: 'I0003' },
      ],
    ],
  },
};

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
  const limitedAccessToken = makeUnsignedJwt({
    sub: 'guest-researcher',
    tree: 'tree-main',
    permissions: [],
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

  const resolveAccountRole = (
    authHeader: string | undefined,
  ): { readonly authorized: boolean; readonly canViewPrivate: boolean; readonly canAdd: boolean } => {
    if (!authHeader) {
      return { authorized: false, canViewPrivate: false, canAdd: false };
    }
    if (authHeader === `Bearer ${refreshedAccessToken}`) {
      return { authorized: true, canViewPrivate: true, canAdd: true };
    }
    if (!rejectInitialAccessToken && authHeader === `Bearer ${accessToken}`) {
      return { authorized: true, canViewPrivate: true, canAdd: true };
    }
    if (authHeader === `Bearer ${limitedAccessToken}`) {
      return { authorized: true, canViewPrivate: false, canAdd: false };
    }
    return { authorized: false, canViewPrivate: false, canAdd: false };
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
      readBody().then((raw) => {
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

    const role = resolveAccountRole(authHeader);

    if (req.method === 'GET' && reqUrl.pathname === '/api/metadata/') {
      if (requireAuthForMetadata && !role.authorized) {
        sendJson(401, { msg: 'Missing Authorization Header' });
        return;
      }
      const visiblePeopleCount = role.canViewPrivate
        ? TEST_PEOPLE.length
        : TEST_PEOPLE.filter((p) => !p.private).length;
      const visibleCitationsCount = role.canViewPrivate
        ? TEST_CITATIONS.length
        : TEST_CITATIONS.filter((c) => !c.private).length;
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
          people: visiblePeopleCount,
          families: TEST_FAMILIES.length,
          events: TEST_EVENTS.length,
          places: TEST_PLACES.length,
          sources: TEST_SOURCES.length,
          citations: visibleCitationsCount,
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

    if (!role.authorized) {
      sendJson(401, { msg: 'Missing or expired Authorization Header' });
      return;
    }

    const visiblePeople = role.canViewPrivate
      ? TEST_PEOPLE
      : TEST_PEOPLE.filter((p) => !p.private);
    const visibleCitations = role.canViewPrivate
      ? TEST_CITATIONS
      : TEST_CITATIONS.filter((c) => !c.private);

    if (req.method === 'GET' && reqUrl.pathname === '/api/people/') {
      const grampsId = reqUrl.searchParams.get('gramps_id');
      const matched = grampsId
        ? visiblePeople.filter((p) => p.gramps_id === grampsId)
        : visiblePeople;
      sendJson(200, matched, { 'X-Total-Count': String(matched.length) });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/people/') {
      if (!role.canAdd) {
        sendJson(403, { error: { message: 'Account lacks AddObject permission' } });
        return;
      }
      readBody().then((raw) => {
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          sendJson(400, { error: { message: 'Invalid JSON' } });
          return;
        }
        sendJson(201, [{ handle: 'p_created_1', gramps_id: 'I9001', input: body }]);
      });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/families/') {
      const grampsId = reqUrl.searchParams.get('gramps_id');
      const matched = grampsId
        ? TEST_FAMILIES.filter((f) => f.gramps_id === grampsId)
        : TEST_FAMILIES;
      sendJson(200, matched, { 'X-Total-Count': String(matched.length) });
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

    if (req.method === 'GET' && reqUrl.pathname === '/api/sources/') {
      const grampsId = reqUrl.searchParams.get('gramps_id');
      const matched = grampsId
        ? TEST_SOURCES.filter((s) => s.gramps_id === grampsId)
        : TEST_SOURCES;
      sendJson(200, matched, { 'X-Total-Count': String(matched.length) });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/citations/') {
      const grampsId = reqUrl.searchParams.get('gramps_id');
      const matched = grampsId
        ? visibleCitations.filter((c) => c.gramps_id === grampsId)
        : visibleCitations;
      sendJson(200, matched, { 'X-Total-Count': String(matched.length) });
      return;
    }

    const relationPathsMatch = reqUrl.pathname.match(/^\/api\/relations\/([^/]+)\/([^/]+)\/paths\/?$/u);
    if (req.method === 'GET' && relationPathsMatch) {
      const [, h1, h2] = relationPathsMatch;
      const visibleHandles = new Set(visiblePeople.map((p) => p.handle));
      if (!visibleHandles.has(h1!) || !visibleHandles.has(h2!)) {
        sendJson(404, { error: { message: 'Person not found or private' } });
        return;
      }
      const rel = KINSHIP_RELATIONS[`${h1}:${h2}`];
      if (!rel) {
        sendJson(200, { paths: [] });
        return;
      }
      sendJson(200, {
        relationship_string: rel.relationship_string,
        paths: rel.paths,
      });
      return;
    }

    const relationMatch = reqUrl.pathname.match(/^\/api\/relations\/([^/]+)\/([^/]+)\/?$/u);
    if (req.method === 'GET' && relationMatch) {
      const [, h1, h2] = relationMatch;
      const visibleHandles = new Set(visiblePeople.map((p) => p.handle));
      if (!visibleHandles.has(h1!) || !visibleHandles.has(h2!)) {
        sendJson(404, { error: { message: 'Person not found or private' } });
        return;
      }
      const rel = KINSHIP_RELATIONS[`${h1}:${h2}`];
      if (!rel) {
        sendJson(200, {
          relationship_string: '',
          distance_common_orig: -1,
          distance_common_other: -1,
        });
        return;
      }
      sendJson(200, {
        relationship_string: rel.relationship_string,
        distance_common_orig: rel.distance_common_orig,
        distance_common_other: rel.distance_common_other,
      });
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
        ...visiblePeople.map((p, idx) => ({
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
        ...TEST_SOURCES.map((s, idx) => ({
          handle: s.handle,
          object_type: 'source',
          object: s,
          rank: Number((0.7 - idx * 0.03).toFixed(2)),
        })),
        ...visibleCitations.map((c, idx) => ({
          handle: c.handle,
          object_type: 'citation',
          object: c,
          rank: Number((0.68 - idx * 0.03).toFixed(2)),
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
    limitedAccessToken,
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
