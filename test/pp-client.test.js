// Enhetstester för www/pp-client.js mot ett simulerat new-api (påhittad data).
// Kör: node --test test/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(fetchImpl) {
  const window = {};
  const ctx = vm.createContext({ window, fetch: fetchImpl, console, Date, JSON, Map, Number, String, Promise, encodeURIComponent });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'www', 'pp-client.js'), 'utf8'), ctx);
  return window;
}

function memStore() {
  const m = new Map();
  return { get: async k => m.get(k), set: async (k, v) => m.set(k, v), remove: async k => m.delete(k), m };
}

function fakeApi() {
  const calls = [];
  let n = 0;
  const api = {
    calls,
    sessionValid: true,
    async fetch(url, init) {
      const u = new URL(url);
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method, path: u.pathname, query: u.search, headers: init.headers, body });
      const res = (status, data) => ({ status, text: async () => (data === undefined ? '' : (typeof data === 'string' ? data : JSON.stringify(data))) });
      if (u.pathname === '/api/session/refresh') {
        if (!api.sessionValid) return res(401, { code: 'PP-401' });
        n++;
        return res(200, { csrfToken: 'csrf-' + n, expiresAt: new Date(Date.now() + 15 * 60000).toISOString(),
          loginUser: { userId: 42, clientId: 7, clientNumber: 1000, roleCode: 'USER' }, loginUserProfile: { FullName: 'Test Testsson' } });
      }
      if (init.method !== 'GET' && init.headers['X-CSRF-Token'] !== 'csrf-' + n) return res(403, 'CSRF token invalid');
      if (u.pathname === '/api/time-types/client') return res(200, [
        { TimeTypeId: 0, Name: '010 Arbetstid' }, { TimeTypeId: 5, Name: '020 Traktamente' }, { TimeTypeId: 9, Name: '040 Sjuk', AbsenceTypeId: 3 }]);
      if (u.pathname === '/api/time-manage') return res(200, JSON.stringify(JSON.stringify({ AllUsersReportTime: [
        { UserId: 11, UserName: 'Annan', UserActualTimeList: [] },
        { UserId: 42, UserName: 'Test', UserActualTimeList: [{ ActualTimeId: 1, TimeTypeId: 5, Quantity: 1, Timestamp: '2026-12-07' }] }] })));
      if (/tasks-deviations\/report-time$/.test(u.pathname)) return res(200, [{ ProjectTaskId: 555 }]);
      if (u.pathname === '/api/actual-times/multiple') return res(200, { ok: true });
      if (u.pathname === '/api/project/project-invoices') return res(200, { Rows: [{ InvoiceId: 1, InvoiceNumber: '9001', Amount: 1250, PaidInFull: false }], TotalCount: 1 });
      if (u.pathname === '/api/project/project-supplier-invoices') return res(200, { Rows: [], TotalCount: 0 });
      if (u.pathname === '/api/integrations/clients/fortnox/supplierinvoices/pdf') return res(200, { Bytes: 'JVBERi0xLjcK' });
      if (u.pathname === '/api/customer-invoices/1/pdf') return res(200, JSON.stringify('JVBERi0xLjQK'));
      return res(404, 'not found');
    },
  };
  return api;
}

const rotation = JSON.stringify({ csrfToken: 'from-webapp', expiresAt: new Date(Date.now() - 1000).toISOString(),
  loginUser: { userId: 42, clientId: 7 } });

test('adopt + refresh ger färsk CSRF-token och användare', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  assert.equal(s.isFresh(), false);
  await s.refresh();
  assert.equal(s.state.csrfToken, 'csrf-1');
  assert.equal(s.userId, 42);
  assert.equal(s.displayName, 'Test Testsson');
});

test('GET skickas utan CSRF, POST med X-CSRF-Token', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  const c = new w.PPClient(s);
  const week = await c.getTimeWeek('2026-12-07', '2026-12-13');
  assert.equal(week.AllUsersReportTime[1].UserActualTimeList[0].TimeTypeName, '020 Traktamente', 'dubbelkodad JSON + tidkodsnamn');
  const get = api.calls.find(x => x.path === '/api/time-manage');
  assert.equal(get.headers['X-CSRF-Token'], undefined);
  await c.listServiceOrders().catch(() => {});
  const post = api.calls.find(x => x.path === '/api/service-order/list');
  assert.equal(post.headers['X-CSRF-Token'], 'csrf-1');
});

