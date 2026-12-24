const treeEl = document.querySelector('#tree');
const searchEl = document.querySelector('#search');
const messageEl = document.querySelector('#message');
const zoomLevelEl = document.querySelector('#zoomLevel');
const treeStage = document.createElement('div');
treeStage.className = 'tree-stage';
const treeContent = document.createElement('div');
treeContent.className = 'tree-content';
treeStage.append(treeContent);
let zoom = 1;
let userZoomed = false;
const clampZoom = value => Math.max(0.05, Math.min(2.5, value));
// Anchor a point in viewport coordinates while the scrollable stage changes size.
function applyZoom(value, clientX, clientY) {
  const oldZoom = zoom;
  const oldRect = treeContent.getBoundingClientRect();
  const viewport = treeEl.getBoundingClientRect();
  const focalX = clientX ?? (viewport.left + viewport.width / 2);
  const focalY = clientY ?? (viewport.top + viewport.height / 2);
  zoom = clampZoom(value);
  const ratio = zoom / oldZoom;
  const width = treeContent.offsetWidth;
  const height = treeContent.offsetHeight;
  treeContent.style.transform = `scale(${zoom})`;
  treeStage.style.width = `${width * zoom}px`;
  treeStage.style.height = `${height * zoom}px`;
  // Account for the stage's auto margins as well as the change in scale.
  const newRect = treeContent.getBoundingClientRect();
  treeEl.scrollLeft += newRect.left + (focalX - oldRect.left) * ratio - focalX;
  treeEl.scrollTop += newRect.top + (focalY - oldRect.top) * ratio - focalY;
  zoomLevelEl.textContent = `${Math.round(zoom * 100)}%`;
}
function fitTree() {
  const style = getComputedStyle(treeEl);
  const available = treeEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const natural = treeContent.offsetWidth;
  if (natural > 0 && available > 0) applyZoom(Math.min(1, available / natural));
  userZoomed = false;
  treeEl.scrollLeft = 0;
  treeEl.scrollTop = 0;
}
function adjustZoom(factor) {
  userZoomed = true;
  applyZoom(zoom * factor);
}
document.querySelector('#zoomIn').addEventListener('click', () => adjustZoom(1.2));
document.querySelector('#zoomOut').addEventListener('click', () => adjustZoom(1 / 1.2));
document.querySelector('#fitTree').addEventListener('click', fitTree);
treeEl.addEventListener('wheel', event => {
  if (!treeContent.contains(event.target)) return;
  event.preventDefault();
  userZoomed = true;
  // Normalize wheel delta modes (pixels, lines, pages).
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? treeEl.clientHeight : 1);
  applyZoom(zoom * Math.exp(-delta * 0.0015), event.clientX, event.clientY);
}, { passive: false });
let lastDist = null;
let lastMid = null;
let lastDrag = null;
function touchInfo(touches) {
  const [a, b] = touches;
  return {
    dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2
  };
}
treeEl.addEventListener('touchstart', event => {
  if (event.touches.length === 2) {
    const info = touchInfo(event.touches);
    lastDist = info.dist;
    lastMid = { x: info.x, y: info.y };
    lastDrag = null;
  } else if (event.touches.length === 1) {
    lastDrag = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }
}, { passive: false });
treeEl.addEventListener('touchmove', event => {
  if (event.touches.length === 2) {
    event.preventDefault();
    const info = touchInfo(event.touches);
    if (lastDist !== null && lastDist > 0 && lastMid) {
      userZoomed = true;
      // Zoom around the previous midpoint, then pan to the new midpoint.
      applyZoom(zoom * info.dist / lastDist, lastMid.x, lastMid.y);
      treeEl.scrollLeft -= info.x - lastMid.x;
      treeEl.scrollTop -= info.y - lastMid.y;
    }
    lastDist = info.dist;
    lastMid = { x: info.x, y: info.y };
    lastDrag = null;
  } else if (event.touches.length === 1 && lastDrag) {
    // touch-action:none disables native scrolling, so allow one-finger panning.
    event.preventDefault();
    const touch = event.touches[0];
    treeEl.scrollLeft -= touch.clientX - lastDrag.x;
    treeEl.scrollTop -= touch.clientY - lastDrag.y;
    lastDrag = { x: touch.clientX, y: touch.clientY };
  }
}, { passive: false });
treeEl.addEventListener('touchend', event => {
  if (event.touches.length < 2) {
    lastDist = null;
    lastMid = null;
  }
  lastDrag = event.touches.length === 1
    ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
    : null;
}, { passive: true });
treeEl.addEventListener('touchcancel', () => {
  lastDist = null;
  lastMid = null;
  lastDrag = null;
}, { passive: true });
let lastTapTime = 0;
let lastTapX = 0;
let lastTapY = 0;
let gestureMoved = false;
treeEl.addEventListener('touchstart', event => {
  if (event.touches.length > 1) {
    lastTapTime = 0;
    gestureMoved = true;
  } else {
    gestureMoved = false;
  }
}, { passive: true });
treeEl.addEventListener('touchmove', () => { gestureMoved = true; }, { passive: true });
treeEl.addEventListener('touchend', event => {
    if (event.changedTouches.length !== 1 || event.touches.length || gestureMoved) return;
  const touch = event.changedTouches[0];
  const now = Date.now();
  if (now - lastTapTime < 320 && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) < 35) {
    event.preventDefault();
    event.stopPropagation();
    lastTapTime = 0;
    fitTree();
  } else {
    lastTapTime = now;
    lastTapX = touch.clientX;
    lastTapY = touch.clientY;
  }
}, { passive: false });
window.addEventListener('resize', () => {
  if (window.innerWidth <= 720 || !userZoomed) fitTree();
  else applyZoom(zoom);
});
let family = null;
const collapsed = new Set();

