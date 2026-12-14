import { awaitOperation } from 'echo:plugin-sdk';

const PLUGIN_ID = 'echo-music-download-next';
const SOURCE_PREFIX = PLUGIN_ID + ':';
const ACTIVE_STATES = ['queued', 'connecting', 'downloading', 'paused', 'verifying', 'committing'];
const TERMINAL_STATES = ['completed', 'failed', 'canceled', 'interrupted'];
const VALID_QUALITIES = ['standard', 'higher', 'flac', 'automatic'];
const VALID_NAME_FORMATS = ['artist-title', 'title-artist', 'title'];
const PAGE_SIZE = 100;
const MAX_PLAYLIST_TRACKS = 5000;

function errorText(error) {
  if (error && typeof error.message === 'string' && error.message.length) return error.message;
  if (error && typeof error.errorMessage === 'string' && error.errorMessage.length) return error.errorMessage;
  return String(error || '未知错误');
}

function firstValue() {
  for (let i = 0; i < arguments.length; i += 1) {
    const value = arguments[i];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

function normalizeTrack(track) {
  const data = track && track.data && typeof track.data === 'object' ? track.data : {};
  let artist = firstValue(track && track.artist, data.artist, data.singername, data.author);
  if (!artist) {
    const artists = firstValue(track && track.artists, data.artists, data.singers);
    if (Array.isArray(artists)) {
      artist = artists.map(function (item) {
        return typeof item === 'string' ? item : item && item.name ? item.name : '';
      }).filter(Boolean).join('、');
    }
  }
  return {
    hash: String(firstValue(track && track.hash, data.hash, data.FileHash, data.file_hash)).trim().toUpperCase(),
    songId: String(firstValue(track && track.songId, data.songId, data.song_id, data.audio_id)),
    albumId: String(firstValue(track && track.albumId, data.albumId, data.album_id, data.album_audio_id)),
    title: String(firstValue(track && track.title, data.title, data.songname, data.filename, data.name, '未知歌曲')),
    artist: String(firstValue(artist, '未知歌手')),
    album: String(firstValue(track && track.album, data.album, data.album_title, data.album_name, '')),
    durationMs: Number(firstValue(track && track.durationMs, data.durationMs, data.duration_ms, 0)) || 0,
    cover: String(firstValue(track && track.cover, data.cover, data.cover_url, data.img, ''))
  };
}

function safeFilePart(value) {
  let result = String(value || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  result = result.replace(/\s+/g, ' ').replace(/[. ]+$/g, '').replace(/^\s+|\s+$/g, '');
  if (!result) result = '未知';
  result = Array.from(result).slice(0, 96).join('').replace(/[. ]+$/g, '') || '未知';
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(result)) result = '_' + result;
  return result;
}

function formatLrcTime(milliseconds) {
  const centiseconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 10));
  const totalSeconds = Math.floor(centiseconds / 100);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const fraction = centiseconds % 100;
  const pad = function (number) { return number < 10 ? '0' + number : String(number); };
  return '[' + pad(minutes) + ':' + pad(seconds) + '.' + pad(fraction) + ']';
}

function stripExtension(name) {
  return String(name || '').replace(/\.[^.]+$/, '').toLowerCase();
}

function qualityChain(preferred) {
  if (preferred === 'flac') return ['flac', 'higher', 'standard'];
  if (preferred === 'higher') return ['higher', 'standard'];
  if (preferred === 'standard') return ['standard'];
  return ['automatic', 'higher', 'standard'];
}

function qualityVariantHash(privileges, quality, originalHash) {
  const rows = Array.isArray(privileges) ? privileges : [];
  const row = rows.find(function (item) {
    return item && String(item.hash || '').toUpperCase() === String(originalHash || '').toUpperCase();
  }) || rows[0];
  if (!row) return originalHash;
  const variants = [];
  if (row.primary) variants.push(row.primary);
  if (Array.isArray(row.variants)) variants.push.apply(variants, row.variants);
  const matches = variants.filter(function (variant) {
    if (!variant || !variant.hash) return false;
    const label = String(variant.quality || '').toLowerCase();
    const level = Number(variant.level || 0);
    if (quality === 'flac') return level === 5 || /^(flac|lossless|无损|sq)$/.test(label);
    if (quality === 'higher') return level === 4 || /^(higher|320|hq)$/.test(label);
    if (quality === 'standard') return level > 0 && level <= 2 || /standard|128|normal/.test(label);
    return false;
  });
  return matches.length ? String(matches[0].hash) : originalHash;
}