test('roterad CSRF-token: förnyar en gång och försöker igen', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  await s.refresh();
  s.state.csrfToken = 'gammal';
  const c = new w.PPClient(s);
  await c.createTime({ datum: '2026-12-08', timeTypeId: 0, category: 'actual', projectId: 123, antal: 2, text: 'x' });
  const posts = api.calls.filter(x => x.path === '/api/actual-times/multiple');
  assert.equal(posts.length, 2);
  assert.equal(posts[1].headers['X-CSRF-Token'], 'csrf-2');
});

test('tidrad, ersättning och frånvaro har nya API:ets format', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  const c = new w.PPClient(s);
  await c.createTime({ datum: '2026-12-08', timeTypeId: 0, category: 'actual', projectId: 123, antal: 7.5, text: 'Montage' });
  await c.createTime({ datum: '2026-12-08', timeTypeId: 5, category: 'claims', projectId: 123, antal: 1 });
  await c.createTime({ datum: '2026-12-09', timeTypeId: 9, category: 'absence', absenceTypeId: 3, antal: 8 });
  const [a, cl, ab] = api.calls.filter(x => x.path === '/api/actual-times/multiple').map(x => x.body);
  assert.deepEqual(a.ActualTimeRequests[0], { ActualTimeId: 0, ProjectId: 123, ProjectTaskId: 555, TimeTypeId: 0, Billable: true,
    DeviationId: 0, Quantity: 7.5, InvoiceQuantity: 7.5, Comment: 'Montage', InvoiceAble: true });
  assert.equal(a.UserId, 42);
  assert.equal(a.Timestamp, '2026-12-08');
  assert.deepEqual(cl.ClaimsTimeRequests[0], { ProjectId: 123, ClaimsTimeId: 0, TimeTypeId: 5, Quantity: 1, InvoiceQuantity: 1, InvoiceAble: true, Comment: '' });
  assert.deepEqual(ab.AbsenceTimeRequests[0], { AbsenceId: 0, AbsenceTypeId: 3, Quantity: 8, Comment: '' });
  assert.equal(ab.ActualTimeRequests.length, 0);
});

test('utgången session ger UnauthorizedError', async () => {
  const api = fakeApi();
  api.sessionValid = false;
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  const c = new w.PPClient(s);
  await assert.rejects(c.getTimeTypes(), e => e.name === 'UnauthorizedError');
});

test('session sparas och läses tillbaka', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const store = memStore();
  const s = new w.PPSession(store);
  await s.adopt(rotation);
  const s2 = new w.PPSession(store);
  assert.equal(await s2.load(), true);
  assert.equal(s2.userId, 42);
  await s2.clear();
  assert.equal(await new w.PPSession(store).load(), false);
});

test('fakturor: listor och kundfakturans PDF', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  const c = new w.PPClient(s);
  const cust = await c.getOrderCustomerInvoices(123);
  assert.equal(cust.length, 1);
  assert.equal(cust[0].InvoiceNumber, '9001');
  assert.equal((await c.getOrderSupplierInvoices(123)).length, 0);
  const body = api.calls.find(x => x.path === '/api/project/project-invoices').body;
  assert.equal(body.ProjectId, '123');
  assert.equal(await c.getCustomerInvoicePdf(1), 'JVBERi0xLjQK');
});

test('leverantörsfakturans PDF via Fortnox-integrationen', async () => {
  const api = fakeApi();
  const w = load(api.fetch);
  const s = new w.PPSession(memStore());
  await s.adopt(rotation);
  const c = new w.PPClient(s);
  assert.equal(await c.getSupplierInvoicePdf({ IntegrationInformationId: 12, GivenNumber: 345 }), 'JVBERi0xLjcK');
  const call = api.calls.find(x => x.path === '/api/integrations/clients/fortnox/supplierinvoices/pdf');
  assert.deepEqual(call.body, { FortnoxId: 12, GivenNumber: '345' });
  assert.ok(call.headers['X-CSRF-Token']);
  await assert.rejects(c.getSupplierInvoicePdf({ SupplierInvoiceUrl: 'https://api.fortnox.se/3/supplierinvoices/1' }));
});
