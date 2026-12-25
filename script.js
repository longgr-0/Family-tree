import { decryptJson } from './crypto.js';
import {
  getLanguage,
  initI18n,
  mountLanguageSwitcher,
  onLanguageChange,
  t,
} from './i18n.js';

const searchEl = document.querySelector('#search');
const countEl = document.querySelector('#count');
const menuCountEl = document.querySelector('#menuCount');
const messageEl = document.querySelector('#message');
const viewportEl = document.querySelector('#tree');
const fitEl = document.querySelector('#fitTree');
const fitFloatEl = document.querySelector('#fitTreeFloat');
const menuToggleEl = document.querySelector('#menuToggle');
const controlsMenuEl = document.querySelector('#controlsMenu');
const treeHintEl = document.querySelector('#treeHint');
const treeHintCloseEl = document.querySelector('#treeHintClose');
const langSelectEl = document.querySelector('#langSelect');

const worldEl = document.createElement('div');
worldEl.className = 'tree-world';

const listEl = document.querySelector('#list');
const viewToggleEl = document.querySelector('#viewToggle');
const sheetEl = document.querySelector('#sheet');
const sheetBodyEl = document.querySelector('#sheetBody');
const sheetToggleEl = document.querySelector('#sheetToggle');
let view = localStorage.getItem('view') === 'list' ? 'list' : 'tree';
let sheetPath = null;

const MIN_ZOOM = 0.01;
const MAX_ZOOM = 1.8;
const MOBILE = matchMedia('(max-width: 760px)').matches; // shortcut: read once at load, no live resize
const CARD_WIDTH = MOBILE ? 150 : 204;
const CARD_HEIGHT = MOBILE ? 104 : 136;
document.documentElement.style.setProperty('--card-w', `${CARD_WIDTH}px`);
document.documentElement.style.setProperty('--card-h', `${CARD_HEIGHT}px`);
const SIBLING_GAP = 36;
const PARTNER_GAP = MOBILE ? 14 : 22;
const LEVEL_GAP = 64;
const CHART_PADDING = 40;

let family = null;
let loadError = null;
let chartSize = { width: 0, height: 0 };
let currentPositions = new Map();
let zoom = 1;
let offset = { x: 0, y: 0 };
let cameraChanged = false;
let collapsed = new Set();
const pointers = new Map();
let gestureStart = null;
let pointerMoved = false;
let suppressClick = false;

function allPeople(person) {
  return [
    person,
    ...(person.partner ? [person.partner] : []),
    ...(person.children || []).flatMap(allPeople),
  ];
}

function nodeWidth(person) {
  return person.partner ? CARD_WIDTH * 2 + PARTNER_GAP : CARD_WIDTH;
}

function personMatches(person, query) {
  return (
    person.name.toLowerCase().includes(query) ||
    Boolean(person.partner?.name?.toLowerCase().includes(query))
  );
}

function initials(name) {
  return name.trim().split(/\s+/).pop();
}

function visibleChildren(person, path, query) {
  if (query || !collapsed.has(path)) return person.children || [];
  return [];
}

function measureTree(person, path, query) {
  const children = visibleChildren(person, path, query);
  const childNodes = children.map((child, index) =>
    measureTree(child, `${path}-${index}`, query)
  );
  const childrenWidth = childNodes.length
    ? childNodes.reduce((sum, child) => sum + child.width, 0) +
      SIBLING_GAP * (childNodes.length - 1)
    : 0;

  const ownWidth = nodeWidth(person);
  return {
    person,
    path,
    children: childNodes,
    ownWidth,
    width: Math.max(ownWidth, childrenWidth),
  };
}

function positionTree(node, x, y, positions) {
  const centerX = x + node.width / 2;
  positions.push({ ...node, x: centerX - node.ownWidth / 2, y });

  if (!node.children.length) return;

  const childrenWidth =
    node.children.reduce((sum, child) => sum + child.width, 0) +
    SIBLING_GAP * (node.children.length - 1);
  let childX = centerX - childrenWidth / 2;

  node.children.forEach(child => {
    positionTree(child, childX, y + CARD_HEIGHT + LEVEL_GAP, positions);
    childX += child.width + SIBLING_GAP;
  });
}

