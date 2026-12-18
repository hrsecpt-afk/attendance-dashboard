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
      if (method === 'POST') {
        const body = JSON.parse(opts.body);
        tick += 1;
        rows.set(body.key, { value: body.value, updated_at: `t${tick}` });
        cloud.writes += 1;
        return new Response('', { status: 201 });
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
