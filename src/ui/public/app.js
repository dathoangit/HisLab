const state = {
  scenarios: [],
  selectedId: null,
  schema: 'adempiere',
  maxLimit: 5000,
  defaultLimit: 500,
  preview: null,
  params: [],
  view: 'scenarios',
  exports: []
};

const $ = (id) => document.getElementById(id);

const els = {
  sidebar: $('sidebar'),
  menu: $('menu'),
  scope: $('scope'),
  filter: $('filter'),
  list: $('scenario-list'),
  count: $('scenario-count'),
  login: $('login'),
  bench: $('bench'),
  exportsView: $('exports-view'),
  scenarioNav: $('scenario-nav'),
  scenarioSearch: $('scenario-search'),
  exportsSearch: $('exports-search'),
  navScenarios: $('nav-scenarios'),
  navExports: $('nav-exports'),
  loginForm: $('login-form'),
  token: $('token'),
  loginError: $('login-error'),
  heading: $('heading'),
  finding: $('finding'),
  note: $('note'),
  rowCount: $('row-count'),
  paramsPanel: $('params-panel'),
  paramsFields: $('params-fields'),
  previewBody: $('preview-body'),
  previewTitle: $('preview-title'),
  run: $('run'),
  runScenario: $('run-scenario'),
  countTotal: $('count-total'),
  signOut: $('sign-out'),
  refreshExports: $('refresh-exports'),
  exportsBody: $('exports-body'),
  exportsFinding: $('exports-finding'),
  exportsCount: $('exports-count')
};

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
  } catch {
    throw new Error('Không kết nối được máy chủ. Kiểm tra UI còn chạy và reload trang.');
  }
  if (response.status === 401) {
    showLogin();
    throw new Error('Cần đăng nhập.');
  }
  if (!response.ok) {
    let message = `Lỗi ${response.status}`;
    try {
      const body = await response.json();
      if (body.error) message = body.error;
    } catch {
      /* response had no JSON body */
    }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) return response.json();
  return response;
}

function showLogin() {
  els.login.hidden = false;
  els.bench.hidden = true;
  els.exportsView.hidden = true;
  els.signOut.hidden = true;
  els.list.replaceChildren();
  const note = document.createElement('li');
  note.className = 'empty-list';
  note.textContent = 'Đăng nhập để mở các kịch bản agent đã chuẩn bị.';
  els.list.append(note);
}

function showAuthedChrome() {
  els.login.hidden = true;
  els.signOut.hidden = false;
}

function setView(view) {
  state.view = view;
  const scenarios = view === 'scenarios';
  els.navScenarios.setAttribute('aria-current', scenarios ? 'page' : 'false');
  els.navExports.setAttribute('aria-current', scenarios ? 'false' : 'page');
  els.scenarioNav.hidden = !scenarios;
  els.scenarioSearch.hidden = !scenarios;
  els.exportsSearch.hidden = scenarios;
  els.bench.hidden = !scenarios || els.login.hidden === false;
  els.exportsView.hidden = scenarios || els.login.hidden === false;
  if (!scenarios) {
    els.bench.hidden = true;
  }
}

function collectParamValues() {
  const values = {};
  for (const param of state.params) {
    const input = $(`param-${param.name}`);
    values[param.name] = input ? input.value : '';
  }
  return values;
}