function formatDate(value) {
  if (!value) return '';
  const text = String(value).trim();
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(text);
  if (!m) return text;
  return [m[3], m[2], m[1]].filter(Boolean).join('/');
}

function formatGender(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'male') return { label: t('person.male'), symbol: '♂', className: 'male' };
  if (normalized === 'female') return { label: t('person.female'), symbol: '♀', className: 'female' };
  return null;
}

function formatLifespan(person) {
  const birth = formatDate(person.birthDate);
  const death = formatDate(person.deathDate);
  if (birth && death) return t('person.lifespan', { birth, death });
  if (birth) return t('person.born', { date: birth });
  if (death) return t('person.died', { date: death });
  return t('person.fallbackRole');
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.entries(attributes).forEach(([key, value]) =>
    element.setAttribute(key, String(value))
  );
  return element;
}

function buildCard(person, x, y, query, { isPartner = false } = {}) {
  const matches = person.name.toLowerCase().includes(query);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = isPartner ? 'person partner' : 'person';
  button.style.left = `${x}px`;
  button.style.top = `${y}px`;
  if (query) button.classList.add(matches ? 'match' : 'dim');

  const gender = formatGender(person.gender);
  if (gender) button.classList.add(`gender-${gender.className}`);
  if (person.deathDate) button.classList.add('deceased');

  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = initials(person.name);

  if (gender) {
    const badge = document.createElement('span');
    badge.className = 'gender-badge';
    badge.textContent = gender.symbol;
    badge.title = gender.label;
    badge.setAttribute('aria-hidden', 'true');
    avatar.append(badge);
  }

  const name = document.createElement('strong');
  name.textContent = person.name;

  const dates = document.createElement('small');
  dates.className = 'dates';
  dates.textContent = formatLifespan(person);

  button.append(avatar, name, dates);

  const details = [
    isPartner ? t('person.partner') : null,
    gender?.label,
    dates.textContent,
  ]
    .filter(Boolean)
    .join(', ');

  return { button, details };
}

function personCards(node, query) {
  const hasChildren = (node.person.children || []).length > 0;
  const isCollapsed = collapsed.has(node.path) && !query;
  const { button, details } = buildCard(node.person, node.x, node.y, query);
  button.dataset.path = node.path;
  if (isCollapsed) button.classList.add('collapsed');

  if (hasChildren) {
    const toggle = document.createElement('span');
    toggle.className = 'toggle';
    toggle.setAttribute('aria-hidden', 'true');
    toggle.textContent = isCollapsed ? '+' : '−';
    button.append(toggle);
    button.setAttribute('aria-expanded', String(!isCollapsed));
    button.setAttribute(
      'aria-label',
      t(isCollapsed ? 'person.ariaToggleShow' : 'person.ariaToggleHide', {
        name: node.person.name,
        details,
      })
    );
    button.addEventListener('click', event => {
      if (suppressClick) {
        event.preventDefault();
        return;
      }
      if (event.target.closest('.toggle')) return toggleBranch(node.path);
      openSheet(node);
    });
  } else {
    button.setAttribute(
      'aria-label',
      t('person.ariaLeaf', { name: node.person.name, details })
    );
    button.addEventListener('click', () => !suppressClick && openSheet(node));
  }

  if (!node.person.partner) return [button];

  const { button: partnerBtn, details: partnerDetails } = buildCard(
    node.person.partner,
    node.x + CARD_WIDTH + PARTNER_GAP,
    node.y,
    query,
    { isPartner: true }
  );
  partnerBtn.setAttribute(
    'aria-label',
    t('person.ariaLeaf', { name: node.person.partner.name, details: partnerDetails })
  );
  partnerBtn.addEventListener('click', () => !suppressClick && openSheet(node, true));
  return [button, partnerBtn];
}

function toggleBranch(path) {
  if (collapsed.has(path)) collapsed.delete(path);
  else collapsed.add(path);
  cameraChanged = true;
  render({ refit: false, anchorPath: path });
}

