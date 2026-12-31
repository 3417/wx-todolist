const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const pagePath = path.resolve(__dirname, '../pages/index/index.js');
const storePath = path.resolve(__dirname, '../utils/store.js');
const wxsPath = path.resolve(__dirname, '../pages/index/swipe.wxs');

function loadWxsModule(customGetDate) {
  const mod = { exports: {} };
  const wxsGetDate = customGetDate || function (t) { return t === undefined ? new Date(Date.now()) : new Date(t); };
  // 模拟微信 WXS 运行时：只注入官方 getDate 工厂函数，不提供全局 Date / String / Boolean / Object / Array 构造器
  const fn = new Function('module', 'exports', 'getDate', '"use strict"; var Date = undefined, String = undefined, Boolean = undefined, Object = undefined, Array = undefined;\n' + fs.readFileSync(wxsPath, 'utf8'));
  fn(mod, mod.exports, wxsGetDate);
  return mod.exports;
}

function loadPage(overrides) {
  const storage = new Map();
  const navCalls = [];
  const modals = [];
  global.wx = {
    getStorageSync(k) { return storage.has(k) ? storage.get(k) : ''; },
    setStorageSync(k, v) { storage.set(k, JSON.parse(JSON.stringify(v))); },
    removeStorageSync(k) { storage.delete(k); },
    getStorageInfoSync() { return { currentSize: 10, limitSize: 10240 }; },
    getSystemInfoSync() { return { windowWidth: 375 }; },
    showToast() {},
    vibrateShort() {},
    navigateTo({ url }) { navCalls.push(url); },
    switchTab() {},
    openSetting() {},
    addPhoneCalendar() {},
    showActionSheet() {},
    showModal(opts) { modals.push(opts); },
    ...overrides
  };
  delete require.cache[storePath];
  delete require.cache[pagePath];
  let config = null;
  global.Page = (c) => { config = c; };
  require(pagePath);
  delete global.Page;

  const page = Object.assign({}, config);
  page.data = JSON.parse(JSON.stringify(config.data));
  page.setData = function (patch) {
    Object.keys(patch).forEach((key) => {
      const parts = key.split('.');
      let target = this.data;
      for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]];
      target[parts[parts.length - 1]] = patch[key];
    });
  };
  const store = require(storePath).getStore();
  store.saveNote({ type: 'note', content: '周末去公园散步', tag: '生活' });
  store.saveNote({ type: 'todo', title: '下班取快递', tag: '重要' });
  page.onLoad({});
  page.onShow();
  return { page, navCalls, modals };
}