async function ensureContractParams() {
  for (const param of state.params) {
    if (param.type !== 'contract') continue;
    const hidden = $(`param-${param.name}`);
    const search = $(`param-search-${param.name}`);
    if (!hidden || !search) {
      throw new Error(`Thiếu ô chọn hợp đồng “${param.label}”. Reload trang (Ctrl+Shift+R).`);
    }
    if (hidden.value.trim()) continue;
    const q = search.value.trim();
    if (!q) {
      throw new Error(`Nhập từ khóa rồi bấm Tìm để chọn “${param.label}”.`);
    }
    const body = await api(`/api/contracts?q=${encodeURIComponent(q)}`);
    const contracts = body.contracts || [];
    const list = $(`param-matches-${param.name}`);
    const selected = $(`param-selected-${param.name}`);
    if (!contracts.length) {
      throw new Error(`Không có hợp đồng khớp “${q}”.`);
    }
    if (contracts.length === 1) {
      hidden.value = String(contracts[0].his_contract_id);
      if (selected) {
        selected.className = 'contract-selected';
        selected.textContent = contracts[0].name;
      }
      if (list) {
        list.replaceChildren();
        const li = document.createElement('li');
        li.className = 'contract-only';
        li.textContent = `1 kết quả: ${contracts[0].name}`;
        list.append(li);
      }
      continue;
    }
    if (list) {
      list.replaceChildren();
      const note = document.createElement('li');
      note.className = 'empty-list';
      note.textContent = `${contracts.length} hợp đồng trùng — bấm chọn đúng danh sách:`;
      list.append(note);
      for (const contract of contracts) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = contract.name;
        button.addEventListener('click', () => {
          hidden.value = String(contract.his_contract_id);
          if (selected) {
            selected.className = 'contract-selected';
            selected.textContent = contract.name;
          }
          for (const item of list.querySelectorAll('button')) {
            item.removeAttribute('aria-current');
          }
          button.setAttribute('aria-current', 'true');
        });
        li.append(button);
        list.append(li);
      }
    }
    throw new Error(
      `Có ${contracts.length} hợp đồng khớp “${q}”. Chọn đúng tên trong danh sách rồi chạy lại.`
    );
  }
}

function renderContractParam(param, wrap) {
  const searchId = `param-search-${param.name}`;
  const selectedId = `param-selected-${param.name}`;
  const listId = `param-matches-${param.name}`;

  const label = document.createElement('label');
  label.htmlFor = searchId;
  label.textContent = param.required ? `${param.label} *` : param.label;

  const searchRow = document.createElement('div');
  searchRow.className = 'contract-search';
  const search = document.createElement('input');
  search.id = searchId;
  search.type = 'search';
  search.placeholder = 'Gõ tên hoặc mã, rồi bấm Tìm';
  search.autocomplete = 'off';
  if (param.default) search.value = String(param.default);
  const findBtn = document.createElement('button');
  findBtn.type = 'button';
  findBtn.className = 'primary';
  findBtn.textContent = 'Tìm';
  searchRow.append(search, findBtn);

  const hidden = document.createElement('input');
  hidden.id = `param-${param.name}`;
  hidden.name = param.name;
  hidden.type = 'hidden';

  const selected = document.createElement('p');
  selected.id = selectedId;
  selected.className = 'contract-selected empty';
  selected.textContent = 'Chưa chọn hợp đồng. Bấm Tìm, rồi chọn đúng danh sách.';

  const list = document.createElement('ul');
  list.id = listId;
  list.className = 'contract-matches';

  function setSelected(contract) {
    if (!contract) {
      hidden.value = '';
      selected.className = 'contract-selected empty';
      selected.textContent = 'Chưa chọn hợp đồng. Bấm Tìm, rồi chọn đúng danh sách.';
      return;
    }
    hidden.value = String(contract.his_contract_id);
    selected.className = 'contract-selected';
    selected.textContent = `Đã chọn: ${contract.name}`;
  }

  function renderMatches(contracts) {
    list.replaceChildren();
    if (!contracts.length) {
      const li = document.createElement('li');
      li.className = 'empty-list';
      li.textContent = 'Không có hợp đồng khớp.';
      list.append(li);
      setSelected(null);
      return;
    }
    if (contracts.length === 1) {
      setSelected(contracts[0]);
      const li = document.createElement('li');
      li.className = 'contract-only';
      li.textContent = `1 kết quả — đã chọn tự động.`;
      list.append(li);
      return;
    }
    setSelected(null);
    const note = document.createElement('li');
    note.className = 'empty-list';
    note.textContent = `${contracts.length} hợp đồng trùng — bấm chọn đúng danh sách:`;
    list.append(note);
    for (const contract of contracts) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = contract.name;
      button.addEventListener('click', () => {
        setSelected(contract);
        for (const item of list.querySelectorAll('button')) {
          item.removeAttribute('aria-current');
        }
        button.setAttribute('aria-current', 'true');
      });
      li.append(button);
      list.append(li);
    }
  }

  async function runSearch() {
    const q = search.value.trim();
    setSelected(null);
    list.replaceChildren();
    if (!q) {
      const li = document.createElement('li');
      li.className = 'empty-list';
      li.textContent = 'Nhập từ khóa trước khi tìm.';
      list.append(li);
      return;
    }
    const loading = document.createElement('li');
    loading.className = 'empty-list';
    loading.textContent = 'Đang tìm…';
    list.append(loading);
    try {
      const body = await api(`/api/contracts?q=${encodeURIComponent(q)}`);
      renderMatches(body.contracts || []);
    } catch (error) {
      list.replaceChildren();
      const li = document.createElement('li');
      li.className = 'empty-list';
      li.textContent = error.message;
      list.append(li);
      setSelected(null);
    }
  }

  findBtn.addEventListener('click', () => {
    void runSearch();
  });
  search.addEventListener('input', () => {
    if (hidden.value) setSelected(null);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void runSearch();
    }
  });

  wrap.classList.add('contract-field');
  wrap.append(label, searchRow, selected, hidden, list);
  if (search.value.trim()) {
    void runSearch();
  }
}