function openSheet(node, isPartner = false) {
  sheetPath = node.path;
  const person = isPartner ? node.person.partner : node.person;
  const partner = isPartner ? node.person : node.person.partner;
  const gender = formatGender(person.gender);
  const title = document.createElement('h2');
  title.textContent = person.name;
  const info = document.createElement('p');
  info.textContent = [gender?.label, formatLifespan(person)].filter(Boolean).join(' · ');
  sheetBodyEl.replaceChildren(title, info);
  if (partner) {
    const partnerGender = formatGender(partner.gender);
    const partnerLabel = document.createElement('strong');
    partnerLabel.textContent = t('person.partner');
    const partnerInfo = document.createElement('p');
    partnerInfo.textContent = [
      `${partnerGender?.symbol ? `${partnerGender.symbol} ` : ''}${partner.name}`,
      formatLifespan(partner),
    ]
      .filter(Boolean)
      .join(' · ');
    sheetBodyEl.append(partnerLabel, partnerInfo);
  }
  const kids = node.person.children || [];
  if (kids.length) {
    const label = document.createElement('strong');
    label.textContent = t('topbar.children');
    const ul = document.createElement('ul');
    kids.forEach(kid => {
      const li = document.createElement('li');
      li.textContent = kid.name;
      ul.append(li);
    });
    sheetBodyEl.append(label, ul);
  }
  sheetToggleEl.hidden = !kids.length;
  sheetToggleEl.textContent = `${collapsed.has(node.path) ? '+' : '−'} ${t('topbar.children')}`;
  sheetEl.showModal();
}

function subtreeMatches(person, query) {
  return (
    personMatches(person, query) ||
    (person.children || []).some(c => subtreeMatches(c, query))
  );
}

function formatListPerson(person) {
  const gender = formatGender(person.gender);
  return `${gender?.symbol || ''} ${person.name} — ${formatLifespan(person)}`.trim();
}

function listItem(person, query, path) {
  const kids = (person.children || []).map((c, i) => [c, i]).filter(([c]) => !query || subtreeMatches(c, query));
  const text = person.partner
    ? `${formatListPerson(person)} ♥ ${formatListPerson(person.partner)}`
    : formatListPerson(person);
  const hit = query && personMatches(person, query);
  if (!kids.length) {
    const div = document.createElement('div');
    div.className = `list-leaf${hit ? ' match' : ''}`;
    div.textContent = text;
    return div;
  }
  const details = document.createElement('details');
  details.open = !!query || !collapsed.has(path);
  details.addEventListener('toggle', () => {
    if (query) return;
    if (details.open) collapsed.delete(path);
    else collapsed.add(path);
  });
  const summary = document.createElement('summary');
  summary.textContent = text;
  if (hit) summary.className = 'match';
  details.append(summary, ...kids.map(([kid, i]) => listItem(kid, query, `${path}-${i}`)));
  return details;
}

function renderList(query) {
  listEl.replaceChildren(listItem(family, query, '0'));
}

function applyView() {
  viewportEl.closest('.tree-panel').hidden = view === 'list';
  listEl.hidden = view !== 'list';
  viewToggleEl.textContent = t(view === 'list' ? 'topbar.viewTree' : 'topbar.viewList');
}

function drawConnections(nodes, svg) {
  const byPath = new Map(nodes.map(node => [node.path, node]));

  nodes.forEach(node => {
    if (node.person.partner) {
      const y = node.y + CARD_HEIGHT / 2;
      svg.append(
        svgElement('path', {
          class: 'partner-link',
          d: `M ${node.x + CARD_WIDTH} ${y} L ${node.x + CARD_WIDTH + PARTNER_GAP} ${y}`,
        })
      );
    }

    if (!node.children.length) return;

    const parentX = node.person.partner
      ? node.x + CARD_WIDTH + PARTNER_GAP / 2
      : node.x + CARD_WIDTH / 2;
    const parentY = node.person.partner
      ? node.y + CARD_HEIGHT / 2
      : node.y + CARD_HEIGHT;
    const childNodes = node.children.map(child => byPath.get(child.path));
    const childY = childNodes[0].y;
    const rowBottom = node.y + CARD_HEIGHT;
    const midY = rowBottom + (childY - rowBottom) / 2;
    const leftX = childNodes[0].x + CARD_WIDTH / 2;
    const rightX =
      childNodes[childNodes.length - 1].x + CARD_WIDTH / 2;

    const path = svgElement('path', {
      d: [
        `M ${parentX} ${parentY}`,
        `L ${parentX} ${midY}`,
        `M ${leftX} ${midY}`,
        `L ${rightX} ${midY}`,
        ...childNodes.map(
          child =>
            `M ${child.x + CARD_WIDTH / 2} ${midY} L ${
              child.x + CARD_WIDTH / 2
            } ${child.y}`
        ),
      ].join(' '),
    });
    svg.append(path);
  });
}