function sourceUrls(source) {
  const result = [];
  const append = function (values) {
    if (!Array.isArray(values)) return;
    values.forEach(function (url) {
      if (typeof url === 'string' && /^https?:\/\//i.test(url) && result.indexOf(url) < 0) result.push(url);
    });
  };
  if (source && typeof source.url === 'string') append([source.url]);
  append(source && source.urls);
  append(source && source.backup_urls);
  return result;
}

function extensionOf(source, url) {
  let extension = String(source && source.extension || '').toLowerCase().replace(/^\./, '');
  if (!extension && url) {
    const match = String(url).split('?')[0].split('#')[0].match(/\.([a-z0-9]{2,5})$/i);
    extension = match ? match[1].toLowerCase() : '';
  }
  if (['mp3', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'ape', 'alac', 'wma'].indexOf(extension) < 0) return '';
  return extension;
}

function coverExtension(url) {
  const match = String(url || '').split('?')[0].split('#')[0].match(/\.([a-z0-9]{2,5})$/i);
  const ext = match ? match[1].toLowerCase() : 'jpg';
  return ['jpg', 'jpeg', 'png', 'webp'].indexOf(ext) >= 0 ? ext : 'jpg';
}

export function activate(ctx) {
  let settings = {
    quality: 'higher',
    writeLyrics: true,
    saveCover: false,
    nameFormat: 'artist-title',
    playlistSubfolder: false,
    skipExisting: true,
    deleteLocalOnRemove: false,
    maxConcurrent: 2
  };
  let directoryRef = null;
  let directoryId = '';
  let directoryLabel = '';
  let directoryPromise = null;
  let pendingQueue = [];
  let pendingKeys = {};
  let localTasks = [];
  let snapshots = {};
  let jobs = {};
  let watched = {};
  let completionActive = {};
  let completionPromises = {};
  let jobSources = {};
  let trackMetadata = {};
  const existingNames = Object.create(null);
  const reservedNames = Object.create(null);
  let historyCleanup = Promise.resolve();
  let playlists = [];
  let playlistLoading = false;
  let resolving = 0;
  let sequence = 0;
  let disposed = false;

  function publish() {
    if (disposed || !ctx.active) return;
    const tasks = [];
    Object.keys(snapshots).forEach(function (id) {
      const snapshot = snapshots[id];
      const sourceKey = String(snapshot && snapshot.sourceKey || '');
      if (!snapshot || sourceKey.indexOf(SOURCE_PREFIX) !== 0 || sourceKey.indexOf(SOURCE_PREFIX + 'cover:') === 0) return;
      tasks.push({
        id: snapshot.id,
        title: snapshot.name || '音乐下载',
        state: snapshot.state || 'queued',
        receivedBytes: Number(snapshot.receivedBytes || 0),
        totalBytes: Number(snapshot.totalBytes || 0),
        bytesPerSecond: Number(snapshot.bytesPerSecond || 0),
        remainingSeconds: Number(snapshot.remainingSeconds || 0),
        errorMessage: snapshot.errorCode === 'AlreadyExists' ? '旧版保存失败，请点重试重新下载' : snapshot.errorMessage || '',
        stageText: snapshot.state === 'completed' && snapshot.result && snapshot.result.file
          ? snapshot.result.file.path : '',
        canPause: Boolean(snapshot.canPause),
        canResume: Boolean(snapshot.canResume),
        canRetry: Boolean(snapshot.canRetry),
        native: true,
        updatedAt: Number(snapshot.createdAt || snapshot.updatedAt || 0)
      });
    });
    localTasks.forEach(function (task) {
      tasks.push({
        id: task.id,
        title: task.title,
        state: task.state,
        receivedBytes: 0,
        totalBytes: 0,
        bytesPerSecond: 0,
        remainingSeconds: 0,
        errorMessage: task.errorMessage || '',
        stageText: task.stageText || '',
        qualityLabel: task.qualityLabel || task.quality || '',
        native: false,
        canPause: task.state === 'queued' || task.state === 'resolving',
        canResume: task.state === 'paused',
        canRetry: task.state === 'failed',
        updatedAt: Number(task.createdAt || task.updatedAt || 0)
      });
    });
    tasks.sort(function (a, b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0); });
    let activeCount = 0;
    let completedCount = 0;
    let speed = 0;
    let queuedCount = 0;
    tasks.forEach(function (task) {
      if (TERMINAL_STATES.indexOf(task.state) >= 0) {
        if (task.state === 'completed') completedCount += 1;
      } else {
        activeCount += 1;
      }
      if (task.state === 'queued' || task.state === 'resolving' || task.state === 'starting') queuedCount += 1;
      if (task.state === 'downloading') speed += Number(task.bytesPerSecond || 0);
    });
    ctx.ui.setState({
      tasks: tasks.slice(0, 600),
      hiddenCount: Math.max(0, tasks.length - 600),
      quality: settings.quality,
      writeLyrics: settings.writeLyrics,
      saveCover: settings.saveCover,
      nameFormat: settings.nameFormat,
      playlistSubfolder: settings.playlistSubfolder,
      skipExisting: settings.skipExisting,
      deleteLocalOnRemove: settings.deleteLocalOnRemove,
      maxConcurrent: settings.maxConcurrent,
      directoryReady: Boolean(directoryRef),
      directoryLabel: directoryLabel || '',
      activeCount: activeCount,
      completedCount: completedCount,
      totalSpeed: speed,
      queuedCount: queuedCount,
      playlists: playlists,
      playlistLoading: playlistLoading
    });
  }

  function setPlaylistLoading(value) {
    playlistLoading = Boolean(value);
    publish();
  }

  function persistSettings() {
    return awaitOperation(ctx.io.writeValue('settings', settings)).then(function () {
      publish();
      return settings;
    });
  }

  function persistMetadata() {
    const metadata = {};
    const keys = Object.keys(trackMetadata);
    const start = Math.max(0, keys.length - 128);
    for (let i = start; i < keys.length; i += 1) metadata[keys[i]] = trackMetadata[keys[i]];
    trackMetadata = metadata;
    return awaitOperation(ctx.io.writeValue('trackMetadata', metadata)).catch(function () {});
  }

  function chooseDirectory() {
    return awaitOperation(ctx.files.requestDirectory({
      purpose: '选择音乐下载保存位置',
      access: 'read-write',
      persist: true
    })).then(function (selection) {
      if (!selection || selection.canceled || !selection.directory) {
        return { canceled: true, directoryLabel: directoryLabel };
      }
      const grant = selection.directory;
      directoryRef = grant.file;
      directoryId = grant.id;
      directoryLabel = grant.displayPath || grant.name || '已授权目录';
      return Promise.all([
        awaitOperation(ctx.io.writeValue('directoryId', directoryId)),
        awaitOperation(ctx.io.writeValue('directoryLabel', directoryLabel))
      ]).then(function () {
        publish();
        return { canceled: false, directoryLabel: directoryLabel };
      });
    });
  }

  function ensureDirectory() {
    if (directoryRef) return Promise.resolve(directoryRef);
    if (directoryPromise) return directoryPromise;
    directoryPromise = chooseDirectory().then(function (result) {
      if (result.canceled || !directoryRef) throw new Error('未选择下载保存目录');
      return directoryRef;
    });
    return directoryPromise.then(function (value) {
      directoryPromise = null;
      return value;
    }, function (error) {
      directoryPromise = null;
      throw error;
    });
  }

  function pathKey(file) {
    return file.grantId + ':' + file.revision + ':' + stripExtension(file.path);
  }

  function relativeFile(directory, path) {
    return { grantId: directory.grantId, revision: directory.revision, path: path };
  }

  function refreshExistingFiles() {
    const ref = directoryRef;
    if (!ref) return Promise.resolve();
    const prefix = pathKey(relativeFile(ref, ''));
    return awaitOperation(ctx.files.listFiles(ref, { kind: 'audio', depth: 8, limit: 5000, hidden: true })).then(function (result) {
      Object.keys(existingNames).forEach(function (key) {
        if (key.indexOf(prefix) === 0) delete existingNames[key];
      });
      result.entries.forEach(function (entry) {
        if (!entry.directory && entry.file) existingNames[pathKey(entry.file)] = true;
      });
    });
  }

  // A truncated list, an unreadable grant or a case variant is not proof of absence.
  function exists(file) {
    return awaitOperation(ctx.files.stat(file)).then(function () { return true; }, function (error) {
      if (error.code === 'NotFound') return false;
      throw error;
    });
  }

  // Delete only files produced beside a completed audio download. The host's
  // downloads.remove() intentionally preserves completed destinations.
  function deleteLocalFilesForSnapshot(snapshot) {
    if (!snapshot || snapshot.state !== 'completed') return Promise.resolve({ deleted: 0 });
    const file = snapshot.result && snapshot.result.file;
    if (!file || !file.grantId || !file.revision || !file.path) return Promise.resolve({ deleted: 0 });
    const audioPath = String(file.path).replace(/\\/g, '/');
    const parts = audioPath.split('/');
    if (!audioPath || audioPath.charAt(0) === '/' ||
        parts.some(function (part) { return !part || part === '.' || part === '..'; })) {
      return Promise.reject(new Error('下载文件路径无效，已保留下载记录'));
    }
    const extension = audioPath.match(/^(.*)\.([^.\/]+)$/);
    const targets = [Object.assign({}, file, { path: audioPath })];
    if (extension) {
      ['.lrc', '.jpg', '.jpeg', '.png', '.webp'].forEach(function (suffix) {
        targets.push(Object.assign({}, file, { path: extension[1] + suffix }));
      });
    }
    let deleted = 0;
    return targets.reduce(function (chain, target, index) {
      return chain.then(function () {
        return awaitOperation(ctx.files.deleteFile(target)).then(function () {
          deleted += 1;
          if (index === 0) delete existingNames[pathKey(target)];
        }, function (error) {
          if (error && error.code === 'NotFound') {
            if (index === 0) delete existingNames[pathKey(target)];
            return;
          }
          throw new Error('删除本地文件失败：' + target.path + '（' + errorText(error) + '）');
        });
      });
    }, Promise.resolve()).then(function () {
      return { deleted: deleted };
    });
  }

  function isReserved(key) {
    return reservedNames[key] || Object.keys(snapshots).some(function (id) {
      const old = snapshots[id];
      return old.target && (ACTIVE_STATES.indexOf(old.state) >= 0 || old.canResume) && pathKey(old.target) === key;
    });
  }

  // Qt 0.1.13 on Windows fails at the final QFile::rename even with an empty
  // destination. Select a free path ourselves before using the QSaveFile branch.
  function reserveTarget(directory, path, allowSkip) {
    const dot = path.lastIndexOf('.');
    const stem = path.slice(0, dot);
    const ext = path.slice(dot);
    function candidate(n) {
      while (n < 10000) {
        const file = relativeFile(directory, stem + (n ? ' (' + n + ')' : '') + ext);
        const key = pathKey(file);
        if (existingNames[key] && !n && allowSkip) return Promise.resolve(null);
        if (existingNames[key] || isReserved(key)) { n += 1; continue; }
        reservedNames[key] = true;
        return exists(file).then(function (found) {
          if (!found) return file;
          delete reservedNames[key];
          existingNames[key] = true;
          if (!n && allowSkip) return null;
          return candidate(n + 1);
        }, function (error) {
          delete reservedNames[key];
          throw error;
        });
      }
      return Promise.reject(new Error('同名文件过多，请更换保存目录'));
    }
    return candidate(0);
  }

  function isCover(snapshot) {
    return String(snapshot.sourceKey || '').indexOf(SOURCE_PREFIX + 'cover:') === 0;
  }

  // Each installation has 64 native records, including sidecars. Retain
  // interrupted/failed transfers and rotate only finished downloads at capacity.
  function startNative(options) {
    return awaitOperation(ctx.downloads.start(options)).catch(function (error) {
      if (error.code !== 'QuotaExceeded') throw error;
      const cleanup = historyCleanup.then(function () {
        return awaitOperation(ctx.downloads.list(0, 64)).then(function (rows) {
          if (rows.length < 64) return;
          const old = rows.reverse().find(function (row) {
            return row.state === 'completed' && !completionActive[row.id] &&
              String(row.sourceKey || '').indexOf(SOURCE_PREFIX) === 0;
          });
          if (!old) throw new Error('下载记录已满，请先移除不再需要的历史记录');
          // Automatic history rotation must never remove user audio files.
          return removeTask({ id: old.id, deleteLocal: false });
        });
      });
      historyCleanup = cleanup.catch(function () {});
      return cleanup.then(function () { return awaitOperation(ctx.downloads.start(options)); });
    });
  }

  function updateSnapshot(snapshot) {
    if (!snapshot || !snapshot.id) return;
    snapshots[snapshot.id] = snapshot;
    if (snapshot.state === 'completed' && snapshot.result && snapshot.result.file && !isCover(snapshot)) {
      existingNames[pathKey(snapshot.result.file)] = true;
    }
    publish();
    pumpQueue();
  }

  function watchJob(job) {
    if (!job || !job.id) return;
    jobs[job.id] = job;
    updateSnapshot(job.snapshot);
    if (!watched[job.id]) {
      watched[job.id] = true;
      job.changed.connect(function () {
        if (disposed || !ctx.active || !job.active) return;
        updateSnapshot(job.snapshot);
      });
    }
  }

  function trackFromSourceKey(sourceKey) {
    const value = String(sourceKey || '');
    if (value.indexOf(SOURCE_PREFIX) !== 0) return null;
    const remainder = value.slice(SOURCE_PREFIX.length);
    if (remainder.indexOf('cover:') === 0) return null;
    const hash = remainder.split(':')[0];
    return trackMetadata[hash] || (hash ? { hash: hash } : null);
  }

  function resolveLyrics(track) {
    if (!settings.writeLyrics || !track || !track.hash || !track.durationMs) return Promise.resolve(null);
    let candidatesOperation;
    if (track.songId) {
      candidatesOperation = ctx.kugou.request('lyricCandidates', {
        hash: track.hash,
        songId: track.songId,
        durationMs: track.durationMs,
        allCandidates: false
      });
    } else {
      candidatesOperation = ctx.kugou.request('lyricCandidatesByKeywords', {
        keywords: track.artist + ' ' + track.title,
        durationMs: track.durationMs,
        allCandidates: false
      });
    }
    return awaitOperation(candidatesOperation).then(function (candidates) {
      const candidate = Array.isArray(candidates) && candidates.length ? candidates[0] : null;
      if (!candidate || !candidate.source_id || !candidate.access_key) return null;
      return awaitOperation(ctx.kugou.request('lyric', {
        id: candidate.source_id,
        accessKey: candidate.access_key
      }));
    });
  }

  function writeLyrics(track, resultFile) {
    return resolveLyrics(track).then(function (document) {
      if (!document || !Array.isArray(document.lines) || !document.lines.length || !resultFile) return false;
      const offset = Number(document.offset_ms || 0);
      const lines = ['[ti:' + track.title + ']', '[ar:' + track.artist + ']'];
      if (track.album) lines.push('[al:' + track.album + ']');
      document.lines.forEach(function (line) {
        const stamp = formatLrcTime(Number(line.start_ms || 0) + offset);
        const original = String(line.text || '').trim();
        const translation = String(line.translation || '').trim();
        if (original) lines.push(stamp + original);
        if (translation && translation !== original) lines.push(stamp + translation);
      });
      if (lines.length <= 2) return false;
      const audioPath = String(resultFile.path || '');
      const basePath = audioPath.replace(/\.[^./\\]+$/, '');
      const lyricFile = { grantId: resultFile.grantId, revision: resultFile.revision, path: basePath + '.lrc' };
      return exists(lyricFile).then(function (found) {
        if (found) return false;
        return awaitOperation(ctx.files.writeText(lyricFile, lines.join('\n') + '\n', { conflict: 'replace' }));
      });
    });
  }

  function maybeSaveCover(track, resultFile) {
    if (!settings.saveCover || !track || !track.cover || !resultFile) return Promise.resolve(false);
    if (!/^https?:\/\//i.test(track.cover)) return Promise.resolve(false);
    const audioPath = String(resultFile.path || '');
    const basePath = audioPath.replace(/\.[^./\\]+$/, '');
    const coverFile = {
      grantId: resultFile.grantId,
      revision: resultFile.revision,
      path: basePath + '.' + coverExtension(track.cover)
    };
    return exists(coverFile).then(function (found) {
      if (found) return false;
      return startNative({
        url: track.cover.replace('{size}', '500'),
        target: coverFile,
        name: track.artist + ' - ' + track.title + ' 封面',
        sourceKey: SOURCE_PREFIX + 'cover:' + track.hash,
        idempotencyKey: SOURCE_PREFIX + 'cover:' + Date.now() + ':' + (++sequence),
        conflict: 'replace',
        resume: true,
        connectTimeoutMs: 15000,
        idleTimeoutMs: 30000
      }).then(function (job) {
        return awaitOperation(job.wait()).then(function () {
          return removeTask({ id: job.id, deleteLocal: false });
        }, function (error) {
          if (job.snapshot.state === 'failed') removeTask({ id: job.id, deleteLocal: false }).catch(function () {});
          throw error;
        });
      });
    });
  }

  function postProcessTrack(track, resultFile) {
    if (!track || !resultFile || disposed) return Promise.resolve();
    const operations = [];
    if (settings.writeLyrics) operations.push(writeLyrics(track, resultFile).catch(function (error) {
      if (ctx.active) ctx.toast.warning('歌曲已下载，但歌词导出失败：' + errorText(error));
    }));
    if (settings.saveCover) operations.push(maybeSaveCover(track, resultFile).catch(function (error) {
      if (ctx.active) ctx.toast.warning('歌曲已下载，但封面导出失败：' + errorText(error));
    }));
    return Promise.all(operations);
  }

  function waitForJob(job, track, resolved, urlIndex) {
    const source = resolved || { urls: [], headers: {} };
    const urls = Array.isArray(source.urls) ? source.urls : [];
    const headers = source.headers || {};
    return awaitOperation(job.wait()).then(function (result) {
      updateSnapshot(job.snapshot);
      if (result && result.file && track) {
        return postProcessTrack(track, result.file).then(function () { return result; });
      }
      return result;
    }, function (error) {
      updateSnapshot(job.snapshot);
      const snapshot = job.snapshot || {};
      if (snapshot.state === 'canceled' || snapshot.state === 'paused') return null;
      if (snapshot.state === 'failed' && snapshot.canRetry && snapshot.errorCode !== 'AlreadyExists' && snapshot.errorCode !== 'SizeMismatch' && urlIndex + 1 < urls.length) {
        return exists(snapshot.target).then(function (found) {
          if (found) throw new Error('下载目录中已有同名文件');
          return awaitOperation(job.retry({ url: urls[urlIndex + 1], headers: headers }));
        }).then(function () {
          return waitForJob(job, track, source, urlIndex + 1);
        }, function (retryError) {
          if (ctx.active) ctx.toast.warning((snapshot.name || '下载任务') + '：备用音源重试失败：' + errorText(retryError));
          return null;
        });
      }
      // Never retry a different encoding into the same native target.
      if (ctx.active) ctx.toast.warning((snapshot.name || '下载任务') + '：' + errorText(error));
      return null;
    });
  }

  function watchCompletion(job, track, resolved) {
    if (!job || !job.id || completionActive[job.id]) return completionPromises[job.id] || Promise.resolve();
    completionActive[job.id] = true;
    const source = resolved || jobSources[job.id] || { urls: [], headers: {} };
    const completion = waitForJob(job, track, source, 0).then(function () {
      completionActive[job.id] = false;
    }, function () {
      completionActive[job.id] = false;
    }).then(function (result) {
      delete completionPromises[job.id];
      return result;
    });
    completionPromises[job.id] = completion;
    return completion;
  }

  function resolveIdentifiers(track) {
    if (track.songId && track.albumId) return Promise.resolve(track);
    return awaitOperation(ctx.kugou.request('cloudMatch', { hash: track.hash })).then(function (result) {
      const matches = result && Array.isArray(result.matches) ? result.matches : [];
      const matched = matches.find(function (item) {
        return item && item.audio_info && String(item.audio_info.hash || '').toUpperCase() === track.hash;
      });
      if (!matched) return track;
      return Object.assign({}, track, {
        songId: track.songId || matched.audio_id || '',
        albumId: track.albumId || matched.album_audio_id || ''
      });
    }, function () {
      return track;
    });
  }

  function resolveSource(track, preferredQuality, item) {
    const qualities = qualityChain(preferredQuality || settings.quality);
    const resource = { hash: track.hash };
    if (track.albumId) resource.albumId = track.albumId;
    const stage = function (value) {
      if (item) {
        item.stageText = value;
        item.updatedAt = Date.now();
        publish();
      }
    };
    stage('查询音质权限…');
    return awaitOperation(ctx.kugou.request('songPrivileges', { resources: [resource] }))
      .catch(function () { return []; }).then(function (privileges) {
      let reason = '酷狗未返回可用音源，请检查登录状态或歌曲权限';
      function attempt(index) {
        if (index >= qualities.length) return Promise.reject(new Error(reason));
        if (item && (item.cancelled || item.paused || disposed)) return Promise.reject(new Error('任务已停止'));
        const quality = qualities[index];
        const hash = qualityVariantHash(privileges, quality, track.hash);
        stage((index ? '尝试其他音质：' : '获取音源：') + quality.toUpperCase());
        return awaitOperation(ctx.kugou.request('playbackSource', {
          hash: hash, albumId: track.albumId || '0', songId: track.songId || '0',
          quality: quality, originPage: 'plugin-download'
        })).then(function (source) {
          const urls = sourceUrls(source);
          if (!urls.length) return attempt(index + 1);
          const ext = extensionOf(source, urls[0]) || extensionOf(null, source.file_name);
          if (!ext) {
            reason = '未识别音频格式，请切换音质后重试';
            return attempt(index + 1);
          }
          return { urls: urls, url: urls[0], headers: {}, extension: ext, quality: quality };
        }, function (error) {
          reason = errorText(error);
          return attempt(index + 1);
        });
      }
      return attempt(0);
    });
  }

  function baseFileName(track) {
    let stem = '';
    if (settings.nameFormat === 'title') stem = track.title;
    else if (settings.nameFormat === 'title-artist') stem = track.title + (track.artist ? ' - ' + track.artist : '');
    else stem = (track.artist ? track.artist + ' - ' : '') + track.title;
    return safeFilePart(stem).slice(0, 180);
  }

  function startDownload(item, directory, resolved) {
    const folder = item.folder;
    const ready = folder ? awaitOperation(ctx.files.mkdir(relativeFile(directory, folder), { recursive: true })) : Promise.resolve();
    return ready.then(function () {
      if (item.cancelled || item.paused || disposed) throw new Error('任务已停止');
      return reserveTarget(directory, item.stem + '.' + resolved.extension, item.skip);
    }).then(function (target) {
      if (!target) {
        localTasks = localTasks.filter(function (task) { return task !== item; });
        delete pendingKeys[item.key];
        ctx.toast.info('已跳过已有歌曲：' + item.track.title);
        return;
      }
      const key = pathKey(target);
      if (item.cancelled || item.paused || disposed) {
        delete reservedNames[key];
        throw new Error('任务已停止');
      }
      item.state = 'starting';
      item.stageText = '创建下载任务…';
      publish();
      const options = {
        url: resolved.url, target: target, name: item.title.slice(0, 500),
        sourceKey: item.sourceKey,
        idempotencyKey: SOURCE_PREFIX + item.id,
        conflict: 'replace', resume: true, headers: resolved.headers,
        connectTimeoutMs: 12000, idleTimeoutMs: 30000
      };
      return startNative(options).then(function (job) {
        delete reservedNames[key];
        delete pendingKeys[item.key];
        localTasks = localTasks.filter(function (task) { return task !== item; });
        if (item.cancelled || disposed) return awaitOperation(job.cancel());
        jobSources[job.id] = resolved;
        watchJob(job);
        watchCompletion(job, item.track, resolved);
        return job;
      }, function (error) {
        delete reservedNames[key];
        throw error;
      });
    });
  }

  function processItem(item) {
    item.state = 'resolving';
    item.stageText = '准备下载…';
    item.updatedAt = Date.now();
    publish();
    return Promise.resolve(item.directory).then(function (directory) {
      if (item.cancelled || item.paused) throw new Error(item.cancelled ? 'DOWNLOAD_TASK_CANCELLED' : 'DOWNLOAD_TASK_PAUSED');
      return resolveIdentifiers(item.track).then(function (identifiedTrack) {
        if (item.cancelled || item.paused) throw new Error(item.cancelled ? 'DOWNLOAD_TASK_CANCELLED' : 'DOWNLOAD_TASK_PAUSED');
        item.track = identifiedTrack;
        trackMetadata[item.track.hash] = item.track;
        persistMetadata();
        return resolveSource(item.track, item.quality, item).then(function (resolved) {
          if (item.cancelled || item.paused) throw new Error(item.cancelled ? 'DOWNLOAD_TASK_CANCELLED' : 'DOWNLOAD_TASK_PAUSED');
          item.qualityLabel = resolved.quality;
          if (resolved.quality !== item.quality) item.note = '已自动回退至 ' + resolved.quality.toUpperCase();
          return startDownload(item, directory, resolved);
        });
      });
    }).then(function () {
      return true;
    }, function (error) {
      item.state = item.cancelled ? 'canceled' : item.paused ? 'paused' : 'failed';
      item.stageText = '';
      item.errorMessage = item.cancelled || item.paused ? '' : errorText(error);
      item.updatedAt = Date.now();
      if (!item.cancelled && !item.paused) delete pendingKeys[item.key];
      publish();
      if (ctx.active && !item.cancelled && !item.paused) ctx.toast.warning(item.track.title + '：' + item.errorMessage);
      return false;
    });
  }

  function pumpQueue() {
    const limit = Math.max(1, Math.min(4, Number(settings.maxConcurrent) || 2));
    const running = Object.keys(snapshots).filter(function (id) {
      const state = snapshots[id].state;
      return state !== 'paused' && ACTIVE_STATES.indexOf(state) >= 0;
    }).length;
    while (!disposed && ctx.active && resolving + running < limit && pendingQueue.length) {
      const item = pendingQueue.shift();
      resolving += 1;
      item.processing = true;
      const finish = function () {
        item.processing = false;
        resolving -= 1;
        pumpQueue();
        publish();
      };
      processItem(item).then(finish, finish);
    }
  }

  function enqueueTracks(tracks, subfolder) {
    const input = Array.isArray(tracks) ? tracks : [];
    return ensureDirectory().then(function () {
      return refreshExistingFiles();
    }).then(function () {
      return addTracks(input, subfolder);
    }, function (error) {
      if (ctx.active) ctx.toast.warning(errorText(error));
      return { added: 0, skipped: input.length };
    });
  }

  function addTracks(input, subfolder, forcedQuality) {
    let added = 0;
    let skipped = 0;
    const folder = settings.playlistSubfolder && subfolder ? safeFilePart(subfolder) : '';
    input.forEach(function (rawTrack) {
      const track = normalizeTrack(rawTrack);
      if (!track.hash) { skipped += 1; return; }
      const quality = forcedQuality || settings.quality;
      const sourceKey = SOURCE_PREFIX + track.hash + ':' + quality;
      const stem = (folder ? folder + '/' : '') + baseFileName(track);
      const path = pathKey(relativeFile(directoryRef, stem + '.audio'));
      const key = sourceKey + ':' + directoryRef.grantId + ':' + folder;
      const exists = Object.keys(snapshots).some(function (id) {
        const snapshot = snapshots[id];
        return snapshot && snapshot.sourceKey === sourceKey && snapshot.target &&
          snapshot.target.grantId === directoryRef.grantId &&
          (ACTIVE_STATES.indexOf(snapshot.state) >= 0 || snapshot.canResume) &&
          String(snapshot.target.path).split('/').slice(0, -1).join('/') === folder;
      });
      if (pendingKeys[key] || exists || (settings.skipExisting && existingNames[path])) {
        skipped += 1;
        return;
      }
      sequence += 1;
      const item = {
        id: 'local-' + Date.now() + '-' + sequence,
        title: track.artist + ' - ' + track.title,
        state: 'queued', errorMessage: '', stageText: '等待队列…',
        createdAt: Date.now(), track: track, quality: quality, sourceKey: sourceKey,
        key: key, directory: directoryRef, folder: folder, stem: stem, skip: settings.skipExisting,
        cancelled: false, paused: false
      };
      pendingKeys[key] = true;
      pendingQueue.push(item);
      localTasks.push(item);
      added += 1;
    });
    if (added) {
      publish();
      pumpQueue();
      if (!subfolder) ctx.toast.success('已加入 ' + added + ' 首歌曲' + (skipped ? '，跳过 ' + skipped + ' 首' : ''));
    } else if (skipped && !subfolder) {
      ctx.toast.info('已跳过重复、已存在或缺少音源信息的歌曲');
    }
    return { added: added, skipped: skipped };
  }

  function findJob(id) {
    if (jobs[id]) return Promise.resolve(jobs[id]);
    return awaitOperation(ctx.downloads.attach(id)).then(function (job) {
      watchJob(job);
      return job;
    });
  }

  function actionForJob(job, action) {
    const old = job.snapshot;
    if (action === 'retry') {
      // retry() preserves the original conflict policy and cannot repair 1.1.x jobs.
      // Resolve a fresh signed URL and choose a new path just like a new download.
      const track = trackFromSourceKey(old.sourceKey);
      if (!track) return Promise.reject(new Error('请从歌曲菜单重新下载'));
      if (!track.title) {
        const parts = String(old.name || '').split(' - ');
        track.artist = parts.length > 1 ? parts.shift() : '';
        track.title = parts.join(' - ');
      }
      const quality = String(old.sourceKey).split(':')[2];
      const folder = String(old.target.path || '').split('/').slice(0, -1).join('/');
      return ensureDirectory().then(refreshExistingFiles).then(function () {
        const result = addTracks([track], folder, VALID_QUALITIES.indexOf(quality) >= 0 ? quality : settings.quality);
        if (!result.added) throw new Error('歌曲已在队列或目录中');
        return removeTask({ id: old.id, deleteLocal: false });
      });
    }
    if (action === 'resume') {
      return exists(old.target).then(function (found) {
        if (found) throw new Error('保存位置已被占用，请重新添加歌曲');
        return awaitOperation(job.resume());
      }).then(function (snapshot) {
        updateSnapshot(snapshot || job.snapshot);
        watchCompletion(job, trackFromSourceKey(old.sourceKey), jobSources[job.id]);
        return snapshot || job.snapshot;
      });
    }
    let operation;
    if (action === 'pause') operation = job.pause();
    else if (action === 'cancel') operation = job.cancel();
    else return Promise.reject(new Error('无效的下载操作'));
    return awaitOperation(operation).then(function (snapshot) {
      updateSnapshot(snapshot || job.snapshot);
      return snapshot || job.snapshot;
    });
  }

  function taskAction(args) {
    const id = String(args && args.id || '');
    const action = String(args && args.action || '');
    if (!id || ['pause', 'resume', 'retry', 'cancel'].indexOf(action) < 0) {
      return Promise.reject(new Error('无效的下载任务操作'));
    }
    if (id.indexOf('local-') === 0) {
      const local = localTasks.find(function (task) { return task.id === id; });
      if (!local) return Promise.resolve({ removed: true });
      if (action === 'cancel') {
        local.cancelled = true;
        pendingKeys[local.key] = false;
        pendingQueue = pendingQueue.filter(function (task) { return task.id !== id; });
        localTasks = localTasks.filter(function (task) { return task.id !== id; });
        publish();
        return Promise.resolve({ canceled: true });
      }
      if (action === 'pause' && (local.state === 'queued' || local.state === 'resolving')) {
        local.paused = true;
        local.state = 'paused';
        local.stageText = '';
        local.updatedAt = Date.now();
        pendingKeys[local.key] = true;
        pendingQueue = pendingQueue.filter(function (task) { return task.id !== id; });
        publish();
        return Promise.resolve({ paused: true });
      }
      if ((action === 'retry' && local.state === 'failed') || (action === 'resume' && local.state === 'paused')) {
        if (local.processing) return Promise.reject(new Error('正在暂停，请稍后继续'));
        if (action === 'retry' && pendingKeys[local.key]) return Promise.reject(new Error('歌曲已在队列中'));
        local.cancelled = false;
        local.paused = false;
        local.state = 'queued';
        local.errorMessage = '';
        local.stageText = '重新加入队列…';
        local.updatedAt = Date.now();
        pendingKeys[local.key] = true;
        if (!pendingQueue.some(function (task) { return task.id === id; })) pendingQueue.push(local);
        publish();
        pumpQueue();
        return Promise.resolve({ queued: true });
      }
      return Promise.reject(new Error('该任务当前不能执行此操作'));
    }
    return findJob(id).then(function (job) { return actionForJob(job, action); });
  }

  function removeTask(args) {
    const id = String(args && args.id || '');
    if (!id) return Promise.reject(new Error('缺少任务 ID'));
    const deleteLocal = args && typeof args.deleteLocal === 'boolean'
      ? args.deleteLocal : settings.deleteLocalOnRemove;
    if (id.indexOf('local-') === 0) {
      const local = localTasks.find(function (task) { return task.id === id; });
      if (local) { local.cancelled = true; pendingKeys[local.key] = false; }
      pendingQueue = pendingQueue.filter(function (task) { return task.id !== id; });
      localTasks = localTasks.filter(function (task) { return task.id !== id; });
      publish();
      return Promise.resolve({ removed: true });
    }
    // Wait for optional LRC/cover writes so deletion cannot leave new sidecars behind.
    const pending = deleteLocal && completionPromises[id]
      ? completionPromises[id].catch(function () {})
      : Promise.resolve();
    return pending.then(function () {
      const loadSnapshot = deleteLocal
        ? (snapshots[id] ? Promise.resolve(snapshots[id]) : awaitOperation(ctx.downloads.get(id)))
        : Promise.resolve(null);
      return loadSnapshot.then(function (snapshot) {
        const deleteFiles = deleteLocal ? deleteLocalFilesForSnapshot(snapshot) : Promise.resolve({ deleted: 0 });
        return deleteFiles.then(function (fileResult) {
          return awaitOperation(ctx.downloads.remove(id)).then(function () {
            delete snapshots[id];
            delete jobs[id];
            delete watched[id];
            delete completionActive[id];
            delete completionPromises[id];
            delete jobSources[id];
            publish();
            return { removed: true, deletedFiles: fileResult.deleted };
          });
        });
      });
    });
  }

  function bulkAction(args) {
    const action = String(args && args.action || '');
    const ids = Array.isArray(args && args.ids) ? args.ids.map(String) : [];
    let candidates = ids.slice();
    if (!ids.length) {
      candidates = Object.keys(snapshots);
      localTasks.forEach(function (task) { candidates.push(task.id); });
    }
    const targets = candidates.filter(function (id) {
      if (String(id).indexOf('local-') === 0) {
        const task = localTasks.find(function (item) { return item.id === id; });
        if (!task) return false;
        if (action === 'pause') return task.state === 'queued' || task.state === 'resolving';
        if (action === 'resume') return task.state === 'paused';
        if (action === 'retry') return task.state === 'failed';
        if (action === 'cancel') return !TERMINAL_STATES.includes(task.state);
        if (action === 'clear') return task.state === 'completed';
        if (action === 'remove') return TERMINAL_STATES.includes(task.state);
        return false;
      }
      const snapshot = snapshots[id];
      if (!snapshot || String(snapshot.sourceKey || '').indexOf(SOURCE_PREFIX) !== 0 ||
          String(snapshot.sourceKey || '').indexOf(SOURCE_PREFIX + 'cover:') === 0) return false;
      if (action === 'pause') return Boolean(snapshot.canPause);
      if (action === 'resume') return Boolean(snapshot.canResume);
      if (action === 'retry') return Boolean(snapshot.canRetry);
      if (action === 'cancel') return ACTIVE_STATES.indexOf(snapshot.state) >= 0;
      if (action === 'clear') return snapshot.state === 'completed';
      if (action === 'remove') return TERMINAL_STATES.indexOf(snapshot.state) >= 0;
      return false;
    });
    const operations = [];
    targets.forEach(function (id) {
      if (action === 'remove' || action === 'clear') operations.push(removeTask({ id: id }));
      else operations.push(taskAction({ id: id, action: action }));
    });
    return Promise.all(operations.map(function (operation) {
      return Promise.resolve(operation).catch(function () { return null; });
    })).then(function (results) {
      publish();
      return { count: results.filter(Boolean).length };
    });
  }

  function patchSettings(patch) {
    if (patch && VALID_QUALITIES.indexOf(patch.quality) >= 0) settings.quality = patch.quality;
    if (patch && VALID_NAME_FORMATS.indexOf(patch.nameFormat) >= 0) settings.nameFormat = patch.nameFormat;
    if (patch && typeof patch.writeLyrics === 'boolean') settings.writeLyrics = patch.writeLyrics;
    if (patch && typeof patch.saveCover === 'boolean') settings.saveCover = patch.saveCover;
    if (patch && typeof patch.playlistSubfolder === 'boolean') settings.playlistSubfolder = patch.playlistSubfolder;
    if (patch && typeof patch.skipExisting === 'boolean') settings.skipExisting = patch.skipExisting;
    if (patch && typeof patch.deleteLocalOnRemove === 'boolean') settings.deleteLocalOnRemove = patch.deleteLocalOnRemove;
    if (patch && typeof patch.maxConcurrent === 'number') settings.maxConcurrent = Math.max(1, Math.min(4, Math.round(patch.maxConcurrent)));
    return persistSettings().then(function () {
      pumpQueue();
      return settings;
    });
  }

  function loadPlaylists() {
    setPlaylistLoading(true);
    return awaitOperation(ctx.kugou.request('userPlaylists', { page: 1, pageSize: 100 })).then(function (result) {
      const page = result && result.page ? result.page : {};
      const items = Array.isArray(page.items) ? page.items : [];
      playlists = items.filter(function (item) {
        return item && !item.deleted && !item.dropped;
      }).map(function (item) {
        const id = String(item.cloud_list_id || item.global_id || '');
        return {
          id: id,
          cloudListId: String(item.cloud_list_id || ''),
          globalId: String(item.global_id || ''),
          title: String(item.title || '未命名歌单'),
          creator: String(item.creator_name || ''),
          count: Number(item.song_count || 0),
          cover: String(item.cover_url || ''),
          kind: String(item.kind || 'unknown')
        };
      }).filter(function (item) { return Boolean(item.id); });
      playlistLoading = false;
      publish();
      if (!playlists.length) ctx.toast.info('没有找到可导入的酷狗歌单');
      return { count: playlists.length };
    }, function (error) {
      setPlaylistLoading(false);
      ctx.toast.warning('读取酷狗歌单失败：' + errorText(error));
      throw error;
    });
  }

  function songFromPlaylistRow(row) {
    const song = row && row.song ? row.song : row || {};
    const artists = Array.isArray(song.artists) ? song.artists.map(function (item) { return item && item.name ? item.name : ''; }).filter(Boolean).join('、') : '';
    return normalizeTrack({
      hash: song.hash,
      songId: song.id,
      albumId: song.album_id,
      title: song.title,
      artist: artists,
      album: song.album_title,
      durationMs: song.duration_ms,
      cover: song.cover_url
    });
  }

  function downloadPlaylist(args) {
    const id = String(args && args.id || '');
    const playlist = playlists.find(function (item) { return item.id === id; });
    if (!playlist) return Promise.reject(new Error('请先刷新并选择一个歌单'));
    const method = playlist.cloudListId ? 'cloudPlaylistTracks' : 'publicPlaylistTracks';
    const targetId = playlist.cloudListId || playlist.globalId;
    let pageNumber = 1;
    let totalAdded = 0;
    let totalSkipped = 0;
    let fetched = 0;
    function nextPage() {
      return awaitOperation(ctx.kugou.request(method, {
        id: targetId,
        page: pageNumber,
        pageSize: PAGE_SIZE
      })).then(function (result) {
        const page = result && result.page && Array.isArray(result.page.items) ? result.page : (result || {});
        const rows = Array.isArray(page.items) ? page.items : [];
        if (!rows.length) return { done: true };
        const tracks = rows.map(songFromPlaylistRow);
        const added = addTracks(tracks, playlist.title);
        totalAdded += added.added;
        totalSkipped += added.skipped;
        fetched += tracks.length;
        if (fetched >= MAX_PLAYLIST_TRACKS) return { done: true, truncated: true };
        const total = Number(page.total || 0);
        const actualPageSize = Number(page.page_size || PAGE_SIZE);
        if ((total && pageNumber * actualPageSize >= total) || rows.length < actualPageSize) return { done: true };
        pageNumber += 1;
        return nextPage();
      });
    }
    return ensureDirectory().then(refreshExistingFiles).then(function () { return nextPage(); }).then(function (result) {
      ctx.toast.success('歌单「' + playlist.title + '」已加入 ' + totalAdded + ' 首' + (totalSkipped ? '，跳过 ' + totalSkipped + ' 首' : '') + (result && result.truncated ? '（单次最多导入 5000 首）' : ''));
      return { added: totalAdded, skipped: totalSkipped, fetched: fetched };
    }, function (error) {
      ctx.toast.warning('读取歌单曲目失败：' + errorText(error));
      throw error;
    });
  }

  function refreshHistory() {
    return awaitOperation(ctx.downloads.list(0, 64)).then(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (snapshot) {
        if (!snapshot || String(snapshot.sourceKey || '').indexOf(SOURCE_PREFIX) !== 0) return;
        snapshots[snapshot.id] = snapshot;
      });
      const pending = [];
      Object.keys(snapshots).forEach(function (id) {
        const snapshot = snapshots[id];
        if (!snapshot || String(snapshot.sourceKey || '').indexOf(SOURCE_PREFIX + 'cover:') === 0) return;
        const track = trackFromSourceKey(snapshot.sourceKey);
        if (ACTIVE_STATES.indexOf(snapshot.state) >= 0 && !jobs[id]) {
          pending.push(awaitOperation(ctx.downloads.attach(id)).then(function (job) {
            watchJob(job);
            jobSources[job.id] = jobSources[job.id] || { urls: [], headers: {} };
            watchCompletion(job, track, jobSources[job.id]);
          }, function () {}));
        }
      });
      return Promise.all(pending).then(function () {
        publish();
        return { count: Object.keys(snapshots).length };
      });
    });
  }

  function registerCommands() {
    ctx.registerCommand('download.refresh', function () { return refreshHistory(); });
    ctx.registerCommand('download.chooseDirectory', function () { return chooseDirectory(); });
    ctx.registerCommand('download.queue', function () {
      // ctx.player.queue.row() exposes display roles, not the track hash.
      const queues = ctx.playlist.snapshot;
      const tracks = [];
      for (let i = 0; i < queues.length; i += 1) {
        const queue = queues[i];
        if (!queue.active) continue;
        for (let offset = 0; offset < queue.count; offset += 500) {
          const page = ctx.playlist.tracks(queue.key, offset, 500);
          for (let j = 0; j < page.length; j += 1) tracks.push(page[j]);
        }
        break;
      }
      if (!tracks.length) {
        ctx.toast.warning('当前播放队列为空');
        return { added: 0 };
      }
      return enqueueTracks(tracks);
    });
    ctx.registerCommand('download.playlists', function () { return loadPlaylists(); });
    ctx.registerCommand('download.playlist', function (args) { return downloadPlaylist(args); });
    ctx.registerCommand('download.removeLocal', function (args) { return removeTask(args); });
    ctx.registerCommand('download.current', function () {
      const snapshot = ctx.player.snapshot;
      const track = snapshot && snapshot.track;
      if (!track || !track.hash) {
        ctx.toast.warning('当前没有可下载的歌曲');
        return { added: 0 };
      }
      return enqueueTracks([track]);
    });
    ctx.registerCommand('download.action', function (args) { return taskAction(args); });
    ctx.registerCommand('download.bulk', function (args) { return bulkAction(args); });
    ctx.registerCommand('download.remove', function (args) { return removeTask(args); });
    ctx.registerCommand('download.settings', function (args) { return patchSettings(args); });
    ctx.registerCommand('download.clearHistory', function () {
      return bulkAction({ action: 'clear', ids: [] });
    });
  }

  function registerUi() {
    if (!ctx.ui.registerPage('downloads', 'DownloadPage.qml')) throw new Error('下载页面注册失败');
    if (!ctx.ui.registerSidebarItem('downloads', {
      title: '音乐下载',
      icon: 'cloud-download',
      pageId: 'downloads',
      order: 35
    })) throw new Error('下载侧边栏入口注册失败');
    if (!ctx.ui.registerSongMenuItem('download', {
      label: '下载到本地',
      order: 40,
      visible: function (menu) {
        return Boolean(menu && menu.track && normalizeTrack(menu.track).hash);
      },
      enabled: function (menu) {
        return Boolean(menu && menu.track && normalizeTrack(menu.track).hash);
      },
      onSelect: function (menu) {
        const selected = menu && Array.isArray(menu.selectedTracks) && menu.selectedTracks.length
          ? menu.selectedTracks
          : [menu && menu.track];
        return enqueueTracks(selected);
      }
    })) throw new Error('歌曲菜单注册失败');
    if (!ctx.ui.registerPlayerbarAction('download-current', '下载当前歌曲', 'cloud-download', function () {
      const snapshot = ctx.player.snapshot;
      const track = snapshot && snapshot.track;
      if (!track || !track.hash) {
        ctx.toast.warning('当前没有可下载的歌曲');
        return;
      }
      enqueueTracks([track]);
    })) throw new Error('播放栏下载按钮注册失败');
  }

  function restoreState() {
    return Promise.all([
      awaitOperation(ctx.io.readValue('settings')),
      awaitOperation(ctx.io.readValue('directoryId')),
      awaitOperation(ctx.io.readValue('directoryLabel')),
      awaitOperation(ctx.files.listGrants()),
      awaitOperation(ctx.io.readValue('trackMetadata'))
    ]).then(function (values) {
      const storedSettings = values[0];
      if (storedSettings && typeof storedSettings === 'object') {
        if (VALID_QUALITIES.indexOf(storedSettings.quality) >= 0) settings.quality = storedSettings.quality;
        if (VALID_NAME_FORMATS.indexOf(storedSettings.nameFormat) >= 0) settings.nameFormat = storedSettings.nameFormat;
        if (typeof storedSettings.writeLyrics === 'boolean') settings.writeLyrics = storedSettings.writeLyrics;
        if (typeof storedSettings.saveCover === 'boolean') settings.saveCover = storedSettings.saveCover;
        if (typeof storedSettings.playlistSubfolder === 'boolean') settings.playlistSubfolder = storedSettings.playlistSubfolder;
        if (typeof storedSettings.skipExisting === 'boolean') settings.skipExisting = storedSettings.skipExisting;
        if (typeof storedSettings.deleteLocalOnRemove === 'boolean') settings.deleteLocalOnRemove = storedSettings.deleteLocalOnRemove;
        if (typeof storedSettings.maxConcurrent === 'number') settings.maxConcurrent = Math.max(1, Math.min(4, Math.round(storedSettings.maxConcurrent)));
      }
      directoryId = String(values[1] || '');
      directoryLabel = String(values[2] || '');
      trackMetadata = values[4] && typeof values[4] === 'object' ? values[4] : {};
      const grants = Array.isArray(values[3]) ? values[3] : [];
      const grant = grants.find(function (item) {
        return item && item.id === directoryId && item.available && !item.revoked &&
          item.kind === 'directory' && item.access === 'read-write';
      });
      if (grant) {
        directoryRef = grant.file;
        directoryLabel = grant.displayPath || grant.name || directoryLabel;
      } else {
        directoryRef = null;
      }
      return refreshHistory();
    });
  }

  ctx.onDispose(function () {
    disposed = true;
    pendingQueue = [];
    localTasks = [];
    jobs = {};
    watched = {};
    completionActive = {};
    completionPromises = {};
  });

  registerCommands();
  registerUi();
  return restoreState().then(function () {
    publish();
    return true;
  });
}

export function deactivate() {
  // Registrations and download handles are owned and retired by the plugin scope.
}