function renderParams(params) {
  state.params = Array.isArray(params) ? params : [];
  els.paramsFields.replaceChildren();
  if (state.params.length === 0) {
    els.paramsPanel.hidden = true;
    return;
  }
  els.paramsPanel.hidden = false;
  for (const param of state.params) {
    const wrap = document.createElement('div');
    if (param.type === 'contract') {
      renderContractParam(param, wrap);
      els.paramsFields.append(wrap);
      continue;
    }
    const label = document.createElement('label');
    label.htmlFor = `param-${param.name}`;
    label.textContent = param.required ? `${param.label} *` : param.label;
    if (param.name === 'session') {
      const select = document.createElement('select');
      select.id = `param-${param.name}`;
      select.name = param.name;
      for (const option of [
        { value: 'all', label: 'Cả ngày (all)' },
        { value: 'morning', label: 'Sáng 1–12h (morning)' },
        { value: 'afternoon', label: 'Chiều 12–24h (afternoon)' }
      ]) {
        const opt = document.createElement('option');
        opt.value = option.value;
        opt.textContent = option.label;
        select.append(opt);
      }
      select.value = param.default || 'all';
      wrap.append(label, select);
      els.paramsFields.append(wrap);
      continue;
    }
    const input = document.createElement('input');
    input.id = `param-${param.name}`;
    input.name = param.name;
    input.className = param.type === 'text' ? '' : 'num';
    if (param.type === 'number') {
      input.type = 'number';
      input.step = 'any';
    } else if (param.type === 'date') {
      input.type = 'date';
    } else {
      input.type = 'text';
    }
    if (param.default !== undefined && param.default !== null) {
      input.value = String(param.default);
    }
    if (param.required) input.required = true;
    wrap.append(label, input);
    els.paramsFields.append(wrap);
  }
}

function selectScenario(scenario) {
  state.selectedId = scenario ? scenario.id : null;
  state.preview = null;
  els.heading.textContent = scenario ? scenario.title : 'Chọn kịch bản';
  els.note.textContent = scenario ? scenario.note : '';
  els.countTotal.disabled = !scenario;
  els.runScenario.disabled = !scenario;
  els.run.disabled = !scenario;
  renderParams(scenario ? scenario.params : []);
  setFinding(
    scenario
      ? 'Điền tham số → Lấy tổng / Chạy / Tải xlsx.'
      : 'Chọn một kịch bản ở danh sách bên trái.',
    null
  );
  renderPreview(null, '');
  els.previewTitle.textContent = 'Kết quả';
  renderList();
}

function setFinding(text, rowCount) {
  els.finding.textContent = text;
  if (rowCount === null || rowCount === undefined) {
    els.rowCount.textContent = '—';
    els.rowCount.classList.add('is-empty');
    return;
  }
  els.rowCount.textContent = new Intl.NumberFormat('en-GB').format(rowCount);
  els.rowCount.classList.remove('is-empty');
}

function renderList() {
  const query = els.filter.value.trim().toLowerCase();
  const rows = state.scenarios.filter((item) => {
    const haystack = `${item.title} ${item.id}`.toLowerCase();
    return haystack.includes(query);
  });
  els.count.textContent = `${state.scenarios.length} kịch bản`;
  els.list.replaceChildren();
  if (rows.length === 0) {
    const note = document.createElement('li');
    note.className = 'empty-list';
    note.textContent = state.scenarios.length === 0
      ? 'Chưa có kịch bản. Bảo agent thêm vào queries/scenarios.json.'
      : 'Không có kịch bản khớp ô tìm.';
    els.list.append(note);
    return;
  }
  for (const item of rows) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    if (item.id === state.selectedId) button.setAttribute('aria-current', 'true');
    const name = document.createElement('strong');
    name.textContent = item.title;
    const code = document.createElement('span');
    code.textContent = item.params?.length
      ? `${item.id} · ${item.params.length} tham số`
      : item.id;
    button.append(name, code);
    button.addEventListener('click', () => {
      selectScenario(item);
      setView('scenarios');
      showBench();
      els.sidebar.classList.remove('open');
    });
    li.append(button);
    els.list.append(li);
  }
}

