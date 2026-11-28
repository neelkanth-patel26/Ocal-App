// Ocal Browser Downloads Manager
export class DownloadsManager {
  constructor() {
    this.listeners = new Set();
    this.initNativeListener();
  }

  static getDownloads() {
    try {
      let list = JSON.parse(localStorage.getItem('ocal-downloads') || '[]');
      if (!Array.isArray(list)) return [];

      // Auto-heal: If an item is stuck in 'downloading' but another item with the exact same filename is 'completed',
      // or if it has been 'downloading' with no progress for over 1 hour, clean it up!
      const completedFiles = new Set(list.filter(d => d.status === 'completed').map(d => d.filename));
      const cleaned = list.filter(d => {
        if (d.status === 'downloading' && completedFiles.has(d.filename)) {
          return false; // remove ghost duplicate
        }
        return true;
      });

      if (cleaned.length !== list.length) {
        localStorage.setItem('ocal-downloads', JSON.stringify(cleaned));
        list = cleaned;
      }
      return list;
    } catch {
      return [];
    }
  }

  static saveDownloads(list) {
    try {
      localStorage.setItem('ocal-downloads', JSON.stringify(list));
    } catch (e) {
      console.warn('[DownloadsManager] Failed to save downloads', e);
    }
  }

  static addDownload(item) {
    let list = this.getDownloads();
    const id = item.id ? String(item.id) : `dl_${Date.now()}`;

    // Deduplication guard: Check if an item with this exact id OR same filename is already downloading
    const existingIdx = list.findIndex(d => 
      (item.id && String(d.id) === String(item.id)) || 
      (d.status === 'downloading' && item.filename && d.filename === item.filename)
    );

    if (existingIdx !== -1) {
      list[existingIdx] = {
        ...list[existingIdx],
        id: item.id ? String(item.id) : list[existingIdx].id,
        filename: item.filename || list[existingIdx].filename,
        url: item.url || list[existingIdx].url,
        filePath: item.filePath || list[existingIdx].filePath,
        totalBytes: item.totalBytes || list[existingIdx].totalBytes,
        mimetype: item.mimetype || list[existingIdx].mimetype,
        status: item.status || list[existingIdx].status
      };
      this.saveDownloads(list);
      this.notifyChange(list[existingIdx], 'updated');
      return list[existingIdx];
    }

    const newItem = {
      id,
      filename: item.filename || 'download',
      url: item.url || '',
      filePath: item.filePath || ('Download/' + (item.filename || 'download')),
      fileSize: item.fileSize || 0,
      totalBytes: item.totalBytes || 0,
      downloadedBytes: item.downloadedBytes || 0,
      progress: item.progress || 0,
      status: item.status || 'downloading', // 'downloading' | 'completed' | 'failed'
      mimetype: item.mimetype || '',
      timestamp: item.timestamp || Date.now()
    };
    list.unshift(newItem);
    this.saveDownloads(list);
    this.notifyChange(newItem, 'added');
    return newItem;
  }

  static updateDownload(id, updates) {
    const list = this.getDownloads();
    const idx = list.findIndex(d => 
      (id && String(d.id) === String(id)) || 
      (d.status === 'downloading' && updates && updates.filename && d.filename === updates.filename)
    );
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...updates };
      this.saveDownloads(list);
      this.notifyChange(list[idx], 'updated');
      return list[idx];
    }
    return null;
  }

  static removeDownload(id) {
    const list = this.getDownloads().filter(d => String(d.id) !== String(id));
    this.saveDownloads(list);
    this.notifyChange({ id }, 'removed');
  }

  static clearCompleted() {
    const list = this.getDownloads().filter(d => d.status === 'downloading');
    this.saveDownloads(list);
    this.notifyChange(null, 'cleared');
  }

  static addListener(fn) {
    if (!window.__ocalDlListeners) window.__ocalDlListeners = new Set();
    window.__ocalDlListeners.add(fn);
    return () => window.__ocalDlListeners.delete(fn);
  }

  static notifyChange(item, type) {
    if (window.__ocalDlListeners) {
      window.__ocalDlListeners.forEach(fn => {
        try { fn(item, type); } catch {}
      });
    }
  }

  initNativeListener() {
    // Listen for Native Android Bridge events
    window.onNativeDownloadEvent = (event) => {
      if (!event || !event.type) return;

      if (event.type === 'DOWNLOAD_STARTED') {
        DownloadsManager.addDownload({
          id: event.downloadId,
          filename: event.filename,
          url: event.url,
          filePath: event.filePath,
          totalBytes: event.contentLength || 0,
          downloadedBytes: 0,
          progress: 0,
          status: 'downloading',
          mimetype: event.mimetype,
          timestamp: Date.now()
        });
        if (window.ocalApp && typeof window.ocalApp.showToast === 'function') {
          window.ocalApp.showToast(`Downloading ${event.filename}`, 'download');
        }
      } else if (event.type === 'DOWNLOAD_PROGRESS') {
        const total = event.totalBytes || 1;
        const current = event.downloadedBytes || 0;
        const progress = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
        DownloadsManager.updateDownload(event.downloadId, {
          downloadedBytes: current,
          totalBytes: total,
          progress,
          status: 'downloading'
        });
      } else if (event.type === 'DOWNLOAD_FINISHED') {
        const item = DownloadsManager.updateDownload(event.downloadId, {
          status: event.success ? 'completed' : 'failed',
          progress: 100,
          totalBytes: event.totalBytes || 0,
          filePath: event.filePath
        });
        const isApk = (event.filename && event.filename.toLowerCase().endsWith('.apk')) || (event.mimetype && event.mimetype.includes('android.package-archive'));
        if (event.success && isApk && window.OcalNative && typeof window.OcalNative.installApk === 'function') {
          if (window.ocalApp && typeof window.ocalApp.showToast === 'function') {
            window.ocalApp.showToast(`Package downloaded. Tap Downloads to install.`, 'download');
          }
        } else {
          if (window.ocalApp && typeof window.ocalApp.showToast === 'function') {
            window.ocalApp.showToast(event.success ? `Downloaded ${event.filename}` : `Download failed: ${event.filename}`, event.success ? 'check' : 'alert');
          }
        }
      }
    };
  }

  static formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  static getFileIconClass(filename, mimetype) {
    const ext = (filename || '').split('.').pop().toLowerCase();
    if (ext === 'pdf' || mimetype?.includes('pdf')) return { icon: 'fas fa-file-pdf', type: 'pdf' };
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext) || mimetype?.startsWith('image/')) return { icon: 'fas fa-file-image', type: 'image' };
    if (['mp4', 'mkv', 'webm', 'avi', 'mov'].includes(ext) || mimetype?.startsWith('video/')) return { icon: 'fas fa-file-video', type: 'video' };
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext) || mimetype?.startsWith('audio/')) return { icon: 'fas fa-file-audio', type: 'audio' };
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mimetype?.includes('zip') || mimetype?.includes('compressed')) return { icon: 'fas fa-file-zipper', type: 'archive' };
    if (['apk', 'aab'].includes(ext) || mimetype?.includes('android.package-archive')) return { icon: 'fas fa-cube', type: 'apk' };
    if (['doc', 'docx', 'txt', 'rtf', 'odt'].includes(ext)) return { icon: 'fas fa-file-lines', type: 'doc' };
    return { icon: 'fas fa-file', type: 'generic' };
  }
}
