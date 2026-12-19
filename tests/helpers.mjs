// Test doubles for the browser bits the sync code touches: one in-memory
// app_state table standing in for Supabase, and one localStorage per "device".

export function makeLocalStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

// A fake Supabase REST endpoint for the app_state table only. `failReads`
// makes every GET fail, to model a dropped connection.
export function makeCloud(initialRows = {}) {
  const rows = new Map(Object.entries(initialRows).map(([k, v]) => [k, { value: v, updated_at: 't0' }]));
  let tick = 0;
  const cloud = {
    rows,
    failReads: false,
    failUpsert: false,
    failWritesFor: new Set(),
    writes: 0,
    fetch: async (url, opts = {}) => {
      const method = opts.method || 'GET';
      const u = new URL(url);
      if (!u.pathname.endsWith('/rest/v1/app_state')) throw new Error(`unexpected url ${url}`);
      if (method === 'GET') {
        if (cloud.failReads) return new Response('down', { status: 503 });
        const key = (u.searchParams.get('key') || '').replace(/^eq\./, '');
        const row = rows.get(decodeURIComponent(key));
        const select = (u.searchParams.get('select') || '').split(',');
        const out = row ? [Object.fromEntries(select.map(c => [c, row[c]]))] : [];
        return new Response(JSON.stringify(out), { status: 200 });
      }
      const keyFromUrl = decodeURIComponent((u.searchParams.get('key') || '').replace(/^eq\./, ''));
      const body = JSON.parse(opts.body || '{}');
      const key = body.key || keyFromUrl;
      if (cloud.failWritesFor.has(key)) return new Response('down', { status: 500 });
      if (method === 'POST') {
        // An upsert can be refused (e.g. a stale schema cache) while a plain
        // insert still works - that is when setAppState falls back.
        if (u.searchParams.get('on_conflict') && cloud.failUpsert) return new Response('{"code":"PGRST"}', { status: 400 });
        tick += 1;
        rows.set(body.key, { value: body.value, updated_at: `t${tick}` });
        cloud.writes += 1;
        return new Response('', { status: 201 });
      }
      if (method === 'PATCH') {
        // Like PostgREST: a PATCH that matches no row still succeeds, it just
        // changes nothing.
        const row = rows.get(key);
        if (row) { tick += 1; Object.assign(row, { value: body.value, updated_at: `t${tick}` }); cloud.writes += 1; }
        const wantsRows = String((opts.headers || {}).Prefer || '').includes('return=representation');
        return wantsRows ? new Response(JSON.stringify(row ? [row] : []), { status: 200 }) : new Response(null, { status: 204 });
      }
      throw new Error(`unexpected method ${method}`);
    },
  };
  return cloud;
}

export function installBrowserGlobals() {
  globalThis.window = {
    __ENV__: {
      VITE_SUPABASE_MAIN_URL: 'https://main.example.test',
      VITE_SUPABASE_MAIN_KEY: 'test-key',
      VITE_SUPABASE_SECONDARY_URL: 'https://secondary.example.test',
      VITE_SUPABASE_SECONDARY_KEY: 'test-key',
    },
  };
}
