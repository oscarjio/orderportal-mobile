/**
 * Projektportalen-klient för mobilappen, mot nya API:et (new-api.projektportalen.se).
 *
 * Inloggning (sedan december 2026): Microsoft Entra eller BankID på Projektportalens egen
 * sida, som ger en sessionscookie på new-api plus en CSRF-token. Token roteras via
 * POST /api/session/refresh (ungefär var 15:e minut) och skickas som X-CSRF-Token på
 * alla anrop som inte är GET. Gamla api-app3 med HTTP Digest finns inte längre.
 *
 * På Android går anropen via CapacitorHttp (native), som delar cookies med WebViewen
 * där inloggningen gjordes. I en vanlig webbläsare används fetch med credentials.
 */
(function (global) {
  'use strict';

  const API = 'https://new-api.projektportalen.se/api';
  const APP_ORIGIN = 'https://new-app.projektportalen.se';
  const SESSION_KEY = 'orderportal_session_v2';
  const REFRESH_MARGIN_MS = 60 * 1000;

  class UnauthorizedError extends Error {
    constructor(message = 'Inte inloggad') {
      super(message);
      this.name = 'UnauthorizedError';
      this.status = 401;
    }
  }

  function qs(obj) {
    if (!obj) return '';
    const parts = [];
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
    return parts.join('&');
  }

  /** Svar kan vara dubbelkodad JSON (en sträng som innehåller JSON). */
  function parseBody(text) {
    if (text === undefined || text === null || text === '') return null;
    let data = text;
    for (let i = 0; i < 2 && typeof data === 'string'; i++) {
      const t = data.trim();
      if (!(t.startsWith('{') || t.startsWith('[') || t.startsWith('"'))) break;
      try { data = JSON.parse(t); } catch { break; }
    }
    return data;
  }

  function nativeHttp() {
    const C = global.Capacitor;
    if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return null;
    return (C.Plugins && C.Plugins.CapacitorHttp) || null;
  }

  function baseHeaders() {
    return {
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'sv-SE,sv;q=0.9,en;q=0.8',
      'languageId': '1',
      // Samma ursprung som webbappen. Ignoreras av vanliga webbläsare (förbjuden header).
      'Origin': APP_ORIGIN,
      'Referer': APP_ORIGIN + '/',
    };
  }

  /** Ett HTTP-anrop. Returnerar { status, text }. */
  async function rawRequest(method, url, headers, body) {
    const http = nativeHttp();
    if (http) {
      const opts = { method, url, headers, responseType: 'text' };
      if (body !== undefined) opts.data = body;
      const r = await http.request(opts);
      const text = typeof r.data === 'string' ? r.data : (r.data == null ? '' : JSON.stringify(r.data));
      return { status: r.status, text };
    }
    const init = { method, headers, credentials: 'include' };
    if (body !== undefined) init.body = JSON.stringify(body);
    const r = await fetch(url, init);
    return { status: r.status, text: await r.text().catch(() => '') };
  }

  /** Håller CSRF-token och inloggad användare. Själva sessionen är cookien. */
  class PPSession {
    constructor(storage) {
      this.storage = storage;
      this.state = null;
      this._refreshing = null;
    }

    get user() { return (this.state && this.state.loginUser) || null; }
    get userId() { const u = this.user; return u ? Number(u.userId ?? u.UserId) || null : null; }
    get clientId() { const u = this.user; return u ? Number(u.clientId ?? u.ClientId) || null : null; }
    get displayName() {
      const p = (this.state && this.state.profile) || {};
      return p.FullName || p.Name || [p.FirstName, p.LastName].filter(Boolean).join(' ') || p.UserName || '';
    }

    async load() {
      try {
        const saved = await this.storage.get(SESSION_KEY);
        this.state = saved ? JSON.parse(saved) : null;
      } catch { this.state = null; }
      return !!this.state;
    }

    async save() {
      if (this.state) await this.storage.set(SESSION_KEY, JSON.stringify(this.state));
    }

    async clear() {
      this.state = null;
      await this.storage.remove(SESSION_KEY);
    }

    /** Ta över sessionen som Projektportalens webbapp skapade vid inloggningen. */
    async adopt(rotation) {
      const o = typeof rotation === 'string' ? JSON.parse(rotation) : rotation;
      if (!o || !o.csrfToken || !o.loginUser) throw new Error('Inloggningen gav ingen session');
      this.state = { csrfToken: o.csrfToken, expiresAt: o.expiresAt, loginUser: o.loginUser, profile: null };
      await this.save();
    }

    isFresh() {
      if (!this.state || !this.state.csrfToken) return false;
      const exp = Date.parse(this.state.expiresAt || '');
      return Number.isFinite(exp) && exp - Date.now() > REFRESH_MARGIN_MS;
    }

    /** POST /session/refresh: ny CSRF-token och utgångstid. Kastar UnauthorizedError om sessionen är slut. */
    refresh() {
      if (this._refreshing) return this._refreshing;
      this._refreshing = (async () => {
        try {
          const r = await rawRequest('POST', `${API}/session/refresh`,
            { ...baseHeaders(), 'Content-Type': 'application/json' }, {});
          if (r.status === 401 || r.status === 403) throw new UnauthorizedError('Sessionen har gått ut – logga in igen');
          if (r.status >= 400) throw new Error(`Kunde inte förnya sessionen (HTTP ${r.status})`);
          const d = parseBody(r.text);
          if (!d || !d.csrfToken) throw new UnauthorizedError('Sessionen har gått ut – logga in igen');
          const prev = this.state || {};
          this.state = {
            csrfToken: d.csrfToken,
            expiresAt: d.expiresAt,
            loginUser: d.loginUser || prev.loginUser,
            profile: d.loginUserProfile || prev.profile || null,
          };
          await this.save();
          return this.state;
        } finally {
          this._refreshing = null;
        }
      })();
      return this._refreshing;
    }

    async ensure() {
      if (!this.state) throw new UnauthorizedError();
      if (!this.isFresh()) await this.refresh();
    }

    /** Logga ut på servern (bästa försök). */
    async logoutServer() {
      if (!this.state || !this.state.csrfToken) return;
      try {
        await rawRequest('POST', `${API}/session/logout`,
          { ...baseHeaders(), 'Content-Type': 'application/json', 'X-CSRF-Token': this.state.csrfToken }, {});
      } catch {}
    }
  }

  class PPClient {
    constructor(session) {
      this.session = session;
      this._timeTypes = null;
    }

    async _request(method, path, { body, query } = {}) {
      method = String(method).toUpperCase();
      await this.session.ensure();
      const q = qs(query);
      const url = `${API}${path}${q ? '?' + q : ''}`;
      const send = () => {
        const headers = baseHeaders();
        let payload;
        if (method !== 'GET') {
          headers['Content-Type'] = 'application/json';
          headers['X-CSRF-Token'] = this.session.state.csrfToken;
          payload = body === undefined || body === null ? {} : body;
        }
        return rawRequest(method, url, headers, payload);
      };

      let r = await send();
      // Utgången session eller roterad CSRF-token: förnya en gång och försök igen.
      if (r.status === 401 || (r.status === 403 && /csrf/i.test(r.text || ''))) {
        await this.session.refresh();
        r = await send();
      }
      if (r.status === 401) throw new UnauthorizedError('Sessionen har gått ut – logga in igen');
      if (r.status === 204) return null;
      if (r.status >= 400) throw new Error(`HTTP ${r.status}: ${String(r.text || '').substring(0, 200)}`);
      return parseBody(r.text);
    }

    // -- Tid --
    async getTimeWeek(startDate, endDate) {
      const data = await this._request('GET', '/time-manage', {
        query: { StartDate: startDate, EndDate: endDate, ShowSevenDays: true }
      });
      await this._nameTimeTypes(data);
      return data;
    }

    /** Nya API:et skickar bara TimeTypeId på tidraderna – fyll i namnet från tidkoderna. */
    async _nameTimeTypes(data) {
      let list = [];
      try { list = await this.getTimeTypes(); } catch { return; }
      const byId = new Map(list.map((t) => [Number(t.TimeTypeId), t.Name]));
      for (const u of (data && data.AllUsersReportTime) || []) {
        for (const k of ['UserActualTimeList', 'UserClaimsTimeList']) {
          for (const r of u[k] || []) {
            if (!r.TimeTypeName && Number(r.TimeTypeId) > 0 && byId.has(Number(r.TimeTypeId))) {
              r.TimeTypeName = byId.get(Number(r.TimeTypeId));
            }
          }
        }
      }
    }

    async _projectTaskId(projectId) {
      try {
        const tasks = await this._request('GET', `/${encodeURIComponent(projectId)}/tasks-deviations/report-time`);
        const first = Array.isArray(tasks) ? tasks.find(t => t.ProjectTaskId) : null;
        return first ? Number(first.ProjectTaskId) : 0;
      } catch { return 0; }
    }

    /**
     * Ny tidrad via POST /actual-times/multiple. Format enligt nya webbappens kod:
     * arbetstid → ActualTimeRequests, ersättning → ClaimsTimeRequests, frånvaro → AbsenceTimeRequests.
     */
    async createTime({ datum, timeTypeId, category, absenceTypeId, projectId, antal, text }) {
      const uid = this.session.userId;
      if (!uid) throw new Error('Inloggad användare saknas – logga in igen');
      const qty = Number(antal) || 0;
      const ttId = timeTypeId != null ? Number(timeTypeId) : 0;
      const pid = Number(projectId) || 0;
      const body = {
        ActualTimeRequests: [], AbsenceTimeRequests: [], ClaimsTimeRequests: [],
        DeletedActualTimeIds: [], DeletedAbsenceTimeIds: [], DeletedClaimsTimeIds: [],
        UserId: uid, Timestamp: datum,
      };
      if (category === 'absence') {
        const absId = Number(absenceTypeId) || 0;
        if (!absId) throw new Error('Tidkoden saknar frånvarotyp');
        body.AbsenceTimeRequests.push({ AbsenceId: 0, AbsenceTypeId: absId, Quantity: qty, Comment: text || '' });
      } else if (category === 'claims') {
        if (!pid) throw new Error('Välj en order');
        body.ClaimsTimeRequests.push({
          ProjectId: pid, ClaimsTimeId: 0, TimeTypeId: ttId,
          Quantity: qty, InvoiceQuantity: qty, InvoiceAble: true, Comment: text || '',
        });
      } else {
        if (!pid) throw new Error('Välj en order');
        body.ActualTimeRequests.push({
          ActualTimeId: 0, ProjectId: pid, ProjectTaskId: await this._projectTaskId(pid),
          TimeTypeId: ttId, Billable: true, DeviationId: 0,
          Quantity: qty, InvoiceQuantity: qty, Comment: text || '', InvoiceAble: true,
        });
      }
      return this._request('POST', '/actual-times/multiple', { body });
    }

    async getTimeTypes() {
      // Cacha löftet så att samtidiga anrop (fem veckor laddas parallellt) delar ett anrop.
      if (!this._timeTypes) {
        this._timeTypes = this._request('GET', '/time-types/client')
          .then((data) => (Array.isArray(data) ? data : []))
          .catch((e) => { this._timeTypes = null; throw e; });
      }
      return this._timeTypes;
    }

    // -- Ordrar --
    async listServiceOrders({ tabIndex = 8, startRow = 0, endRow = 100, keyword = '' } = {}) {
      const body = {
        SortModel: [], StartRow: startRow, EndRow: endRow,
        FilterModel: {}, TabIndex: tabIndex, Keyword: keyword,
      };
      return this._request('POST', '/service-order/list', { body });
    }

    async getProject(id) {
      return this._request('GET', `/projects/${encodeURIComponent(id)}`);
    }

    // -- Fakturor (bara läsning) --
    _invoiceListBody(projectId) {
      return {
        startRow: 0, endRow: 100, rowGroupCols: [], valueCols: [], pivotCols: [],
        pivotMode: false, groupKeys: [], filterModel: {}, sortModel: [],
        ProjectId: String(projectId), Keyword: '',
      };
    }

    /** Kundfakturor på en order: POST /project/project-invoices → { Rows } */
    async getOrderCustomerInvoices(projectId) {
      const r = await this._request('POST', '/project/project-invoices', { body: this._invoiceListBody(projectId) });
      return Array.isArray(r) ? r : (r?.Rows || r?.rows || []);
    }

    /** Leverantörsfakturor på en order: POST /project/project-supplier-invoices → { Rows } */
    async getOrderSupplierInvoices(projectId) {
      const r = await this._request('POST', '/project/project-supplier-invoices', { body: this._invoiceListBody(projectId) });
      return Array.isArray(r) ? r : (r?.Rows || r?.rows || []);
    }

    /** Kundfakturans PDF: GET /customer-invoices/{id}/pdf → base64-sträng (ibland i ett objekt). */
    async getCustomerInvoicePdf(invoiceId) {
      const r = await this._request('GET', `/customer-invoices/${encodeURIComponent(invoiceId)}/pdf`);
      let b64 = typeof r === 'string' ? r
        : (r && (r.Bytes || r.FileContents || r.Content || r.Data || r.Base64 || r.Pdf)) || '';
      b64 = String(b64).replace(/^data:application\/pdf;base64,/, '').replace(/\s+/g, '');
      if (!b64 || !b64.startsWith('JVBER')) throw new Error('Svaret innehöll ingen PDF');
      return b64;
    }

    /**
     * Leverantörsfakturans PDF via Fortnox-integrationen:
     * POST /integrations/clients/fortnox/supplierinvoices/pdf { FortnoxId, GivenNumber } → { Bytes: base64 }.
     * (Radens SupplierInvoiceUrl pekar mot api.fortnox.se och kräver Fortnox-nycklar – går inte att öppna.)
     */
    async getSupplierInvoicePdf(row) {
      const fortnoxId = Number(row && row.IntegrationInformationId);
      const given = row && row.GivenNumber;
      if (!fortnoxId || given == null || given === '') throw new Error('Fakturan saknar Fortnox-koppling');
      const r = await this._request('POST', '/integrations/clients/fortnox/supplierinvoices/pdf', {
        body: { FortnoxId: fortnoxId, GivenNumber: String(given) },
      });
      const b64 = String((r && (r.Bytes || r.FileContents)) || '').replace(/\s+/g, '');
      if (!b64.startsWith('JVBER')) throw new Error('Svaret innehöll ingen PDF');
      return b64;
    }

    // -- Material / bilzoner --
    async getOrderMaterials(projectId) {
      const body = {
        StartRow: 0, EndRow: 200, ProjectId: String(projectId),
        FilterModel: {}, SortModel: [], RowGroupCols: [], ValueCols: [],
        PivotCols: [], PivotMode: false, GroupKeys: [], Keyword: '',
      };
      const primary = await this._request('POST', '/projects/reported-user-materials', { body }).catch(() => null);
      const rows = Array.isArray(primary) ? primary : (primary?.Rows || primary?.rows || []);
      return { rows, projectId: Number(projectId) };
    }

    async searchSnabbvalArticles({ articleGroupId = 7122, top = 50, keyword = '' } = {}) {
      const query = {
        ClientId: this.session.clientId,
        UserId: this.session.userId || 0,
        Keyword: keyword, Top: top, PageIndex: 1,
        ArticleGroupId: articleGroupId, ShowCost: true, PriceListId: 0,
      };
      return this._request('GET', '/search/articles/search', { query });
    }

    async getArticleSalesPrice(articleId, projectId) {
      this._projectPriceLists = this._projectPriceLists || new Map();
      let plId = this._projectPriceLists.get(String(projectId));
      if (!plId) {
        try {
          const proj = await this._request('GET', `/projects/${encodeURIComponent(projectId)}`);
          plId = proj?.PriceListId || 0;
          this._projectPriceLists.set(String(projectId), plId);
        } catch {}
      }
      return this._request('GET', `/articles/${encodeURIComponent(articleId)}/salesprice/${Number(plId) || 0}/0`);
    }

    async addMaterial({ projectId, articleId, articleNumber, benamning, antal, prisPerEnhet, materialUnitId, purchasePrice, discount }) {
      const uid = this.session.userId;
      if (!uid) throw new Error('Inloggad användare saknas – logga in igen');
      let ptId = 0, tType = 1;
      try {
        const tasks = await this._request('GET', `/${encodeURIComponent(projectId)}/tasks-deviations/materials`);
        const first = Array.isArray(tasks) ? tasks.find(t => t.ProjectTaskId) : null;
        if (first?.ProjectTaskId) { ptId = first.ProjectTaskId; tType = first.TaskType || 1; }
      } catch {}
      const price = Number(prisPerEnhet) || 0;
      const qty = Number(antal) || 0;
      const body = {
        ActualAndExpectedMaterialRequests: [{
          Name: benamning || '',
          Total: price * qty,
          MaterialUnitId: Number(materialUnitId) || 0,
          ArticleId: Number(articleId) || 0,
          InvoiceAble: true,
          ArticleNumber: articleNumber || '',
          Comment: '',
          Discount: Number(discount) || 0,
          CreateDate: new Date().toISOString().slice(0, 10),
          ReportQty: qty, ReportInvoiceQty: qty, BudgetQty: qty,
          Price: price, CostPrice: '',
          GrossPrice: null, PurchasePrice: Number(purchasePrice) || price,
          WholeSaleId: 0,
        }],
        DeleteActualMaterialIds: [],
        ProjectId: Number(projectId), ProjectTaskId: ptId, TaskType: tType, UserId: uid,
      };
      return this._request('POST', '/materials', { body });
    }
  }

  global.PPSession = PPSession;
  global.PPClient = PPClient;
  global.UnauthorizedError = UnauthorizedError;
})(window);
