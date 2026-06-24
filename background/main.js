const { Plugin, PluginSettingTab, Setting } = require('obsidian');
const fs = require('fs');
const path = require('path');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

const DEFAULT_SETTINGS = {
  imageDir: "D:/picture",
  images: [],
  autoScan: true,
  opacity: 0.4,
  size: "cover",
  position: "center",
  interval: 1800,
  random: true
};

const MIME_MAP = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp'
};

const PANEL_CSS = `
body { background: transparent !important; }
.theme-dark, .theme-light {
  --panel-bg: rgba(35, 39, 56, 0.144);
  --panel-border: rgba(126, 44, 119, 0.959);
}
.workspace-leaf-content, .workspace-leaf, .workspace-tabs,
.workspace-tab-header-container, .mod-root .workspace-tab-header-container,
.mod-left-split .workspace-tabs, .mod-right-split .workspace-tabs,
.mod-left-split .workspace-tab-header-container, .mod-right-split .workspace-tab-header-container,
.view-content, .markdown-source-view, .markdown-reading-view,
.cm-editor, .cm-scroller, .app-container, .horizontal-main-container,
.workspace-ribbon, .workspace-split, .mod-sidedock, .side-dock-ribbon,
.status-bar, .view-header, .workspace-tab-container-before,
.workspace-tab-container-after, .workspace-tab-header.is-active,
.document-search-container, .search-result-container,
.modal, .prompt, .suggestion-container, .modal-container, .community-modal,
.setting-item, .vertical-tab-header, .vertical-tab-content-container,
.graph-controls, .outgoing-link-pane, .backlink-pane, .inline-title,
.workspace-drawer, .workspace-leaf-resize-handle {
  background: var(--panel-bg) !important;
}
.cm-editor, .cm-scroller, .cm-sizer, .cm-content,
.view-content, .markdown-source-view, .markdown-reading-view,
.markdown-preview-view, .markdown-preview-section,
.inline-title, .workspace-leaf-content,
.setting-item, .vertical-tab-content-container,
.search-result-container, .backlink-pane, .outgoing-link-pane,
.node-insert-event, .canvas-wrapper, .graph-controls {
  background: transparent !important;
}
.view-header, .workspace-tab-header-container, .status-bar {
  border-color: var(--panel-border) !important;
}`;

function loadImageAsDataUri(fullPath) {
  try {
    const data = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_MAP[ext] || 'image/jpeg';
    const base64 = data.toString('base64');
    return `data:${mime};base64,${base64}`;
  } catch (e) {
    console.error('Failed to load image:', fullPath, e.message);
    return null;
  }
}

function scanImageDir(dirPath) {
  try {
    const files = fs.readdirSync(dirPath);
    return files
      .filter(f => IMAGE_EXTS.has(path.extname(f).toLowerCase()))
      .sort();
  } catch (e) {
    console.error('Failed to scan image directory:', dirPath, e.message);
    return null;
  }
}

class BgSlideshowSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Background Slideshow' });

    new Setting(containerEl)
      .setName('图片目录')
      .setDesc('存放背景图片的文件夹路径')
      .addText(text => text
        .setPlaceholder('D:/picture')
        .setValue(this.plugin.settings.imageDir)
        .onChange(async (value) => {
          this.plugin.settings.imageDir = value.replace(/\\/g, '/');
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('自动扫描')
      .setDesc('监听文件夹变化，新增/删除图片时自动更新列表')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoScan)
        .onChange(async (value) => {
          this.plugin.settings.autoScan = value;
          if (value) {
            this.plugin.startWatching();
          } else {
            this.plugin.stopWatching();
          }
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('立即扫描')
      .setDesc(`当前共 ${this.plugin.settings.images.length} 张图片`)
      .addButton(button => button
        .setButtonText('重新扫描')
        .onClick(async () => {
          await this.plugin.rescanImages();
          this.display();
          this.plugin.restartSlideshow();
        }));

    new Setting(containerEl)
      .setName('图片透明度')
      .setDesc('背景图片的不透明度 (0 = 完全透明, 1 = 完全不透明)')
      .addSlider(slider => slider
        .setLimits(0, 100, 5)
        .setValue(Math.round(this.plugin.settings.opacity * 100))
        .setDynamicTooltip()
        .onChange(async (value) => {
          this.plugin.settings.opacity = value / 100;
          if (this.plugin.bgEl) {
            this.plugin.bgEl.style.opacity = this.plugin.settings.opacity;
          }
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('切换间隔 (秒)')
      .setDesc('两张图片之间的切换时间')
      .addSlider(slider => slider
        .setLimits(60, 3600, 30)
        .setValue(this.plugin.settings.interval)
        .setDynamicTooltip()
        .onChange(async (value) => {
          this.plugin.settings.interval = value;
          this.plugin.restartSlideshow();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('随机播放')
      .setDesc('随机选择下一张图片，关闭则按列表顺序播放')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.random)
        .onChange(async (value) => {
          this.plugin.settings.random = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('图片缩放')
      .setDesc('CSS background-size 值')
      .addDropdown(dropdown => dropdown
        .addOption('cover', 'Cover (填充)')
        .addOption('contain', 'Contain (适配)')
        .addOption('100% 100%', 'Stretch (拉伸)')
        .setValue(this.plugin.settings.size)
        .onChange(async (value) => {
          this.plugin.settings.size = value;
          if (this.plugin.bgEl) {
            this.plugin.bgEl.style.backgroundSize = value;
          }
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('图片位置')
      .setDesc('CSS background-position 值')
      .addDropdown(dropdown => dropdown
        .addOption('center', 'Center (居中)')
        .addOption('top', 'Top (置顶)')
        .addOption('bottom', 'Bottom (置底)')
        .addOption('left', 'Left (居左)')
        .addOption('right', 'Right (居右)')
        .setValue(this.plugin.settings.position)
        .onChange(async (value) => {
          this.plugin.settings.position = value;
          if (this.plugin.bgEl) {
            this.plugin.bgEl.style.backgroundPosition = value;
          }
          await this.plugin.saveSettings();
        }));
  }
}

module.exports = class BgSlideshowPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    // Auto-scan on startup if list is empty or autoScan enabled
    if (this.settings.autoScan && this.settings.images.length === 0) {
      await this.rescanImages();
    }

    // Settings tab
    this.addSettingTab(new BgSlideshowSettingTab(this.app, this));

    // Inject panel CSS
    this.styleEl = document.createElement('style');
    this.styleEl.id = 'bg-slideshow-style';
    this.styleEl.textContent = PANEL_CSS;
    document.head.appendChild(this.styleEl);

    // Create background layer
    this.bgEl = document.createElement('div');
    this.bgEl.id = 'bg-slideshow-layer';
    this.bgEl.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
      z-index: -99999; pointer-events: none;
      background-size: ${this.settings.size};
      background-position: ${this.settings.position};
      background-repeat: no-repeat;
      opacity: ${this.settings.opacity};
    `;
    document.body.insertBefore(this.bgEl, document.body.firstChild);

    // Start watching directory for changes
    if (this.settings.autoScan) {
      this.startWatching();
    }

    // Start slideshow
    this.startSlideshow();
  }

  async loadSettings() {
    const data = await this.loadData();
    if (data && data.serverBase && !data.imageDir) {
      data.imageDir = "D:/picture";
      delete data.serverBase;
    }
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async rescanImages() {
    const images = scanImageDir(this.settings.imageDir);
    if (images && images.length > 0) {
      this.settings.images = images;
      await this.saveSettings();
      console.log(`Background Slideshow: scanned ${images.length} images`);
    }
  }

  startWatching() {
    this.stopWatching();
    try {
      this.watcher = fs.watch(
        this.settings.imageDir,
        { persistent: false },
        this.debounce(async (eventType, filename) => {
          if (filename && IMAGE_EXTS.has(path.extname(filename).toLowerCase())) {
            await this.rescanImages();
          }
        }, 2000)
      );
    } catch (e) {
      console.error('Failed to watch directory:', e.message);
    }
  }

  stopWatching() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  debounce(fn, delay) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  startSlideshow() {
    const images = this.settings.images;
    if (!images || images.length === 0) return;

    // Build shuffled queue; reshuffle when exhausted
    let queue = this.settings.random ? this.shuffle(images) : [...images];
    let idx = 0;

    const showNext = () => {
      if (idx >= queue.length) {
        // Reshuffle, ensuring last of old queue ≠ first of new
        let newQueue;
        do {
          newQueue = this.shuffle(images);
        } while (newQueue.length > 1 && newQueue[0] === queue[queue.length - 1]);
        queue = newQueue;
        idx = 0;
      }
      const fileName = queue[idx];
      const fullPath = path.join(this.settings.imageDir, fileName);
      const dataUri = loadImageAsDataUri(fullPath);
      if (dataUri) {
        this.bgEl.style.backgroundImage = `url("${dataUri}")`;
        idx++;
      }
    };

    showNext();
    this.intervalId = setInterval(showNext, this.settings.interval * 1000);
  }

  restartSlideshow() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.startSlideshow();
  }

  onunload() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.stopWatching();
    if (this.bgEl) this.bgEl.remove();
    if (this.styleEl) this.styleEl.remove();
  }
};
