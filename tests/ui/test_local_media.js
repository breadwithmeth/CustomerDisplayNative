// Харнесс локальной рекламы: DOM/video-заглушки, ручные часы и события плеера.
// Запуск: node tests/ui/test_local_media.js display-ui/app.js
'use strict';
const fs = require('fs');

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this.value = '';
    this._textContent = '';
    this._innerHTML = '';
    this._classes = new Set();
    this._selectorCache = new Map();
    this._src = '';
    this.clientWidth = 1920;
    this.clientHeight = 1080;
    this.offsetWidth = 100;
    this.playCount = 0;
    this.pauseCount = 0;
    this.loadCount = 0;
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.classList = {
      add: (...names) => names.forEach((name) => this._classes.add(name)),
      remove: (...names) => names.forEach((name) => this._classes.delete(name)),
      contains: (name) => this._classes.has(name),
      toggle: (name, force) => {
        const on = force === undefined ? !this._classes.has(name) : !!force;
        if (on) this._classes.add(name);
        else this._classes.delete(name);
        return on;
      },
    };
  }

  get className() { return Array.from(this._classes).join(' '); }
  set className(value) {
    this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
  }
  get textContent() { return this._textContent; }
  set textContent(value) { this._textContent = String(value || ''); }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = String(value || '');
    this.children = [];
  }
  get src() { return this._src; }
  set src(value) {
    this._src = String(value || '');
    this.attributes.set('src', this._src);
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceWith(other) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const index = parent.children.indexOf(this);
    parent.removeChild(this);
    parent.children.splice(index, 0, other);
    other.parentNode = parent;
  }
  cloneNode() { return new FakeElement(this.tagName); }

  setAttribute(name, value) {
    if (name === 'src') this.src = value;
    else this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    if (name === 'src') return this._src || null;
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'src') this._src = '';
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
  }
  emit(type, extra = {}) {
    const event = { type, target: this, ...extra };
    for (const fn of (this.listeners.get(type) || []).slice()) fn.call(this, event);
  }
  click() { this.emit('click'); }

  querySelector(selector) {
    if (selector === 'video' || selector === 'img') {
      return this.descendants().find((node) => node.tagName === selector.toUpperCase()) || null;
    }
    const found = this.descendants().find((node) =>
      selector.startsWith('.') && node.classList.contains(selector.slice(1)));
    if (found) return found;
    if (!this._selectorCache.has(selector)) this._selectorCache.set(selector, new FakeElement());
    return this._selectorCache.get(selector);
  }
  querySelectorAll(selector) {
    if (selector === 'video' || selector === 'img') {
      return this.descendants().filter((node) => node.tagName === selector.toUpperCase());
    }
    return [];
  }
  descendants() {
    const result = [];
    for (const child of this.children) {
      result.push(child, ...child.descendants());
    }
    return result;
  }

  play() {
    this.playCount++;
    this.paused = false;
    this.ended = false;
    return Promise.resolve();
  }
  pause() {
    this.pauseCount++;
    this.paused = true;
  }
  load() {
    this.loadCount++;
    this.paused = true;
    this.ended = false;
  }
  finish() {
    this.ended = true;
    this.paused = true;
    this.emit('ended');
  }
}

const elements = new Map();
const documentListeners = new Map();
const document = {
  hidden: false,
  getElementById(id) {
    if (!elements.has(id)) {
      const node = new FakeElement();
      node.id = id;
      elements.set(id, node);
    }
    return elements.get(id);
  },
  createElement: (tag) => new FakeElement(tag),
  querySelector: () => new FakeElement(),
  querySelectorAll: () => [],
  addEventListener(type, fn) {
    if (!documentListeners.has(type)) documentListeners.set(type, []);
    documentListeners.get(type).push(fn);
  },
  removeEventListener() {},
  emit(type) {
    for (const fn of (documentListeners.get(type) || []).slice()) fn();
  },
};
const window = { addEventListener() {} };
const location = { search: '?kiosk=1' };