function allPeople(person) {
  return [person, ...(person.children || []).flatMap(allPeople)];
}
function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(s => s[0].toUpperCase()).join('');
}
function createBranch(person, path, query) {
  const li = document.createElement('li');
  const children = Array.isArray(person.children) ? person.children : [];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'person';
  const matches = person.name.toLowerCase().includes(query);
  if (query) button.classList.add(matches ? 'match' : 'dim');
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = initials(person.name);
  const name = document.createElement('strong');
  name.textContent = person.name;
  const year = document.createElement('small');
  year.textContent = person.birthYear ? `Born ${person.birthYear}` : 'Family member';
  button.append(avatar, name, year);
  if (children.length) {
    const toggle = document.createElement('span');
    toggle.className = 'toggle';
    const isCollapsed = collapsed.has(path) && !query;
    toggle.textContent = isCollapsed ? '+' : '−';
    button.setAttribute('aria-expanded', String(!isCollapsed));
    button.setAttribute('aria-label', `${person.name}: ${isCollapsed ? 'show' : 'hide'} descendants`);
    button.append(toggle);
    button.addEventListener('click', () => {
      if (collapsed.has(path)) collapsed.delete(path);
      else collapsed.add(path);
      render();
    });
    if (!isCollapsed) {
      const ul = document.createElement('ul');
      children.forEach((child, index) => ul.append(createBranch(child, `${path}-${index}`, query)));
      li.append(button, ul);
      return li;
    }
  } else {
    button.style.cursor = 'default';
  }
  li.append(button);
  return li;
}
function render() {
  if (!family) return;
  const query = searchEl.value.trim().toLowerCase();
  treeContent.replaceChildren();
  treeEl.replaceChildren(treeStage);
  const ul = document.createElement('ul');
  ul.append(createBranch(family, '0', query));
  treeContent.append(ul);
  if (window.innerWidth <= 720 || !userZoomed) fitTree();
  else applyZoom(zoom);
  const matches = query ? allPeople(family).filter(p => p.name.toLowerCase().includes(query)).length : 0;
  messageEl.textContent = query && !matches ? 'No matching family members found.' : '';
}
function collectPaths(person, path = '0') {
  return (person.children || []).length ? [path, ...person.children.flatMap((child, i) => collectPaths(child, `${path}-${i}`))] : [];
}
document.querySelector('#expandAll').addEventListener('click', () => { collapsed.clear(); render(); });
document.querySelector('#collapseAll').addEventListener('click', () => { if (!family) return; collectPaths(family).forEach(path => collapsed.add(path)); render(); });
searchEl.addEventListener('input', render);
fetch('family.json')
  .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
  .then(data => {
    if (!data || typeof data.name !== 'string' || !Array.isArray(data.children)) throw new Error('Invalid family.json format');
    family = data;
    const total = allPeople(family).length;
    document.querySelector('#count').textContent = `${total} family members · ${Math.max(0, total - 1)} connections`;
    render();
  })
  .catch(error => {
    treeEl.textContent = 'Could not load family.json. Start a local web server and check the JSON format.';
    messageEl.textContent = error.message;
  });