function updateTransform() {
  const scaledWidth = chartSize.width * zoom;
  const scaledHeight = chartSize.height * zoom;
  offset.x =
    scaledWidth <= viewportEl.clientWidth
      ? (viewportEl.clientWidth - scaledWidth) / 2
      : clamp(offset.x, viewportEl.clientWidth - scaledWidth, 0);
  offset.y =
    scaledHeight <= viewportEl.clientHeight
      ? (viewportEl.clientHeight - scaledHeight) / 2
      : clamp(offset.y, viewportEl.clientHeight - scaledHeight, 0);
  worldEl.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function setZoom(nextZoom, focalX = viewportEl.clientWidth / 2, focalY = viewportEl.clientHeight / 2) {
  const clampedZoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  const ratio = clampedZoom / zoom;
  offset = {
    x: focalX - (focalX - offset.x) * ratio,
    y: focalY - (focalY - offset.y) * ratio,
  };
  zoom = clampedZoom;
  cameraChanged = true;
  updateTransform();
}

function fitChart() {
  const availableWidth = viewportEl.clientWidth - CHART_PADDING * 2;
  const availableHeight = viewportEl.clientHeight - CHART_PADDING * 2;
  if (!chartSize.width || !chartSize.height || availableWidth <= 0 || availableHeight <= 0) {
    return;
  }

  zoom = clamp(
    Math.min(availableWidth / chartSize.width, availableHeight / chartSize.height, 1),
    MIN_ZOOM,
    MAX_ZOOM
  );
  offset = {
    x: (viewportEl.clientWidth - chartSize.width * zoom) / 2,
    y: (viewportEl.clientHeight - chartSize.height * zoom) / 2,
  };
  cameraChanged = false;
  updateTransform();
}

function frameChart() {
  if (viewportEl.clientWidth > 720) {
    fitChart();
    return;
  }

  zoom = clamp(0.72, MIN_ZOOM, MAX_ZOOM);
  offset = {
    x: (viewportEl.clientWidth - chartSize.width * zoom) / 2,
    y: (viewportEl.clientHeight - chartSize.height * zoom) / 2,
  };
  cameraChanged = false;
  updateTransform();
}

function focusChartPoint(worldX, worldY, nextZoom) {
  zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  offset = {
    x: viewportEl.clientWidth / 2 - worldX * zoom,
    y: viewportEl.clientHeight / 2 - worldY * zoom,
  };
  cameraChanged = true;
  updateTransform();
}

function updateCount() {
  if (!family) return;
  const total = allPeople(family).length;
  const text = t('intro.count', {
    total,
    connections: Math.max(0, total - 1),
  });
  countEl.textContent = text;
  menuCountEl.textContent = text;
}

function renderLoadError() {
  if (!loadError) return;
  viewportEl.textContent = t('status.loadError');
  messageEl.textContent = loadError.invalidFormat
    ? t('status.invalidFormat')
    : loadError.detail;
}

function render({ refit = false, anchorPath = null, focusMatch = true } = {}) {
  if (!family) return;

  const prevAnchor = anchorPath ? currentPositions.get(anchorPath) : null;
  const anchorScreen = prevAnchor
    ? {
        x: offset.x + (prevAnchor.x + CHART_PADDING + CARD_WIDTH / 2) * zoom,
        y: offset.y + (prevAnchor.y + CHART_PADDING + CARD_HEIGHT / 2) * zoom,
      }
    : null;

  const query = searchEl.value.trim().toLowerCase();
  const root = measureTree(family, '0', query);
  const positions = [];
  positionTree(root, 0, 0, positions);
  const contentWidth = root.width;
  const contentHeight =
    Math.max(...positions.map(node => node.y + CARD_HEIGHT)) || CARD_HEIGHT;

  chartSize = {
    width: contentWidth + CHART_PADDING * 2,
    height: contentHeight + CHART_PADDING * 2,
  };

  const svg = svgElement('svg', {
    class: 'connections',
    width: contentWidth,
    height: contentHeight,
    viewBox: `0 0 ${contentWidth} ${contentHeight}`,
    'aria-hidden': 'true',
  });
  const cardLayer = document.createElement('div');
  cardLayer.className = 'card-layer';

  worldEl.replaceChildren(svg, cardLayer);
  worldEl.style.width = `${chartSize.width}px`;
  worldEl.style.height = `${chartSize.height}px`;
  svg.style.left = `${CHART_PADDING}px`;
  svg.style.top = `${CHART_PADDING}px`;
  cardLayer.style.left = `${CHART_PADDING}px`;
  cardLayer.style.top = `${CHART_PADDING}px`;

  const shiftedPositions = positions.map(node => ({
    ...node,
    x: node.x,
    y: node.y,
  }));
  currentPositions = new Map(shiftedPositions.map(node => [node.path, node]));
  drawConnections(shiftedPositions, svg);
  shiftedPositions.forEach(node => cardLayer.append(...personCards(node, query)));

  viewportEl.replaceChildren(worldEl);
  requestAnimationFrame(() => {
    if (refit) {
      frameChart();
    } else {
      const nextAnchor = anchorPath ? currentPositions.get(anchorPath) : null;
      if (anchorScreen && nextAnchor) {
        offset = {
          x: anchorScreen.x - (nextAnchor.x + CHART_PADDING + CARD_WIDTH / 2) * zoom,
          y: anchorScreen.y - (nextAnchor.y + CHART_PADDING + CARD_HEIGHT / 2) * zoom,
        };
      }
      updateTransform();
    }
    if (query && focusMatch) {
      const match = shiftedPositions.find(node => personMatches(node.person, query));
      if (match) {
        focusChartPoint(
          match.x + CHART_PADDING + match.ownWidth / 2,
          match.y + CHART_PADDING + CARD_HEIGHT / 2,
          Math.max(zoom, 0.8)
        );
      }
    }
  });

  renderList(query);
  applyView();
  const matches = query
    ? allPeople(family).filter(person =>
        person.name.toLowerCase().includes(query)
      ).length
    : 0;
  messageEl.textContent = query && !matches ? t('status.noMatch') : '';
}

function resetPointerState() {
  pointers.clear();
  gestureStart = null;
  pointerMoved = false;
  viewportEl.classList.remove('dragging');
}

function currentGesture() {
  const points = [...pointers.values()];
  if (points.length === 1) {
    return {
      count: 1,
      x: points[0].x,
      y: points[0].y,
    };
  }
  if (points.length >= 2) {
    return {
      count: 2,
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2,
      distance: Math.hypot(
        points[1].x - points[0].x,
        points[1].y - points[0].y
      ),
    };
  }
  return null;
}

viewportEl.addEventListener('pointerdown', event => {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  if (!event.target.closest('.person')) {
    viewportEl.setPointerCapture(event.pointerId);
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  gestureStart = {
    gesture: currentGesture(),
    offset: { ...offset },
    zoom,
  };
  pointerMoved = false;
  viewportEl.classList.add('dragging');
});

viewportEl.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId) || !gestureStart) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const gesture = currentGesture();
  const start = gestureStart.gesture;
  if (!gesture || !start) return;

  const movement = Math.hypot(
    event.clientX - start.x,
    event.clientY - start.y
  );
  if (!pointerMoved && gesture.count === 1 && movement <= 6) return;
  pointerMoved = true;
  dismissHint();

  if (viewportEl.hasPointerCapture(event.pointerId) === false) {
    viewportEl.setPointerCapture(event.pointerId);
  }

  if (gesture.count === 2 && start.count === 2) {
    const viewportRect = viewportEl.getBoundingClientRect();
    const nextZoom = clamp(
      gestureStart.zoom * (gesture.distance / start.distance),
      MIN_ZOOM,
      MAX_ZOOM
    );
    const focalX = start.x - viewportRect.left;
    const focalY = start.y - viewportRect.top;
    const ratio = nextZoom / gestureStart.zoom;
    zoom = nextZoom;
    offset = {
      x:
        gesture.x -
        viewportRect.left -
        (focalX - gestureStart.offset.x) * ratio,
      y:
        gesture.y -
        viewportRect.top -
        (focalY - gestureStart.offset.y) * ratio,
    };
  } else if (gesture.count === 1 && start.count === 1) {
    offset = {
      x: gestureStart.offset.x + gesture.x - start.x,
      y: gestureStart.offset.y + gesture.y - start.y,
    };
  }

  cameraChanged = true;
  updateTransform();
});