let now = 0;
let timerSeq = 0;
const timeouts = [];
const intervals = [];
const setTimeoutFake = (fn, ms) => {
  const id = ++timerSeq;
  timeouts.push({ id, fn, at: now + (ms || 0) });
  return id;
};
const setIntervalFake = (fn, ms) => {
  intervals.push({ fn, ms });
  return intervals.length;
};
function fireDueTimeouts() {
  let guard = 0;
  while (timeouts.some((timer) => timer.at <= now)) {
    if (++guard > 1000) throw new Error('Цикл таймеров не завершается');
    const due = timeouts.filter((timer) => timer.at <= now).sort((a, b) => a.id - b.id);
    for (const timer of due) {
      const index = timeouts.indexOf(timer);
      if (index >= 0) timeouts.splice(index, 1);
      timer.fn();
    }
  }
}
function advanceSeconds(seconds) {
  for (let i = 0; i < seconds; i++) {
    now += 1000;
    fireDueTimeouts();
    for (const timer of intervals) timer.fn();
    fireDueTimeouts();
  }
}
function advanceTimeouts(ms) {
  now += ms;
  fireDueTimeouts();
}

let rafSeq = 0;
const rafs = [];
const requestAnimationFrame = (fn) => {
  rafs.push({ id: ++rafSeq, fn, cancelled: false });
  return rafSeq;
};
const cancelAnimationFrame = (id) => {
  const frame = rafs.find((item) => item.id === id);
  if (frame) frame.cancelled = true;
};
function flushRafs() {
  for (let round = 0; round < 3; round++) {
    const pending = rafs.splice(0);
    for (const frame of pending) if (!frame.cancelled) frame.fn(now);
  }
}

const appJs = process.argv[2];
const src = fs.readFileSync(appJs, 'utf8');
const make = new Function('window', 'document', 'location', 'setInterval', 'setTimeout',
  'requestAnimationFrame', 'cancelAnimationFrame', 'performance',
  src + '\nreturn window.__pos;');
const pos = make(window, document, location, setIntervalFake, setTimeoutFake,
  requestAnimationFrame, cancelAnimationFrame, { now: () => now });
flushRafs();

let failures = 0;
let checks = 0;
function check(cond, msg) {
  checks++;
  console.log((cond ? '  [OK]   ' : '  [FAIL] ') + msg);
  if (!cond) failures++;
}
const waitingHost = document.getElementById('waitingAdLayers');
const shoppingHost = document.getElementById('shoppingAdLayers');
const currentLayer = (host) => host.children[host.children.length - 1];
const currentMedia = (host, tag) => {
  const layer = currentLayer(host);
  return layer ? layer.querySelector(tag) : null;
};
const item = (kind, name) => ({ kind, url: 'https://app.localmedia/' + name });

console.log('Сценарий 1: версия и встроенная реклама');
check(window.UI_VERSION === '1.1.3.7', 'UI_VERSION = ' + window.UI_VERSION);
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad1_full.jpg',
  'на заставке стартовая встроенная картинка');
check(currentMedia(shoppingHost, 'img')?.src === 'assets/ad1.jpg',
  'в покупке стартовая встроенная картинка');

console.log('Сценарий 2: смешанный плейлист и таймеры картинок');
pos.dispatch({ type: 'ads/playlist', items: [item('image', 'one.jpg'), item('video', 'two.mp4'), item('image', 'three.jpg')] });
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/one.jpg',
  'новый плейлист начинается с первой картинки');
check(currentMedia(shoppingHost, 'img')?.src === 'https://app.localmedia/one.jpg',
  'индекс панели покупки тоже безопасно сброшен');
check(document.getElementById('waDots').children.length === 3, 'точки соответствуют длине плейлиста');
check(document.getElementById('devAdSelect').children.length === 3,
  'ручной выбор получил все локальные элементы');
advanceSeconds(7);
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/one.jpg',
  'WAITING не переключает картинку раньше 8 с');
advanceSeconds(1);
let waitingVideo = currentMedia(waitingHost, 'video');
check(waitingVideo?.src === 'https://app.localmedia/two.mp4', 'WAITING перешёл к видео через 8 с');
check(waitingVideo?.muted === true && waitingVideo?.defaultMuted === true && waitingVideo?.playsInline === true,
  'видео muted и playsinline');
check(waitingVideo?.playCount === 1 && waitingVideo?.paused === false, 'видимое видео запущено');
advanceSeconds(20);
check(currentLayer(waitingHost).querySelector('video') === waitingVideo && waitingVideo.playCount === 1,
  'видео не переключается секундным таймером');

