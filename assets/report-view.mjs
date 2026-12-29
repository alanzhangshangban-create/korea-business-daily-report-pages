const sections = [
  { id: 'overview', title: '经营概览' },
  { id: 'brands', title: '品牌表现' },
  { id: 'channels', title: '达播与自营' },
  { id: 'intelligence', title: '行业与竞品动态' },
];

const refreshStageLabels = {
  CHECKING_HUE: '检查 Hue',
  READING: '读取中',
  CALCULATING: '计算中',
  VALIDATING: '复核中',
  PUBLISHING: '发布中',
  VERIFYING_ONLINE: '线上复核中',
  COMPLETED: '完成',
};

const refreshBindings = new WeakMap();
const latestPublishedReportUrl = 'https://alanzhangshangban-create.github.io/korea-business-daily-report-pages/daily/latest/';
const headerTimers = new WeakMap();

export function reportViewModel(report) {
  return {
    sections,
    units: [...(report.business_units ?? []), report.overall].filter(Boolean),
    brands: [...(report.brands ?? [])],
    stores: [...(report.stores ?? [])],
    news: [...(report.news ?? [])],
    metricStatuses: [...(report.metric_statuses ?? [])],
  };
}

function element(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = String(options.text);
  if (options.id) node.id = options.id;
  return node;
}

function money(value) {
  if (value === null || value === undefined) return '-';
  return `${new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) / 10000)}万`;
}

function percent(value) {
  if (value === null || value === undefined) return '-';
  return new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(Number(value));
}

function percentagePoints(value) {
  if (value === null || value === undefined) return '-';
  const formatted = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(Number(value) * 100);
  return `${Number(value) >= 0 ? '+' : ''}${formatted}个百分点`;
}

const stateLabels = {
  READY: '可用',
  NEEDS_DATA: '-',
  NOT_COMPARABLE: '不可比',
  NO_TARGET: '无独立目标',
  WORKDAY_ONLY: '仅工作日',
};

function weekendSalesLabel(reportDate, result) {
  const date = new Date(`${reportDate}T00:00:00Z`);
  const weekdayFromMonday = (date.getUTCDay() + 6) % 7;
  const usesPreviousWeekend = result?.detail?.startsWith('上周末')
    || (result?.status === 'WORKDAY_ONLY' && weekdayFromMonday < 5);
  if (date.getUTCDay() === 6 && !usesPreviousWeekend) return '周六净销售';
  return usesPreviousWeekend ? '上周末净销售' : '本周周末净销售';
}

function mondayWeekendView(report, now) {
  const breakdown = report.overall?.weekend_sales_breakdown;
  if (!breakdown || breakdown.sunday_date !== report.report_date) return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return parts.weekday === 'Mon'
    && `${parts.year}-${parts.month}-${parts.day}` === breakdown.display_date;
}

function weekendMetricItems(unit, report, showMondayWeekend) {
  const breakdown = unit.weekend_sales_breakdown;
  if (showMondayWeekend && breakdown) {
    return [
      ['周六净销售', breakdown.saturday, money],
      ['周日净销售', breakdown.sunday, money],
      ['上周末净销售 TTL', breakdown.total, money],
    ];
  }
  return [[weekendSalesLabel(report.report_date, unit.weekend_net_sales), unit.weekend_net_sales, money]];
}

function metricView(result, formatter = percent) {
  if (result?.status === 'READY' && result.value !== null && result.value !== undefined) {
    const value = element('span', { text: formatter(result.value) });
    if (result.detail?.startsWith('可比口径：')) {
      const note = element('small', { text: result.detail, className: 'comparison-note' });
      note.style.cssText = 'display:block;white-space:normal;min-width:170px;max-width:320px;font-size:11px;font-weight:400;line-height:1.5;margin-top:6px;color:#53607e';
      value.append(note);
    }
    return value;
  }
  const link = element('span', {
    text: stateLabels[result?.status] ?? '-',
    className: 'metric-link',
  });
  link.title = result?.detail ?? '指标暂不可用';
  return link;
}

function addText(parent, tag, text, className) {
  const child = element(tag, { text, className });
  parent.append(child);
  return child;
}

function setRefreshState(button, status, { message, state, active }) {
  button.disabled = Boolean(active);
  button.setAttribute('aria-busy', active ? 'true' : 'false');
  status.setAttribute('aria-busy', active ? 'true' : 'false');
  status.dataset.state = state;
  status.textContent = message;
}