function cellText(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function renderPreview(payload, error) {
  els.previewBody.replaceChildren();
  if (error) {
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = error;
    els.previewBody.append(p);
    return;
  }
  if (!payload) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Chưa có dòng nào. Điền tham số rồi bấm Chạy.';
    els.previewBody.append(p);
    return;
  }
  if (payload.rowCount === 0) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Câu lệnh chạy được và trả 0 dòng.';
    els.previewBody.append(p);
    return;
  }
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const numeric = new Set(
    payload.fields.filter((field) => payload.rows.some((row) => typeof row[field] === 'number'))
  );
  for (const field of payload.fields) {
    const th = document.createElement('th');
    th.textContent = field;
    if (numeric.has(field)) th.className = 'num';
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const row of payload.rows) {
    const tr = document.createElement('tr');
    for (const field of payload.fields) {
      const td = document.createElement('td');
      const text = cellText(row[field]);
      if (text === null) {
        td.textContent = '—';
        td.className = numeric.has(field) ? 'num dash' : 'dash';
      } else {
        td.textContent = text;
        if (numeric.has(field)) td.className = 'num';
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  els.previewBody.append(table);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'medium'
  }).format(date);
}

function renderExports() {
  els.exportsBody.replaceChildren();
  const count = state.exports.length;
  if (count === 0) {
    els.exportsCount.textContent = '0';
    els.exportsCount.classList.remove('is-empty');
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Chưa có file export. Agent ghi vào exports/ rồi bấm Làm mới.';
    els.exportsBody.append(p);
    return;
  }
  els.exportsCount.textContent = new Intl.NumberFormat('en-GB').format(count);
  els.exportsCount.classList.remove('is-empty');
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Tên file', 'Kích thước', 'Thời điểm', '']) {
    const th = document.createElement('th');
    th.textContent = label;
    if (label === 'Kích thước') th.className = 'num';
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const file of state.exports) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.className = 'mono';
    name.textContent = file.fileName;
    const size = document.createElement('td');
    size.className = 'num';
    size.textContent = formatBytes(file.bytes);
    const time = document.createElement('td');
    time.textContent = formatTime(file.mtime);
    const action = document.createElement('td');
    const link = document.createElement('a');
    link.className = 'text download-link';
    link.href = `/api/exports/${encodeURIComponent(file.fileName)}`;
    link.textContent = 'Tải';
    link.download = file.fileName;
    action.append(link);
    tr.append(name, size, time, action);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  els.exportsBody.append(table);
}

async function refreshExports() {
  els.exportsFinding.textContent = 'Đang đọc exports/…';
  try {
    const body = await api('/api/exports');
    state.exports = body.files || [];
    els.exportsFinding.textContent = 'File CSV, JSON, XLSX trong thư mục exports/.';
    renderExports();
  } catch (error) {
    els.exportsFinding.textContent = error.message;
    els.exportsCount.textContent = '—';
    els.exportsCount.classList.add('is-empty');
  }
}

function showBench() {
  showAuthedChrome();
  setView('scenarios');
  els.bench.hidden = false;
  els.exportsView.hidden = true;
}

async function showExports() {
  showAuthedChrome();
  setView('exports');
  els.bench.hidden = true;
  els.exportsView.hidden = false;
  await refreshExports();
}

async function refreshList(selectId) {
  const body = await api('/api/scenarios');
  state.scenarios = body.scenarios;
  const preferred = selectId || state.selectedId;
  const selected = state.scenarios.find((item) => item.id === preferred)
    || state.scenarios[0]
    || null;
  selectScenario(selected);
}

async function downloadBlob(response, fallbackName) {
  const blob = await response.blob();
  const match = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') || '');
  const fileName = match ? match[1] : fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
  return fileName;
}