pos.dispatch({ type: 'check/item', name: 'Товар 10,00' });
check(waitingVideo.paused === true, 'видео WAITING поставлено на паузу на скрытом экране');
advanceSeconds(9);
check(currentMedia(shoppingHost, 'img')?.src === 'https://app.localmedia/one.jpg',
  'SHOPPING не переключает картинку раньше 10 с');
advanceSeconds(1);
const shoppingVideo = currentMedia(shoppingHost, 'video');
check(shoppingVideo?.src === 'https://app.localmedia/two.mp4' && shoppingVideo?.paused === false,
  'SHOPPING запустил видео после 10-секундной картинки');

console.log('Сценарий 3: ended, переход и очистка видео');
shoppingVideo.currentTime = 9;
shoppingVideo.finish();
check(currentMedia(shoppingHost, 'img')?.src === 'https://app.localmedia/three.jpg',
  'ended в SHOPPING переключает на следующий элемент');
pos.dispatch({ type: 'check/clear' });
check(waitingVideo.paused === false, 'видео продолжилось при возврате на его экран');
waitingVideo.finish();
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/three.jpg',
  'ended в WAITING переключает на следующий элемент');
advanceTimeouts(700);
check(waitingVideo.src === '' && waitingVideo.loadCount > 0 && shoppingVideo.src === '' && shoppingVideo.loadCount > 0,
  'у удалённых видео очищен src и вызван load');

console.log('Сценарий 4: повтор единственного видео');
pos.dispatch({ type: 'ads/playlist', items: [item('video', 'single.mp4')] });
waitingVideo = currentMedia(waitingHost, 'video');
const singleLayer = currentLayer(waitingHost);
waitingVideo.currentTime = 15;
waitingVideo.finish();
check(currentLayer(waitingHost) === singleLayer, 'единственное видео не заменяется новым слоем');
check(waitingVideo.currentTime === 0 && waitingVideo.playCount === 2 && waitingVideo.paused === false,
  'единственное видео перемотано и запущено повторно');
check(currentMedia(shoppingHost, 'video')?.paused === true, 'скрытая копия единственного видео не играет');

console.log('Сценарий 5: ошибки медиа и защита от цикла');
pos.dispatch({ type: 'ads/playlist', items: [item('image', 'broken.jpg'), item('video', 'working.mp4'), item('image', 'last.jpg')] });
const brokenImage = currentMedia(waitingHost, 'img');
brokenImage.emit('error');
const workingVideo = currentMedia(waitingHost, 'video');
check(workingVideo?.src === 'https://app.localmedia/working.mp4' && workingVideo?.paused === false,
  'битая картинка пропущена, следующее видео играет');
workingVideo.emit('error');
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/last.jpg',
  'битое видео пропущено без повторного запуска');
advanceTimeouts(700);
check(workingVideo.src === '' && workingVideo.loadCount > 0, 'ошибочное видео тоже полностью очищено');

pos.dispatch({ type: 'ads/playlist', items: [
  { kind: 'audio', url: 'https://app.localmedia/audio.mp3' },
  { kind: 'image', url: '' },
  item('image', 'valid.jpg'),
] });
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/valid.jpg',
  'некорректные записи отфильтрованы на входе');
pos.dispatch({ type: 'ads/playlist', items: [item('video', 'only-broken.mp4')] });
const onlyBroken = currentMedia(waitingHost, 'video');
onlyBroken.emit('error');
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad1_full.jpg',
  'полностью битый локальный список возвращает встроенную рекламу');
const fallbackLayer = currentLayer(waitingHost);
onlyBroken.emit('error');
check(currentLayer(waitingHost) === fallbackLayer, 'поздний повтор error от удалённого слоя игнорируется');

console.log('Сценарий 6: пустой плейлист и ручные controls');
pos.dispatch({ type: 'ads/playlist', items: [item('video', 'temporary.mp4')] });
const temporaryVideo = currentMedia(waitingHost, 'video');
pos.dispatch({ type: 'ads/playlist', items: [] });
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad1_full.jpg',
  'пустой items возвращает первый встроенный креатив');
advanceTimeouts(700);
check(temporaryVideo.src === '' && temporaryVideo.loadCount > 0,
  'возврат к встроенной рекламе очищает локальное видео');
advanceSeconds(8);
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad2_full.jpg',
  'встроенный 8-секундный цикл продолжает работать');