function verifiedLatestUrl(detail) {
  if (!detail || detail.verified !== true) return null;
  const reportDate = detail.report_date;
  if (typeof reportDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return null;
  const parsedDate = new Date(`${reportDate}T00:00:00Z`);
  if (Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== reportDate) return null;
  const compactDate = reportDate.replaceAll('-', '');
  if (typeof detail.release_id !== 'string'
    || !new RegExp(`^${compactDate}-[0-9a-f]{12}$`).test(detail.release_id)) return null;
  if (typeof detail.latest_url !== 'string' || detail.latest_url !== detail.latest_url.trim()) return null;
  const authority = detail.latest_url.match(/^https:\/\/([^/?#]+)(?:[/?#]|$)/)?.[1];
  if (authority !== 'chulanzhang659-spec.github.io') return null;
  let latestUrl;
  try {
    latestUrl = new URL(detail.latest_url);
  } catch {
    return null;
  }
  if (latestUrl.protocol !== 'https:'
    || latestUrl.origin !== 'https://chulanzhang659-spec.github.io'
    || latestUrl.username
    || latestUrl.password
    || latestUrl.port
    || latestUrl.search
    || latestUrl.hash) return null;
  const canonicalPath = '/korea-business-daily-report-pages/daily/latest/';
  if (latestUrl.pathname !== canonicalPath && latestUrl.pathname !== canonicalPath.slice(0, -1)) return null;
  latestUrl.pathname = canonicalPath;
  return latestUrl.href;
}

export function bindRefreshEvents(root, options = {}) {
  const button = root.querySelector('#overall-refresh');
  const status = root.querySelector('#refresh-status');
  const eventTarget = options.eventTarget
    ?? (typeof window === 'undefined' ? null : window);
  const navigate = options.navigate
    ?? ((url) => window.location.assign(url));
  if (!button || !status || !eventTarget || button.dataset.koreaRefresh !== 'start') return () => {};

  refreshBindings.get(root)?.();
  const listeners = {
    'korea-refresh-ready': () => setRefreshState(button, status, {
      message: '刷新组件已就绪，请确认 Hue 已登录后点击“整体刷新”',
      state: 'success',
      active: false,
    }),
    'korea-refresh-progress': (event) => {
      const detail = event.detail ?? {};
      setRefreshState(button, status, {
        message: refreshStageLabels[detail.stage] ?? detail.message ?? '处理中',
        state: 'warning',
        active: true,
      });
    },
    'korea-refresh-failed': (event) => {
      const detail = event.detail ?? {};
      const stage = refreshStageLabels[detail.stage];
      setRefreshState(button, status, {
        message: detail.message ?? (stage ? `${stage}失败，请根据提示重试` : '刷新失败，请根据提示重试'),
        state: 'failure',
        active: false,
      });
    },
    'korea-refresh-complete': (event) => {
      const detail = event.detail ?? {};
      const latestUrl = verifiedLatestUrl(detail);
      if (!latestUrl) {
        setRefreshState(button, status, {
          message: '线上复核结果不完整，未跳转到新版日报',
          state: 'failure',
          active: false,
        });
        return;
      }
      setRefreshState(button, status, {
        message: refreshStageLabels.COMPLETED,
        state: 'success',
        active: false,
      });
      navigate(latestUrl);
    },
  };

  Object.entries(listeners).forEach(([type, listener]) => {
    eventTarget.addEventListener(type, listener);
  });
  const cleanup = () => Object.entries(listeners).forEach(([type, listener]) => {
    eventTarget.removeEventListener(type, listener);
  });
  refreshBindings.set(root, cleanup);
  return cleanup;
}

function addSectionHeader(parent, title, note, iconText) {
  const head = element('div', { className: 'section-head' });
  const titleWrap = element('div', { className: 'title' });
  addText(titleWrap, 'span', iconText, 'section-icon');
  addText(titleWrap, 'h2', title);
  head.append(titleWrap);
  addText(head, 'span', note, 'subtle');
  parent.append(head);
}

function targetView(value, target, timeProgress) {
  const root = element('div', { className: 'target' });
  const line = element('div', { className: 'target-line' });
  const fill = element('span', { className: 'target-fill' });
  fill.style.width = `${Math.min(Math.max(Number(value ?? 0) * 100, 0), 100)}%`;
  line.append(fill);
  if (timeProgress !== null && timeProgress !== undefined) {
    const marker = element('i', { className: 'target-marker' });
    marker.style.left = `${Math.min(Math.max(Number(timeProgress) * 100, 0), 100)}%`;
    line.append(marker);
  }
  const meta = element('div', { className: 'target-meta' });
  addText(meta, 'span', percent(value));
  addText(meta, 'span', target == null ? '无独立目标' : money(target));
  root.append(line, meta);
  return root;
}

function renderUnit(unit, report, day, progress, showMondayWeekend) {
  const hueCutoff = report.coverage?.hue_through;
  const card = element('article', { className: 'card unit' });
  addText(card, 'div', unit.brand, 'unit-name');
  const sales = element('div', { className: 'sales' });
  for (const [label, value, note] of [
    ['当日净销售额', unit.daily_net_sales, report.report_date],
    ['本月累计净销售额', unit.month_net_sales, hueCutoff ? `截至 ${hueCutoff}` : `截至${day}日`],
  ]) {
    const metric = element('div', { className: 'metric' });
    addText(metric, 'div', label, 'label');
    addText(metric, 'div', report.coverage && value == null ? '-' : money(value), 'money');
    addText(metric, 'div', note, 'subtle');
    sales.append(metric);
  }
  const quality = element('div', { className: 'quality' });
  const returns = element('div', { className: 'quality-row' });
  const returnValue = element('div');
  addText(returnValue, 'div', '整体退货率');
  addText(returnValue, 'div', percent(unit.return_rate), 'quality-value');
  addText(returns, 'div', `本月退款金额 ${money(unit.month_refund_amount)}`, 'refund');
  returns.prepend(returnValue);
  const attainment = element('div', { className: 'quality-row' });
  const attainmentValue = element('div');
  addText(attainmentValue, 'div', '月度目标达成率');
  addText(attainmentValue, 'div', percent(unit.target_attainment), 'quality-value');
  const attainmentDetail = element('div');
  attainmentDetail.append(targetView(unit.target_attainment, unit.monthly_target, progress));
  const delta = element('div', { className: 'subtle' });
  addText(delta, 'span', `时间进度 ${percent(progress)} · 目标进度差 `);
  delta.append(metricView(unit.progress_gap, percentagePoints));
  attainmentDetail.append(delta);
  attainment.append(attainmentValue, attainmentDetail);
  quality.append(returns, attainment);
  const comparisons = element('div', { className: `comparison-strip${showMondayWeekend ? ' monday-weekend' : ''}` });
  for (const [index, [label, result, formatter]] of [
    ['同比', unit.year_over_year, percent],
    ['环比', unit.month_over_month, percent],
    ['本周工作日净销售', unit.weekday_net_sales, money],
    ...weekendMetricItems(unit, report, showMondayWeekend),
  ].entries()) {
    const item = element('div', { className: `comparison-item${showMondayWeekend && index >= 3 ? ' weekend-card' : ''}` });
    addText(item, 'div', label, 'comparison-label');
    const value = element('div', { className: 'comparison-value' });
    value.append(metricView(result, formatter));
    item.append(value);
    comparisons.append(item);
  }
  card.append(sales, quality, comparisons);
  return card;
}

function createTable(headers) {
  const wrap = element('div', { className: 'scroll' });
  const table = element('table');
  const thead = element('thead');
  const row = element('tr');
  headers.forEach((header) => addText(row, 'th', header));
  thead.append(row);
  const body = element('tbody');
  table.append(thead, body);
  wrap.append(table);
  return { wrap, body };
}

function addCell(row, text, className) {
  addText(row, 'td', text, className);
}

function addMetricCell(row, result, formatter) {
  const cell = element('td');
  cell.append(metricView(result, formatter));
  row.append(cell);
}

function fillBrandRows(body, brands, progress, report, showMondayWeekend) {
  body.replaceChildren();
  brands.forEach((brand, index) => {
    const row = element('tr');
    addCell(row, index + 1);
    addCell(row, brand.brand);
    addCell(row, report.coverage && brand.daily_net_sales == null ? '-' : money(brand.daily_net_sales), 'money-cell');
    addCell(row, money(brand.month_net_sales), 'money-cell');
    addMetricCell(row, brand.weekday_net_sales, money);
    for (const [, result, formatter] of weekendMetricItems(brand, report, showMondayWeekend)) {
      addMetricCell(row, result, formatter);
    }
    addCell(row, money(brand.sampling_sales), 'money-cell');
    addCell(row, percent(brand.return_rate));
    const targetCell = element('td');
    targetCell.append(targetView(brand.target_attainment, brand.monthly_target, progress));
    row.append(targetCell);
    addMetricCell(row, brand.progress_gap, percentagePoints);
    addMetricCell(row, brand.year_over_year, percent);
    addMetricCell(row, brand.month_over_month, percent);
    body.append(row);
  });
}

function fillStoreRows(body, stores, progress) {
  body.replaceChildren();
  if (!stores.length) {
    const row = element('tr');
    const cell = element('td', { text: '-', className: 'empty' });
    cell.colSpan = 13;
    row.append(cell);
    body.append(row);
    return;
  }
  stores.forEach((store, index) => {
    const row = element('tr');
    [index + 1, store.store, store.brand, money(store.daily_net_sales), money(store.month_net_sales)].forEach((value, cellIndex) => addCell(row, value, cellIndex >= 3 ? 'money-cell' : undefined));
    addMetricCell(row, store.weekday_net_sales, money);
    addMetricCell(row, store.weekend_net_sales, money);
    addCell(row, money(store.sampling_sales), 'money-cell');
    addCell(row, percent(store.return_rate));
    const targetCell = element('td');
    if (store.target_attainment == null) targetCell.textContent = '无独立目标';
    else targetCell.append(targetView(store.target_attainment, store.monthly_target, progress));
    row.append(targetCell);
    addMetricCell(row, store.progress_gap, percentagePoints);
    addMetricCell(row, store.year_over_year, percent);
    addMetricCell(row, store.month_over_month, percent);
    body.append(row);
  });
}

function platformForChannelRow(row) {
  return ['天猫', '抖音', '快手', '小红书'].find((platform) => (
    row?.store_or_account === platform || row?.store_or_account?.startsWith(`${platform}-`)
  ));
}

function channelScope(row, platform) {
  return row.store_or_account.replace(`${platform}-`, '') || '汇总';
}

function sumChannelRows(rows, key) {
  if (!rows.length || rows.some((row) => row[key] === null || row[key] === undefined)) return null;
  return rows.reduce((total, row) => total + Number(row[key]), 0);
}

function renderOngredientsChannels(report) {
  const section = element('section', { className: 'section', id: 'channels' });
  addSectionHeader(section, 'Ongredients 达播与自营', '飞书四平台合计 · 小红书独立明细', '播');
  const card = element('div', { className: 'card channel-card' });
  const channelData = report.ongredients_channels;
  if (!channelData) {
    addText(card, 'div', '飞书源待补数据；Hue 经营数据仍按独立口径展示。', 'empty');
    section.append(card);
    return section;
  }
  const partial = Boolean(report.coverage?.feishu_missing);
  const channelMoney = (value) => partial && value == null ? '-' : money(value);

  const summary = element('div', { className: 'channel-summary' });
  const lead = element('div', { className: 'channel-lead' });
  addText(lead, 'div', channelData.brand, 'channel-brand');
  addText(lead, 'div', partial ? report.coverage.feishu_missing : channelData.unsplit_rows?.length
    ? '达人、自营合计仅含已拆分部分，小红书已计入。未拆分渠道单列支付总计，不分配到达人或自营，不重复计入 Hue 净销售。'
    : '飞书达人和自营按四个平台合计，不重复计入韩国事业部净销售额。小红书同时单列明细，已计入上方达人和自营总计。', 'channel-note');
  const kpis = element('div', { className: 'channel-kpis' });
  for (const [label, value] of [['达人', channelData.dabo_sales], ['自营', channelData.self_operated_sales]]) {
    const kpi = element('div', { className: 'channel-kpi' });
    addText(kpi, 'div', label, 'channel-kpi-label');
    addText(kpi, 'div', channelMoney(value), 'channel-kpi-value primary');
    kpis.append(kpi);
  }
  summary.append(lead, kpis);
  card.append(summary);
  const meta = element('div', { className: 'channel-meta' });
  addText(meta, 'span', `数据日 ${channelData.report_date}`);
  addText(meta, 'span', `工作表 ${channelData.sheet_name}`);
  card.append(meta);

  const weekend = channelData.weekend_net_sales;
  if (weekend && weekend.sunday_date === channelData.report_date) {
    const strip = element('div', { id: 'feishu-weekend', className: 'comparison-strip monday-weekend' });
    strip.hidden = true;
    for (const [label, value] of [
      [`周六净销售 · ${weekend.saturday_date}`, weekend.saturday],
      [`周日净销售 · ${weekend.sunday_date}`, weekend.sunday],
      ['上周末净销售合计（TTL）', weekend.total],
    ]) {
      const item = element('div', { className: 'comparison-item weekend-card' });
      addText(item, 'div', label, 'comparison-label');
      addText(item, 'div', value == null ? '-' : money(value), 'comparison-value');
      strip.append(item);
    }
    if (weekend.missing_dates?.length) addText(strip, 'div', `缺 ${weekend.missing_dates.join('、')} 净收入`, 'channel-note');
    card.append(strip);
  }

  const rows = (channelData.rows ?? []).filter((row) => platformForChannelRow(row));
  const unsplitRows = (channelData.unsplit_rows ?? []).filter((row) => platformForChannelRow(row) && row.date === channelData.report_date);
  const grid = element('div', { className: 'channel-platform-grid' });
  for (const platform of ['天猫', '抖音', '快手', '小红书']) {
    const platformRows = rows.filter((row) => platformForChannelRow(row) === platform);
    const platformTotal = key => {
      const known = platformRows.filter(row => row[key] != null);
      if (!partial || !known.length || known.length === platformRows.length) return channelMoney(sumChannelRows(platformRows, key));
      return channelMoney(sumChannelRows(known, key)) + '（已填）';
    };
    const platformUnsplit = unsplitRows.filter((row) => platformForChannelRow(row) === platform);
    const details = element('details', { className: `channel-platform${platform === '小红书' ? ' channel-platform-extra' : ''}` });
    const summaryNode = element('summary');
    addText(summaryNode, 'span', platform, 'channel-platform-title');
    addText(summaryNode, 'span', !partial && platform === '小红书' ? '独立展示 · 已计入达人 / 自营总计' : '渠道明细', 'channel-platform-hint');
    addText(
      summaryNode,
      'span',
      `${platformUnsplit.length ? platformRows.map(row => channelScope(row, platform)).join(' / ') + '：' : ''}达人 ${platformTotal('dabo_sales')} · 自营 ${platformTotal('self_operated_sales')}`,
      'channel-platform-values',
    );
    const paymentAmount = (row) => platform === '快手' && row.payment_total == null ? '-' : money(row.payment_total);
    for (const row of platformUnsplit) {
      addText(summaryNode, 'span', `${channelScope(row, platform)}：支付总计 ${paymentAmount(row)}（达人、自营未拆分）`, 'channel-platform-values');
    }
    details.append(summaryNode);
    const { wrap, body } = createTable(['业务线', '达人金额', '自营金额']);
    platformRows.forEach((row) => {
      const tableRow = element('tr');
      addCell(tableRow, channelScope(row, platform));
      addCell(tableRow, channelMoney(row.dabo_sales), 'money-cell');
      addCell(tableRow, channelMoney(row.self_operated_sales), 'money-cell');
      body.append(tableRow);
    });
    platformUnsplit.forEach((row) => {
      const tableRow = element('tr');
      addCell(tableRow, channelScope(row, platform));
      const totalCell = element('td', { text: `支付总计 ${paymentAmount(row)}（达人、自营未拆分）`, className: 'money-cell' });
      totalCell.colSpan = 2;
      tableRow.append(totalCell);
      body.append(tableRow);
    });
    details.append(wrap);
    grid.append(details);
  }
  card.append(grid);
  for (const row of channelData.unsplit_rows ?? []) {
    if (row.date === channelData.report_date && !platformForChannelRow(row)) {
      addText(card, 'div', row.store_or_account + ' · 支付总计 ' + channelMoney(row.payment_total) + '（达人、自营未拆分）', 'channel-meta');
    }
  }
  section.append(card);
  return section;
}

function renderNewsCard(news) {
  const card = element('article', { className: 'news-card' });
  const badges = element('div');
  addText(badges, 'span', news.quality_level ?? '常规更新', 'level-badge');
  addText(badges, 'span', news.category ?? '', 'tag');
  if (news.korea_related) addText(badges, 'span', '韩国事业部相关', 'tag');
  card.append(badges);
  addText(card, 'h3', news.headline ?? '');
  addText(card, 'p', news.summary ?? '');
  addText(card, 'div', '影响分析', 'why');
  addText(card, 'p', news.why_it_matters ?? '');
  const source = element('div', { className: 'source' });
  addText(source, 'span', news.primary_source ?? '');
  if (news.primary_url) {
    const link = element('a', { text: '查看原文' });
    link.href = news.primary_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    source.append(link);
  }
  card.append(source);
  if (Array.isArray(news.evidence_sources) && news.evidence_sources.length) {
    const verification = element('details', { className: 'news-verification' });
    addText(verification, 'summary', '交叉核验');
    const links = element('div', { className: 'source' });
    news.evidence_sources.forEach((evidence) => {
      const link = element('a', { text: evidence?.name ?? '核验来源' });
      link.href = evidence?.url ?? '#';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      links.append(link);
    });
    verification.append(links);
    card.append(verification);
  } else {
    addText(source, 'span', `${news.independent_source_count ?? 0}个独立信源`);
  }
  return card;
}

function renderNewsContents(root, news) {
  if (!news.length) {
    root.replaceChildren(element('div', {
      className: 'card empty',
      text: '已完成检索与交叉核验，暂无可发布更新。',
    }));
    return;
  }
  const modern = news.every((item) => ['industry', 'competitor', 'operations_ai'].includes(item.section));
  if (modern) {
    const columns = element('div', { className: 'news-columns news-columns-three' });
    const groups = [
      ['industry', '行业动态'],
      ['competitor', '竞品动态'],
      ['operations_ai', '平台与 AI'],
    ];
    const populatedGroups = groups.filter(([sectionName]) => news.some((item) => item.section === sectionName));
    columns.style.gridTemplateColumns = `repeat(${populatedGroups.length}, minmax(0, 1fr))`;
    populatedGroups.forEach(([sectionName, title]) => {
      const items = news.filter((item) => item.section === sectionName).slice(0, 3);
      const column = element('section', { className: 'card news-column' });
      addText(column, 'h3', title);
      const list = element('div', { className: 'news-list' });
      items.forEach((item) => list.append(renderNewsCard(item)));
      column.append(list);
      columns.append(column);
    });
    root.replaceChildren(columns);
    return;
  }
  const children = [];
  const featured = news.find((item) => item.section === 'featured');
  if (featured) {
    const card = renderNewsCard(featured);
    card.classList.add('card', 'feature');
    children.push(card);
  }
  const columns = element('div', { className: 'news-columns' });
  for (const [sectionName, title] of [['beauty', '美妆行业变化'], ['ai', 'AI 变化']]) {
    const column = element('section', { className: 'card news-column' });
    addText(column, 'h3', title);
    const list = element('div', { className: 'news-list' });
    news.filter((item) => item.section === sectionName).slice(0, 2).forEach((item) => list.append(renderNewsCard(item)));
    if (!list.childElementCount) addText(list, 'div', '新闻数据不完整', 'empty');
    column.append(list);
    columns.append(column);
  }
  children.push(columns);
  root.replaceChildren(...children);
}

function publicNewsUrl(locationHref, filename) {
  const pageUrl = new URL(locationHref);
  const artifactUrl = new URL(`../../news/${filename}`, pageUrl);
  if (pageUrl.protocol !== 'https:' || artifactUrl.origin !== pageUrl.origin) {
    throw new Error('Unexpected public news origin');
  }
  return artifactUrl.href;
}

function validatePublicNews(payload) {
  const items = payload?.items;
  if (!Array.isArray(items)) throw new Error('Invalid public news payload');
  if (payload?.schema_version === 2) {
    if (items.length > 9) throw new Error('Invalid public news payload');
    const counts = new Map();
    const urls = new Set();
    for (const item of items) {
      if (!['industry', 'competitor', 'operations_ai'].includes(item?.section)
        || item?.verification_status !== 'verified' || !item?.headline
        || !item?.primary_source || item?.evidence_has_primary !== true) {
        throw new Error('Invalid public news item');
      }
      counts.set(item.section, (counts.get(item.section) ?? 0) + 1);
      if (counts.get(item.section) > 3) throw new Error('Invalid public news layout');
      const evidence = Array.isArray(item.evidence_sources) ? item.evidence_sources : [];
      if (!evidence.some((source) => source?.kind === 'primary')
        || !evidence.some((source) => source?.kind === 'independent')) {
        throw new Error('Invalid public news evidence');
      }
      for (const source of evidence) {
        const url = new URL(source?.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.port) {
          throw new Error('Invalid public news source');
        }
      }
      const primaryUrl = new URL(item.primary_url);
      if (primaryUrl.protocol !== 'https:' || urls.has(primaryUrl.href)) {
        throw new Error('Invalid public news source');
      }
      urls.add(primaryUrl.href);
    }
    return items;
  }
  if (items.length !== 5) throw new Error('Invalid public news payload');
  const sections = items.map((item) => item?.section);
  if (JSON.stringify(sections) !== JSON.stringify(['featured', 'beauty', 'beauty', 'ai', 'ai'])) {
    throw new Error('Invalid public news layout');
  }
  const urls = new Set();
  for (const item of items) {
    if (!item?.headline || !item?.primary_source || item.evidence_has_primary !== true) {
      throw new Error('Invalid public news item');
    }
    const url = new URL(item.primary_url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || urls.has(url.href)) {
      throw new Error('Invalid public news source');
    }
    urls.add(url.href);
  }
  return items;
}

function publicNewsStatus(status) {
  const checkedAt = new Date(status?.checked_at);
  const checkedText = Number.isNaN(checkedAt.valueOf()) ? '' : new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(checkedAt);
  if (status?.status === 'updated' && Number.isInteger(status.item_count) && status.item_count >= 0) {
    const competitorNote = status?.coverage?.competitor_watch ? ' · 竞品暂无可发布更新' : '';
    return `全网检索与交叉核验：${checkedText}（北京时间）· 已验证 ${status.item_count} 条${competitorNote}`;
  }
  if (status?.status === 'checked_no_new' && checkedText) {
    return `全网检索与交叉核验：${checkedText}（北京时间）· 暂无可发布更新`;
  }
  if (status?.status === 'review_required' && checkedText) {
    return `公开源扫描：${checkedText}（北京时间）· 新线索待交叉核验`;
  }
  return '公开网页核查状态暂不可用，保留已发布新闻';
}

export async function refreshPublicNews(root, {
  fetchImpl = fetch,
  locationHref = typeof window === 'undefined' ? '' : window.location.href,
} = {}) {
  const statusNode = root.querySelector('#public-news-status');
  const newsRoot = root.querySelector('#news-root');
  if (!statusNode || !newsRoot) return;
  try {
    const latestUrl = publicNewsUrl(locationHref, 'latest.json');
    const statusUrl = publicNewsUrl(locationHref, 'status.json');
    const [latestResponse, statusResponse] = await Promise.all([
      fetchImpl(latestUrl, { cache: 'no-store', credentials: 'omit' }),
      fetchImpl(statusUrl, { cache: 'no-store', credentials: 'omit' }),
    ]);
    if (!latestResponse?.ok || !statusResponse?.ok) throw new Error('Public news unavailable');
    const [latest, status] = await Promise.all([latestResponse.json(), statusResponse.json()]);
    renderNewsContents(newsRoot, validatePublicNews(latest));
    statusNode.textContent = publicNewsStatus(status);
  } catch {
    statusNode.textContent = '公开网页核查暂不可用，保留已发布新闻';
  }
}

export function renderReport(root, report, options = {}) {
  const nowProvider = options.nowProvider ?? (() => new Date());
  const showMondayWeekend = mondayWeekendView(report, nowProvider());
  const model = reportViewModel(report);
  const reportDate = new Date(`${report.report_date}T00:00:00`);
  const day = Number(report.report_date.slice(-2));
  const progress = report.time_progress == null ? null : Number(report.time_progress);
  const page = element('div', { className: 'page' });
  const header = element('header', { className: 'head' });
  const heading = element('div');
  addText(heading, 'div', 'KOREA BUSINESS DAILY REPORT', 'eyebrow');
  addText(heading, 'h1', '韩国事业部日报');
  const collectedAt = report.refresh_metadata?.collected_at;
  const channelDate = report.ongredients_channels?.report_date;
  const sourceDates = channelDate && channelDate !== report.report_date
    ? ' · 飞书达人和自营截至 ' + channelDate
    : '';
  addText(
    heading,
    'div',
    report.coverage?.notice ?? `Hue 销售数据日 ${report.report_date}${sourceDates}${collectedAt ? ` · 采集 ${collectedAt}` : ''}（北京时间）`,
    'meta',
  );
  const headActions = element('div', { className: 'head-actions' });
  const dateBadge = addText(headActions, 'div', '', 'date');
  dateBadge.setAttribute('title', '北京时间');
  const refreshAvailableAt = options.refreshAvailableAt ?? (nowProvider().getTime() + 600_000);
  const dateFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
  });
  const refreshPanel = element('div', { className: 'refresh-panel' });
  const refreshButton = element('button', {
    id: 'overall-refresh',
    text: '刷新至最新已发布日报',
    className: 'refresh-button',
  });
  refreshButton.type = 'button';
  refreshButton.disabled = false;
  refreshButton.setAttribute('aria-describedby', 'refresh-status');
  const refreshStatus = element('div', {
    id: 'refresh-status',
    text: '仅重新加载已审核发布的数据，不读取 Hue',
    className: 'refresh-status',
  });
  refreshStatus.dataset.koreaRefreshStatus = '';
  refreshStatus.dataset.state = 'warning';
  refreshStatus.setAttribute('aria-live', 'polite');
  refreshStatus.setAttribute('aria-atomic', 'true');
  let refreshing = false;
  const updateHeader = () => {
    const now = nowProvider();
    dateBadge.textContent = dateFormat.format(now);
    const weekendStrip = page.querySelector('#feishu-weekend');
    if (weekendStrip) {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
      }).formatToParts(now).map(part => [part.type, part.value]));
      weekendStrip.hidden = parts.weekday !== 'Mon' || `${parts.year}-${parts.month}-${parts.day}` !== report.ongredients_channels?.weekend_net_sales?.display_date;
      weekendStrip.style.display = weekendStrip.hidden ? 'none' : '';
    }
    // The extension owns the active data-refresh button and its progress text.
    if (refreshButton.dataset.koreaRefresh === 'start') return;
    const remaining = Math.max(0, refreshAvailableAt - now.getTime());
    refreshButton.disabled = refreshing || remaining > 0;
    if (!refreshing) {
      refreshStatus.textContent = remaining > 0
        ? `已解锁 · ${Math.ceil(remaining / 60_000)} 分钟后可刷新`
        : '仅重新加载已审核发布的数据，不读取 Hue';
    }
  };
  updateHeader();
  const schedule = options.schedule ?? (typeof window === 'undefined' ? null : window.setInterval.bind(window));
  const previousTimer = headerTimers.get(root);
  if (previousTimer !== undefined && typeof window !== 'undefined') window.clearInterval(previousTimer);
  if (schedule) headerTimers.set(root, schedule(updateHeader, 1000));
  refreshButton.addEventListener('click', () => {
    updateHeader();
    if (refreshButton.disabled) return;
    refreshing = true;
    setRefreshState(refreshButton, refreshStatus, {
      message: '正在加载最新页面',
      state: 'warning',
      active: true,
    });
    const navigate = options.navigate ?? ((url) => window.location.assign(url));
    const currentUrl = options.locationHref ?? (typeof window === 'undefined' ? latestPublishedReportUrl : window.location.href);
    const latestUrl = new URL('../../daily/latest/', currentUrl);
    latestUrl.searchParams.set('refresh', String(nowProvider().getTime()));
    navigate(latestUrl.href);
  });
  refreshPanel.append(refreshButton, refreshStatus);
  headActions.append(refreshPanel);
  header.append(heading, headActions);
  page.append(header);
  const nav = element('nav', { className: 'nav' });
  model.sections.forEach(({ id, title }) => {
    const link = element('a', { text: title });
    link.href = `#${id}`;
    nav.append(link);
  });
  page.append(nav);

  const overview = element('section', { className: 'section', id: 'overview' });
  addSectionHeader(overview, '经营概览', '净销售额口径', '◔');
  const unitGrid = element('div', { className: 'unit-grid' });
  model.units.forEach((unit) => unitGrid.append(renderUnit(unit, report, day, progress, showMondayWeekend)));
  overview.append(unitGrid);
  page.append(overview);

  const brandsSection = element('section', { className: 'section', id: 'brands' });
  addSectionHeader(brandsSection, '品牌表现', '按本月累计净销售额降序', '▦');
  const filters = element('div', { className: 'filters' });
  const brandCard = element('div', { className: 'card table-card' });
  addText(brandCard, 'div', '品牌表现对比', 'table-head');
  const weekendHeaders = showMondayWeekend
    ? ['周六净销售', '周日净销售', '上周末净销售 TTL']
    : [weekendSalesLabel(report.report_date, report.overall?.weekend_net_sales)];
  const brandTable = createTable(['排名', '品牌', '当日净销售额', '月累计净销售额', '本周工作日净销售', ...weekendHeaders, '派样销售额', '退货率', '月目标达成率', '目标进度差', '同比', '环比']);
  brandCard.append(brandTable.wrap);
  const applyFilter = (brand) => {
    const visibleBrands = brand === 'all' ? model.brands : model.brands.filter((item) => item.brand === brand);
    fillBrandRows(brandTable.body, visibleBrands, progress, report, showMondayWeekend);
  };
  ['全部品牌', ...model.brands.map((item) => item.brand)].forEach((label, index) => {
    const button = element('button', { text: label, className: `chip${index === 0 ? ' active' : ''}` });
    button.type = 'button';
    button.addEventListener('click', () => {
      filters.querySelectorAll('button').forEach((item) => item.classList.remove('active'));
      button.classList.add('active');
      applyFilter(index === 0 ? 'all' : label);
    });
    filters.append(button);
  });
  brandsSection.append(filters, brandCard);
  applyFilter('all');
  page.append(brandsSection);

  page.append(renderOngredientsChannels(report));
  updateHeader();

  const intelligence = element('section', { className: 'section', id: 'intelligence' });
  addSectionHeader(intelligence, '行业与竞品动态', '全网检索与交叉核验', '◎');
  const publicNewsStatus = element('div', {
    id: 'public-news-status',
    text: '公开网页新闻将在本页加载后独立核查',
    className: 'subtle',
  });
  const newsRoot = element('div', { id: 'news-root' });
  renderNewsContents(newsRoot, model.news);
  intelligence.append(publicNewsStatus, newsRoot);
  page.append(intelligence);
  addText(page, 'footer', '仅展示通过交叉核验的公开动态；同一通稿的重复转载已合并。');
  root.replaceChildren(page);
  bindRefreshEvents(root, options);
}

function renderPublicationList(root, title, publications) {
  const page = element('div', { className: 'page' });
  addText(page, 'h1', title);
  const list = element('div', { className: 'unit-grid' });
  publications.forEach((publication) => {
    const link = element('a', { className: 'card feature' });
    link.href = publication.path ?? `./daily/${publication.report_date}/`;
    addText(link, 'strong', publication.label ?? publication.report_date);
    list.append(link);
  });
  page.append(list);
  root.replaceChildren(page);
}

export function renderHome(root, payload) {
  const publications = [payload.latest, ...(payload.history ?? [])].filter(Boolean);
  renderPublicationList(root, '韩国事业部日报', publications);
}

export function renderHistory(root, payload) {
  renderPublicationList(root, '历史日报', payload.publications ?? []);
}