async function enter(token) {
  await api('/api/session', {
    method: 'POST',
    body: JSON.stringify({ token })
  });
  const session = await api('/api/session');
  state.schema = session.schema;
  state.maxLimit = session.maxLimit;
  state.defaultLimit = session.defaultLimit;
  els.scope.textContent = `${session.schema} · chỉ đọc · tối đa ${session.maxLimit.toLocaleString('en-GB')} dòng`;
  showBench();
  await refreshList('checkup-day-with-admin');
}

els.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.loginError.textContent = '';
  try {
    await enter(els.token.value);
    els.token.value = '';
  } catch (error) {
    els.loginError.textContent = error.message;
  }
});

els.filter.addEventListener('input', renderList);

els.menu.addEventListener('click', () => {
  const open = els.sidebar.classList.toggle('open');
  els.menu.setAttribute('aria-expanded', open ? 'true' : 'false');
});

els.navScenarios.addEventListener('click', () => {
  showBench();
  els.sidebar.classList.remove('open');
});

els.navExports.addEventListener('click', async () => {
  await showExports();
  els.sidebar.classList.remove('open');
});

els.refreshExports.addEventListener('click', () => {
  void refreshExports();
});

els.countTotal.addEventListener('click', async () => {
  if (!state.selectedId) return;
  els.finding.textContent = 'Đang lấy tổng…';
  try {
    await ensureContractParams();
    const payload = await api(`/api/scenarios/${state.selectedId}/count`, {
      method: 'POST',
      body: JSON.stringify({ values: collectParamValues() })
    });
    const total = Number(payload.total || 0);
    setFinding(`Tổng ${total.toLocaleString('en-GB')} dòng khớp tham số.`, total);
    els.previewTitle.textContent = `Kết quả · Tổng ${total.toLocaleString('en-GB')}`;
    renderPreview(null, '');
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = `Tổng danh sách: ${total.toLocaleString('en-GB')}. Bấm Chạy nếu cần xem chi tiết.`;
    els.previewBody.replaceChildren(p);
  } catch (error) {
    setFinding(error.message, null);
    renderPreview(null, error.message);
  }
});

els.runScenario.addEventListener('click', async () => {
  if (!state.selectedId) return;
  els.finding.textContent = 'Đang chạy…';
  els.previewTitle.textContent = 'Kết quả';
  try {
    await ensureContractParams();
    const payload = await api(`/api/scenarios/${state.selectedId}/run`, {
      method: 'POST',
      body: JSON.stringify({ values: collectParamValues() })
    });
    state.preview = payload;
    const capped = payload.truncatedHint ? ` ${payload.truncatedHint}` : '';
    const total = payload.rowCount.toLocaleString('en-GB');
    els.previewTitle.textContent = `Kết quả · Tổng ${total}`;
    setFinding(
      `Tổng ${total} dòng (giới hạn ${payload.appliedLimit.toLocaleString('en-GB')}). Hiển thị ${payload.previewRows} dòng trên màn hình.${capped}`,
      payload.rowCount
    );
    renderPreview(payload, '');
  } catch (error) {
    setFinding(error.message, null);
    renderPreview(null, error.message);
  }
});

els.run.addEventListener('click', async () => {
  if (!state.selectedId) return;
  els.finding.textContent = 'Đang ghi workbook…';
  try {
    await ensureContractParams();
    const response = await api(`/api/scenarios/${state.selectedId}/xlsx`, {
      method: 'POST',
      body: JSON.stringify({ values: collectParamValues() })
    });
    const fileName = await downloadBlob(response, 'export.xlsx');
    els.finding.textContent = `Đã tải ${fileName}. Bản trên server nằm trong exports/.`;
  } catch (error) {
    els.finding.textContent = error.message;
  }
});

els.signOut.addEventListener('click', async () => {
  await fetch('/api/session', { method: 'DELETE' });
  state.scenarios = [];
  state.selectedId = null;
  state.exports = [];
  state.params = [];
  showLogin();
});

async function boot() {
  try {
    const session = await api('/api/session');
    state.schema = session.schema;
    state.maxLimit = session.maxLimit;
    state.defaultLimit = session.defaultLimit;
    els.scope.textContent = `${session.schema} · chỉ đọc · tối đa ${session.maxLimit.toLocaleString('en-GB')} dòng`;
    showBench();
    await refreshList('checkup-day-with-admin');
  } catch {
    showLogin();
  }
}

void boot();