document.getElementById('btnAdNext').click();
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad1_full.jpg', 'кнопка «Следующий» работает с wrap-around');
document.getElementById('btnAdPause').click();
advanceSeconds(20);
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad1_full.jpg', 'ручная пауза останавливает таймер картинок');
document.getElementById('btnAdNext').click();
check(currentMedia(waitingHost, 'img')?.src === 'assets/ad2_full.jpg', 'ручной Next доступен во время паузы');
document.getElementById('btnAdPause').click();

console.log('Сценарий 7: видимость, пауза видео и ручной выбор');
pos.dispatch({ type: 'ads/playlist', items: [item('video', 'visibility.mp4')] });
const visibilityVideo = currentMedia(waitingHost, 'video');
document.hidden = true;
document.emit('visibilitychange');
check(visibilityVideo.paused === true, 'document.hidden ставит активное видео на паузу');
advanceSeconds(5);
document.hidden = false;
document.emit('visibilitychange');
check(visibilityVideo.paused === false && visibilityVideo.playCount === 2,
  'возврат видимости продолжает то же видео');
pos.dispatch({ type: 'check/item', name: 'Скрытие 12,00' });
check(visibilityVideo.paused === true && currentMedia(shoppingHost, 'video')?.paused === false,
  'при смене host старое видео paused, новое играет');
pos.dispatch({ type: 'op/show', text: 'ОПЛАТА' });
check(visibilityVideo.paused === true && currentMedia(shoppingHost, 'video')?.paused === true,
  'на экране без рекламы оба видео paused');
pos.dispatch({ type: 'check/clear' });
document.getElementById('btnAdPause').click();
check(visibilityVideo.paused === true && document.getElementById('btnAdPause').textContent === 'Пуск',
  'общая пауза останавливает видео');
document.getElementById('btnAdPause').click();
check(visibilityVideo.paused === false, 'снятие общей паузы продолжает видео');

pos.dispatch({ type: 'ads/playlist', items: [item('image', 'one.jpg'), item('video', 'two.mp4'), item('image', 'three.jpg')] });
const select = document.getElementById('devAdSelect');
select.value = '1';
select.emit('change');
check(currentMedia(waitingHost, 'video')?.src === 'https://app.localmedia/two.mp4',
  'ручной select выбирает локальное видео по индексу');
pos.dispatch({ type: 'ads/playlist', items: [item('image', 'fresh.jpg')] });
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/fresh.jpg',
  'смена плейлиста после ручного индекса начинается с нуля');

console.log('Сценарий 8: совместимость потока БПО');
pos.dispatch({ type: 'check/clear' });
pos.dispatch({ type: 'check/item', name: 'Молоко 3,2%' });
pos.dispatch({ type: 'check/item', name: '89,00' });
pos.dispatch({ type: 'check/total', text: 'ИТОГО: 89,00' });
const st = pos.getState();
check(st.screen === 'SHOPPING' && st.lines.length === 1 && st.lines[0].sumText === '89,00' &&
  st.totalText === 'ИТОГО: 89,00', 'пара «имя/цена» и итог БПО обрабатываются без изменений');

console.log('Сценарий 9: подпапки full / half');
pos.dispatch({ type: 'check/clear' });
pos.dispatch({ type: 'ads/playlist', items: [],
  full: [item('video', 'full/a.mp4')], half: [item('image', 'half/b.jpg')] });
check(currentMedia(waitingHost, 'video')?.src === 'https://app.localmedia/full/a.mp4',
  'заставка берёт файл из full');
check(currentMedia(shoppingHost, 'img')?.src === 'https://app.localmedia/half/b.jpg',
  'панель чека берёт файл из half');
pos.dispatch({ type: 'ads/playlist', items: [], full: [item('image', 'full/a.jpg')], half: [] });
check(currentMedia(shoppingHost, 'img')?.src === 'https://app.localmedia/full/a.jpg',
  'нет half — панель чека берёт файлы full');
pos.dispatch({ type: 'ads/playlist', items: [], full: [], half: [item('image', 'half/b.jpg')] });
check(currentMedia(waitingHost, 'img')?.src === 'https://app.localmedia/half/b.jpg',
  'нет full — заставка берёт файлы half');

console.log('\nИтог: ' + (failures ? 'ЕСТЬ ОШИБКИ (' + failures + ')' : 'УСПЕХ') +
  ', проверок: ' + checks);
process.exit(failures ? 1 : 0);