function finishPointer(event) {
  if (!pointers.has(event.pointerId)) return;
  pointers.delete(event.pointerId);
  suppressClick = pointerMoved;
  window.setTimeout(() => {
    suppressClick = false;
  }, 0);
  if (pointers.size) {
    gestureStart = {
      gesture: currentGesture(),
      offset: { ...offset },
      zoom,
    };
  } else {
    resetPointerState();
  }
}

viewportEl.addEventListener('pointerup', finishPointer);
viewportEl.addEventListener('pointercancel', finishPointer);

viewportEl.addEventListener(
  'wheel',
  event => {
    event.preventDefault();
    const rect = viewportEl.getBoundingClientRect();
    const delta =
      event.deltaY *
      (event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? viewportEl.clientHeight
          : 1);
    setZoom(
      zoom * Math.exp(-delta * 0.0015),
      event.clientX - rect.left,
      event.clientY - rect.top
    );
  },
  { passive: false }
);

viewportEl.addEventListener('keydown', event => {
  const panStep = event.shiftKey ? 80 : 36;
  const actions = {
    ArrowLeft: () => (offset.x += panStep),
    ArrowRight: () => (offset.x -= panStep),
    ArrowUp: () => (offset.y += panStep),
    ArrowDown: () => (offset.y -= panStep),
    '+': () => setZoom(zoom * 1.2),
    '=': () => setZoom(zoom * 1.2),
    '-': () => setZoom(zoom / 1.2),
    '0': fitChart,
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  actions[event.key]();
  cameraChanged = true;
  updateTransform();
});

viewportEl.addEventListener('dblclick', event => {
  if (!event.target.closest('.person')) fitChart();
});

fitEl.addEventListener('click', fitChart);
fitFloatEl.addEventListener('click', fitChart);

function setMenuOpen(open) {
  controlsMenuEl.classList.toggle('open', open);
  menuToggleEl.setAttribute('aria-expanded', String(open));
}

menuToggleEl.addEventListener('click', () => {
  setMenuOpen(!controlsMenuEl.classList.contains('open'));
});

controlsMenuEl.addEventListener('click', event => {
  if (event.target.closest('button')) setMenuOpen(false);
});

document.addEventListener('click', event => {
  if (
    controlsMenuEl.classList.contains('open') &&
    !event.target.closest('#controlsMenu, #menuToggle')
  ) {
    setMenuOpen(false);
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && controlsMenuEl.classList.contains('open')) {
    setMenuOpen(false);
    menuToggleEl.focus();
  }
});

const HINT_KEY = 'family-tree-hint-dismissed';

function dismissHint() {
  if (treeHintEl.hidden) return;
  treeHintEl.hidden = true;
  try {
    localStorage.setItem(HINT_KEY, '1');
  } catch {}
}

function showHintIfNeeded() {
  if (!MOBILE) return;
  try {
    if (localStorage.getItem(HINT_KEY)) return;
  } catch {}
  treeHintEl.hidden = false;
}

treeHintCloseEl.addEventListener('click', dismissHint);

function collectPaths(person, path = '0') {
  return (person.children || []).length
    ? [
        path,
        ...person.children.flatMap((child, index) =>
          collectPaths(child, `${path}-${index}`)
        ),
      ]
    : [];
}

document.querySelector('#expandAll').addEventListener('click', () => {
  collapsed.clear();
  cameraChanged = true;
  render({ refit: false, anchorPath: '0' });
});

document.querySelector('#collapseAll').addEventListener('click', () => {
  if (!family) return;
  collectPaths(family).forEach(path => collapsed.add(path));
  cameraChanged = true;
  render({ refit: false, anchorPath: '0' });
});

viewToggleEl.addEventListener('click', () => {
  view = view === 'list' ? 'tree' : 'list';
  localStorage.setItem('view', view);
  applyView();
});
sheetToggleEl.addEventListener('click', () => {
  sheetEl.close();
  toggleBranch(sheetPath);
});
document.querySelector('#sheetClose').addEventListener('click', () => sheetEl.close());
sheetEl.addEventListener('click', event => event.target === sheetEl && sheetEl.close());

searchEl.addEventListener('input', () => render({ refit: true }));

const resizeObserver = new ResizeObserver(() => {
  if (!cameraChanged) frameChart();
  else updateTransform();
});
resizeObserver.observe(viewportEl);

onLanguageChange(() => {
  if (family) {
    updateCount();
    render({ refit: false, focusMatch: false });
  } else if (loadError) {
    renderLoadError();
  }
});

const PASS_KEY = 'family-tree-pass';

function readHashPass() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const pass = params.get('pass');
  if (!pass) return null;
  params.delete('pass');
  const rest = params.toString();
  window.history.replaceState(
    null,
    '',
    window.location.pathname + window.location.search + (rest ? `#${rest}` : '')
  );
  return pass;
}