function makeOwner(page) {
  const cards = {};
  const bridgeCalls = [];
  const owner = {
    bridgeCalls,
    getCard(id, datasetExtra) {
      const cls = '.swipe-card-' + id;
      if (!cards[cls]) {
        cards[cls] = {
          style: '',
          transforms: [],
          dataset: Object.assign({ maxw: 75, open: false }, datasetExtra || {}),
          setStyle(s) { this.style = s; this.transforms.push(s); },
          getDataset() { return this.dataset; }
        };
      }
      return cards[cls];
    },
    selectComponent(sel) {
      if (!cards[sel]) {
        cards[sel] = {
          style: '',
          transforms: [],
          dataset: { maxw: 75, open: false },
          setStyle(s) { this.style = s; this.transforms.push(s); },
          getDataset() { return this.dataset; }
        };
      }
      return cards[sel];
    },
    callMethod(name, args) {
      bridgeCalls.push({ name, args });
      page[name](args);
    }
  };
  return owner;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('快捷新增：设置入场动效 ID，并自动切回全部以展示新便签', async () => {
  const { page } = loadPage();
  page.setData({ activeFilter: 'todo', filterIndex: 1, quickType: 'note', quickText: '测试弹性新增的便签' });
  page.submitQuick();
  assert.ok(page.data.enteringId);
  assert.equal(page.data.activeFilter, 'all');
  assert.equal(page.data.quickText, '');
  await sleep(560);
  assert.equal(page.data.enteringId, '');
  page.onUnload();
});

test('WXS 拖动过程零跨层 setData/callMethod，直接同步设置 GPU translate3d 样式', () => {
  const { page } = loadPage();
  const wxs = loadWxsModule();
  const owner = makeOwner(page);
  const id = page.data.notes[0].id;
  page.data.notes.forEach((n) => owner.getCard(n.safeId || String(n.id).replace(/[^a-zA-Z0-9_-]/g, '-')));

  const rowTarget = { dataset: { id: String(page.data.notes[0].id).replace(/[^a-zA-Z0-9_-]/g, '-') } };
  const realId = String(page.data.notes[0].id).replace(/[^a-zA-Z0-9_-]/g, '-');
  wxs.touchstart({ currentTarget: { dataset: { id: realId } }, touches: [{ clientX: 300, clientY: 400 }] }, owner);
  wxs.touchmove({ currentTarget: { dataset: { id: realId } }, touches: [{ clientX: 220, clientY: 404 }] }, owner);
  wxs.touchmove({ currentTarget: { dataset: { id: realId } }, touches: [{ clientX: 200, clientY: 406 }] }, owner);

  assert.equal(owner.bridgeCalls.length, 0, '拖动中不应跨层调用 JS');
  const card = owner.getCard(realId);
  assert.ok(card.transforms.length >= 2);
  assert.ok(card.style.indexOf('translate3d(') >= 0 && card.style.indexOf('transition: none') >= 0);
  void rowTarget;
  page.onUnload();
});

test('WXS 橡皮筋阻尼与速度预测：拖出边界变轻，快速轻拂小于阈值也弹开', () => {
  const wxs = loadWxsModule();
  assert.ok(wxs.rubberBandOffset(40, 75) < 10, '右拉超界应有明显阻尼');
  assert.ok(wxs.rubberBandOffset(-120, 75) > -120 && wxs.rubberBandOffset(-120, 75) < -75, '左拉超界应进入橡皮筋阻尼区');

  // 仅慢拖 30px（小于 28.5px 阈值附近回弹）与快拂 20px 但初速大 -> 不同结果
  assert.equal(wxs.resolveSnapOpen(-18, 0, 75), false, '慢拖很小松手应回弹');
  assert.equal(wxs.resolveSnapOpen(-12, -1.4, 75), true, '快速轻拂有速度投影应吸附展开');
});

test('WXS 手势集成：慢拖回弹、互斥展开、回调同步 openRowId，不误进编辑页', () => {
  const { page, navCalls } = loadPage();
  const wxs = loadWxsModule();
  const owner = makeOwner(page);
  const idA = String(page.data.notes[0].id).replace(/[^a-zA-Z0-9_-]/g, '-');
  const idB = String(page.data.notes[1].id).replace(/[^a-zA-Z0-9_-]/g, '-');
  owner.getCard(idA);
  owner.getCard(idB);

  const realNow = Date.now;
  let fakeTime = 1000;
  Date.now = () => fakeTime;
  try {
    // 慢拖 20px 后停手 -> 回弹
    wxs.touchstart({ currentTarget: { dataset: { id: idA } }, touches: [{ clientX: 300, clientY: 400 }] }, owner);
    fakeTime += 20;
    wxs.touchmove({ currentTarget: { dataset: { id: idA } }, touches: [{ clientX: 280, clientY: 401 }] }, owner);
    fakeTime += 150; // 停手超过 100ms，速度清零
    wxs.touchend({ currentTarget: { dataset: { id: idA } } }, owner);
    assert.equal(page.data.openRowId, '');

    // 快滑 A 打开
    wxs.touchstart({ currentTarget: { dataset: { id: idA } }, touches: [{ clientX: 300, clientY: 400 }] }, owner);
    fakeTime += 20;
    wxs.touchmove({ currentTarget: { dataset: { id: idA } }, touches: [{ clientX: 230, clientY: 400 }] }, owner);
    wxs.touchend({ currentTarget: { dataset: { id: idA } } }, owner);
    assert.equal(page.data.openRowId, String(page.data.notes[0].id));
    assert.ok(owner.getCard(idA).style.indexOf('translate3d(-75.00px') >= 0);

    // 直接拖动 B，A 应被收起，最终只展开 B
    wxs.touchstart({ currentTarget: { dataset: { id: idB } }, touches: [{ clientX: 320, clientY: 500 }] }, owner);
    assert.ok(owner.getCard(idA).style.indexOf('translate3d(0.00px') >= 0);
    fakeTime += 20;
    wxs.touchmove({ currentTarget: { dataset: { id: idB } }, touches: [{ clientX: 250, clientY: 500 }] }, owner);
    wxs.touchend({ currentTarget: { dataset: { id: idB } } }, owner);
    assert.equal(page.data.openRowId, String(page.data.notes[1].id));

    page.openEditor({ currentTarget: { dataset: { id: page.data.notes[1].id } } });
    assert.equal(navCalls.length, 0, '有展开行时点击应先收起而不是进编辑页');
    assert.equal(page.data.openRowId, '');
  } finally {
    Date.now = realNow;
  }
  page.onUnload();
});

test('删除确认后：先播放原地收起淡出动画，再真正从本机存储移除', async () => {
  const { page, modals } = loadPage();
  const id = page.data.notes[0].id;
  const before = page.data.notes.length;
  page.tapDeleteRow({ currentTarget: { dataset: { id } } });
  assert.equal(modals.length, 1);
  modals[0].success({ confirm: true });
  assert.equal(page.data.leavingId, id);
  assert.equal(page.data.openRowId, '');
  assert.equal(page.data.notes.length, before);
  await sleep(420);
  assert.equal(page.data.leavingId, '');
  assert.equal(page.data.notes.some((n) => n.id === id), false);
  page.onUnload();
});

test('纯点击/点按钮零手势副作用：不写卡片样式、不回调 JS、不闪红底', () => {
  const { page } = loadPage();
  const wxs = loadWxsModule();
  const owner = makeOwner(page);
  const rawId = String(page.data.notes[0].id);
  const key = rawId.replace(/[^a-zA-Z0-9_-]/g, '-');
  const card = owner.getCard(key);

  // 左滑展开后再轻点卡片空白处
  wxs.touchstart({ currentTarget: { dataset: { id: rawId } }, touches: [{ clientX: 300, clientY: 400 }] }, owner);
  page.data.notes[0].safeId && void 0;
  wxs.touchmove({ currentTarget: { dataset: { id: rawId } }, touches: [{ clientX: 220, clientY: 400 }] }, owner);
  wxs.touchend({ currentTarget: { dataset: { id: rawId } } }, owner);
  page.onSwipeRowState({ id: rawId, open: true, moved: true });
  card.dataset.open = true;
  card.transforms = [];
  owner.bridgeCalls.length = 0;

  wxs.touchstart({ currentTarget: { dataset: { id: rawId } }, target: { dataset: {} }, touches: [{ clientX: 250, clientY: 410 }] }, owner);
  wxs.touchend({ currentTarget: { dataset: { id: rawId } }, target: { dataset: {} } }, owner);
  assert.equal(card.transforms.length, 0, '纯点击不应改动卡片位移样式');
  assert.equal(owner.bridgeCalls.length, 0, '纯点击不应回调逻辑层');

  // 点在「更多」按钮或内部图标上 -> 手势完全忽略
  wxs.touchstart({ currentTarget: { dataset: { id: rawId } }, target: { dataset: { gestureIgnore: '1' } }, touches: [{ clientX: 250, clientY: 410 }] }, owner);
  wxs.touchmove({ currentTarget: { dataset: { id: rawId } }, touches: [{ clientX: 200, clientY: 410 }] }, owner);
  wxs.touchend({ currentTarget: { dataset: { id: rawId } } }, owner);
  assert.equal(card.transforms.length, 0);
  assert.equal(owner.bridgeCalls.length, 0);
  page.onUnload();
});

test('点击更多菜单：弹窗前不做 setData，正常弹出菜单；选择删除才触发收起确认', () => {
  let actionSheetOpts = null;
  const { page, modals } = loadPage({ showActionSheet(opts) { actionSheetOpts = opts; } });
  const id = page.data.notes[0].id;
  page.setData({ openRowId: id });

  let setDataCount = 0;
  const origSetData = page.setData.bind(page);
  page.setData = function (patch) { setDataCount++; origSetData(patch); };
  page.onMore({ currentTarget: { dataset: { id } } });
  assert.equal(setDataCount, 0, '弹出原生菜单前不应调用 setData');
  assert.ok(actionSheetOpts, '菜单必须正常弹出');
  assert.equal(page.data.openRowId, id);

  // 选中「删除」
  actionSheetOpts.success({ tapIndex: 2 });
  assert.equal(page.data.openRowId, '', '执行操作时先收起左滑行');
  assert.ok(modals.some((m) => m.confirmColor === '#FF3B30'));
  page.onUnload();
});

test('删除红底永不垫底：任意位移下删除层左边缘与卡片右边缘严格相等，收回时完全移出可视区', () => {
  const wxs = loadWxsModule();
  [0, -2, -8, -30, -60, -75, -90, -119, 10].forEach((x) => {
    const { w, t } = wxs.computeRedLayout(x, 75);
    assert.ok(Math.abs((t - w) - x) < 1e-9, `位移 ${x} 时红层与卡片应严丝合缝，实际接缝偏差 ${t - w - x}`);
  });
  // x=0 闭合时 t=75, w=75，红层左边缘 = W - 75 + 75 = W，恰好在行右边界外，卡片下方无红色像素
  const closed = wxs.computeRedLayout(0, 75);
  assert.equal(closed.t, 75);
  assert.equal(closed.w, 75);
});

test('左滑圆角衔接：滑开后右侧两角收窄为直角消除月牙缝，收回时恢复圆角', () => {
  const { page } = loadPage();
  const wxs = loadWxsModule();
  const owner = makeOwner(page);
  const rawId = String(page.data.notes[0].id);
  const key = rawId.replace(/[^a-zA-Z0-9_-]/g, '-');
  const card = owner.getCard(key);
  card.dataset.maxw = 75;

  wxs.touchstart({ currentTarget: { dataset: { id: rawId } }, touches: [{ clientX: 300, clientY: 400 }] }, owner);
  wxs.touchmove({ currentTarget: { dataset: { id: rawId } }, touches: [{ clientX: 250, clientY: 400 }] }, owner);
  wxs.touchend({ currentTarget: { dataset: { id: rawId } } }, owner);
  assert.ok(card.style.indexOf('border-top-right-radius: 0.00px') >= 0, '展开停靠时右侧应为直角贴合删除区');

  wxs.openChanged('', rawId, owner);
  assert.ok(card.style.indexOf('border-top-right-radius: 12.00px') >= 0, '收回原位后右侧恢复 24rpx 对应圆角');
  page.onUnload();
});

test('删除收起样式防红底溢出回归：不横向位移，并立即隐藏删除背景层', () => {
  const wxss = fs.readFileSync(path.resolve(__dirname, '../pages/index/index.wxss'), 'utf8');
  const block = (wxss.match(/\.note-row\.is-leaving\s*\{([^}]*)\}/) || [])[1] || '';
  assert.ok(block.indexOf('translateX') === -1);
  assert.match(wxss, /\.note-row\.is-leaving \.swipe-delete\s*\{\s*opacity:\s*0/);
  assert.match(wxss, /\.note-row\.is-leaving \.note-card\s*\{[^}]*translate3d\(0,\s*0,\s*0\)/);
});
