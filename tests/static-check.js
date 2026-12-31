const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const errors = [];

function walk(dir, files = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'tests') return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  });
  return files;
}

const allFiles = walk(root);
const jsFiles = allFiles.filter((f) => f.endsWith('.js'));
const wxsFiles = allFiles.filter((f) => f.endsWith('.wxs'));
const jsonFiles = allFiles.filter((f) => f.endsWith('.json'));
const wxmlFiles = allFiles.filter((f) => f.endsWith('.wxml'));

wxsFiles.forEach((file) => {
  const code = fs.readFileSync(file, 'utf8');
  try {
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', code);
  } catch (err) {
    errors.push(`WXS 语法错误: ${file}\n${err.message}`);
  }
  if (/\/[^/\n]+\/[gimsuy]*/.test(code)) errors.push(`WXS 不支持正则表达式字面量（微信编译会报 Unexpected token '/'）: ${file}`);
  if (/\bNumber\s*\(/.test(code)) errors.push(`WXS 不支持 Number() 函数调用，请改用 parseFloat/parseInt: ${file}`);
  if (/\bDate\s*\.\s*now\b|\bnew\s+Date\b/.test(code)) errors.push(`WXS 真机不支持 Date.now()/new Date()，请改用 getDate().getTime(): ${file}`);
  if (/\b(?:String|Boolean|Object|Array)\s*\(/.test(code)) errors.push(`WXS 沙箱未暴露 String()/Boolean()/Object()/Array() 构造函数调用，请改用 '' + x、!!x 或字面量: ${file}`);
});

jsFiles.forEach((file) => {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`JS 语法错误: ${file}\n${err.stderr || err.message}`);
  }
  const source = fs.readFileSync(file, 'utf8');
  if (/wx\.(request|uploadFile|downloadFile|login|connectSocket)\b/.test(source)) {
    errors.push(`发现违反纯本机原则的网络/登录 API: ${file}`);
  }
});

jsonFiles.forEach((file) => {
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    errors.push(`JSON 解析失败: ${file} -> ${err.message}`);
  }
});

const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
appJson.pages.forEach((pagePath) => {
  ['.js', '.json', '.wxml', '.wxss'].forEach((ext) => {
    if (!fs.existsSync(path.join(root, pagePath + ext))) errors.push(`缺少页面文件: ${pagePath + ext}`);
  });
});
appJson.tabBar.list.forEach((item) => {
  [item.iconPath, item.selectedIconPath].forEach((p) => {
    if (!fs.existsSync(path.join(root, p))) errors.push(`缺少 tabBar 图标: ${p}`);
  });
});

wxmlFiles.forEach((file) => {
  const content = fs.readFileSync(file, 'utf8');
  const assetMatches = content.matchAll(/(?:src)="(\/assets\/[^"]+)"/g);
  for (const match of assetMatches) {
    if (!fs.existsSync(path.join(root, match[1]))) errors.push(`WXML 引用不存在的资源: ${file} -> ${match[1]}`);
  }
  const wxsMatches = content.matchAll(/<wxs[^>]*\bsrc="([^"]+)"/g);
  for (const match of wxsMatches) {
    const target = path.resolve(path.dirname(file), match[1]);
    if (!fs.existsSync(target)) errors.push(`WXML 引用不存在的 WXS: ${file} -> ${match[1]}`);
  }

  const stack = [];
  const tagRegex = /<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let match;
  while ((match = tagRegex.exec(content)) !== null) {
    const fullTag = match[0];
    const tag = match[1];
    if (fullTag.startsWith('</')) {
      const top = stack.pop();
      if (top !== tag) errors.push(`WXML 标签不匹配: ${path.basename(file)} 期望 </${top}> 实际 </${tag}>`);
    } else if (!fullTag.endsWith('/>')) {
      stack.push(tag);
    }
  }
  if (stack.length) errors.push(`WXML 存在未闭合标签: ${file} -> ${stack.join(', ')}`);
});

const capturedPages = {};
global.Page = function (config) {
  if (config && config.data) capturedPages[global.__pageFile] = config;
};
global.App = function () {};
global.getCurrentPages = () => [];
global.wx = new Proxy({}, { get: () => () => {} });
global.setTimeout = setTimeout;

appJson.pages.forEach((pagePath) => {
  const full = path.join(root, pagePath + '.js');
  global.__pageFile = pagePath;
  delete require.cache[require.resolve(full)];
  require(full);
  const config = capturedPages[pagePath];
  if (!config) {
    errors.push(`页面未正确注册 Page: ${pagePath}`);
    return;
  }
  const wxml = fs.readFileSync(path.join(root, pagePath + '.wxml'), 'utf8');
  const handlers = new Set();
  const bindRegex = /(?:bind|catch)(?:tap|input|change|blur|touchmove)="([a-zA-Z0-9_]+)"/g;
  let m;
  while ((m = bindRegex.exec(wxml)) !== null) handlers.add(m[1]);
  handlers.forEach((name) => {
    if (typeof config[name] !== 'function') errors.push(`WXML 事件处理函数未定义: ${pagePath} -> ${name}`);
  });
});

delete global.Page;
delete global.App;
delete global.getCurrentPages;
delete global.wx;

const indexWxss = fs.readFileSync(path.join(root, 'pages/index/index.wxss'), 'utf8');
const leavingBlock = (indexWxss.match(/\.note-row\.is-leaving\s*\{([^}]*)\}/) || [])[1] || '';
if (leavingBlock.indexOf('translateX') >= 0) errors.push('删除收起动画不应横向移动，避免露出底层红色背景');
if (indexWxss.indexOf('.note-row.is-leaving .swipe-delete') === -1) errors.push('删除收起时必须立即隐藏红色删除层');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`静态检查通过：${jsFiles.length} 个 JS、${wxsFiles.length} 个 WXS、${jsonFiles.length} 个 JSON、${wxmlFiles.length} 个 WXML，所有事件处理函数与资源路径有效，且无网络/登录 API。`);