function validateFamily(data) {
  if (!data || typeof data.name !== 'string' || !Array.isArray(data.children)) {
    const error = new Error('INVALID_FORMAT');
    error.invalidFormat = true;
    throw error;
  }
  return data;
}

async function unlockPayload(payload) {
  if (!globalThis.crypto?.subtle) {
    throw new Error(t('unlock.insecureContext'));
  }

  const safeGet = () => { try { return localStorage.getItem(PASS_KEY); } catch { return null; } };
  const safeSet = val => { try { localStorage.setItem(PASS_KEY, val); } catch {} };
  const safeDel = () => { try { localStorage.removeItem(PASS_KEY); } catch {} };

  for (const [candidate, fromStorage] of [[readHashPass(), false], [safeGet(), true]]) {
    if (!candidate) continue;
    try {
      const data = validateFamily(await decryptJson(payload, candidate));
      safeSet(candidate);
      return data;
    } catch (error) {
      if (error?.invalidFormat || error?.message === 'INVALID_ENCRYPTED_FORMAT') {
        throw error;
      }
      if (fromStorage) safeDel();
    }
  }

  const dialog = document.querySelector('#unlockDialog');
  const form = document.querySelector('#unlockForm');
  const input = document.querySelector('#passphrase');
  const errorEl = document.querySelector('#unlockError');
  const submitBtn = document.querySelector('#unlockSubmit');

  return new Promise((resolve, reject) => {
    const onCancel = event => event.preventDefault();
    const onSubmit = async event => {
      event.preventDefault();
      errorEl.textContent = '';
      submitBtn.disabled = true;
      try {
        const data = validateFamily(await decryptJson(payload, input.value));
        safeSet(input.value);
        input.value = '';
        dialog.removeEventListener('cancel', onCancel);
        form.removeEventListener('submit', onSubmit);
        dialog.close();
        resolve(data);
      } catch (error) {
        if (error?.invalidFormat || error?.message === 'INVALID_ENCRYPTED_FORMAT') {
          dialog.removeEventListener('cancel', onCancel);
          form.removeEventListener('submit', onSubmit);
          dialog.close();
          reject(error);
          return;
        }
        errorEl.textContent = t('unlock.wrongPass');
        input.select();
      } finally {
        submitBtn.disabled = false;
      }
    };

    dialog.addEventListener('cancel', onCancel);
    form.addEventListener('submit', onSubmit);
    dialog.showModal();
    input.focus();
  });
}

const i18nReady = initI18n().then(() => {
  mountLanguageSwitcher(langSelectEl);
  applyView();
});

const payloadReady = fetch('family.enc.json').then(response => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
});

Promise.all([i18nReady, payloadReady])
  .then(([, payload]) => unlockPayload(payload))
  .then(data => {
    family = data;
    loadError = null;
    updateCount();
    render({ refit: true });
    showHintIfNeeded();
  })
  .catch(error => {
    loadError = {
      invalidFormat: Boolean(
        error?.invalidFormat || error?.message === 'INVALID_ENCRYPTED_FORMAT'
      ),
      detail: error?.message || String(error),
    };
    renderLoadError();
  });
